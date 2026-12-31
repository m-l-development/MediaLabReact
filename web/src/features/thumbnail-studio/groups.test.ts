import { describe, expect, it } from 'vitest'
import { ThumbController, type Deps } from './controller'
import { cleanDoc } from './engine/backup'
import { emptyDoc, L, type Doc, type Layer } from './engine/model'

function kit() {
  const m = new Map<string, string>()
  const deps = {
    storage: { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) },
    confirm: () => true, prompt: () => null, t: (p: string) => p, onLocation: () => undefined, now: () => 1, shared: null,
    images: { get: () => null, load: async () => null, loadAll: async () => undefined, onLoad: () => () => undefined },
    renderer: { snapshot: async () => '' }, repo: { saveTpls: async (l: unknown) => l, saveCats: async () => undefined },
  } as unknown as Deps
  const c = new ThumbController(deps)
  const d: Doc = { ...emptyDoc(), layers: ['a', 'b', 'c'].map((id, i) => L('shape', { id, x: 100 + i * 400, y: 100, w: 200, h: 200 })) }
  c.enterEdit(d, 't1', 'Mal')
  return c
}
const at = (c: ThumbController, id: string) => { const l = c.layer(id) as Layer; return { x: l.x + l.w / 2, y: l.y + l.h / 2 } }
const drag = (c: ThumbController, id: string, dx: number, alt = false) => {
  const p = at(c, id)
  c.pointerDown(p, false, alt)
  c.pointerMove({ x: p.x + dx, y: p.y + 300 }, 1, true, false)
  c.pointerUp()
}

describe('Thumbnail: grupper', () => {
  it('klikk på ett lag velger gruppen, draing flytter alle, og oppløsning virker; hvert steg kan angres', () => {
    const c = kit()
    c.select('a')
    c.toggleMulti('b')
    c.group()
    expect(c.isGrouped()).toBe(true)
    c.select(null)
    drag(c, 'a', 30)
    expect(c.selIds().sort()).toEqual(['a', 'b'])
    expect([c.layer('a')?.y, c.layer('b')?.y, c.layer('c')?.y]).toEqual([400, 400, 100])
    c.undo()
    expect(c.layer('b')?.y).toBe(100)
    c.ungroup()
    expect(c.layer('a')?.grp).toBeNull()
    c.undo()
    expect(c.layer('a')?.grp).toBeTruthy()
  })
  it('Shift-klikk tar med eller fjerner hele gruppen; laglisten velger ett lag', () => {
    const c = kit()
    c.select('a')
    c.toggleMulti('b')
    c.group()
    c.select('c')
    c.pointerDown(at(c, 'a'), true)
    expect(c.selIds().sort()).toEqual(['a', 'b', 'c'])
    c.pointerDown(at(c, 'b'), true)
    expect(c.selIds()).toEqual(['c'])
    c.select('b')
    expect(c.selIds()).toEqual(['b'])
  })
  it('kopier av en gruppe er en egen gruppe, og gruppen overlever lagring og åpning', () => {
    const c = kit()
    c.select('a')
    c.toggleMulti('b')
    c.group()
    const g = c.layer('a')?.grp
    c.dupSel()
    const ids = c.selIds()
    expect(ids).toHaveLength(2)
    expect(c.isGrouped()).toBe(true)
    expect(c.layer(ids[0] as string)?.grp).not.toBe(g)
    const back = cleanDoc(JSON.parse(JSON.stringify(c.s.doc)), (s) => s)
    expect(back?.layers.map((l) => l.grp ?? null)).toEqual(c.s.doc?.layers.map((l) => l.grp ?? null))
  })
})

describe('Thumbnail: Alt+dra', () => {
  it('originalen blir liggende, kopien dras og er valgt; ett angresteg; et klikk uten draing kopierer ikke', () => {
    const c = kit()
    const p = at(c, 'a')
    c.pointerDown(p, false, true)
    c.pointerUp()
    expect(c.s.doc?.layers).toHaveLength(3)
    drag(c, 'a', 50, true)
    expect(c.s.doc?.layers).toHaveLength(4)
    expect(c.layer('a')?.y).toBe(100)
    expect(c.selIds()).toEqual([c.s.doc?.layers[3]?.id])
    expect(c.s.doc?.layers[3]?.y).toBe(400)
    c.undo()
    expect(c.s.doc?.layers.map((l) => l.id)).toEqual(['a', 'b', 'c'])
  })
  it('koblede lag følger med kopien og kobles til den, ikke til originalen', () => {
    const c = kit()
    c.linkTo('b', 'a')
    c.select(null)
    drag(c, 'a', 50, true)
    const [ka, kb] = (c.s.doc?.layers ?? []).slice(3)
    expect(kb?.link).toBe(ka?.id)
    expect(c.layer('b')?.link).toBe('a')
    expect([c.layer('b')?.y, kb?.y]).toEqual([100, 400])
  })
})

describe('Thumbnail: valget følger det som finnes', () => {
  it('høyreklikk på et låst gruppelag i laglisten gjelder det laget, aldri de andre', () => {
    const c = kit()
    c.select('a')
    c.toggleMulti('b')
    c.group()
    c.setL('a', { lock: true })
    c.select(null)
    const a = c.layer('a') as Layer
    c.openContext(0, 0, { x: 0, y: 0 }, a, true)
    expect(c.selIds()).toEqual(['a'])
    expect(c.grpOf(a)).toContain('a')
  })
  it('Alt+dra av flere lag og Angre: ingen borte lag er valgt, og Escape gjør det samme', () => {
    const c = kit()
    c.select('a')
    c.toggleMulti('b')
    drag(c, 'a', 50, true)
    expect(c.s.doc?.layers).toHaveLength(5)
    c.undo()
    expect(c.selIds()).toEqual([])
    expect(c.copyLayers(false)).toBe(false)
    c.select('a')
    const g = c.beginGesture()
    c.pointerDown(at(c, 'a'), false, true)
    c.pointerMove({ x: 900, y: 900 }, 1, true, false)
    c.cancelGesture(g)
    expect(c.s.doc?.layers).toHaveLength(3)
    expect(c.selIds().every((id) => c.layer(id))).toBe(true)
  })
  it('skjelven Alt+klikk: en kopi som havner nøyaktig oppå originalen, beholdes ikke', () => {
    const c = kit()
    const p = at(c, 'a')
    const n = c.s.hist.length
    c.pointerDown(p, false, true)
    c.pointerMove({ x: p.x + 5, y: p.y + 2 }, 1, true, false)
    c.pointerUp()
    expect(c.s.doc?.layers).toHaveLength(3)
    expect(c.s.hist).toHaveLength(n)
  })
})
