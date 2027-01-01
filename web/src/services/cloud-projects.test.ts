import { EN } from '../features/campaign-studio/texts'
import { describe, expect, it, vi } from 'vitest'
import {
  CLOUD_DOC_MAX, CLOUD_HEAD_MAX, CLOUD_PART_MAX, CLOUD_PARTS_GET_MAX, CLOUD_FAILED, CLOUD_MESSAGES, cloudErrorMessage, createCloudProjectsService, makePart, missingParts, sha256Hex,
  type CloudProject, type CloudVersion, type CloudVersionMeta,
} from './cloud-projects'
import { fromSqlState, ServiceError } from './errors'

/** Falsk backend: bare rpc, med svar per funksjon. */
function fake(handlers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown> = {}) => {
    const h = handlers[fn]
    if (!h) throw new ServiceError('not_found')
    return h(args)
  })
  return { data: { rpc, select: vi.fn(), update: vi.fn(), insert: vi.fn() }, rpc }
}

const proj = (over: Partial<CloudProject> = {}): CloudProject => ({
  id: 'p1', church_id: 'c1', owner: 'u1', owner_name: 'Eier', mine: true, role: 'owner', tool: 'photo-design', name: 'Plakat', folder: 'Påske',
  shared: false, share_role: 'viewer', member_count: 0, doc_bytes: 10, parts_bytes: 0, version: 3, created_at: '2026-12-02T10:00:00Z',
  updated_at: '2026-12-02T10:00:00Z', updated_by_name: 'Eier', deleted_at: null, deleted_by_name: null, purge_at: null,
  doc: { pages: [1, 2, 3] }, parts: [], ...over,
})
const vmeta = (over: Partial<CloudVersionMeta> = {}): CloudVersionMeta => ({ id: 'v1', version: 1, kind: 'manual', keep: false, name: 'Før påske', doc_bytes: 5, created_by_name: 'Eier', mine: true, created_at: '2026-12-01T10:00:00Z', ...over })
const H = (c: string) => c.repeat(64)

describe('Skyprosjekter (cloud_projects)', () => {
  it('uten backend: ikke tilgjengelig, probe gir «unavailable», og kall gir «unavailable»', async () => {
    const s = createCloudProjectsService(null)
    expect(s.available()).toBe(false)
    expect(await s.probe()).toBe('unavailable')
    await expect(s.list()).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('probe: «available» når den endrede A finnes, ellers «unavailable» (PGRST202/42883, ikke innlogget) eller «offline»', async () => {
    const { data, rpc } = fake({ cloud_project_head: () => [] })
    expect(await createCloudProjectsService(data as never).probe()).toBe('available')
    expect(rpc).toHaveBeenCalledWith('cloud_project_head', { p_ids: [] })
    // gammel eller manglende migrering: funksjonen finnes ikke
    for (const state of ['PGRST202', '42883']) {
      expect(fromSqlState(state)).toBe('not_found')
      const { data: d } = fake({ cloud_project_head: () => { throw new ServiceError(fromSqlState(state)) } })
      expect(await createCloudProjectsService(d as never).probe()).toBe('unavailable')
    }
    const { data: noFn } = fake({})
    expect(await createCloudProjectsService(noFn as never).probe()).toBe('unavailable')
    const { data: out } = fake({ cloud_project_head: () => { throw new ServiceError('forbidden') } })
    expect(await createCloudProjectsService(out as never).probe()).toBe('unavailable')
    for (const code of ['network', 'timeout']) {
      const { data: off } = fake({ cloud_project_head: () => { throw new ServiceError(code) } })
      expect(await createCloudProjectsService(off as never).probe()).toBe('offline')
    }
  })

  it('bruker databasefunksjonene med riktige argumenter', async () => {
    const { data, rpc } = fake({
      cloud_project_list: () => null,
      cloud_project_save: () => ({ id: 'p1', version: 1, updated_at: 'x' }),
      cloud_project_share: () => proj({ shared: true }),
      cloud_project_delete: () => null,
      cloud_project_undelete: () => proj(),
      cloud_project_purge: () => null,
      cloud_project_versions: () => [vmeta()],
      cloud_project_version_save: () => ({ id: 'v2', version: 3, kind: 'auto', created: false }),
      cloud_project_version_delete: () => null,
      cloud_project_members: () => null,
      cloud_project_member_set: () => [{ user_id: 'u2', principal: null, name: 'Medlem', role: 'editor', added_at: 'x' }],
      cloud_project_leave: () => null,
      cloud_project_transfer: () => proj({ owner: 'u2' }),
      cloud_project_church_usage: () => null,
    })
    const s = createCloudProjectsService(data as never)
    expect(s.available()).toBe(true)
    expect(await s.list('photo-design')).toEqual([])
    expect(rpc).toHaveBeenCalledWith('cloud_project_list', { p_tool: 'photo-design', p_trash: false })
    await s.list(undefined, { trash: true })
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_list', { p_tool: null, p_trash: true })
    await s.save({ id: null, tool: 'campaign-studio', name: '  Basar  ', folder: '  ', doc: { a: 1 }, expectedVersion: null, churchId: 'c1' })
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_save', { p_id: null, p_tool: 'campaign-studio', p_name: 'Basar', p_folder: null, p_doc: { a: 1 }, p_parts: [], p_expected_version: null, p_church: 'c1', p_auto_version: false })
    const part = { h: H('a'), d: 'side' }
    await s.save({ id: 'p1', tool: 'photo-design', name: 'Plakat', folder: 'Påske', doc: { parts: [H('a')] }, parts: [part], expectedVersion: 4, autoVersion: true })
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_save', { p_id: 'p1', p_tool: 'photo-design', p_name: 'Plakat', p_folder: 'Påske', p_doc: { parts: [H('a')] }, p_parts: [part], p_expected_version: 4, p_church: null, p_auto_version: true })
    expect((await s.share('p1', true)).shared).toBe(true)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_share', { p_id: 'p1', p_shared: true, p_role: 'viewer' })
    await s.remove('p1')
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_delete', { p_id: 'p1' })
    await s.undelete('p1')
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_undelete', { p_id: 'p1' })
    await s.purge('p1')
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_purge', { p_id: 'p1' })
    expect(await s.versions('p1')).toHaveLength(1)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_versions', { p_id: 'p1' })
    expect((await s.saveVersion('p1', 'auto')).created).toBe(false)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_version_save', { p_id: 'p1', p_kind: 'auto', p_name: null, p_keep: false })
    await s.saveVersion('p1', 'manual', '  Valgt bort ', { keep: true })
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_version_save', { p_id: 'p1', p_kind: 'manual', p_name: 'Valgt bort', p_keep: true })
    await s.deleteVersion('v1')
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_version_delete', { p_vid: 'v1' })
    expect(await s.members('p1')).toEqual([])
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_members', { p_id: 'p1' })
    expect(await s.setMember('p1', { userId: 'u2' }, 'editor')).toHaveLength(1)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_member_set', { p_id: 'p1', p_user: 'u2', p_principal: null, p_role: 'editor' })
    await s.setMember('p1', { principal: 'perm:brand_profile_edit' }, null)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_member_set', { p_id: 'p1', p_user: null, p_principal: 'perm:brand_profile_edit', p_role: null })
    await s.leave('p1')
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_leave', { p_id: 'p1' })
    expect((await s.transfer('p1', 'u2')).owner).toBe('u2')
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_transfer', { p_id: 'p1', p_to: 'u2' })
    expect(await s.churchUsage('c1')).toEqual([])
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_church_usage', { p_church: 'c1' })
  })

  it('get og getVersion gir null ved ingen tilgang eller ikke funnet, men kaster andre feil', async () => {
    let err = new ServiceError('forbidden')
    const { data } = fake({ cloud_project_get: () => { throw err }, cloud_project_version_get: () => { throw err } })
    const s = createCloudProjectsService(data as never)
    expect(await s.get('p1')).toBeNull()
    expect(await s.getVersion('v1')).toBeNull()
    err = new ServiceError('not_found')
    expect(await s.get('p1')).toBeNull()
    err = new ServiceError('timeout')
    await expect(s.get('p1')).rejects.toMatchObject({ code: 'timeout' })
  })

  it('stopper for store skjeletter, store deler og tomt navn før de sendes', async () => {
    const { data, rpc } = fake({})
    const s = createCloudProjectsService(data as never)
    await expect(s.save({ id: null, tool: 'photo-design', name: 'Stor', doc: { mask: 'a'.repeat(CLOUD_DOC_MAX) }, expectedVersion: null })).rejects.toMatchObject({ code: 'project_too_large' })
    // tegn utenfor ASCII teller med flere byte, som i databasen (octet_length)
    await expect(s.save({ id: null, tool: 'photo-design', name: 'Stor del', doc: {}, parts: [{ h: H('b'), d: 'ø'.repeat(CLOUD_PART_MAX / 2 + 1) }], expectedVersion: null })).rejects.toMatchObject({ code: 'project_too_large' })
    await expect(s.save({ id: null, tool: 'photo-design', name: '   ', doc: {}, expectedVersion: null })).rejects.toMatchObject({ code: 'invalid' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('sha256Hex og makePart gir samme hash som databasen (testvektor fra PGlite og rls_cloud_test.sql)', async () => {
    expect(await sha256Hex('hei æøå')).toBe('459c02659f3f4e5bef791e035e37d5a9ca5cb2b0d9557c59e01f62bc4a5ea0d5')
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(await makePart('side-1')).toEqual({ h: await sha256Hex('side-1'), d: 'side-1' })
  })

  it('parts: henter i flere kall (rest og over 2000 hash) og samler manglende', async () => {
    const hashes = Array.from({ length: CLOUD_PARTS_GET_MAX + 3 }, (_, i) => i.toString(16).padStart(64, '0'))
    const calls: string[][] = []
    const { data } = fake({
      cloud_project_parts_get: (a) => {
        const asked = a.p_hashes as string[]
        calls.push(asked)
        // første kall: én del får ikke plass (rest); én hash er ukjent
        if (calls.length === 1) return { parts: Object.fromEntries(asked.slice(1, -1).map((h) => [h, 'd' + h.slice(-4)])), rest: [asked[0]!], missing: [asked.at(-1)!] }
        return { parts: Object.fromEntries(asked.map((h) => [h, 'd' + h.slice(-4)])), rest: [], missing: [] }
      },
    })
    const r = await createCloudProjectsService(data as never).parts('p1', [...hashes, hashes[0]!])
    expect(calls[0]).toHaveLength(CLOUD_PARTS_GET_MAX)
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual([hashes[0], ...hashes.slice(CLOUD_PARTS_GET_MAX)])
    expect(r.missing).toEqual([hashes[CLOUD_PARTS_GET_MAX - 1]])
    expect(Object.keys(r.parts)).toHaveLength(hashes.length - 1)
  })

  it('parts: stopper i stedet for å gå i ring når serveren ikke gir noe', async () => {
    const { data } = fake({ cloud_project_parts_get: () => ({ parts: {}, rest: [H('c')], missing: [] }) })
    await expect(createCloudProjectsService(data as never).parts('p1', [H('c')])).rejects.toMatchObject({ code: 'invalid' })
  })

  it('head: deler opp i kall med høyst 200 id-er', async () => {
    const ids = Array.from({ length: CLOUD_HEAD_MAX + 1 }, (_, i) => 'id' + i)
    const { data, rpc } = fake({ cloud_project_head: (a) => (a.p_ids as string[]).map((id) => ({ id, version: 1, updated_at: 'x', deleted: false })) })
    const r = await createCloudProjectsService(data as never).head(ids)
    expect(r).toHaveLength(ids.length)
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc.mock.calls[1]?.[1]).toMatchObject({ p_ids: ['id200'] })
    expect(await createCloudProjectsService(data as never).head([])).toEqual([])
  })

  it('gjenoppretting er ett kall til databasen (atomisk) med versjonen brukeren har sett', async () => {
    const { data, rpc } = fake({ cloud_project_restore: () => ({ id: 'p1', version: 4, updated_at: 'x', kept_version_id: 'v9' }) })
    expect(await createCloudProjectsService(data as never).restore('p1', 'v1', 3)).toEqual({ id: 'p1', version: 4, updated_at: 'x', kept_version_id: 'v9' })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('cloud_project_restore', { p_id: 'p1', p_vid: 'v1', p_expected_version: 3 })
  })

  it('getVersion gir skjelettet og hash-listen', async () => {
    const v: CloudVersion = { id: 'v1', version: 1, kind: 'manual', keep: true, name: 'Før gjenoppretting', doc_bytes: 5, created_at: 'x', project_id: 'p1', doc: {}, parts: [H('d')] }
    const { data } = fake({ cloud_project_version_get: () => v })
    expect(await createCloudProjectsService(data as never).getVersion('v1')).toEqual(v)
  })

  it('databasens koder (CH050–CH053, CH058, CH059) blir nøytrale koder med norske meldinger', () => {
    expect(['CH050', 'CH051', 'CH052', 'CH053', 'CH058', 'CH059'].map(fromSqlState)).toEqual(['project_conflict', 'project_too_large', 'project_limit', 'version_limit', 'parts_missing', 'keep_limit'])
    // alt brukeren ser, finnes på engelsk
    for (const m of [CLOUD_FAILED, ...Object.values(CLOUD_MESSAGES)]) expect(EN).toHaveProperty([m])
    expect(cloudErrorMessage(new ServiceError('project_conflict'))).toMatch(/endret på en annen enhet/)
    expect(cloudErrorMessage(new ServiceError('project_too_large'))).toMatch(/16 MB/)
    expect(cloudErrorMessage(new ServiceError('project_limit'))).toMatch(/200/)
    expect(cloudErrorMessage(new ServiceError('keep_limit'))).toMatch(/30 beskyttede/)
    expect(cloudErrorMessage(new ServiceError('parts_missing'))).toMatch(/Prøv igjen/)
    expect(cloudErrorMessage(new Error('x'))).toMatch(/Prøv igjen/)
  })

  it('missingParts leser hash-listen fra CH058-meldingen', () => {
    const e = new ServiceError('parts_missing', `Deler mangler: ["${H('a')}", "${H('b')}", "${H('a')}"]`)
    expect(missingParts(e)).toEqual([H('a'), H('b')])
    expect(missingParts(new ServiceError('invalid', H('a')))).toEqual([])
    expect(missingParts(new Error(H('a')))).toEqual([])
  })

  it('kvotene (CH054–CH057) blir nøytrale koder med norske meldinger, og forbruket hentes fra databasen', async () => {
    expect(['CH054', 'CH055', 'CH056', 'CH057'].map(fromSqlState)).toEqual(['cloud_quota_user', 'cloud_quota_church', 'cloud_quota_total', 'cloud_quota_owner'])
    expect(cloudErrorMessage(new ServiceError('cloud_quota_user'))).toMatch(/25 MB.*papirkurven/)
    expect(cloudErrorMessage(new ServiceError('cloud_quota_church'))).toMatch(/60 MB/)
    expect(cloudErrorMessage(new ServiceError('cloud_quota_total'))).toMatch(/full.*\.mlproj/)
    expect(cloudErrorMessage(new ServiceError('cloud_quota_owner'))).toMatch(/Eierens skykvote er full/)
    expect(cloudErrorMessage(new ServiceError('cloud_quota_owner'), { ownerName: 'Eier E' })).toBe('Eierens skykvote (Eier E) er full. Be eieren rydde, eller lagre en kopi.')
    const usage = { user_bytes: 800, user_limit: 26214400, church_bytes: 1000, church_limit: 62914560, db_ok: true, trash_bytes: 0 }
    const { data, rpc } = fake({ cloud_project_usage: () => usage, cloud_project_version_save: () => ({ id: null, version: null, kind: null, created: false, quota: true }) })
    const s = createCloudProjectsService(data as never)
    expect(await s.usage('c1')).toEqual(usage)
    expect(rpc).toHaveBeenCalledWith('cloud_project_usage', { p_church: 'c1' })
    await s.usage()
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_usage', { p_church: null })
    expect(await s.saveVersion('p1', 'auto')).toMatchObject({ created: false, quota: true })
  })
})
