import { describe, expect, it, vi } from 'vitest'
import type { MediaEntry } from './engine/render'

// testmiljøet har ikke lerret: den delte trim-målingen gir innholdet til en syntetisk bred logo (2000 × 434):
// merket 20–219 × 30–399, teksten 500–1979 × 80–350; samme regel (innenfor området) som shared/image/trim.ts
const CONTENT = [{ x0: 20, x1: 220, y0: 30, y1: 400 }, { x0: 500, x1: 1980, y0: 80, y1: 350 }]
vi.mock('../../shared/image/trim', () => ({
  opaqueBox: (_img: unknown, _iw: number, _ih: number, r: { x: number; y: number; w: number; h: number }) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const c of CONTENT) {
      const a = Math.max(c.x0, r.x), b = Math.min(c.x1, r.x + r.w), t = Math.max(c.y0, r.y), u = Math.min(c.y1, r.y + r.h)
      if (a >= b || t >= u) continue
      x0 = Math.min(x0, a); x1 = Math.max(x1, b); y0 = Math.min(y0, t); y1 = Math.max(y1, u)
    }
    return x1 < x0 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  },
}))

const { PhotoController } = await import('./controller')
const { imageLayer, newDoc } = await import('./engine/model')
const { cover, previewSize } = await import('./engine/render')
type PDeps = import('./controller').PDeps
type ImageLayer = import('./engine/model').ImageLayer

const S = 0.325 // logoen 2000 px bred → 650 px på lerretet
function setup(o: Partial<ImageLayer> = {}) {
  const m = new Map<string, string>()
  const putImage = vi.fn(async () => 'm:ny')
  const deps = { storage: { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) }, t: (p: string) => p, confirm: () => true, repo: { save: async () => 'p1', list: async () => [] }, putImage } as unknown as PDeps
  const c = new PhotoController(deps)
  const d = newDoc(1080, 1080, 'blank')
  d.layers = [...d.layers, imageLayer({ id: 'logo', src: 'm:logo', x: 540, y: 300, w: 2000 * S, h: 434 * S, ...o })]
  c.openDoc(d, null, true)
  ;(c as unknown as { M: { media: Map<string, MediaEntry> } }).M.media.set('m:logo', { img: {} as never, w: 2000, h: 434, url: '', cache: new Map() } as MediaEntry)
  c.set({ sel: 'logo' })
  const L = () => c.s.doc!.layers.find((q) => q.id === 'logo') as ImageLayer
  /** Kilderektangelet laget viser (cover). */
  const vis = () => { const l = L(); const r = cover(2000, 434, l.w, l.h, l.cz, l.cx, l.cy); return { x: r.sx, y: r.sy, w: r.sw, h: r.sh, s: r.s } }
  return { c, L, vis, putImage }
}

/** Beskjæring til merket (som eierens skjermbilde): kilde 0–400 × 0–434, samme skala. */
function cropToMark(l: ImageLayer): Partial<ImageLayer> {
  const w = 400 * S, h = 434 * S
  const cz = S / Math.max(w / 2000, h / 434)
  const mx = (2000 - 400) / 2
  return { w, h, cz, cx: (0 - mx) / mx, cy: 0, x: l.x - (l.w - w) / 2 }
}

describe('F-27/F-26 Photo: «Fjern tomme kanter» er ikke-destruktiv og arbeider på gjeldende beskjæring', () => {
  it('etter beskjæring til merket: bare merket (ikke teksten) – samme fil, samme skala, ingen ny fil', async () => {
    const { c, L, vis, putImage } = setup()
    c.patchL('logo', cropToMark(L()))
    const before = vis()
    await c.trimEdges()
    const v = vis()
    expect(L().src).toBe('m:logo')
    expect(putImage).not.toHaveBeenCalled()
    expect(v.s).toBeCloseTo(before.s, 9)
    expect(v.x).toBeCloseTo(20, 6)
    expect(v.y).toBeCloseTo(30, 6)
    expect(v.w).toBeCloseTo(200, 6)
    expect(v.h).toBeCloseTo(370, 6)
  })

  it('uten beskjæring: rammen rundt alt innhold; posisjonen på lerretet er uendret (innholdet står stille)', async () => {
    const { c, L, vis } = setup()
    const l0 = L()
    await c.trimEdges()
    const v = vis()
    expect([v.x, v.y, v.w, v.h].map((n) => Math.round(n))).toEqual([20, 30, 1960, 370])
    // venstre kant av merket ligger på samme sted på lerretet før og etter
    const left0 = l0.x - l0.w / 2 + 20 * S
    expect(L().x - L().w / 2).toBeCloseTo(left0, 6)
  })

  it('gjentatt trim, «Vis hele bildet» viser originalen, og ett angresteg', async () => {
    const { c, L, vis } = setup()
    c.patchL('logo', cropToMark(L()))
    const steps = () => (c as unknown as { past: unknown[] }).past.length
    const n0 = steps()
    await c.trimEdges()
    expect(steps()).toBe(n0 + 1)
    const once = vis()
    await c.trimEdges()
    expect(vis()).toEqual(once)
    c.showWhole()
    expect(L().w / L().h).toBeCloseTo(2000 / 434, 6)
    expect([L().cz, L().cx, L().cy]).toEqual([1, 0, 0])
    c.undo()
    expect(vis()).toEqual(once)
  })
})

describe('F-26: mellomlageret i visningen har nok piksler for beskårne bilder', () => {
  it('beskåret del av en bred logo: minst tegneskalaen (før: 768 når 1600 trengtes)', () => {
    const w = 227, h = 157, cz = S / Math.max(w / 2000, h / 434)
    const need = 2000 * S * 2.46
    expect(previewSize(2000, 434, w, h, cz, 2.46, 2000)).toBeGreaterThanOrEqual(Math.min(2000 * 1.0, need))
    // gammel formel: max(w,h) × scale × cz × 1,15
    expect(Math.ceil((Math.max(w, h) * 2.46 * cz * 1.15) / 256) * 256).toBeLessThan(need)
  })
  it('ubeskåret bilde: som før (samme form = samme tall, taket = preview)', () => {
    for (const [w, h, sc] of [[650, 141, 2.46], [400, 400 * 434 / 2000, 1], [1080, 234, 3]] as const) {
      const old = Math.min(2000, Math.max(256, Math.ceil((Math.max(w, h) * sc * 1.15) / 256) * 256))
      expect(previewSize(2000, 434, w, h, 1, sc, 2000)).toBe(old)
    }
  })
  it('lite utsnitt av et stort bilde: taket gjelder den synlige delen, høyst 4096', () => {
    const v = previewSize(6000, 4000, 400, 400, (400 / 750) / Math.max(400 / 6000, 400 / 4000), 2.46, 2000)
    expect(v).toBe(4096)
  })
})

describe('S-P-05: masken (penselarbeid) går ikke tapt ved «Fjern tomme kanter» og Angre', () => {
  it('maske → trim → angre → gjør om: masken og maskenøkkelen er der hele tiden', async () => {
    const { c, L } = setup({ mask: 'mk1' })
    const M = (c as unknown as { M: { masks: Map<string, { c: unknown; v: number }> } }).M
    const canvas = { width: 2000, height: 434 }
    M.masks.set('logo', { c: canvas, v: 3 })
    await c.trimEdges()
    expect(L().mask).toBe('mk1')
    expect(M.masks.get('logo')?.c).toBe(canvas)
    c.undo()
    expect(L().mask).toBe('mk1')
    expect(M.masks.get('logo')?.c).toBe(canvas)
    c.redo()
    expect(L().mask).toBe('mk1')
    expect(M.masks.get('logo')?.c).toBe(canvas)
  })
})
