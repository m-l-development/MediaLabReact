// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { UserId } from '../../domain/ids'
import { CAMPAIGN_CLOUD } from '../../features/campaign-studio/cloud-codec'
import { CampaignController } from '../../features/campaign-studio/controller'
import { CampaignFileOps } from '../../features/campaign-studio/file-ops'
import { fileRows, trashRows } from '../../features/campaign-studio/files'
import { CAMPAIGN_SCHEMA, newCampaign, newPage, type Campaign, type Page } from '../../features/campaign-studio/model'
import { createWorkspace, type Workspace } from '../../app/workspace-factory'
import type { DataAdapter } from '../auth/types'
import { createCloudProjectsService, type CloudProjectsService } from '../cloud-projects'
import { fromSqlState, ServiceError } from '../errors'
import type { ProjectChannel } from './project-channel'
import { CloudSync, getText, putText } from './cloud-sync'
import { sha256 } from '../assets/hash'
import type { Conflict } from '../../features/campaign-studio/merge'
import type { ProjectId } from '../../domain/ids'

/** To brukere med hver sin «PC» (IndexedDB) mot de ekte databasefunksjonene i PGlite. */
type User = { id: string; name: string }
let api: { rpc(u: User, fn: string, args?: Record<string, unknown>): Promise<unknown>; db: { query(s: string, v?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } }
let USERS: Record<'anna' | 'bo' | 'admin', User>
let CHURCH: string
const files = new Map<string, Blob>()

beforeAll(async () => {
  const path = '../../../e2e-sky/cloud-db.mjs'
  const m = (await import(/* @vite-ignore */ path)) as { cloudDb(): Promise<typeof api>; USERS: typeof USERS; CHURCH: string }
  USERS = m.USERS
  CHURCH = m.CHURCH
  api = await m.cloudDb()
}, 120000)

beforeEach(async () => {
  await api.db.query('delete from public.cloud_projects')
  files.clear()
})

interface Pc { ws: Workspace; cloud: CloudProjectsService; sync: CloudSync<Campaign, Conflict>; offline: boolean; calls: { fn: string; args: Record<string, unknown> }[] }
async function pc(user: User): Promise<Pc> {
  const { workspace: ws } = await createWorkspace(user.id as UserId, { factory: new IDBFactory(), probe: { probe: async () => ({ meta: { width: 1, height: 1 } as never }) } })
  const self = { ws, offline: false, calls: [] as Pc['calls'] } as Pc
  const data = {
    async rpc(fn: string, args: Record<string, unknown> = {}) {
      if (self.offline) throw new ServiceError('network')
      self.calls.push({ fn, args })
      try {
        return await api.rpc(user, fn, args)
      } catch (e) {
        const x = e as { code?: string; message?: string }
        throw new ServiceError(fromSqlState(x.code), x.message)
      }
    },
  } as unknown as DataAdapter
  self.cloud = createCloudProjectsService(data)
  self.sync = new CloudSync({
    cloud: self.cloud, projects: ws.projects, assets: ws.assets, store: ws.settings, adapter: CAMPAIGN_CLOUD,
    upload: async (b) => {
      const id = crypto.randomUUID()
      files.set(id, b)
      return id
    },
    download: async (id) => files.get(id) ?? null,
  })
  return self
}

const page = (name: string, text = name): Page => {
  const p = newPage({ id: 'd' + name, name, w: 100, h: 100, bg: '#ffffff', layers: [{ id: 'l' + name, type: 'text', text, x: 50, y: 50 } as never], created: 1, updated: 1 }, name)
  return { ...p, id: 'p' + name, groupId: 'g1' }
}
const campaign = (...names: string[]): Campaign => {
  const c = newCampaign('Vårkampanje')
  return { ...c, groups: [{ ...(c.groups[0] as Campaign['groups'][number]), id: 'g1' }], pages: names.map((n) => page(n)) }
}
const text = (c: Campaign, name: string) => (c.pages.find((p) => p.id === 'p' + name)?.stored.doc.layers[0] as { text?: string } | undefined)?.text
const setText = (name: string, t: string) => (c: Campaign): Campaign => ({
  ...c, pages: c.pages.map((p) => (p.id === 'p' + name ? { ...p, stored: { ...p.stored, thumb: 'data:x', doc: { ...p.stored.doc, layers: p.stored.doc.layers.map((l) => ({ ...l, text: t }) as never) } } } : p)),
})
const read = async (d: Pc, id: ProjectId) => d.ws.projects.open(CAMPAIGN_SCHEMA, id)
async function edit(d: Pc, id: ProjectId, fn: (c: Campaign) => Campaign) {
  const env = await read(d, id)
  await d.ws.projects.saveIfRev(CAMPAIGN_SCHEMA, { ...env, doc: fn(env.doc) })
}
async function start(d: Pc, c = campaign('A', 'B')) {
  const env = await d.ws.projects.create(CAMPAIGN_SCHEMA, c.name, c)
  const cid = await d.sync.create(env.id, CHURCH)
  return { id: env.id, cid }
}
async function shared() {
  const a = await pc(USERS.anna)
  const b = await pc(USERS.bo)
  const { id, cid } = await start(a)
  await a.cloud.setMember(cid, { userId: USERS.bo.id }, 'editor')
  const bid = await b.sync.fetch(cid)
  return { a, b, id, cid, bid }
}

describe('deler', () => {
  it('deler stor tekst uten å dele et tegnpar, og setter den sammen igjen', async () => {
    const parts = new Map<string, string>()
    const t = 'x'.repeat(299_999) + '😀'.repeat(200_000)
    const ref = await putText(t, parts, (s) => sha256(new Blob([s])))
    expect(ref.split('+').length).toBeGreaterThan(1)
    for (const p of parts.values()) expect(new TextEncoder().encode(p).length).toBeLessThan(1024 * 1024)
    expect(getText(ref, (h) => parts.get(h))).toBe(t)
  })
})

describe('skysynkronisering mellom to PC-er', () => {
  it('lagrer i skyen og åpner den samme kampanjen på en annen PC', async () => {
    const { a, b, id, bid } = await shared()
    const x = (await read(a, id)).doc
    const y = (await read(b, bid)).doc
    expect(y.pages.map((p) => p.id)).toEqual(x.pages.map((p) => p.id))
    expect(y.pages[0]?.stored.doc).toEqual(x.pages[0]?.stored.doc)
    expect(await b.sync.fetch((await read(b, bid)).cloud?.id as string)).toBe(bid)
    expect((await a.sync.sync(id)).state).toBe('synced')
    expect((await read(a, id)).cloud?.version).toBe(1)
  })

  it('sender bare siden som er endret, og ingenting når bare skissen er endret', async () => {
    const { a, id } = await shared()
    await edit(a, id, setText('A', 'Ny tekst'))
    a.calls.length = 0
    expect((await a.sync.sync(id)).state).toBe('synced')
    const save = a.calls.find((c) => c.fn === 'cloud_project_save')
    expect(save?.args.p_parts).toHaveLength(1)
    await edit(a, id, (c) => ({ ...c, pages: c.pages.map((p) => ({ ...p, stored: { ...p.stored, thumb: 'data:ny' } })) }))
    a.calls.length = 0
    expect((await a.sync.sync(id)).state).toBe('synced')
    expect(a.calls.map((c) => c.fn)).toEqual(['cloud_project_head'])
    expect((await a.sync.state(id)).pending).toBe(false)
  })

  it('slår sammen endringer på ulike sider, nye sider og slettede sider', async () => {
    const { a, b, id, bid } = await shared()
    await edit(a, id, setText('A', 'Fra Anna'))
    await edit(b, bid, (c) => ({ ...setText('B', 'Fra Bo')(c), pages: [...setText('B', 'Fra Bo')(c).pages, page('C')] }))
    expect(await a.sync.sync(id)).toMatchObject({ state: 'synced', changed: false })
    expect(await b.sync.sync(bid)).toMatchObject({ state: 'synced', changed: true, by: 'Test Anna' })
    expect(await a.sync.sync(id)).toMatchObject({ state: 'synced', changed: true, by: 'Test Bo' })
    for (const c of [(await read(a, id)).doc, (await read(b, bid)).doc]) {
      expect(text(c, 'A')).toBe('Fra Anna')
      expect(text(c, 'B')).toBe('Fra Bo')
      expect(c.pages.map((p) => p.id)).toEqual(['pA', 'pB', 'pC'])
    }
    await edit(b, bid, (c) => ({ ...c, pages: c.pages.filter((p) => p.id !== 'pC') }))
    await b.sync.sync(bid)
    await a.sync.sync(id)
    expect((await read(a, id)).doc.pages.length).toBe(2)
    // ingen ping-pong: begge er i ro
    const v = (await read(a, id)).cloud?.version
    await b.sync.sync(bid)
    await a.sync.sync(id)
    expect((await read(b, bid)).cloud?.version).toBe(v)
  })

  it.each(['both', 'mine', 'theirs'] as const)('samme side endret begge steder: venter på valget (%s) og mister ingenting', async (choice) => {
    const { a, b, id, cid, bid } = await shared()
    await edit(a, id, setText('A', 'Fra Anna'))
    await edit(b, bid, setText('A', 'Fra Bo'))
    await a.sync.sync(id)
    const before = await read(b, bid)
    const r = await b.sync.sync(bid)
    expect(r).toMatchObject({ state: 'conflict', by: 'Test Anna' })
    expect(r.conflicts?.length).toBe(1)
    expect(await read(b, bid)).toEqual(before)
    expect((await b.sync.sync(bid, { choice })).state).toBe('synced')
    await a.sync.sync(id)
    const doc = (await read(a, id)).doc
    const all = doc.pages.map((p) => (p.stored.doc.layers[0] as { text?: string }).text)
    if (choice === 'both') expect(all).toEqual(expect.arrayContaining(['Fra Anna', 'Fra Bo']))
    else expect(text(doc, 'A')).toBe(choice === 'mine' ? 'Fra Bo' : 'Fra Anna')
    expect((await read(b, bid)).doc.versions.length + (await b.cloud.versions(cid)).length).toBeGreaterThan(0)
  })

  it('frakoblet: endringene venter lokalt og sendes når nettet er tilbake', async () => {
    const { a, id } = await shared()
    a.offline = true
    await edit(a, id, setText('A', 'Uten nett'))
    expect((await a.sync.sync(id)).state).toBe('offline')
    expect((await a.sync.state(id)).pending).toBe(true)
    a.offline = false
    expect((await a.sync.sync(id)).state).toBe('synced')
    expect((await a.sync.state(id)).pending).toBe(false)
  })

  it('manglende grunnlag fjerner aldri noe', async () => {
    const { a, b, id, cid, bid } = await shared()
    await edit(a, id, (c) => ({ ...c, pages: [...c.pages, page('D')] }))
    await a.sync.sync(id)
    await b.ws.settings.set(`cloudbase:${cid}`, null)
    await edit(b, bid, (c) => ({ ...c, pages: [...c.pages, page('E')] }))
    expect((await b.sync.sync(bid)).state).toBe('synced')
    expect((await read(b, bid)).doc.pages.map((p) => p.id).sort()).toEqual(['pA', 'pB', 'pD', 'pE'])
  })

  it('redigering tatt bort: endringene her legges i en egen kopi, og skyens innhold hentes', async () => {
    const { a, b, cid, bid } = await shared()
    await a.cloud.setMember(cid, { userId: USERS.bo.id }, 'viewer')
    await edit(b, bid, setText('A', 'Bare hos Bo'))
    expect(await b.sync.sync(bid)).toMatchObject({ state: 'synced', copied: true, changed: true })
    expect(text((await read(b, bid)).doc, 'A')).toBe('A')
    expect((await read(b, bid)).cloud?.role).toBe('viewer')
    const rows = await b.ws.projects.list('campaign-studio')
    const copy = rows.find((r) => r.id !== bid)
    expect(text((await read(b, copy?.id as ProjectId)).doc, 'A')).toBe('Bare hos Bo')
    expect(copy?.cloud).toBeUndefined()
    // ingen flere kopier ved neste synkronisering
    expect(await b.sync.sync(bid)).toMatchObject({ state: 'synced', copied: false })
    expect((await b.ws.projects.list('campaign-studio')).length).toBe(2)
    // rettigheten gis tilbake
    await a.cloud.setMember(cid, { userId: USERS.bo.id }, 'editor')
    expect((await b.sync.sync(bid)).state).toBe('synced')
    await edit(b, bid, setText('B', 'Igjen'))
    await b.sync.sync(bid)
    expect(text((await read(b, bid)).doc, 'B')).toBe('Igjen')
  })

  it('mistet tilgang og papirkurv meldes, og den lokale kopien blir stående', async () => {
    const { a, b, cid, bid } = await shared()
    await a.cloud.setMember(cid, { userId: USERS.bo.id }, null)
    expect((await b.sync.sync(bid)).state).toBe('lost')
    expect((await read(b, bid)).doc.pages.length).toBe(2)
    await a.cloud.setMember(cid, { userId: USERS.bo.id }, 'viewer')
    await a.cloud.remove(cid)
    expect(await b.sync.sync(bid)).toMatchObject({ state: 'deleted', by: 'Test Anna' })
    await b.sync.unlink(bid)
    expect((await read(b, bid)).cloud).toBeUndefined()
    await a.cloud.undelete(cid)
    expect((await a.cloud.list('campaign-studio')).length).toBe(1)
  })

  it('lokal lagring midt i en henting: de andres endringer blir ikke satt tilbake', async () => {
    const { a, b, id, bid } = await shared()
    await edit(a, id, (c) => ({ ...c, name: 'Nytt navn', event: { ...c.event, title: 'Ny tittel' }, pages: c.pages.filter((p) => p.id !== 'pB') }))
    await a.sync.sync(id)
    const get = b.cloud.parts
    let once = true
    b.cloud.parts = async (...x) => {
      if (once) {
        once = false
        await edit(b, bid, (c) => ({ ...c, pages: [...c.pages, page('N')] }))
      }
      return get(...x)
    }
    expect((await b.sync.sync(bid)).state).toBe('synced')
    await a.sync.sync(id)
    for (const d of [(await read(a, id)).doc, (await read(b, bid)).doc]) {
      expect(d.name).toBe('Nytt navn')
      expect(d.event.title).toBe('Ny tittel')
      expect(d.pages.map((p) => p.id)).toEqual(['pA', 'pN'])
    }
  })

  it('ingen laster opp noe når ingen har endret noe', async () => {
    const { a, b, id, cid, bid } = await shared()
    await edit(a, id, setText('A', 'x'))
    await a.sync.sync(id)
    for (let i = 0; i < 4; i++) {
      await b.sync.sync(bid)
      await a.sync.sync(id)
    }
    expect((await a.cloud.head([cid]))[0]?.version).toBe(2)
  })

  it('uten grunnlag gir ulike navn et valg, ikke en stille tilbakestilling', async () => {
    const { a, b, id, cid, bid } = await shared()
    await edit(a, id, (c) => ({ ...c, name: 'Annas navn' }))
    await a.sync.sync(id)
    await b.ws.settings.set(`cloudbase:${cid}`, null)
    await edit(b, bid, setText('B', 'y'))
    const r = await b.sync.sync(bid)
    expect(r.state).toBe('conflict')
    expect(r.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'field', key: 'name' })]))
  })

  it('svaret på en opplasting går tapt: ingen konflikt med seg selv', async () => {
    const { a, id } = await shared()
    await edit(a, id, setText('A', 'én'))
    const save = a.cloud.save
    a.cloud.save = (async (x: Parameters<typeof save>[0]) => {
      await save(x)
      throw new ServiceError('timeout')
    }) as typeof save
    expect((await a.sync.sync(id)).state).toBe('offline')
    a.cloud.save = save
    await edit(a, id, setText('A', 'to'))
    expect(await a.sync.sync(id)).toMatchObject({ state: 'synced' })
    expect((await read(a, id)).doc.pages.length).toBe(2)
    expect((await read(a, id)).cloud?.version).toBe(3)
  })

  it('databasen har for mye å gjøre: endringene venter her, og lastes opp ved neste forsøk', async () => {
    const { a, b, id, bid } = await shared()
    await edit(a, id, setText('A', 'travel'))
    const save = a.cloud.save
    a.cloud.save = (async () => { throw new ServiceError(fromSqlState('53300')) }) as typeof save
    expect((await a.sync.sync(id)).state).toBe('busy')
    expect(await a.sync.pending()).toContain(id)
    a.cloud.save = save
    expect((await a.sync.sync(id)).state).toBe('synced')
    expect(await b.sync.sync(bid)).toMatchObject({ state: 'synced', changed: true })
  })

  it('én kopi, også når lagringen må prøves flere ganger', async () => {
    const { a, b, cid, bid } = await shared()
    await a.cloud.setMember(cid, { userId: USERS.bo.id }, 'viewer')
    await edit(b, bid, setText('A', 'én'))
    const create = b.ws.projects.create
    b.ws.projects.create = (async (...x: Parameters<typeof create>) => {
      const r = await create(...x)
      await edit(b, bid, setText('A', 'to'))
      return r
    }) as typeof create
    expect(await b.sync.sync(bid)).toMatchObject({ state: 'synced', copied: true })
    const rows = (await b.ws.projects.list('campaign-studio')).filter((r) => r.id !== bid)
    expect(rows).toHaveLength(1)
    expect(text((await read(b, rows[0]?.id as ProjectId)).doc, 'A')).toBe('to')
  })

  it('får redigere igjen uten at noen har endret innholdet', async () => {
    const { a, b, cid, bid } = await shared()
    await a.cloud.setMember(cid, { userId: USERS.bo.id }, 'viewer')
    await edit(b, bid, setText('A', 'x'))
    await b.sync.sync(bid)
    expect((await read(b, bid)).cloud?.role).toBe('viewer')
    await a.cloud.setMember(cid, { userId: USERS.bo.id }, 'editor')
    await b.sync.sync(bid)
    expect((await read(b, bid)).cloud?.role).toBe('editor')
  })

  it('sletting på enheten er trygg bare når alt er i skyen', async () => {
    const { a, id, cid } = await shared()
    expect(await a.sync.safeToDrop(id)).toBe(true)
    await edit(a, id, setText('A', 'x'))
    a.offline = true
    expect(await a.sync.safeToDrop(id)).toBe(false)
    a.offline = false
    expect(await a.sync.safeToDrop(id)).toBe(true)
    await a.cloud.remove(cid)
    expect(await a.sync.safeToDrop(id)).toBe(false)
  })

  it('en fane som lagrer med gammel kopi i minnet, endrer ikke skykoblingen', async () => {
    const { a, b, id, bid } = await shared()
    const old = await read(b, bid)
    await edit(a, id, setText('A', 'x'))
    await a.sync.sync(id)
    await b.sync.sync(bid)
    const now = await read(b, bid)
    expect(now.cloud?.version).toBe(2)
    await b.ws.projects.saveIfRev(CAMPAIGN_SCHEMA, { ...old, doc: now.doc }, { expectedRev: now.rev ?? 0 })
    expect((await read(b, bid)).cloud?.version).toBe(2)
  })

  it('en kampanje fra en nyere app røres ikke', async () => {
    const { a, b, id, cid, bid } = await shared()
    await edit(a, id, setText('A', 'x'))
    await a.sync.sync(id)
    await api.db.query(`update public.cloud_projects set doc = jsonb_set(doc, '{schemaVersion}', '99') where id = $1`, [cid])
    await edit(b, bid, setText('B', 'y'))
    expect((await b.sync.sync(bid)).state).toBe('newer')
    expect(text((await read(b, bid)).doc, 'B')).toBe('y')
  })

  it('skjulte tegn i tekst (NUL og halve tegnpar) overlever', async () => {
    const a = await pc(USERS.anna)
    const { cid } = await start(a, setText('A', 'a\u0000b\ud800c')(campaign('A')))
    const a2 = await pc(USERS.anna)
    expect(text((await read(a2, await a2.sync.fetch(cid))).doc, 'A')).toBe('a\u0000b\ud800c')
  })
})

describe('bilder', () => {
  const png = () => new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], { type: 'image/png' })
  async function withImage(a: Pc) {
    const asset = await a.ws.assets.register(png(), { name: 'Bilde.png' })
    const c = campaign('A')
    const p = c.pages[0] as Page
    p.stored.doc.layers.push({ id: 'im', type: 'image', src: `m:${asset.id}`, x: 0, y: 0, w: 10, h: 10 } as never)
    const s = await start(a, c)
    await a.cloud.setMember(s.cid, { userId: USERS.bo.id }, 'editor')
    return { ...s, ref: `m:${asset.id}` }
  }
  it('viser hva som mangler, og henter det fra Fellesmappe når eieren har lagt det der', async () => {
    const a = await pc(USERS.anna)
    const b = await pc(USERS.bo)
    const { id, cid, ref } = await withImage(a)
    const bid = await b.sync.fetch(cid)
    expect((await b.sync.media(bid)).missing).toMatchObject([{ ref, entry: { name: 'Bilde.png' } }])
    expect(await b.sync.fetchMedia(bid)).toBe(0)
    expect((await a.sync.media(id)).localOnly).toEqual([ref])
    expect(await a.sync.publishMedia(id)).toBe(1)
    expect(await a.sync.sync(id)).toMatchObject({ state: 'synced' })
    expect((await a.sync.media(id)).localOnly).toEqual([])
    await b.sync.sync(bid)
    expect(await b.sync.fetchMedia(bid)).toBe(1)
    expect((await b.sync.media(bid)).missing).toEqual([])
    // samme bilde-ID på begge: ingen endring i dokumentet
    expect((await b.sync.state(bid)).pending).toBe(false)
  })
  it('kobler en fil brukeren velger selv (bare nøyaktig samme fil)', async () => {
    const a = await pc(USERS.anna)
    const b = await pc(USERS.bo)
    const { cid } = await withImage(a)
    const bid = await b.sync.fetch(cid)
    expect(await b.sync.relink(bid, [new File([new Blob(['annet'])], 'x.png', { type: 'image/png' })])).toBe(0)
    expect(await b.sync.relink(bid, [new File([png()], 'nytt navn.png', { type: 'image/png' })])).toBe(1)
    expect((await b.sync.media(bid)).missing).toEqual([])
  })
})

describe('versjonene som bare ligger på enheten', () => {
  const none = (): ProjectChannel => ({ live: false, post: () => undefined, subscribe: () => () => undefined, close: () => undefined })
  /** En skykampanje med en lokal versjon, og handlingene i filoversikten. */
  async function versioned(d: Pc, id: ProjectId) {
    const c = new CampaignController(d.ws.projects, { channel: none() })
    await c.open(id)
    c.saveVersion('Første')
    await c.close()
    await d.sync.sync(id)
    const ops = new CampaignFileOps(c, { s: { on: true }, sync: d.sync, svc: d.cloud } as never)
    const row = async () => { await c.refresh(); return fileRows(c.s.list, await d.cloud.list('campaign-studio')) }
    const trash = async () => trashRows(await d.cloud.list('campaign-studio', { trash: true }), await d.ws.projects.listTrash('campaign-studio'))
    return { c, ops, row, trash }
  }
  const names = async (d: Pc, id: ProjectId) => (await read(d, id)).doc.versions.filter((v) => v.kind === 'manual').map((v) => v.name)

  it('«Slett»: én rad i papirkurven, og «Hent tilbake» gir både skyen og versjonene', async () => {
    const a = await pc(USERS.anna)
    const { id, cid } = await start(a)
    const { ops, row, trash } = await versioned(a, id)
    expect(await ops.remove(await row())).toMatchObject({ ok: 1, kept: [] })
    expect(await row()).toEqual([])
    const t = await trash()
    expect(t.map((r) => [r.key, !!r.here, r.cloud?.id])).toEqual([[id, true, cid]])
    expect(await ops.restore(t)).toMatchObject({ ok: 1, kept: [] })
    expect(await trash()).toEqual([])
    expect((await row()).map((r) => [r.local?.id, r.cloud?.id])).toEqual([[id, cid]])
    expect(await names(a, id)).toEqual(['Første'])
    // fortsatt koblet til skyen, uten konflikt
    await edit(a, id, setText('A', 'Etterpå'))
    expect((await a.sync.sync(id)).state).toBe('synced')
    // «Slett for godt» tar begge
    await ops.remove(await row())
    await ops.purge(await trash(), async (p) => { await a.ws.projects.purge(p.id); await ops.cleanup(p) })
    expect([await trash(), await row()]).toEqual([[], []])
    expect(await a.ws.settings.get(`cloudbase:${cid}`) ?? null).toBeNull()
  })

  it('«Fjern fra denne enheten»: åpnes kampanjen igjen, følger versjonene med og innholdet er det nyeste', async () => {
    const { a, b, id, cid, bid } = await shared()
    const { ops, row, trash } = await versioned(b, bid)
    expect(await ops.dropLocal(await row())).toMatchObject({ ok: 1, kept: [] })
    expect((await row()).map((r) => [r.local, r.cloud?.id])).toEqual([[null, cid]])
    expect((await trash()).map((r) => [!!r.here, r.cloud])).toEqual([[true, null]])
    await edit(a, id, setText('A', 'Nyere'))
    await a.sync.sync(id)
    expect(await b.sync.fetch(cid)).toBe(bid)
    expect(await names(b, bid)).toEqual(['Første'])
    expect(text((await read(b, bid)).doc, 'A')).toBe('Nyere')
    expect(await trash()).toEqual([])
    expect((await row()).length).toBe(1)
  })

  it('uten versjoner fjernes kopien helt, for da har skyen alt', async () => {
    const a = await pc(USERS.anna)
    const { id, cid } = await start(a)
    const c = new CampaignController(a.ws.projects, { channel: none() })
    await c.refresh()
    const ops = new CampaignFileOps(c, { s: { on: true }, sync: a.sync, svc: a.cloud } as never)
    expect(await ops.dropLocal(fileRows(c.s.list, await a.cloud.list('campaign-studio')))).toMatchObject({ ok: 1 })
    expect(await a.ws.projects.listTrash('campaign-studio')).toEqual([])
    expect(await a.ws.settings.get(`cloudbase:${cid}`) ?? null).toBeNull()
    expect(await a.sync.fetch(cid)).not.toBe(id)
  })
})
