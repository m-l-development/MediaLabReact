/* Tidsvinduer for lagring av grunnoppsettet. Hjelperne (falsk church_settings, «side», «omlasting») er de samme som i QA-testen qa-grunnoppsett.test.ts. */
import { describe, expect, it } from 'vitest'
import { ServiceError } from '../../services/errors'
import { SharedSetup, type ChurchSettingsService, type SettingsRow } from '../../services/shared-setup'
import { ThumbController, type Deps } from './controller'
import type { Category } from './engine/backup'
import { clone, emptyDoc, L, type Doc } from './engine/model'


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

/* Flere tidsvinduer (etter QA-TILLEGG del 1): samme oppsett som qa-grunnoppsett.test.ts – ekte SharedSetup mot en
   falsk church_settings i minnet, ingen produksjonsdata. Ingen bekreftet lagring skal forsvinne, og en konflikt skal
   gi beskjed og bevare begge versjonene. */
const layoutsX = (cats: Category[] | null | undefined) => (cats?.find((c) => c.id === 'sunday')?.layouts ?? []).map((l) => (l.doc.layers.find((x) => x.id === 'logo') as { x?: number } | undefined)?.x)

describe('Grunnoppsett: tidsvinduer der en lagring tidligere kunne forsvinne', () => {
  it('V1: omlasting mens et lokalt bilde lastes opp → lagringen beholdes og sendes ved neste åpning', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv, { shareImage: () => new Promise(() => undefined) })
    await start(a)
    a.c.editBase('main')
    const d = clone(a.c.s.doc as Doc)
    d.layers.push(L('image', { id: 'lokal', src: 'm:00000000-0000-4000-8000-0000000000aa', x: 1, y: 1, w: 50, h: 50 }) as Doc['layers'][number])
    const logo = d.layers.find((l) => l.id === 'logo')
    if (logo) Object.assign(logo, { x: 321 })
    ;(a.c as unknown as { set: (o: object) => void }).set({ doc: d, dirty: true })
    await a.c.saveBase()
    await wait(1100) // opplastingen henger
    reload(a)
    const b = page(dev, srv)
    await start(b)
    await wait(1500)
    expect(logoX(b.c.s.cats)).toBe(321)
    expect(srvX(srv)).toBe(321)
  })

  it('V2: lagret før menighetens versjon er hentet, mens en annen endret en ANNEN kategori → begge endringene står', async () => {
    const other = (x: number): Category => ({ id: 'kbs', name: 'KBS', desc: '', base: 'kbs', baseDoc: baseDoc(x) })
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100)), other(100)] }, version: 1 }
    const dev = device([cat(baseDoc(100)), other(100)])
    // enheten har sett versjon 1
    const a0 = page(dev, srv)
    await start(a0)
    a0.c.dispose()
    // en annen bruker endrer KBS (versjon 2)
    srv.row = { data: { cats: [cat(baseDoc(100)), other(777)] }, version: 2 }
    srv.getDelay = 400
    const a = page(dev, srv)
    await start(a, false)
    await saveX(a, 555)
    reload(a)
    srv.getDelay = 0
    const b = page(dev, srv)
    await start(b)
    await wait(1500)
    expect(logoX(b.c.s.cats)).toBe(555)
    expect(b.c.s.cats.find((c) => c.id === 'kbs')?.baseDoc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 777 })
    const data = (srv.row?.data ?? { cats: [] }) as { cats: Category[] }
    expect(logoX(data.cats)).toBe(555)
    expect(data.cats.find((c) => c.id === 'kbs')?.baseDoc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 777 })
    // ingen konflikt (ulike kategorier): ingen kopi
    expect(layoutsX(b.c.s.cats)).toEqual([])
  })

  it('V3: en annen brukers versjon kommer (oppdatering hvert 30. s) rett etter en lagring her → slås sammen, ikke lagt over', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const devA = device([cat(baseDoc(100))])
    const devB = device([cat(baseDoc(100))])
    const a = page(devA, srv)
    const b = page(devB, srv)
    await start(a)
    await start(b)
    await saveX(b, 200)
    await wait(1500) // B er sendt (v2)
    await saveX(a, 300) // A lagrer; synken venter 900 ms
    await a.shared.refresh() // A henter B sin versjon midt i vinduet
    await wait(1500)
    // begge versjonene finnes: den nyeste (A) som grunnoppsett, B sin som eget grunnoppsett
    expect(logoX(a.c.s.cats)).toBe(300)
    expect(layoutsX(a.c.s.cats)).toContain(200)
    expect(srvX(srv)).toBe(300)
    expect(layoutsX((srv.row?.data as { cats?: Category[] } | undefined)?.cats)).toContain(200)
    expect(a.flashes.some((f) => f.startsWith('Grunnoppsettet ble endret både her og av andre'))).toBe(true)
  })

  it('V4: to enheter lagrer samme grunnoppsett samtidig → ingen versjon forsvinner, og brukeren får beskjed', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    const devA = device([cat(baseDoc(100))])
    const devB = device([cat(baseDoc(100))])
    const a = page(devA, srv)
    const b = page(devB, srv)
    await start(a)
    await start(b)
    await saveX(a, 200)
    await saveX(b, 300)
    await wait(2500)
    const data = (srv.row?.data ?? { cats: [] }) as { cats: Category[] }
    const alle = [logoX(data.cats), ...layoutsX(data.cats)]
    expect(alle).toContain(200)
    expect(alle).toContain(300)
    expect([...a.flashes, ...b.flashes].some((f) => /STATUS:(conflict|merged)/.test(f))).toBe(true)
  })

  it('V5: tre lagringer tett etter hverandre og lukking → den siste står lokalt og hos menigheten', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    srv.saveDelay = 300
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a)
    await saveX(a, 201)
    await wait(1000)
    await saveX(a, 202)
    await saveX(a, 203)
    a.c.dispose()
    await wait(2000)
    expect(srvX(srv)).toBe(203)
    const b = page(dev, srv)
    await start(b)
    await wait(1200)
    expect(logoX(b.c.s.cats)).toBe(203)
    expect(dev.store.get('thumbstudio.catsUnsynced')).toBe('')
  })

  it('V6: lagret før hentingen, verktøyet holdes åpent → sendes når hentingen er ferdig', async () => {
    const srv = server()
    srv.row = { data: { cats: [cat(baseDoc(100))] }, version: 1 }
    srv.getDelay = 400
    const dev = device([cat(baseDoc(100))])
    const a = page(dev, srv)
    await start(a, false)
    await saveX(a, 404)
    await expect.poll(() => a.c.s.sharedReady, { timeout: 4000 }).toBe(true)
    await wait(1500)
    expect(logoX(a.c.s.cats)).toBe(404)
    expect(srvX(srv)).toBe(404)
  })
})

describe('Varsel fra en annen fane mens noe er endret her', () => {
  const reloadCats = (p: ReturnType<typeof page>) => (p.c as unknown as { reloadCats(): Promise<void> }).reloadCats()

  it('endret her mens lesingen pågår: endringen står fortsatt i siden', async () => {
    const dev = device([cat(baseDoc(1))])
    const p = page(dev, server())
    await start(p)
    const lese = reloadCats(p)
    await Promise.all([lese, saveX(p, 77)])
    expect(logoX(p.c.s.cats)).toBe(77)
    expect(logoX(dev.cats)).toBe(77)
  })

  it('lagringen feilet: lesingen erstatter ikke den ulagrede endringen', async () => {
    const dev = device([cat(baseDoc(1))])
    const p = page(dev, server())
    await start(p)
    dev.failSave = true
    await saveX(p, 55)
    await reloadCats(p)
    expect(logoX(p.c.s.cats)).toBe(55)
  })
})
