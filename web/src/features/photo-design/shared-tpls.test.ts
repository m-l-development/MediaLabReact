import { describe, expect, it, vi } from 'vitest'
import { PhotoController, type PDeps, type SharedPd } from './controller'
import type { PdStored } from './repo'

/**
 * TB-A43E52 i Photo Design: en egen mal deles med menigheten (bilder og masker til menighetens filer, bare referanser i
 * listen), og en delt mal hentes som eget prosjekt (bildene inn i Dine medier igjen). Falske tjenester; ingen nettverk.
 */
const doc = { id: 'p1', name: 'Plakat', w: 1080, h: 1080, layers: [{ id: 'l1', type: 'image', src: 'm:a1', mask: 'k1' }, { id: 'l2', type: 'text', text: 'Hei' }] }
const mask = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function kit() {
  let list: SharedPd[] = []
  const uploads: string[] = []
  const put = vi.fn(async () => 'm:ny')
  const deps = {
    storage: { get: () => null, set: () => undefined, remove: () => undefined },
    repo: { open: vi.fn(async () => ({ doc, masks: { k1: mask }, thumb: 'data:image/jpeg;base64,xx', tpl: { cat: 'Plakater' } }) as unknown as PdStored), list: async () => [] },
    openMedia: vi.fn(async () => new Blob(['bilde'], { type: 'image/png' })),
    putImage: put,
    confirm: () => true, prompt: () => null, t: (p: string) => p,
    sharedTpls: {
      available: () => true,
      list: async () => list,
      mutate: async (fn: (l: SharedPd[]) => SharedPd[]) => (list = fn(list)),
      upload: vi.fn(async (_b: Blob, name: string) => { uploads.push(name); return 'ch:00000000-0000-4000-8000-00000000000' + uploads.length }),
      blob: vi.fn(async () => new Blob(['x'], { type: 'image/png' })),
      by: () => 'Kari',
    },
  } as unknown as PDeps
  const c = new PhotoController(deps)
  return { c, deps, uploads, put, get list() { return list } }
}

describe('Photo Design: maler delt med menigheten', () => {
  it('deling laster opp bilde og maske én gang og lagrer bare referanser', async () => {
    const k = kit()
    await k.c.publishTpl({ id: 'p1', name: 'Plakat', w: 1080, h: 1080, updated: 1, thumb: '', tpl: true, cat: 'Plakater', batch: null })
    expect(k.uploads).toEqual(['Delt mal.png', 'Maske.png'])
    const e = k.list[0] as SharedPd
    expect(e).toMatchObject({ name: 'Plakat', cat: 'Plakater', by: 'Kari' })
    expect((e.doc.layers[0] as { src: string }).src).toMatch(/^ch:/)
    expect(e.masks.k1).toMatch(/^ch:/)
    expect(JSON.stringify(e)).not.toContain('m:a1')
    // samme mal en gang til: ingen nye opplastinger (samme bilder i økten)
    await k.c.publishTpl({ id: 'p1', name: 'Plakat', w: 1080, h: 1080, updated: 1, thumb: '', tpl: true, cat: 'Plakater', batch: null })
    expect(k.uploads.length).toBe(2)
    // L6: samme kilde (src) gir en ny versjon av den delte malen, ikke en kopi til
    expect(k.list.length).toBe(1)
    expect(k.list[0]).toMatchObject({ id: e.id, ver: 2, src: 'p1' })
  })
  it('bruk: bildene hentes inn i Dine medier, og prosjektet husker den delte malen', async () => {
    const k = kit()
    await k.c.publishTpl({ id: 'p1', name: 'Plakat', w: 1080, h: 1080, updated: 1, thumb: '', tpl: true, cat: 'Plakater', batch: null })
    const opened: unknown[] = []
    const C = k.c as unknown as { loadMedia: (d: unknown, m: unknown) => Promise<void>; openDoc: (d: unknown) => void }
    C.loadMedia = async (d, m) => { opened.push({ d, m }) }
    C.openDoc = () => undefined
    ;(k.c as unknown as { queueSave: () => void }).queueSave = () => undefined
    await k.c.useSharedTpl(k.list[0] as SharedPd)
    expect(k.put).toHaveBeenCalledTimes(1)
    const o = opened[0] as { d: { layers: { src?: string }[] }; m: Record<string, string> }
    expect(o.d.layers[0]?.src).toBe('m:ny')
    expect(o.m.k1).toMatch(/^data:image\/png;base64,/)
    expect(k.c.s.sharedFrom).toEqual({ id: (k.list[0] as SharedPd).id, name: 'Plakat' })
  })
})

describe('Photo Design: versjoner av delte maler (L6)', () => {
  const entry = { id: 'p1', name: 'Plakat', w: 1080, h: 1080, updated: 1, thumb: '', tpl: true, cat: 'Plakater', batch: null }
  function stubOpen(k: ReturnType<typeof kit>) {
    const opened: { from?: unknown; id: string }[] = []
    const C = k.c as unknown as { loadMedia: () => Promise<void>; openDoc: (d: { from?: unknown; id: string }) => void; queueSave: () => void }
    C.loadMedia = async () => undefined
    C.openDoc = (d) => { opened.push(d) }
    C.queueSave = () => undefined
    return opened
  }

  it('første deling: ver 1, src = egen mal; den delte malen bærer ikke opprinnelse', async () => {
    const k = kit()
    await k.c.publishTpl(entry)
    expect(k.list[0]).toMatchObject({ ver: 1, src: 'p1' })
    expect(k.list[0]?.doc.from).toBeUndefined()
  })

  it('bruk: kopien husker { from, ver }; «Ny versjon finnes» bare når den delte malen er nyere', async () => {
    const k = kit()
    await k.c.publishTpl(entry)
    const opened = stubOpen(k)
    await k.c.useSharedTpl(k.list[0] as SharedPd)
    const sid = (k.list[0] as SharedPd).id
    expect(opened[0]?.from).toEqual({ id: sid, ver: 1 })
    await k.c.loadSharedTpls()
    const copy = { id: 'kopi', from: { id: sid, ver: 1 } }
    expect(k.c.newerOf(copy)).toBeNull()
    await k.c.publishTpl(entry)
    await k.c.loadSharedTpls()
    expect(k.c.newerOf(copy)?.ver).toBe(2)
    expect(k.c.newerOf({ id: 'uten' })).toBeNull()
  })

  it('Oppdater lager en ny kopi fra den nye versjonen; Behold skjuler meldingen; ingenting overskrives', async () => {
    const k = kit()
    await k.c.publishTpl(entry)
    await k.c.publishTpl(entry)
    await k.c.loadSharedTpls()
    const sid = (k.list[0] as SharedPd).id
    const opened = stubOpen(k)
    const saves = vi.fn()
    ;(k.deps.repo as unknown as { save: unknown }).save = saves
    const copy = { id: 'kopi', from: { id: sid, ver: 1 } }
    await k.c.updateCopy(copy)
    expect(opened).toHaveLength(1)
    expect(opened[0]?.from).toEqual({ id: sid, ver: 2 })
    expect(opened[0]?.id).not.toBe('kopi')
    expect(saves).not.toHaveBeenCalled()
    expect(k.c.newerOf(copy)).toBeNull()
    expect(k.c.s.keptVer).toEqual({ kopi: 2 })
    // Behold på en annen kopi
    const other = { id: 'annen', from: { id: sid, ver: 1 } }
    expect(k.c.newerOf(other)?.ver).toBe(2)
    k.c.keepVersion(other)
    expect(k.c.newerOf(other)).toBeNull()
    expect(opened).toHaveLength(1)
  })

  it('«Oppdater delt mal» øker versjonen', async () => {
    const k = kit()
    await k.c.publishTpl(entry)
    stubOpen(k)
    await k.c.useSharedTpl(k.list[0] as SharedPd)
    const C = k.c as unknown as { set: (p: object) => void; masksOf: () => Promise<Record<string, string>>; thumbOf: () => string }
    C.set({ doc: { ...doc, id: 'px' } })
    C.masksOf = async () => ({})
    C.thumbOf = () => 'data:image/jpeg;base64,yy'
    await k.c.updateSharedTpl()
    expect(k.list[0]?.ver).toBe(2)
  })
})

describe('Photo Design: opprinnelsen lagres (L6)', () => {
  it('PROJECT_SCHEMA beholder gyldig doc.from og fjerner ugyldig', async () => {
    const { PROJECT_SCHEMA } = await import('./repo')
    const ok = PROJECT_SCHEMA.validate({ doc: { ...doc, from: { id: 's1', ver: 2 } }, masks: {}, thumb: '' })
    expect(ok.ok && ok.value.doc.from).toEqual({ id: 's1', ver: 2 })
    const bad = PROJECT_SCHEMA.validate({ doc: { ...doc, from: 'x' }, masks: {}, thumb: '' })
    expect(bad.ok && 'from' in bad.value.doc).toBe(false)
    const old = PROJECT_SCHEMA.validate({ doc, masks: {}, thumb: '' })
    expect(old.ok && 'from' in old.value.doc).toBe(false)
  })
})
