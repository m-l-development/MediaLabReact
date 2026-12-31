import { describe, expect, it } from 'vitest'
import { frontOf, reid, syncFront } from './front'
import { imageLayer, shapeLayer, textLayer, type ImageLayer, type PdDoc, type TextLayer } from './model'
import { areaContrast, covered, DARK, LIGHT, refit, titleOver, type Ink, type Probe } from './readable'
import { loadLibrary } from './templates'

const base = (o: Partial<ImageLayer> = {}) => ({ ...imageLayer({ src: 'm:a', x: 500, y: 500, w: 1000, h: 1000 }), id: 'b', ...o })
const doc = (o: Partial<ImageLayer> = {}): PdDoc => ({
  id: 'd', name: '', w: 1000, h: 1000, bg: '#222222', created: 0, updated: 0,
  layers: [
    base(o),
    { ...shapeLayer({ x: 500, y: 200, w: 1000, h: 400, tone: 'top' }), id: 'tone' },
    { ...textLayer({ text: 'KAFFE', x: 500, y: 200, size: 300, color: LIGHT, autoC: LIGHT }), id: 't' },
    { ...imageLayer({ src: 'm:cut', cutOf: 'b', cutSrc: 'm:a', locked: true, x: 500, y: 500, w: 1000, h: 1000 }), id: 'f' },
    { ...textLayer({ text: 'Kl. 11', x: 500, y: 900, size: 60, color: LIGHT, autoC: LIGHT }), id: 'u' },
  ],
})
/** Et ensfarget bilde med et motiv (kvadrat) på (x0…x1, y0…y1) i andeler. */
function probe(v: number, sub: [number, number, number, number] | null, noise = 0): Probe {
  const w = 100, h = 100
  const px = new Uint8ClampedArray(w * h * 4)
  const subject = sub ? new Float32Array(w * h) : null
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    const c = v + (noise ? ((x * 7 + y * 13) % 2 ? noise : -noise) : 0)
    px.set([c, c, c, 255], i * 4)
    if (sub && subject) subject[i] = x / w >= sub[0] && x / w < sub[2] && y / h >= sub[1] && y / h < sub[3] ? 1 : 0
  }
  return { w, h, W: 1000, H: 1000, px, subject }
}
const ink = (): Ink => {
  const pts: [number, number][] = []
  for (let y = 100; y < 300; y += 10) for (let x = 100; x < 900; x += 10) pts.push([x, y])
  return { pts, x0: 100, x1: 900, n: 5 }
}
const txt = (d: PdDoc, id: string) => d.layers.find((l) => l.id === id) as TextLayer

describe('tekst bak motivet: utklippet følger bildet', () => {
  it('uendret dokument gir samme objekt; nytt utsnitt og ny farge følger med', () => {
    const d = doc()
    expect(syncFront(d)).toBe(d)
    const m = { ...d, layers: d.layers.map((l) => (l.id === 'b' ? { ...l, cz: 1.4, cx: 0.3, hidden: true } as ImageLayer : l)) }
    expect(frontOf(syncFront(m), 'b')).toMatchObject({ cz: 1.4, cx: 0.3, hidden: true, src: 'm:cut' })
  })
  it('byttet bilde tømmer utklippet, og et slettet bilde tar det med seg', () => {
    const d = doc()
    expect(frontOf(syncFront({ ...d, layers: d.layers.map((l) => (l.id === 'b' ? { ...l, src: 'm:ny' } as ImageLayer : l)) }), 'b')?.src).toBe(null)
    expect(syncFront({ ...d, layers: d.layers.filter((l) => l.id !== 'b') }).layers.some((l) => l.id === 'f')).toBe(false)
  })
  it('nye ID-er beholder koblingen', () => {
    const l = reid(doc().layers)
    expect((l[3] as ImageLayer).cutOf).toBe(l[0]?.id)
    expect(l[0]?.id).not.toBe('b')
  })
})

describe('lesbar tekst når bildet byttes', () => {
  it('motiv som dekker litt av ordet: teksten står bak', () => {
    const r = refit(doc(), 'b', probe(60, [0.45, 0.25, 0.6, 0.95]), ink(), { crop: true })
    expect(r.behind).toBe(true)
    expect(frontOf(r.doc, 'b')?.src).toBe('m:cut')
  })
  it('motiv som dekker for mye, eller ikke når ordet: teksten står foran', () => {
    for (const s of [[0, 0, 1, 1], [0.4, 0.9, 0.6, 1]] as [number, number, number, number][]) {
      const r = refit(doc(), 'b', probe(60, s), ink(), { crop: false })
      expect(r.behind).toBe(false)
      expect(frontOf(r.doc, 'b')?.src).toBe(null)
    }
  })
  it('lyst, mørkt, grått og urolig bilde: alltid lesbar farge, med toning bare der den trengs', () => {
    for (const [v, n] of [[245, 0], [15, 0], [128, 0], [128, 110], [200, 50], [70, 60]] as const) {
      const r = refit(doc(), 'b', probe(v, null, n), ink(), { crop: true })
      const c = txt(r.doc, 't').color
      expect([LIGHT, DARK]).toContain(c)
      const tones = r.doc.layers.filter((l) => l.type === 'shape' && l.tone)
      const lo = ((v - n) / 255) ** 2.2, hi = ((v + n) / 255) ** 2.2
      const raw = areaContrast(c, { lo, hi, mean: (lo + hi) / 2, sd: 0, rgb: [v, v, v], subject: 0 })
      if (raw >= 4.8) expect(tones, `${v}/${n}`).toHaveLength(0)
      if (raw < 4) expect(tones.length, `${v}/${n}`).toBeGreaterThan(0)
    }
  })
  it('en farge brukeren har valgt selv, endres ikke', () => {
    const d = doc()
    const own = { ...d, layers: d.layers.map((l) => (l.id === 't' ? { ...l, color: '#ff8800' } as TextLayer : l)) }
    expect(txt(refit(own, 'b', probe(245, null), ink(), { crop: true }).doc, 't').color).toBe('#ff8800')
  })
  it('i malene: motivet dekker aldri mer av tittelen enn grensen, og tittelen finnes', async () => {
    for (const t of await loadLibrary()) {
      const b = t.doc.layers.find((l) => l.type === 'image' && !l.cutOf)
      expect(b && titleOver(t.doc, b.id), t.id).toBeTruthy()
    }
    expect(covered(probe(0, null), () => 0, ink())).toEqual({ all: 0, worst: 0 })
  })
})
