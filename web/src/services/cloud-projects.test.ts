import { describe, expect, it, vi } from 'vitest'
import { CLOUD_DOC_MAX, cloudErrorMessage, createCloudProjectsService, type CloudProject, type CloudVersion, type CloudVersionMeta } from './cloud-projects'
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
  id: 'p1', church_id: 'c1', owner: 'u1', owner_name: 'Eier', mine: true, tool: 'photo-design', name: 'Plakat', folder: 'Påske',
  shared: false, doc_bytes: 10, version: 3, created_at: '2026-12-02T10:00:00Z', updated_at: '2026-12-02T10:00:00Z', doc: { pages: [1, 2, 3] }, ...over,
})
const vmeta = (over: Partial<CloudVersionMeta> = {}): CloudVersionMeta => ({ id: 'v1', version: 1, kind: 'manual', name: 'Før påske', doc_bytes: 5, created_by_name: 'Eier', created_at: '2026-12-01T10:00:00Z', ...over })

describe('Skyprosjekter (cloud_projects)', () => {
  it('uten backend: ikke tilgjengelig, og kall gir «unavailable»', async () => {
    const s = createCloudProjectsService(null)
    expect(s.available()).toBe(false)
    await expect(s.list()).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('bruker databasefunksjonene med riktige argumenter', async () => {
    const { data, rpc } = fake({
      cloud_project_list: () => null,
      cloud_project_save: () => ({ id: 'p1', version: 1, updated_at: 'x' }),
      cloud_project_share: () => proj({ shared: true }),
      cloud_project_delete: () => null,
      cloud_project_versions: () => [vmeta()],
      cloud_project_version_save: () => ({ id: 'v2', version: 3, kind: 'auto', created: false }),
    })
    const s = createCloudProjectsService(data as never)
    expect(s.available()).toBe(true)
    expect(await s.list('photo-design')).toEqual([])
    expect(rpc).toHaveBeenCalledWith('cloud_project_list', { p_tool: 'photo-design' })
    await s.list()
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_list', { p_tool: null })
    await s.save({ id: null, tool: 'campaign-studio', name: '  Basar  ', folder: '  ', doc: { a: 1 }, expectedVersion: null, churchId: 'c1' })
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_save', { p_id: null, p_tool: 'campaign-studio', p_name: 'Basar', p_folder: null, p_doc: { a: 1 }, p_expected_version: null, p_church: 'c1' })
    await s.save({ id: 'p1', tool: 'photo-design', name: 'Plakat', folder: 'Påske', doc: {}, expectedVersion: 4 })
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_save', { p_id: 'p1', p_tool: 'photo-design', p_name: 'Plakat', p_folder: 'Påske', p_doc: {}, p_expected_version: 4, p_church: null })
    expect((await s.share('p1', true)).shared).toBe(true)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_share', { p_id: 'p1', p_shared: true })
    await s.remove('p1')
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_delete', { p_id: 'p1' })
    expect(await s.versions('p1')).toHaveLength(1)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_versions', { p_id: 'p1' })
    expect((await s.saveVersion('p1', 'auto')).created).toBe(false)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_version_save', { p_id: 'p1', p_kind: 'auto', p_name: null })
  })

  it('get og getVersion gir null ved ingen tilgang eller ikke funnet, men kaster andre feil', async () => {
    let err = new ServiceError('forbidden')
    const { data } = fake({ cloud_project_get: () => { throw err }, cloud_project_version_get: () => { throw err } })
    const s = createCloudProjectsService(data as never)
    expect(await s.get('p1')).toBeNull()
    expect(await s.getVersion('v1')).toBeNull()
    err = new ServiceError('timeout')
    await expect(s.get('p1')).rejects.toMatchObject({ code: 'timeout' })
  })

  it('stopper for store prosjekter og tomt navn før de sendes', async () => {
    const { data, rpc } = fake({})
    const s = createCloudProjectsService(data as never)
    await expect(s.save({ id: null, tool: 'photo-design', name: 'Stor', doc: { mask: 'a'.repeat(CLOUD_DOC_MAX) }, expectedVersion: null })).rejects.toMatchObject({ code: 'project_too_large' })
    await expect(s.save({ id: null, tool: 'photo-design', name: '   ', doc: {}, expectedVersion: null })).rejects.toMatchObject({ code: 'invalid' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('databasens koder (CH050–CH053) blir nøytrale koder med norske meldinger', () => {
    expect(['CH050', 'CH051', 'CH052', 'CH053'].map(fromSqlState)).toEqual(['project_conflict', 'project_too_large', 'project_limit', 'version_limit'])
    expect(cloudErrorMessage(new ServiceError('project_conflict'))).toMatch(/endret på en annen enhet/)
    expect(cloudErrorMessage(new ServiceError('project_too_large'))).toMatch(/2 MB/)
    expect(cloudErrorMessage(new ServiceError('project_limit'))).toMatch(/200/)
    expect(cloudErrorMessage(new Error('x'))).toMatch(/Prøv igjen/)
  })

  it('gjenoppretting tar vare på nåværende innhold og lagrer versjonen som ny versjon', async () => {
    const old: CloudVersion = { ...vmeta(), project_id: 'p1', doc: { pages: [1] } }
    const { data, rpc } = fake({
      cloud_project_get: () => proj(),
      cloud_project_version_get: () => old,
      cloud_project_versions: () => [vmeta()],
      cloud_project_version_save: () => ({ id: 'v9', version: 3, kind: 'manual', created: true }),
      cloud_project_save: () => ({ id: 'p1', version: 4, updated_at: 'x' }),
    })
    const s = createCloudProjectsService(data as never)
    expect(await s.restore('p1', 'v1')).toEqual({ id: 'p1', version: 4, updated_at: 'x' })
    expect(rpc).toHaveBeenCalledWith('cloud_project_version_save', { p_id: 'p1', p_kind: 'manual', p_name: 'Før gjenoppretting' })
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_save', expect.objectContaining({ p_id: 'p1', p_doc: { pages: [1] }, p_expected_version: 3, p_name: 'Plakat', p_folder: 'Påske', p_church: null }))
  })

  it('gjenoppretting: ingen ny versjon når nåværende allerede er lagret; 50-grensen gir automatisk versjon', async () => {
    const old: CloudVersion = { ...vmeta(), project_id: 'p1', doc: {} }
    let versions = [vmeta({ version: 3 })]
    const save = vi.fn((a: Record<string, unknown>) => {
      if (a.p_kind === 'manual') throw new ServiceError('version_limit')
      return { id: 'v8', version: 3, kind: 'auto', created: true }
    })
    const { data, rpc } = fake({
      cloud_project_get: () => proj(), cloud_project_version_get: () => old, cloud_project_versions: () => versions,
      cloud_project_version_save: save, cloud_project_save: () => ({ id: 'p1', version: 4, updated_at: 'x' }),
    })
    const s = createCloudProjectsService(data as never)
    await s.restore('p1', 'v1')
    expect(save).not.toHaveBeenCalled()
    versions = [vmeta({ version: 1 })]
    await s.restore('p1', 'v1')
    expect(save).toHaveBeenCalledTimes(2)
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_save', expect.anything())
  })

  it('gjenoppretting av en versjon fra et annet prosjekt avvises', async () => {
    const { data } = fake({ cloud_project_get: () => proj(), cloud_project_version_get: () => ({ ...vmeta(), project_id: 'p2', doc: {} }) })
    await expect(createCloudProjectsService(data as never).restore('p1', 'v1')).rejects.toMatchObject({ code: 'not_found' })
  })
  it('kvotene (CH054–CH056) blir nøytrale koder med norske meldinger, og forbruket hentes fra databasen', async () => {
    expect(['CH054', 'CH055', 'CH056'].map(fromSqlState)).toEqual(['cloud_quota_user', 'cloud_quota_church', 'cloud_quota_total'])
    expect(cloudErrorMessage(new ServiceError('cloud_quota_user'))).toMatch(/25 MB/)
    expect(cloudErrorMessage(new ServiceError('cloud_quota_church'))).toMatch(/100 MB/)
    expect(cloudErrorMessage(new ServiceError('cloud_quota_total'))).toMatch(/full/)
    const usage = { user_bytes: 800, user_limit: 26214400, church_bytes: 1000, church_limit: 104857600 }
    const { data, rpc } = fake({ cloud_project_usage: () => usage, cloud_project_version_save: () => ({ id: null, version: null, kind: null, created: false, quota: true }) })
    const s = createCloudProjectsService(data as never)
    expect(await s.usage('c1')).toEqual(usage)
    expect(rpc).toHaveBeenCalledWith('cloud_project_usage', { p_church: 'c1' })
    await s.usage()
    expect(rpc).toHaveBeenLastCalledWith('cloud_project_usage', { p_church: null })
    expect(await s.saveVersion('p1', 'auto')).toMatchObject({ created: false, quota: true })
  })
})
