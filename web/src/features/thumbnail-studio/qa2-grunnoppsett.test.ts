import { describe, expect, it } from 'vitest'
import { ServiceError } from '../../services/errors'
import { SharedSetup, type ChurchSettingsService, type SettingsRow } from '../../services/shared-setup'
import { ThumbController, type Deps } from './controller'
import type { Category } from './engine/backup'
import { clone, emptyDoc, L, type Doc } from './engine/model'

/**
 * QA-TILLEGG del 1, runde 2 (uavhengig, ikke committet). Ekte SharedSetup mot en falsk church_settings-tjeneste i minnet
 * (versjoner, konflikter, forsinkelse), ekte controller. «Omlasting» = den gamle instansen dør midt i alt (forespørsler
 * som ikke er fullført når siden lastes på nytt, når aldri serveren) og en ny instans starter med samme lokale lagring.
 */

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const never = () => new Promise<never>(() => undefined)

type Srv = { row: SettingsRow | null; getDelay: number; saveDelay: number; fail: boolean; writes: number }
function server(): Srv {
  return { row: null, getDelay: 0, saveDelay: 0, fail: false, writes: 0 }
}
/** En «side» sin tilkobling til tjenesten; `dead` = siden er lastet på nytt / lukket. */
function conn(s: Srv) {
  const life = { dead: false }
  const svc: ChurchSettingsService = {
    available: () => true,
    async get() {
      await wait(s.getDelay)
      if (life.dead) return never()
      return s.row ? structuredClone(s.row) : null
    },
    async save(_c, _sc, value, version) {
      await wait(s.saveDelay)
      if (life.dead) return never()
      if (s.fail) throw new ServiceError('network')
      if ((s.row?.version ?? 0) !== version) throw new ServiceError('settings_conflict')
      s.row = { data: structuredClone(value), version: version + 1, updated_at: new Date().toISOString() }
      s.writes++
      return { version: version + 1 }
    },
  }
  return { svc, life }
}

const me = { id: 'u1', churches: [{ id: 'ch1', name: 'Testmenighet' }], roles: [] } as never

function baseDoc(x: number): Doc {
  const d = emptyDoc()
  d.layers = [L('text', { id: 't1', text: 'TEST' }), L('image', { id: 'logo', src: 'ch:00000000-0000-4000-8000-00000000000a', x, y: 10, w: 300, h: 200, fit: 'contain' })] as Doc['layers']
  return d
}
const cat = (d: Doc): Category => ({ id: 'sunday', name: 'Søndagsmøte', desc: '', base: 'sunday', baseDoc: d })
const logoX = (cats: Category[] | null | undefined) => (cats?.find((c) => c.id === 'sunday')?.baseDoc?.layers.find((l) => l.id === 'logo') as { x?: number } | undefined)?.x

/** Lokal lagring som overlever «omlasting» (settings + localStorage). */
function device(initial: Category[]) {
  return { cats: clone(initial) as Category[] | null, store: new Map<string, string>(), failSave: false }
}

function page(dev: ReturnType<typeof device>, srv: Srv, opts: { shareImage?: (s: string) => Promise<string> } = {}) {
  const { svc, life } = conn(srv)
  const flashes: string[] = []
  // eslint-disable-next-line prefer-const
  let c: ThumbController
  const shared = new SharedSetup<{ cats: unknown[] }>(svc, me, 'thumbstudio:cats', {
    onRemote: (d, info) => c.applyShared(d, false, info.merged),
    onStatus: (st) => {
      if (st.state !== 'saving' && st.state !== 'saved') flashes.push('STATUS:' + st.state)
    },
  })
  const deps = {
    storage: { get: (k: string) => dev.store.get(k) ?? null, set: (k: string, v: string) => void dev.store.set(k, v) },
    images: { load: async () => undefined, loadAll: async () => undefined, get: () => null, onLoad: () => () => undefined },
    renderer: { snapshot: async () => 'data:image/jpeg;base64,x', snapshotUrl: async () => 'blob:x' },
    repo: {
      loadCats: async () => (dev.cats ? clone(dev.cats) : null),
      listTpls: async () => [],
      saveTpls: async (l: unknown) => l,
      saveCats: async (cs: Category[]) => {
        if (dev.failSave) throw new Error('disk')
        if (life.dead) return never()
        dev.cats = clone(cs)
      },
    },
    shareImage: opts.shareImage ?? (async () => 'ch:00000000-0000-4000-8000-000000000009'),
    confirm: () => true, prompt: () => null, t: (p: string) => p, onLocation: () => undefined,
    shared,
  } as unknown as Deps
  c = new ThumbController(deps)
  const origFlash = (c as unknown as { flash: (p: string, v?: unknown) => void }).flash.bind(c)
  ;(c as unknown as { flash: (p: string, v?: unknown) => void }).flash = (p, v) => {
    flashes.push(p)
    origFlash(p, v)
  }
  return { c, life, flashes, shared }
}

async function start(p: ReturnType<typeof page>, waitShared = true) {
  await p.c.init({ cat: 'sunday' })
  await expect.poll(() => p.c.s.ready).toBe(true)
  if (waitShared) await expect.poll(() => p.c.s.sharedReady, { timeout: 4000 }).toBe(true)
}

async function saveX(p: ReturnType<typeof page>, x: number) {
  p.c.editBase('main')
  const d = clone(p.c.s.doc as Doc)
  const logo = d.layers.find((l) => l.id === 'logo')
  if (logo) Object.assign(logo, { x })
  ;(p.c as unknown as { set: (o: object) => void }).set({ doc: d, dirty: true })
  await p.c.saveBase()
}

function reload(p: ReturnType<typeof page>) {
  // siden lastes på nytt: ingen dispose (React rydder ikke opp ved unload), alt som er underveis dør
  p.life.dead = true
}

const srvX = (s: Srv) => logoX((s.row?.data as { cats?: Category[] } | undefined)?.cats)
void srvX // QA-filen er kopiert inn uendret (bortsett fra denne linjen); hjelperen brukes ikke her


type Cats = Category[] | null | undefined
const srvCats = (s: Srv) => (s.row?.data as { cats?: Category[] } | undefined)?.cats
/** Alle versjoner av logoens x i en kategori: hovedoppsettet først, så ekstra grunnoppsett (navn). */
function versions(cats: Cats, id = 'sunday') {
  const c = cats?.find((q) => q.id === id)
  if (!c) return null
  const x = (d: Doc | null | undefined) => (d?.layers.find((l) => l.id === 'logo') as { x?: number } | undefined)?.x ?? null
  return { main: x(c.baseDoc), extra: (c.layouts ?? []).map((l) => `${l.name}=${x(l.doc)}`) }
}
const otherUserSaves = (s: Srv, mut: (cats: Category[]) => Category[], at = new Date()) => {
  const cats = mut(structuredClone(srvCats(s) ?? []))
  s.row = { data: { cats }, version: (s.row?.version ?? 0) + 1, updated_at: at.toISOString() }
}
const dump = (label: string, o: unknown) => console.log(label, JSON.stringify(o))

describe('QA runde 2: grunnoppsett etter e70fbd6/213a270', () => {
  it('N1 (Q2T-02): lagret før henting, omlasting før hentingen er ferdig → 300 i visning, lokal lagring og menighet', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    srv.getDelay = 500
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a, false)
    await saveX(a, 300)
    expect(a.flashes).toContain('Grunnoppsettet er lagret. Nye maler starter herfra.')
    const mark = dev.store.get('thumbstudio.catsUnsynced')
    reload(a)
    srv.getDelay = 0
    const b = page(dev, srv)
    await start(b)
    await wait(1600)
    dump('N1', { mark, ui: versions(b.c.s.cats), lokal: versions(dev.cats), server: versions(srvCats(srv)), merke: dev.store.get('thumbstudio.catsUnsynced'), meld: b.flashes })
    expect(versions(b.c.s.cats)?.main).toBe(300)
    expect(versions(dev.cats)?.main).toBe(300)
    expect(versions(srvCats(srv))?.main).toBe(300)
    expect(dev.store.get('thumbstudio.catsUnsynced') || '').toBe('')
  })

  it('N2 (Q2T-01): tre lagringer, nr. 2 og 3 mens synk pågår (treg server), omlasting → siste (333) overalt, ingen feilmelding', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    srv.saveDelay = 700
    await saveX(a, 111)
    await wait(1000)
    await saveX(a, 222)
    await wait(300)
    await saveX(a, 333)
    await wait(500)
    reload(a)
    srv.saveDelay = 0
    const b = page(dev, srv)
    await start(b)
    await wait(1600)
    dump('N2', { ui: versions(b.c.s.cats), lokal: versions(dev.cats), server: versions(srvCats(srv)), v: srv.row?.version, meld: b.flashes })
    expect(versions(b.c.s.cats)).toEqual({ main: 333, extra: [] })
    expect(versions(srvCats(srv))).toEqual({ main: 333, extra: [] })
    expect(b.flashes.filter((f) => /andre i menigheten/.test(f))).toEqual([])
  })

  it('N3: lokal usynket endring i sunday, en annen endret youth i mellomtiden → begge står, ingen ekstra kopier', async () => {
    const youth = (x: number): Category => ({ id: 'youth', name: 'Ungdomsmøte', desc: '', base: 'youth', baseDoc: baseDoc(x) })
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100)), youth(500)] }, version: 1 }
    const dev = device([cat(baseDoc(100)), youth(500)])
    const a = page(dev, srv)
    await start(a)
    await saveX(a, 200)
    reload(a)
    otherUserSaves(srv, (cs) => cs.map((c) => (c.id === 'youth' ? youth(555) : c)))
    const b = page(dev, srv)
    await start(b)
    await wait(1600)
    dump('N3', { sunday: versions(srvCats(srv)), youth: versions(srvCats(srv), 'youth'), ui: versions(b.c.s.cats), meld: b.flashes })
    expect(versions(srvCats(srv))).toEqual({ main: 200, extra: [] })
    expect(versions(srvCats(srv), 'youth')).toEqual({ main: 555, extra: [] })
  })

  it('N4: begge endret samme grunnoppsett; den andre lagret SENERE → den andres er hoved, min som eget grunnoppsett, melding', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1, updated_at: new Date(Date.now() - 60_000).toISOString() }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    await saveX(a, 200)
    reload(a)
    otherUserSaves(srv, (cs) => cs.map((c) => (c.id === 'sunday' ? cat(baseDoc(900)) : c)), new Date(Date.now() + 5000))
    const b = page(dev, srv)
    await start(b)
    await wait(1600)
    dump('N4', { server: versions(srvCats(srv)), lokal: versions(dev.cats), ui: versions(b.c.s.cats), meld: b.flashes })
    expect(versions(srvCats(srv))?.main).toBe(900)
    expect(versions(srvCats(srv))?.extra.some((e) => /din versjon\)=200$/.test(e))).toBe(true)
    expect(b.flashes.some((f) => /slått sammen/.test(f))).toBe(true)
  })

  it('N5: begge endret samme grunnoppsett; MIN lagring er nyest → min er hoved, den andres som eget grunnoppsett', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    otherUserSaves(srv, (cs) => cs.map((c) => (c.id === 'sunday' ? cat(baseDoc(900)) : c)), new Date(Date.now() - 30_000))
    await saveX(a, 200)
    reload(a)
    const b = page(dev, srv)
    await start(b)
    await wait(1600)
    dump('N5', { server: versions(srvCats(srv)), ui: versions(b.c.s.cats), meld: b.flashes })
    expect(versions(srvCats(srv))?.main).toBe(200)
    expect(versions(srvCats(srv))?.extra.some((e) => /menighetens versjon\)=900$/.test(e))).toBe(true)
  })

  it('N6: en annen SLETTET kategorien (senere) mens jeg hadde en usynket endring i den → finnes endringen min noe sted?', async () => {
    const youth: Category = { id: 'youth', name: 'Ungdomsmøte', desc: '', base: 'youth', baseDoc: baseDoc(500) }
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100)), youth] }, version: 1 }
    const dev = device([cat(baseDoc(100)), youth])
    const a = page(dev, srv)
    await start(a)
    await saveX(a, 200)
    reload(a)
    otherUserSaves(srv, (cs) => cs.filter((c) => c.id !== 'sunday'), new Date(Date.now() + 5000))
    const b = page(dev, srv)
    await start(b)
    await wait(1600)
    const all = JSON.stringify({ ui: b.c.s.cats, lokal: dev.cats, server: srvCats(srv), konflikt: dev.store.get('thumbstudio.catsConflict') ?? null })
    dump('N6', { ui: versions(b.c.s.cats), lokal: versions(dev.cats), server: versions(srvCats(srv)), konflikt: dev.store.get('thumbstudio.catsConflict') ?? null, meld: b.flashes })
    expect(all.includes('"x":200'), 'endringen (x=200) finnes et sted').toBe(true)
  })

  it('N7: ny enhet (ingen lokale kategorier, ingen «sist sett»), lagret før henting → endrer det menighetens andre grunnoppsett?', async () => {
    const youth: Category = { id: 'youth', name: 'Ungdomsmøte', desc: '', base: 'youth', baseDoc: baseDoc(777) }
    const kbs: Category = { id: 'kbs', name: 'Kveldsbibelskole', desc: '', base: 'kbs', baseDoc: baseDoc(888) }
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100)), kbs, youth] }, version: 5, updated_at: new Date(Date.now() - 3600_000).toISOString() }
    srv.getDelay = 500
    const dev = { cats: null as Category[] | null, store: new Map<string, string>(), failSave: false }
    const a = page(dev, srv)
    await start(a, false)
    // grunnoppsettet her er standardoppsettet (ingen logo): legg til en «logo» med x=300
    a.c.editBase('main')
    const d = clone(a.c.s.doc as Doc)
    d.layers.push(L('image', { id: 'logo', src: 'ch:00000000-0000-4000-8000-00000000000a', x: 300, y: 10, w: 300, h: 200 }) as Doc['layers'][number])
    ;(a.c as unknown as { set: (o: object) => void }).set({ doc: d, dirty: true })
    await a.c.saveBase()
    await expect.poll(() => a.c.s.sharedReady, { timeout: 4000 }).toBe(true)
    await wait(1800)
    const s = srvCats(srv)
    dump('N7', { sunday: versions(s), kbs: versions(s, 'kbs'), youth: versions(s, 'youth'), v: srv.row?.version, meld: a.flashes })
    // de andre kategoriene var ikke endret av brukeren: menighetens hovedoppsett skal stå urørt
    expect(versions(s, 'youth')).toEqual({ main: 777, extra: [] })
    expect(versions(s, 'kbs')).toEqual({ main: 888, extra: [] })
  })

  it('N8: to konflikter etter hverandre i en full kategori (4 ekstra) → tas begge tapte versjonene vare på?', { timeout: 30_000 }, async () => {
    const full = (x: number): Category => ({ ...cat(baseDoc(x)), layouts: [1, 2, 3, 4].map((i) => ({ id: 'l' + i, name: 'Ekstra ' + i, doc: baseDoc(i) })) })
    const srv = server()
    srv.row = { data: { cats: [full(100)] }, version: 1 }
    const dev = device([full(100)])
    const kept: string[] = []
    for (const [mine, theirs] of [[201, 901], [202, 902]] as const) {
      const a = page(dev, srv)
      await start(a)
      await saveX(a, mine)
      reload(a)
      otherUserSaves(srv, (cs) => cs.map((c) => (c.id === 'sunday' ? { ...c, baseDoc: baseDoc(theirs) } : c)), new Date(Date.now() + 5000))
      const b = page(dev, srv)
      await start(b)
      await wait(1600)
      kept.push(dev.store.get('thumbstudio.catsConflict') ?? '')
      dump('N8-' + mine, { server: versions(srvCats(srv)), meld: b.flashes, konflikt: (dev.store.get('thumbstudio.catsConflict') ?? '').length })
      b.c.dispose()
      await wait(1200)
    }
    const last = kept.at(-1) ?? ''
    expect(last.includes('"x":202'), 'andre tapte versjon er tatt vare på').toBe(true)
    expect(last.includes('"x":201'), 'første tapte versjon er fortsatt tatt vare på').toBe(true)
  })

  it('N9: to enheter åpne samtidig, begge lagrer samme grunnoppsett nesten samtidig → begge versjonene finnes hos menigheten', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const d1 = device([cat(baseDoc(100))])
    const d2 = device([cat(baseDoc(100))])
    const a = page(d1, srv)
    const b = page(d2, srv)
    await start(a)
    await start(b)
    srv.saveDelay = 300
    await saveX(a, 210)
    await saveX(b, 220)
    await wait(3500)
    dump('N9', { server: versions(srvCats(srv)), a: versions(a.c.s.cats), b: versions(b.c.s.cats), aM: a.flashes, bM: b.flashes })
    const s = versions(srvCats(srv))
    const all = [s?.main, ...(s?.extra ?? []).map((e) => Number(e.split('=').at(-1)))]
    expect(all).toContain(210)
    expect(all).toContain(220)
  })
})
