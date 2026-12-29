import { describe, expect, it } from 'vitest'
import { ServiceError } from '../../services/errors'
import { SharedSetup, type ChurchSettingsService, type SettingsRow } from '../../services/shared-setup'
import { ThumbController, type Deps } from './controller'
import type { Category } from './engine/backup'
import { clone, emptyDoc, L, type Doc } from './engine/model'

/**
 * QA-TILLEGG del 1 (uavhengig, ikke committet). Ekte SharedSetup mot en falsk church_settings-tjeneste i minnet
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
      s.row = { data: structuredClone(value), version: version + 1 }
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
    onRemote: (d) => c.applyShared(d, false),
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

describe('QA grunnoppsett: lagret grunnoppsett skal ikke forsvinne', () => {
  it('Q-B1: lagre og lukke verktøyet innen 900 ms → menigheten får endringen, neste åpning viser den', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    await saveX(a, 200)
    a.c.dispose()
    await wait(1500)
    expect(srvX(srv)).toBe(200)
    const b = page(dev, srv)
    await start(b)
    await wait(300)
    expect(logoX(b.c.s.cats)).toBe(200)
    expect(logoX(dev.cats)).toBe(200)
  })

  it('Q-B2: lagre og laste siden på nytt innen 900 ms → lokal versjon beholdes og sendes', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    await saveX(a, 200)
    reload(a)
    const b = page(dev, srv)
    await start(b)
    await wait(1500)
    expect(logoX(b.c.s.cats)).toBe(200)
    expect(srvX(srv)).toBe(200)
  })

  it('Q-B3: lagret mens menighetens versjon hentes, så lukket før hentingen er ferdig → endringen skal ikke forsvinne', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    srv.getDelay = 400
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a, false)
    expect(a.c.s.sharedReady).toBe(false)
    await saveX(a, 300)
    expect(logoX(dev.cats)).toBe(300)
    a.c.dispose()
    srv.getDelay = 0
    await wait(800)
    const b = page(dev, srv)
    await start(b)
    await wait(1500)
    const tapt = logoX(b.c.s.cats) !== 300
    // rapporteres: hvilke meldinger fikk brukeren?
    console.log('Q-B3', JSON.stringify({ ui: logoX(b.c.s.cats), lokal: logoX(dev.cats), server: srvX(srv), meldinger: [...a.flashes, ...b.flashes] }))
    expect(tapt).toBe(false)
  })

  it('Q-B4: to lagringer der nr. 2 skjer mens nr. 1 sendes, så omlasting før nr. 2 er sendt → nr. 2 skal ikke forsvinne', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    srv.saveDelay = 600
    await saveX(a, 200)
    await wait(1000) // synk nr. 1 er startet (900 ms) og venter på serveren
    await saveX(a, 300)
    await wait(650) // nr. 1 er bekreftet (v2); nr. 2 venter fortsatt på sin 900 ms-pause
    expect(srvX(srv)).toBe(200)
    reload(a)
    srv.saveDelay = 0
    const b = page(dev, srv)
    await start(b)
    await wait(1500)
    console.log('Q-B4', JSON.stringify({ ui: logoX(b.c.s.cats), lokal: logoX(dev.cats), server: srvX(srv), mark: dev.store.get('thumbstudio.catsUnsynced'), meldinger: b.flashes }))
    expect(logoX(b.c.s.cats)).toBe(300)
    expect(srvX(srv)).toBe(300)
  })

  it('Q-B5: menighetens lagring feiler → brukeren varsles, og endringen sendes ved neste åpning', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    srv.fail = true
    await saveX(a, 250)
    await wait(1500)
    expect(a.flashes.some((f) => f.startsWith('STATUS:error'))).toBe(true)
    a.c.dispose()
    await wait(200)
    srv.fail = false
    const b = page(dev, srv)
    await start(b)
    await wait(1500)
    expect(logoX(b.c.s.cats)).toBe(250)
    expect(srvX(srv)).toBe(250)
  })

  it('Q-B6: lokal lagring feiler → ingen «lagret», ulagret beholdes', async () => {
    const srv = server()
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    dev.failSave = true
    await saveX(a, 250)
    expect(a.flashes).not.toContain('Grunnoppsettet er lagret. Nye maler starter herfra.')
    expect(a.flashes).toContain('Klarte ikke å lagre.')
    expect(a.c.s.dirty).toBe(true)
  })

  it('Q-C1: lagring mens et lokalt bilde lastes opp (treg opplasting) → siste lagring vinner lokalt og hos menigheten', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    let release: () => void = () => undefined
    const a = page(dev, srv, { shareImage: () => new Promise((r) => { release = () => r('ch:00000000-0000-4000-8000-0000000000bb') }) })
    await start(a)
    // grunnoppsett med et lokalt bilde (m:) → opplasting startes etter 900 ms
    a.c.editBase('main')
    const d = clone(a.c.s.doc as Doc)
    d.layers.push(L('image', { id: 'lokal', src: 'm:00000000-0000-4000-8000-0000000000aa', x: 1, y: 1, w: 50, h: 50 }) as Doc['layers'][number])
    ;(a.c as unknown as { set: (o: object) => void }).set({ doc: d, dirty: true })
    await a.c.saveBase()
    await wait(1100)
    await saveX(a, 444)
    release()
    await wait(1800)
    const lok = a.c.s.cats.find((c) => c.id === 'sunday')?.baseDoc?.layers.find((l) => l.id === 'lokal') as { src?: string } | undefined
    console.log('Q-C1', JSON.stringify({ ui: logoX(a.c.s.cats), lokal: logoX(dev.cats), server: srvX(srv), lokalbilde: lok?.src }))
    expect(logoX(a.c.s.cats)).toBe(444)
    expect(logoX(dev.cats)).toBe(444)
    expect(srvX(srv)).toBe(444)
  })

  it('Q-T1: to «faner» (samme enhet) med ulike versjoner: A lagrer 200, B (gammel 100 i minnet) lagrer annen kategori → A sin 200 består', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    const b = page(dev, srv)
    await start(a)
    await start(b)
    await saveX(a, 200)
    await wait(1500)
    // B har ingen BroadcastChannel i denne testen (som Safari < 15.4 eller annen nettleser): B redigerer grunnoppsettet
    await saveX(b, 150)
    await wait(1500)
    console.log('Q-T1', JSON.stringify({ a: logoX(a.c.s.cats), b: logoX(b.c.s.cats), lokal: logoX(dev.cats), server: srvX(srv), bMeld: b.flashes, aMeld: a.flashes }))
    // last writer wins er forventet (B lagret sist) – men brukeren skal ha fått beskjed om konflikt
    expect(b.flashes.some((f) => /STATUS:(conflict|merged)/.test(f))).toBe(true)
  })
})
