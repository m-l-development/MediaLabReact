import { describe, expect, it } from 'vitest'
import { ThumbController, type Deps } from './controller'
import { emptyDoc, L, type ImageLayer } from './engine/model'

/**
 * F-27: «Fjern tomme kanter» etter «Beskjær bildet …» → «Bruk» skal arbeide på beskjæringen, ikke på hele originalen.
 * Rendererens alphaBox får gjeldende beskjæring (`within`); her en falsk renderer med samme regel som
 * engine/render.ts (shared/image/trim.ts) for en bred logo 2000 × 434: merket 20–219 × 30–399, teksten 500–1979 × 80–350.
 */
const NW = 2000
const NH = 434
const CONTENT = [{ x0: 20, x1: 220, y0: 30, y1: 400 }, { x0: 500, x1: 1980, y0: 80, y1: 350 }]
type Box = { cL?: number; cT?: number; cR?: number; cB?: number }
function alphaBox(_src: string | null, w?: Box | null) {
  const c = { cL: w?.cL || 0, cT: w?.cT || 0, cR: w?.cR || 0, cB: w?.cB || 0 }
  const r = { x0: c.cL * NW, x1: NW * (1 - c.cR), y0: c.cT * NH, y1: NH * (1 - c.cB) }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const k of CONTENT) {
    const a = Math.max(k.x0, r.x0), b = Math.min(k.x1, r.x1), t = Math.max(k.y0, r.y0), u = Math.min(k.y1, r.y1)
    if (a >= b || t >= u) continue
    x0 = Math.min(x0, a); x1 = Math.max(x1, b); y0 = Math.min(y0, t); y1 = Math.max(y1, u)
  }
  if (x1 < x0) return null
  const n = { cL: x0 / NW, cT: y0 / NH, cR: 1 - x1 / NW, cB: 1 - y1 / NH }
  return n.cL - c.cL + (n.cT - c.cT) + (n.cR - c.cR) + (n.cB - c.cB) < 0.001 ? null : n
}

function kit() {
  const calls: (Box | null | undefined)[] = []
  const deps = {
    storage: { get: () => null, set: () => undefined },
    images: { load: async () => undefined, loadAll: async () => undefined, get: () => ({ img: { naturalWidth: NW, naturalHeight: NH } }), onLoad: () => () => undefined },
    renderer: { snapshot: async () => '', alphaBox: (s: string | null, w?: Box | null) => { calls.push(w); return alphaBox(s, w) } },
    repo: { saveTpls: async () => undefined, saveCats: async () => undefined },
    confirm: () => true, prompt: () => null, t: (p: string) => p, onLocation: () => undefined, shared: null,
    // hver handling i et eget sekund (som en bruker): ellers slås like nøkler sammen i angreloggen
    now: (() => { let t = 0; return () => (t += 1000) })(),
  } as unknown as Deps
  const c = new ThumbController(deps)
  const d = emptyDoc()
  d.layers = [L('image', { id: 'logo', src: 'm:logo', x: 100, y: 100, w: 650, h: 141, fit: 'contain' })] as typeof d.layers
  ;(c as unknown as { set: (p: object) => void }).set({ ready: true, view: 'edit', doc: d, hist: [], fut: [] })
  const lay = () => c.layer('logo') as ImageLayer
  return { c, lay, calls }
}
const crop = (l: ImageLayer) => [l.cL || 0, l.cT || 0, l.cR || 0, l.cB || 0].map((v) => +v.toFixed(4))

describe('F-27 Thumbnail: trim etter beskjæring beholder beskjæringen', () => {
  it('beskjær til merket → Bruk → Fjern tomme kanter: bare merket, aldri utenfor beskjæringen', () => {
    const { c, lay, calls } = kit()
    c.openCrop('logo')
    c.setCropBox({ cL: 0, cT: 0, cR: 0.8, cB: 0 }) // bare de venstre 400 px (merket)
    c.closeCrop(true)
    expect(crop(lay())).toEqual([0, 0, 0.8, 0])
    c.trim('logo')
    expect(calls.at(-1)).toEqual({ cL: 0, cT: 0, cR: 0.8, cB: 0 })
    const [cl, ct, cr, cb] = crop(lay())
    expect(cl).toBeCloseTo(20 / NW, 4)
    expect(ct).toBeCloseTo(30 / NH, 4)
    expect(cr).toBeCloseTo(1 - 220 / NW, 4) // merket slutter ved 220: teksten kommer ikke tilbake
    expect(cb).toBeCloseTo(1 - 400 / NH, 4)
    expect(cr).toBeGreaterThanOrEqual(0.8)
  })

  it('«Fjern tomme kanter» i dialogen arbeider på rammen som står der', () => {
    const { c, calls } = kit()
    c.openCrop('logo')
    c.setCropBox({ cL: 0, cT: 0, cR: 0.8, cB: 0 })
    c.cropTrim()
    expect(calls.at(-1)).toEqual({ cL: 0, cT: 0, cR: 0.8, cB: 0 })
    expect(c.s.cropBox.cR).toBeCloseTo(1 - 220 / NW, 4)
  })

  it('rekkefølge og kombinasjon: trim → beskjær → trim, angre/gjør om, «Vis hele bildet» gir originalen', () => {
    const { c, lay } = kit()
    c.trim('logo') // hele logoen trimmes
    const t1 = crop(lay())
    expect(t1[0]).toBeCloseTo(20 / NW, 4)
    expect(t1[2]).toBeCloseTo(1 - 1980 / NW, 4)
    c.openCrop('logo')
    c.setCropBox({ ...c.s.cropBox, cR: 0.8 })
    c.closeCrop(true)
    c.trim('logo')
    const t2 = crop(lay())
    expect(t2[2]).toBeCloseTo(1 - 220 / NW, 4)
    c.undo()
    expect(crop(lay())[2]).toBe(0.8)
    c.redo()
    expect(crop(lay())).toEqual(t2)
    // trim igjen: ingenting å fjerne, beskjæringen står
    c.trim('logo')
    expect(crop(lay())).toEqual(t2)
    c.applyCropTo('logo', { cT: 0, cB: 0, cL: 0, cR: 0 })
    expect(crop(lay())).toEqual([0, 0, 0, 0])
  })
})
