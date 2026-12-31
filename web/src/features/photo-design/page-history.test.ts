import { describe, expect, it } from 'vitest'
import { PhotoController, type PDeps } from './controller'
import type { PdStored } from './repo'
import { newDoc, shapeLayer } from './engine/model'

/** Som i Campaign: et lager uten `watch`, der editoren bytter mellom sidene. */
function kit() {
  const m = new Map<string, string>()
  const page = (id: string): PdStored => ({ doc: { ...newDoc(1080, 1080, 'blank'), layers: [shapeLayer({ id: 's' + id, x: 100, y: 100, w: 50, h: 50 })] }, masks: {}, thumb: '', tpl: null })
  const store = new Map<string, PdStored>(['1', '2', '3', '4', '5', '6', '7', '8'].map((id) => [id, page(id)]))
  const deps = {
    storage: { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) },
    t: (p: string) => p, confirm: () => true, openMedia: async () => null,
    repo: { list: async () => [], open: async (id: string) => structuredClone(store.get(id)), save: async (id: string, s: PdStored) => { store.set(id, structuredClone(s)); return id } },
  } as unknown as PDeps
  const c = new PhotoController(deps)
  ;(c as unknown as { thumbOf: () => string }).thumbOf = () => ''
  const go = async (id: string) => { if (c.dirty) await c.saveNow(); await c.open(id) }
  return { c, go, store }
}
const x = (c: PhotoController) => c.s.doc?.layers[0]?.x

describe('Campaign: angre etter å ha vært på en annen side', () => {
  it('historikken følger siden: angre og gjør om virker når man kommer tilbake, og aldri på feil side', async () => {
    const { c, go } = kit()
    await go('1')
    c.patchL('s1', { x: 200 })
    c.patchL('s1', { x: 300 })
    c.undo()
    await go('2')
    expect(c.canUndo).toBe(false)
    c.patchL('s2', { x: 900 })
    await go('1')
    expect(x(c)).toBe(200)
    c.redo()
    expect(x(c)).toBe(300)
    c.undo()
    c.undo()
    expect(x(c)).toBe(100)
    await go('2')
    c.undo()
    expect(x(c)).toBe(100)
  })
  it('også via «Alle sider»', async () => {
    const { c, go } = kit()
    await go('1')
    c.patchL('s1', { x: 200 })
    await c.leave()
    await go('1')
    c.undo()
    expect(x(c)).toBe(100)
  })
  it('er siden endret utenfra (nytt layout, en annen fane), brukes ikke gammel historikk', async () => {
    const { c, go, store } = kit()
    await go('1')
    c.patchL('s1', { x: 200 })
    await go('2')
    const s = store.get('1') as PdStored
    store.set('1', { ...s, doc: { ...s.doc, bg: '#123456' } })
    await go('1')
    expect(c.canUndo).toBe(false)
  })
  it('bare de siste sidene holdes i minnet', async () => {
    const { c, go } = kit()
    for (const id of ['1', '2', '3', '4', '5', '6', '7', '8']) {
      await go(id)
      c.patchL('s' + id, { x: 200 })
    }
    await go('1')
    expect(c.canUndo).toBe(false)
    await go('7')
    expect(c.canUndo).toBe(true)
  })
})

describe('Photo: Alt+dra', () => {
  it('kopien dras, originalen blir liggende, gruppen kopieres samlet, og alt angres i ett steg', async () => {
    const { c, go } = kit()
    await go('1')
    c.setDoc((d) => ({ ...d, layers: [...d.layers, shapeLayer({ id: 't', x: 400, y: 100, w: 50, h: 50 })] }))
    c.selectAll()
    c.group()
    const i = c.wrapDown([100, 100], false, true)
    i?.move([100, 500], { altKey: true, shiftKey: false })
    i?.up()
    const ls = c.s.doc?.layers ?? []
    expect(ls).toHaveLength(4)
    expect(ls.slice(0, 2).map((l) => l.y)).toEqual([100, 100])
    expect(ls[2]?.grp).toBe(ls[3]?.grp)
    expect(ls[2]?.grp).not.toBe(ls[0]?.grp)
    expect(c.selIds()).toEqual(ls.slice(2).map((l) => l.id))
    c.undo()
    expect(c.s.doc?.layers.map((l) => l.id)).toEqual(['s1', 't'])
  })
})

describe('Photo: Alt+dra', () => {
  it('skjelven Alt+klikk gir ingen usynlig dobbel, en ordentlig draing gir en kopi', async () => {
    const { c, go } = kit()
    await go('1')
    const near = c.wrapDown([100, 100], false, true)
    near?.move([104, 102], { altKey: true, shiftKey: false })
    near?.up()
    expect(c.s.doc?.layers).toHaveLength(1)
    expect(c.canUndo).toBe(false)
    const far = c.wrapDown([100, 100], false, true)
    far?.move([400, 330], { altKey: true, shiftKey: false })
    far?.up()
    expect(c.s.doc?.layers).toHaveLength(2)
    expect(x(c)).toBe(100)
  })
})
