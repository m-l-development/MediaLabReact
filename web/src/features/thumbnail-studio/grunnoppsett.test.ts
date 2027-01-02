import { afterEach, describe, expect, it, vi } from 'vitest'
import { docSig, ThumbController, type Deps } from './controller'
import type { Category, Template } from './engine/backup'
import { clone, emptyDoc, L, type Doc } from './engine/model'

/**
 * Grunnoppsettet under «Start fra» i «Ny mal» (eierkrav 2026-12-03): forhåndsvisningen skal vise den sist lagrede
 * versjonen, «Ny mal» skal starte fra den, og ferdige maler skal ikke endres. Ingen ekte data: falske tjenester.
 */

/** Skissen «tegner» logoens plassering, så testen ser hvilken versjon som ble tegnet. */
const pos = (d: Doc) => d.layers.filter((l) => l.type === 'image').map((l) => `${l.x},${l.y}`).join(';')

function baseDoc(x: number, y: number): Doc {
  const d = emptyDoc()
  d.layers = [L('text', { id: 't1', text: 'FORNAVN ETTERNAVN' }), L('image', { id: 'logo', src: 'ch:00000000-0000-4000-8000-00000000000a', x, y, w: 300, h: 200, fit: 'contain' })] as Doc['layers']
  return d
}

const tplOf = (id: string, d: Doc): Template => ({ id, catId: 'sunday', name: 'Ferdig ' + id, doc: d, thumb: 'data:x', updated: 1 })

/** Falsk BroadcastChannel: alle faner i samme «nettleser» får beskjeden, unntatt avsenderen. */
type Bus = { post(): void; listen(fn: () => void): () => void }
function busPair(): [Bus, Bus] {
  const fns: (() => void)[] = [() => undefined, () => undefined]
  const mk = (i: number): Bus => ({ post: () => fns[1 - i]?.(), listen: (fn) => { fns[i] = fn; return () => { fns[i] = () => undefined } } })
  return [mk(0), mk(1)]
}

type FakeShared = { available: boolean; church: { id: string }; version: number; exists: boolean; saved: unknown[]; data: { cats: unknown[] } | null; load: () => Promise<unknown>; save: (d: unknown, delay?: number) => Promise<boolean>; watch: () => () => void; stop: () => void }

function kit(opts: { cats?: Category[]; tpls?: Template[]; shared?: FakeShared; store?: Map<string, string>; shareImage?: (src: string) => Promise<string>; repo?: { loadCats: () => Promise<Category[] | null>; saveCats: (c: Category[]) => Promise<void> }; bus?: Bus } = {}) {
  let n = 0
  const renders: string[] = []
  const savedCats: Category[][] = []
  const store = opts.store ?? new Map<string, string>()
  const deps = {
    storage: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => void store.set(k, v) },
    images: { load: async () => undefined, loadAll: async () => undefined, get: () => null, onLoad: () => () => undefined },
    renderer: {
      snapshot: async () => 'data:image/jpeg;base64,x',
      snapshotUrl: async (d: Doc) => {
        renders.push(pos(d))
        return `blob:skisse-${++n}#${pos(d)}`
      },
    },
    repo: {
      loadCats: opts.repo?.loadCats ?? (async () => opts.cats ?? null),
      listTpls: async () => opts.tpls ?? [],
      saveTpls: async (l: Template[]) => l,
      saveCats: async (c: Category[]) => {
        savedCats.push(clone(c))
        if (opts.repo) await opts.repo.saveCats(c)
      },
    },
    ...(opts.bus ? { catsBus: opts.bus } : {}),
    shareImage: opts.shareImage ?? (async () => 'ch:00000000-0000-4000-8000-000000000009'),
    confirm: () => true, prompt: () => null, t: (p: string) => p, onLocation: () => undefined,
    shared: opts.shared ?? null,
  } as unknown as Deps
  const c = new ThumbController(deps)
  return { c, deps, renders, savedCats, store }
}

const cat = (d: Doc | null): Category => ({ id: 'sunday', name: 'Søndagsmøte', desc: '', base: 'sunday', baseDoc: d })

async function start(k: ReturnType<typeof kit>) {
  await k.c.init({ cat: 'sunday' })
  await vi.waitFor(() => expect(k.c.s.ready).toBe(true))
}

/** «Ny mal» → venter på skissen av grunnoppsettet og gir den tilbake. */
async function openNew(k: ReturnType<typeof kit>): Promise<string> {
  k.c.newFromBase()
  const C = k.c.cat() as Category
  let img: string | undefined
  await vi.waitFor(() => {
    img = k.c.previewOf(C, 'base:main')
    expect(img).toMatch(/^blob:/)
  }, { timeout: 3000 })
  return img as string
}

/** Rediger grunnoppsettet i editoren: flytt logoen og lagre. */
async function editAndSave(k: ReturnType<typeof kit>, x: number, y: number, extra?: Doc['layers'][number]) {
  k.c.closeNew()
  k.c.editBase('main')
  const d = clone(k.c.s.doc as Doc)
  const logo = d.layers.find((l) => l.id === 'logo')
  if (logo) Object.assign(logo, { x, y })
  if (extra && !d.layers.some((l) => l.id === extra.id)) d.layers.push(extra)
  ;(k.c as unknown as { set: (p: object) => void }).set({ doc: d, dirty: true })
  await k.c.saveBase(true)
}

afterEach(() => vi.useRealTimers())

describe('Thumbnail Studio – grunnoppsettet under «Start fra»', () => {
  it('forhåndsvisningen viser den lagrede versjonen etter lagring (uten omlasting), og den gamle skissen frigjøres', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const k = kit({ cats: [cat(baseDoc(810, 440))] })
    await start(k)
    const before = await openNew(k)
    expect(before).toContain('#810,440')

    await editAndSave(k, 40, 30)
    const after = await openNew(k)
    expect(after).toContain('#40,30')
    expect(after).not.toBe(before)
    expect(revoke).toHaveBeenCalledWith(before)
    revoke.mockRestore()
  })

  it('ny mal fra grunnoppsettet arver siste lagrede versjon; ferdige maler er byte-like', async () => {
    const old = tplOf('t-gammel', baseDoc(810, 440))
    const k = kit({ cats: [cat(baseDoc(810, 440))], tpls: [old] })
    await start(k)
    const bytes = JSON.stringify(k.c.s.tpls)
    await openNew(k)
    await editAndSave(k, 40, 30)
    await openNew(k)
    const C = k.c.cat() as Category
    const o = k.c.newList(C).find((x) => x.k === 'base:main')
    if (!o) throw new Error('base')
    k.c.pickNew(C, o)
    const logo = k.c.s.doc?.layers.find((l) => l.id === 'logo')
    expect(logo).toMatchObject({ x: 40, y: 30 })
    // samme kilde: det forhåndsvisningen tegnet, er det «Ny mal» starter fra
    expect(k.renders.at(-1)).toBe(pos(k.c.s.doc as Doc))
    expect(JSON.stringify(k.c.s.tpls)).toBe(bytes)
  })

  it('flere lagringer etter hverandre: alltid siste versjon; samme innhold gir samme nøkkel', async () => {
    const k = kit({ cats: [cat(baseDoc(810, 440))] })
    await start(k)
    await openNew(k)
    for (const [x, y] of [[10, 10], [20, 20], [30, 30]] as const) {
      await editAndSave(k, x, y)
      expect(await openNew(k)).toContain(`#${x},${y}`)
    }
    const C = k.c.cat() as Category
    expect(k.c.startKey(C, 'base:main')).toBe(k.c.startKey({ ...C, baseDoc: clone(C.baseDoc as Doc) }, 'base:main'))
    // bare skissen av siste versjon er igjen
    await vi.waitFor(() => expect(Object.keys(k.c.s.previews).filter((x) => x.startsWith('base:main:sunday@'))).toHaveLength(1))
  })

  it('tilbakestill til standard og fargetema gir også riktig skisse', async () => {
    const k = kit({ cats: [cat(baseDoc(810, 440))] })
    await start(k)
    expect(await openNew(k)).toContain('#810,440')
    k.c.closeNew()
    await k.c.resetBase()
    const C = k.c.cat() as Category
    expect(C.baseDoc ?? null).toBeNull()
    expect(k.c.startKey(C, 'base:main')).toMatch(/@std-sunday$/)
    const img = await openNew(k)
    expect(img).not.toContain('#810,440')
  })

  it('docSig skiller innhold og er stabil for likt innhold', () => {
    const a = baseDoc(1, 2)
    expect(docSig(a)).toBe(docSig(clone(a)))
    expect(docSig(a)).not.toBe(docSig(baseDoc(2, 1)))
  })
})

function fakeShared(data: { cats: unknown[] } | null, version: number): FakeShared {
  const f: FakeShared = {
    available: true, church: { id: 'ch-test' }, version, exists: !!data, saved: [], data,
    load: async () => f.data,
    save: async (d) => {
      f.saved.push(JSON.parse(JSON.stringify(d)))
      f.data = d as { cats: unknown[] }
      f.version++
      f.exists = true
      return true
    },
    watch: () => () => undefined,
    stop: () => undefined,
  }
  return f
}

const sharedCats = (d: Doc) => ({ cats: [{ id: 'sunday', name: 'Søndagsmøte', desc: '', base: 'sunday', baseDoc: d }] })
const logoIn = (data: unknown) => ((data as { cats: { baseDoc: Doc }[] }).cats[0]?.baseDoc.layers.find((l) => l.id === 'logo'))

describe('Thumbnail Studio – grunnoppsettet felles for menigheten (testdata, falsk tjeneste)', () => {
  it('lagring rett før verktøyet lukkes sendes likevel til menigheten (ble forkastet før)', async () => {
    const sh = fakeShared(sharedCats(baseDoc(810, 440)), 3)
    const k = kit({ cats: [cat(baseDoc(810, 440))], shared: sh })
    await start(k)
    await vi.waitFor(() => expect(k.c.s.sharedReady).toBe(true))
    await editAndSave(k, 40, 30)
    k.c.dispose()
    await vi.waitFor(() => expect(sh.saved).toHaveLength(1))
    expect(logoIn(sh.saved[0])).toMatchObject({ x: 40, y: 30 })
    await vi.waitFor(() => expect(k.store.get('thumbstudio.catsUnsynced')).toBe(''))
  })

  it('omlasting før synk: lokal versjon beholdes og sendes når menigheten ikke er endret i mellomtiden', async () => {
    const store = new Map<string, string>([['thumbstudio.catsUnsynced', JSON.stringify({ church: 'ch-test', v: 3 })]])
    const sh = fakeShared(sharedCats(baseDoc(810, 440)), 3)
    const k = kit({ cats: [cat(baseDoc(40, 30))], shared: sh, store })
    await start(k)
    await vi.waitFor(() => expect(sh.saved).toHaveLength(1))
    expect(k.c.cat()?.baseDoc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 40, y: 30 })
    expect(logoIn(sh.saved[0])).toMatchObject({ x: 40, y: 30 })
    expect(await openNew(k)).toContain('#40,30')
  })

  it('omlasting før synk, men en annen har lagret senere: menighetens versjon gjelder, min versjon blir eget grunnoppsett', async () => {
    // merket er eldre enn menighetens lagring (at: 1 mot updated_at nå): den andre lagringen er nyest
    const store = new Map<string, string>([['thumbstudio.catsUnsynced', JSON.stringify({ church: 'ch-test', v: 3, at: 1 })]])
    const sh = fakeShared(sharedCats(baseDoc(500, 500)), 4)
    ;(sh as unknown as { info: object }).info = { at: new Date().toISOString() }
    const k = kit({ cats: [cat(baseDoc(40, 30))], shared: sh, store })
    await start(k)
    const C = k.c.cat() as Category
    expect(C.baseDoc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 500, y: 500 })
    const copy = (C.layouts ?? []).find((l) => l.name.includes('din versjon'))
    expect(copy?.doc.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 40, y: 30 })
    // det sammenslåtte (med kopien) sendes, og merket tømmes når menigheten har bekreftet
    await vi.waitFor(() => expect(sh.saved.length).toBe(1), { timeout: 3000 })
    await vi.waitFor(() => expect(store.get('thumbstudio.catsUnsynced')).toBe(''))
  })

  it('omlasting før synk, min lagring er nyest: min versjon gjelder, menighetens blir eget grunnoppsett', async () => {
    const store = new Map<string, string>([['thumbstudio.catsUnsynced', JSON.stringify({ church: 'ch-test', v: 3, at: Date.now() })]])
    const sh = fakeShared(sharedCats(baseDoc(500, 500)), 4)
    ;(sh as unknown as { info: object }).info = { at: new Date(Date.now() - 60_000).toISOString() }
    const k = kit({ cats: [cat(baseDoc(40, 30))], shared: sh, store })
    await start(k)
    const C = k.c.cat() as Category
    expect(C.baseDoc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 40, y: 30 })
    expect((C.layouts ?? []).find((l) => l.name.includes('menighetens versjon'))?.doc.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 500, y: 500 })
    await vi.waitFor(() => expect(sh.saved.length).toBe(1), { timeout: 3000 })
    expect(logoIn(sh.saved[0])).toMatchObject({ x: 40, y: 30 })
  })

  it('endring fra menigheten mens «Ny mal» er åpen: skissen oppdateres', async () => {
    const sh = fakeShared(sharedCats(baseDoc(810, 440)), 1)
    const k = kit({ cats: [cat(baseDoc(810, 440))], shared: sh })
    await start(k)
    expect(await openNew(k)).toContain('#810,440')
    k.c.applyShared(sharedCats(baseDoc(70, 60)), false)
    const C = k.c.cat() as Category
    await vi.waitFor(() => expect(k.c.previewOf(C, 'base:main')).toContain('#70,60'), { timeout: 3000 })
  })

  it('lagring mens bildene lastes opp til menigheten: den nyeste lagringen overskrives ikke', async () => {
    let release: (v: string) => void = () => undefined
    const shareImage = vi.fn(() => new Promise<string>((ok) => { release = ok }))
    const sh = fakeShared(sharedCats(baseDoc(810, 440)), 1)
    const k = kit({ cats: [cat(baseDoc(810, 440))], shared: sh, shareImage })
    await start(k)
    await vi.waitFor(() => expect(k.c.s.sharedReady).toBe(true))
    await editAndSave(k, 11, 11, L('image', { id: 'foto', src: 'm:lokal-1', x: 0, y: 0, w: 10, h: 10 }))
    // synken starter og venter på opplastingen …
    await vi.waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1), { timeout: 3000 })
    // … mens brukeren lagrer en ny versjon
    await editAndSave(k, 22, 22)
    release('ch:00000000-0000-4000-8000-000000000009')
    await vi.waitFor(() => expect(sh.saved.length).toBeGreaterThan(0), { timeout: 3000 })
    const now = k.c.cat()?.baseDoc as Doc
    expect(now.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 22, y: 22 })
    expect(now.layers.find((l) => l.id === 'foto')).toMatchObject({ src: 'ch:00000000-0000-4000-8000-000000000009' })
    await vi.waitFor(() => expect(logoIn(sh.saved.at(-1))).toMatchObject({ x: 22, y: 22 }), { timeout: 3000 })
  })
})

describe('Thumbnail Studio – ingen lagring av grunnoppsettet forsvinner stille', () => {
  it('lokal lagring feiler: ingen «lagret»-melding, endringen står som ulagret og brukeren får beskjed', async () => {
    const k = kit({ cats: [cat(baseDoc(810, 440))], repo: { loadCats: async () => [cat(baseDoc(810, 440))], saveCats: async () => { throw new Error('full') } } })
    await start(k)
    k.c.editBase('main')
    const d = clone(k.c.s.doc as Doc)
    ;(k.c as unknown as { set: (p: object) => void }).set({ doc: d, dirty: true })
    await k.c.saveBase()
    expect(k.c.s.dirty).toBe(true)
    expect(k.c.s.msg).toMatchObject({ p: 'Klarte ikke å lagre.' })
  })

  it('flere raske lagringer og så lukking av verktøyet: siste versjon når menigheten', async () => {
    const sh = fakeShared(sharedCats(baseDoc(810, 440)), 1)
    const k = kit({ cats: [cat(baseDoc(810, 440))], shared: sh })
    await start(k)
    await vi.waitFor(() => expect(k.c.s.sharedReady).toBe(true))
    for (const v of [10, 20, 30]) await editAndSave(k, v, v)
    k.c.dispose()
    await vi.waitFor(() => expect(sh.saved.length).toBeGreaterThan(0))
    expect(logoIn(sh.saved.at(-1))).toMatchObject({ x: 30, y: 30 })
  })

  it('lagring like etter en endring fra menigheten sendes også (ble forkastet før, innen 800 ms)', async () => {
    const sh = fakeShared(sharedCats(baseDoc(810, 440)), 1)
    const k = kit({ cats: [cat(baseDoc(810, 440))], shared: sh })
    await start(k)
    await vi.waitFor(() => expect(k.c.s.sharedReady).toBe(true))
    k.c.applyShared(sharedCats(baseDoc(500, 500)), false)
    await editAndSave(k, 44, 44)
    await vi.waitFor(() => expect(sh.saved.length).toBe(1), { timeout: 3000 })
    expect(logoIn(sh.saved[0])).toMatchObject({ x: 44, y: 44 })
  })

  it('lagret mens menighetens versjon ble hentet: brukerens lagring beholdes og sendes', async () => {
    const sh = fakeShared(sharedCats(baseDoc(810, 440)), 2)
    let release: () => void = () => undefined
    const gate = new Promise<void>((ok) => { release = ok })
    const load = sh.load
    sh.load = async () => { await gate; return load() }
    const k = kit({ cats: [cat(baseDoc(810, 440))], shared: sh })
    await start(k)
    expect(k.c.s.sharedReady).toBe(false)
    await editAndSave(k, 66, 66)
    release()
    await vi.waitFor(() => expect(sh.saved.length).toBe(1), { timeout: 3000 })
    expect(logoIn(sh.saved[0])).toMatchObject({ x: 66, y: 66 })
    expect(k.c.cat()?.baseDoc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 66, y: 66 })
  })

  it('lokal endring og en annens lagring på samme grunnoppsett: brukeren får beskjed om sammenslåingen', async () => {
    const store = new Map<string, string>([['thumbstudio.catsUnsynced', JSON.stringify({ church: 'ch-test', v: 3, at: 1 })]])
    const sh = fakeShared(sharedCats(baseDoc(500, 500)), 4)
    const k = kit({ cats: [cat(baseDoc(40, 30))], shared: sh, store })
    await start(k)
    await vi.waitFor(() => expect(k.c.s.msg).toMatchObject({ p: 'Grunnoppsettet ble endret både her og av andre i menigheten. Endringene er slått sammen: den nyeste lagringen gjelder, og den andre versjonen er lagt til som eget grunnoppsett i kategorien ({n}).' }))
  })

  it('to faner: B ser A sin lagring (skisse og ny mal), og B sin neste lagring overskriver den ikke', async () => {
    let disk: Category[] = [cat(baseDoc(810, 440))]
    const repo = { loadCats: async () => clone(disk), saveCats: async (c: Category[]) => { disk = clone(c) } }
    const [busA, busB] = busPair()
    const A = kit({ repo, bus: busA })
    const B = kit({ repo, bus: busB })
    await start(A)
    await start(B)
    expect(await openNew(B)).toContain('#810,440')
    await editAndSave(A, 40, 30)
    const CB = () => B.c.cat() as Category
    await vi.waitFor(() => expect(B.c.previewOf(CB(), 'base:main')).toContain('#40,30'), { timeout: 3000 })
    const o = B.c.newList(CB()).find((x) => x.k === 'base:main')
    if (!o) throw new Error('base')
    B.c.pickNew(CB(), o)
    expect(B.c.s.doc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 40, y: 30 })
    // B endrer noe annet i kategoriene (nytt navn på grunnoppsettet): A sin versjon står
    B.c.setCat('sunday', { baseName: 'Søndag' })
    await vi.waitFor(() => expect(disk[0]?.baseName).toBe('Søndag'))
    expect(disk[0]?.baseDoc?.layers.find((l) => l.id === 'logo')).toMatchObject({ x: 40, y: 30 })
  })
})
