import { describe, expect, it } from 'vitest'
import { addCopies, depthOf, followEdge, frontFor, frontOf, keepCuts, paints, reid, setDepth, syncFront, withFronts, type Front } from './front'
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

describe('tittelen er aldri dekket av toningen, og tekst som står sammen får samme farge', () => {
  const low = () => {
    const d = doc()
    return { ...d, layers: d.layers.map((L) => (L.type === 'text' ? { ...L, y: d.h * (L.id === 't' ? 0.72 : 0.9) } : L)) } as ReturnType<typeof doc>
  }
  it('ingen toning ligger mellom motivet og toppen av laglisten når den når tittelen', () => {
    for (const v of [20, 90, 130, 180, 245]) {
      const base = low()
      const T = titleOver(base, 'b')!
      const r = refit(base, 'b', probe(v, [0.45, 0.25, 0.6, 0.95], 60), { ...ink(), pts: ink().pts.map(([x, y]) => [x, y + T.y - (titleOver(doc(), 'b')?.y ?? 0)]) }, { crop: true })
      const ti = r.doc.layers.findIndex((L) => L.id === T.id)
      for (const [i, L] of r.doc.layers.entries()) if (L.type === 'shape' && L.tone && i > ti) expect(L.y - L.h / 2).toBeGreaterThanOrEqual(T.y)
      const cs = new Set(r.doc.layers.flatMap((L) => (L.type === 'text' && L.autoC ? [L.color] : [])))
      if (r.doc.layers.some((L) => L.type === 'shape' && L.tone)) expect(cs.size).toBe(1)
    }
  })
})
describe('kanten på masken', () => {
  const w = 60, h = 60
  const px = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) px.set(i % w < 30 ? [20, 20, 20, 255] : [230, 230, 230, 255], i * 4)
  it('usikre deler forsvinner, sikre deler blir hele', () => {
    const flat = (v: number) => followEdge(px, new Uint8ClampedArray(w * h).fill(v), w, h)[30 * w + 10]
    expect([0, 50, 210, 255].map(flat)).toEqual([0, 0, 255, 255])
  })
  it('en maske som er litt feil, legger seg etter kanten i bildet', () => {
    // motivet er de mørke 30 kolonnene, men masken slutter ett piksel for sent
    const a = new Uint8ClampedArray(w * h).map((_, i) => (i % w < 31 ? 255 : 0))
    const o = followEdge(px, a, w, h)
    expect(o[30 * w + 28]).toBeGreaterThan(235)
    expect(o[30 * w + 30]).toBeLessThan(128)
    expect(o[30 * w + 32]).toBeLessThan(40)
  })
})

describe('valg per tekst: foran, bak et objekt eller av', () => {
  const T = (d: PdDoc, id: string) => d.layers.find((l) => l.id === id) as TextLayer
  const nf = (): Front => ({ ...imageLayer({ src: 'm:eget', cutSrc: 'm:a', locked: true }), id: 'n', cutOf: 'b', own: true })
  it('én tekst endres, de andre beholder sitt', () => {
    const d = doc()
    expect(depthOf(d, T(d, 't'))).toBe('behind')
    expect(depthOf(d, T(d, 'u'))).toBe('front')
    const both = setDepth(d, 'u', 'behind', frontOf(d, 'b') as Front)
    expect([depthOf(both, T(both, 't')), depthOf(both, T(both, 'u'))]).toEqual(['behind', 'behind'])
    const one = setDepth(both, 't', 'off')
    expect([depthOf(one, T(one, 't')), depthOf(one, T(one, 'u'))]).toEqual(['off', 'behind'])
    const back = setDepth(one, 't', 'front')
    expect(T(back, 't')).not.toHaveProperty('noCut')
  })
  it('hver tekst kan stå bak sitt eget objekt', () => {
    const d = setDepth(doc(), 'u', 'behind', nf())
    expect(frontFor(d, 't')?.src).toBe('m:cut')
    expect(frontFor(d, 'u')?.src).toBe('m:eget')
  })
  it('når ingen tekst står bak motivet, fjernes det, og en slettet tekst rydder etter seg', () => {
    expect(setDepth(doc(), 't', 'front').layers.some((l) => l.id === 'f')).toBe(false)
    const d = setDepth(doc(), 'u', 'behind', nf())
    expect(syncFront({ ...d, layers: d.layers.filter((l) => l.id !== 'u') }).layers.some((l) => l.id === 'n')).toBe(false)
  })
  it('nye ID-er: listen følger tekstene', () => {
    const l = reid(setDepth(doc(), 'u', 'behind', nf()).layers)
    const F = l.find((q) => q.type === 'image' && q.src === 'm:eget') as Front
    expect(F.behind).toEqual([l.find((q) => q.type === 'text' && q.text === 'Kl. 11')?.id])
  })
  it('kopi av bilde og tekst: teksten står bak motivet også i kopien, og originalen er uendret', () => {
    for (const d of [doc(), setDepth(doc(), 'u', 'behind', nf())]) {
      const src = withFronts(d, new Set(['b', 't']))
      const from = new Map<string, string>()
      const copies = src.map((L) => { from.set('k' + L.id, L.id); return { ...L, id: 'k' + L.id } })
      const r = syncFront(addCopies(d, copies, from))
      expect(depthOf(r, T(r, 'kt'))).toBe('behind')
      expect(frontFor(r, 'kt')?.cutOf).toBe('kb')
      expect(frontFor(r, 't')?.id).toBe('f')
      expect(frontFor(r, 't')?.behind ?? []).not.toContain('kt')
    }
  })
  it('kopi av bare teksten står bak samme motiv, og motivet kopieres ikke', () => {
    const d = doc()
    const src = withFronts(d, new Set(['t', 'f']))
    expect(src.map((L) => L.id)).toEqual(['t'])
    const r = syncFront(addCopies(d, [{ ...src[0]!, id: 'kt' }], new Map([['kt', 't']])))
    expect(frontFor(r, 'kt')?.id).toBe('f')
    expect(frontFor(r, 't')?.id).toBe('f')
  })
  it('retusjert bilde: motivet beholdes, også det brukeren valgte selv', () => {
    const d = setDepth(doc(), 'u', 'behind', nf())
    const r = syncFront(keepCuts({ ...d, layers: d.layers.map((L) => (L.id === 'b' ? { ...L, src: 'm:retusj' } as ImageLayer : L)) }, 'b', 'm:retusj'))
    expect([depthOf(r, T(r, 't')), depthOf(r, T(r, 'u'))]).toEqual(['behind', 'behind'])
  })
  it('motivet males rett på teksten bare når fargene i utklippet er de man ser', () => {
    const F: Front = { ...nf(), clean: true, behind: ['tone', 't', 'u'] }
    const d = { ...doc(), layers: [...doc().layers, F] }
    const edit = (id: string, p: object) => ({ ...d, layers: d.layers.map((L) => (L.id === id ? ({ ...L, ...p } as typeof L) : L)) })
    expect(paints(d, F, 'u')).toBe(true)
    expect(paints(d, { ...F, clean: false }, 'u')).toBe(false)
    expect(paints(edit('b', { op: 0.5 }), F, 'u')).toBe(false)
    expect(paints(d, { ...F, behind: ['u'] }, 'u')).toBe(false)
    expect(keepCuts(d, 'b', 'm:ny').layers.find((L) => L.id === 'n')).toMatchObject({ clean: false, src: 'm:eget' })
  })
  it('nytt bilde: eget valg beholdes og utsnittet røres ikke; «Av» beholder fargen', () => {
    const d = setDepth(setDepth(doc({ cz: 1.3, cx: 0.2 }), 'u', 'behind', nf()), 't', 'off')
    const r = refit(d, 'b', probe(245, [0, 0, 1, 1]), ink(), { crop: true })
    expect(frontFor(r.doc, 'u')?.src).toBe('m:eget')
    expect(r.doc.layers.find((l) => l.id === 'b')).toMatchObject({ cz: 1.3, cx: 0.2 })
    expect(txt(r.doc, 't').color).toBe(LIGHT)
    expect(r.doc.layers.some((l) => l.type === 'shape' && l.tone === 'top')).toBe(true)
  })
  it('ny toning ligger også bak et motiv med egen liste', () => {
    const d = setDepth(doc(), 'u', 'behind', nf())
    const r = refit(d, 'b', probe(128, [0.45, 0.25, 0.6, 0.95], 110), ink(), { crop: false })
    const tones = r.doc.layers.filter((l) => l.type === 'shape' && l.tone).map((l) => l.id)
    expect(tones.length).toBeGreaterThan(0)
    expect(frontFor(r.doc, 't')?.behind).toEqual(expect.arrayContaining([tones[0]]))
  })
})
