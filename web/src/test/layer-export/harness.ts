/**
 * Testoppsett for eksport av enkeltlag (e2e/layer-export.spec.ts). Lastes i nettleseren fra utviklingsserveren
 * (`import('/app/src/test/layer-export/harness.ts')`), så tegningen skjer med de ekte motorene og fontene.
 *
 * For hvert tilfelle: lag et dokument, eksporter laget/gruppen (samme kode som lagmenyen), og kontroller
 *  - at ingenting er kuttet: samme lag tegnet med samme renderer på et stort lerret (uten den nye modulen) har nøyaktig
 *    samme alfa-boks og de samme pikslene;
 *  - at bildet er stramt: alfa > 0 i alle fire kantrader/-kolonner (ingen tom kant);
 *  - mot lerretsgjengivelsen: hele dokumentet tegnet med bakgrunn = bakgrunnen + eksportbildet (avvik per kanal);
 *  - at dokumentet er urørt (dyp likhet før/etter).
 */
import { alphaBounds, renderLayerImage, type LayerExportSpec, type LayerImage } from '../../shared/export/layer-export'
import { photoExportIds, photoLayerSpec } from '../../features/photo-design/engine/layer-export'
import { glowLayer, imageLayer, shapeLayer, textLayer, type PdDoc, type PdLayer } from '../../features/photo-design/engine/model'
import { loadImg, render as pdRender, docFonts, pdStyledReady, type Media } from '../../features/photo-design/engine/render'
import { thumbExportIds, thumbLayerSpec } from '../../features/thumbnail-studio/engine/layer-export'
import { ImageCache } from '../../features/thumbnail-studio/engine/images'
import { emptyDoc, L as tL, type Doc, type Layer } from '../../features/thumbnail-studio/engine/model'
import { ensureFonts, Renderer } from '../../features/thumbnail-studio/engine/render'
import { freeCanvas } from '../../shared/lib/free-canvas'

export interface CaseResult {
  name: string
  w: number
  h: number
  scale: number
  box: { x: number; y: number; w: number; h: number }
  /** Laget går utenfor dokumentet (skygge utenfor rammen). */
  outside: boolean
  /** Alfa > 0 i øverste/nederste rad og venstre/høyre kolonne. */
  tight: boolean
  /** Referansen (stort lerret, samme renderer) har samme alfa-boks. */
  sameBox: boolean
  refBox: { x: number; y: number; w: number; h: number } | null
  /** Største avvik per kanal mot referansen, og antall avvikende piksler. */
  refMax: number
  refDiff: number
  /** Piksler med avvik over 8 nivåer mot referansen. */
  refBad: number
  /** Mot dokumentet tegnet med bakgrunn (bare innenfor dokumentet): største avvik per kanal og andel piksler > 3. */
  docMax: number
  docBad: number
  docPx: number
  unchanged: boolean
  /** Andel piksler med 0 < alfa < 255 (kantutjevning/gjennomsiktighet) og helt gjennomsiktige. */
  semi: number
  clear: number
  ids: number
  /** Enkel fingeravtrykk av pikslene (skiller fonter/vekter). */
  hash: number
  /** Største avvik mot referansen: x, y, rgba (eksport), rgba (referanse). */
  firstDiff: number[] | null
  /** Lagbildet som PNG (data-URL) til visuell kontroll. */
  png: string
}

function mk(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** Testbilde: fargeflater og en gjennomsiktig sirkel (alfa i kilden). */
export async function testImage(w = 640, h = 480, alphaHole = true): Promise<Blob> {
  const c = mk(w, h)
  const g = c.getContext('2d')!
  const gr = g.createLinearGradient(0, 0, w, h)
  gr.addColorStop(0, '#e4411f')
  gr.addColorStop(0.5, '#f5b800')
  gr.addColorStop(1, '#0495c0')
  g.fillStyle = gr
  g.fillRect(0, 0, w, h)
  g.fillStyle = '#1a1a1a'
  for (let i = 0; i < 8; i++) g.fillRect((i * w) / 8, 0, 6, h)
  if (alphaHole) {
    g.globalCompositeOperation = 'destination-out'
    g.beginPath()
    g.arc(w * 0.7, h * 0.35, Math.min(w, h) * 0.18, 0, Math.PI * 2)
    g.fill()
  }
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  freeCanvas(c)
  return b!
}

function hashOf(d: Uint8ClampedArray): number {
  let h = 0
  for (let i = 0; i < d.length; i += 4 * 13) h = (h * 31 + d[i]! * 3 + d[i + 1]! * 5 + d[i + 2]! * 7 + d[i + 3]!) | 0
  return h
}

/**
 * Felles kontroll. `drawRef(g, s, ox, oy)` tegner de samme lagene direkte med studioets renderer (uten den nye modulen);
 * `drawDoc(g, s)` tegner hele dokumentet med bakgrunn i skala s (som vanlig eksport); `drawBg(g, s)` bare bakgrunnen.
 */
async function check(name: string, spec: LayerExportSpec, docW: number, docH: number, drawRef: LayerExportSpec['draw'], drawDoc: (g: CanvasRenderingContext2D, s: number) => void | Promise<void>, drawBg: (g: CanvasRenderingContext2D, s: number) => void, before: string, after: () => string, ids: number): Promise<CaseResult> {
  const im = (await renderLayerImage(spec)) as LayerImage
  if (!im) throw new Error(`${name}: tomt bilde`)
  const c = im.canvas
  const g = c.getContext('2d', { willReadFrequently: true })!
  const W = c.width
  const H = c.height
  const d = g.getImageData(0, 0, W, H).data
  const a = (x: number, y: number) => d[(y * W + x) * 4 + 3]!
  let top = false, bot = false, lef = false, rig = false
  for (let x = 0; x < W; x++) {
    if (a(x, 0)) top = true
    if (a(x, H - 1)) bot = true
  }
  for (let y = 0; y < H; y++) {
    if (a(0, y)) lef = true
    if (a(W - 1, y)) rig = true
  }
  let semi = 0, clear = 0
  for (let i = 3; i < d.length; i += 4) {
    if (d[i] === 0) clear++
    else if (d[i]! < 255) semi++
  }
  const s = im.scale
  // referanse: samme lag på et stort lerret med 1500 px marg, i samme pikselrutenett
  const M = 1500
  const RW = W + 2 * M
  const RH = H + 2 * M
  const rc = mk(RW, RH)
  const rg = rc.getContext('2d', { willReadFrequently: true })!
  await drawRef(rg, s, im.px.x - M, im.px.y - M)
  const refBox = alphaBounds(rg, RW, RH)
  const sameBox = !!refBox && refBox.x === M && refBox.y === M && refBox.w === W && refBox.h === H
  const rd = rg.getImageData(M, M, W, H).data
  // avvik i forhåndsmultiplisert farge (det som faktisk vises): fargen i en nesten gjennomsiktig piksel (alfa 1) er
  // ikke synlig og kan ikke sammenlignes direkte
  let refMax = 0, refDiff = 0, refBad = 0
  let firstDiff: number[] | null = null
  for (let q = 0; q < d.length; q += 4) {
    const ea = d[q + 3]!, ra = rd[q + 3]!
    let v = Math.abs(ea - ra)
    for (let k = 0; k < 3; k++) v = Math.max(v, Math.abs(Math.round((d[q + k]! * ea) / 255) - Math.round((rd[q + k]! * ra) / 255)))
    if (v > refMax) {
      refMax = v
      firstDiff = [(q / 4) % W, Math.floor(q / 4 / W), ...d.slice(q, q + 4), ...rd.slice(q, q + 4)]
    }
    if (v) refDiff++
    if (v > 8) refBad++
  }
  freeCanvas(rc)
  // lerretsgjengivelsen: dokumentet med bakgrunn i skala s (som vanlig eksport). Bakgrunnen + lagbildet skal gi det samme
  // innenfor dokumentet.
  const FW = Math.round(docW * s)
  const FH = Math.round(docH * s)
  const fc = mk(FW, FH)
  const fg = fc.getContext('2d', { willReadFrequently: true })!
  await drawDoc(fg, s)
  const bc = mk(FW, FH)
  const bgc = bc.getContext('2d', { willReadFrequently: true })!
  drawBg(bgc, s)
  bgc.drawImage(c, im.px.x, im.px.y)
  const x0 = Math.max(0, im.px.x), y0 = Math.max(0, im.px.y)
  const x1 = Math.min(FW, im.px.x + W), y1 = Math.min(FH, im.px.y + H)
  let docMax = 0, docBad = 0, docPx = 0
  if (x1 > x0 && y1 > y0) {
    const full = fg.getImageData(x0, y0, x1 - x0, y1 - y0).data
    const comp = bgc.getImageData(x0, y0, x1 - x0, y1 - y0).data
    for (let i = 0; i < full.length; i += 4) {
      let m = 0
      for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(full[i + k]! - comp[i + k]!))
      docPx++
      if (m > docMax) docMax = m
      if (m > 8) docBad++
    }
  }
  freeCanvas(fc)
  freeCanvas(bc)
  const res: CaseResult = {
    name, w: W, h: H, scale: s, box: im.box,
    outside: im.box.x < 0 || im.box.y < 0 || im.box.x + im.box.w > docW || im.box.y + im.box.h > docH,
    tight: top && bot && lef && rig, sameBox, refBox, refMax, refDiff, refBad, docMax, docBad, docPx,
    unchanged: after() === before, semi: semi / (W * H), clear: clear / (W * H), ids, hash: hashOf(d), firstDiff, png: c.toDataURL('image/png'),
  }
  freeCanvas(c)
  return res
}

// ---------- Photo ----------

const BG = '#20304a'

function pdDoc(layers: PdLayer[], w = 1080, h = 1080): PdDoc {
  return { id: 'test', name: 'Testplakat', w, h, bg: BG, layers } as unknown as PdDoc
}

export async function photoCases(only?: string[]): Promise<CaseResult[]> {
  const media: Media = { media: new Map(), masks: new Map() }
  const img = await loadImg(await testImage())
  media.media.set('m:test', img)
  const cases: [string, PdLayer[], string][] = []
  const t = (o: Partial<Extract<PdLayer, { type: 'text' }>>) => textLayer(o)
  cases.push(['photo-tekst-archivo-400', [t({ id: 'a', text: 'Mønster Åpen 400', font: 'Archivo', weight: 400, size: 90, color: '#ffffff' })], 'a'])
  cases.push(['photo-tekst-archivo-900', [t({ id: 'a', text: 'Mønster Åpen 400', font: 'Archivo', weight: 900, size: 90, color: '#ffffff' })], 'a'])
  cases.push(['photo-tekst-anton', [t({ id: 'a', text: 'Mønster Åpen 400', font: 'Anton', weight: 400, size: 90, color: '#ffffff' })], 'a'])
  cases.push(['photo-tekst-playfair-kursiv', [t({ id: 'a', text: 'Kursiv tekst', font: 'Playfair Display', weight: 700, italic: true, size: 110, color: '#f5b82c' })], 'a'])
  cases.push(['photo-tekst-skygge-gradient-strek', [t({ id: 'a', text: 'SKYGGE', font: 'Anton', weight: 400, size: 180, color: '#ffffff', shadow: 90, strokeW: 6, strokeC: '#000000', paint: [{ k: 'lin', x1: 0, y1: 0, x2: 600, y2: 200, st: [[0, '#ff3b30'], [1, '#3d8bff']] }], shadows: [{ x: 30, y: 40, b: 50, c: 'rgba(255,0,180,0.8)' }] } as never)], 'a'])
  cases.push(['photo-bilde-beskjaering-maske', [imageLayer({ id: 'a', src: 'm:test', x: 500, y: 520, w: 700, h: 500, cz: 1.8, cx: 0.4, cy: -0.3, cshape: 'star', rot: 12 })], 'a'])
  cases.push(['photo-bilde-hjorner-polygon', [imageLayer({ id: 'a', src: 'm:test', x: 540, y: 540, w: 640, h: 480, radii: [80, 80, 20, 20, 120, 120, 0, 0], poly: [0.1, 0, 1, 0.1, 0.9, 1, 0, 0.85], shadows: [{ x: 0, y: 20, b: 40, c: 'rgba(0,0,0,0.7)' }] })], 'a'])
  cases.push(['photo-form-avrundet-gjennomsiktig', [shapeLayer({ id: 'a', kind: 'rect', radii: [60, 60, 60, 60, 60, 60, 60, 60], x: 540, y: 540, w: 600, h: 360, op: 0.5, fill: '#f5b82c', fill2: '#e84393', gAng: 45, strokeW: 10, strokeC: '#ffffff' })], 'a'])
  cases.push(['photo-gruppe', [shapeLayer({ id: 'a', kind: 'ellipse', x: 400, y: 400, w: 300, h: 300, fill: '#0495c0', grp: 'g1' }), t({ id: 'b', text: 'Gruppe', x: 600, y: 600, size: 120, grp: 'g1' }), shapeLayer({ id: 'c', kind: 'rect', x: 900, y: 200, w: 100, h: 100, fill: '#ffffff' })], 'b'])
  cases.push(['photo-skygge-utenfor-rammen', [shapeLayer({ id: 'a', kind: 'rect', x: 1000, y: 1000, w: 300, h: 300, fill: '#7b3fe4', shadows: [{ x: 260, y: 220, b: 140, s: 30, c: 'rgba(0,0,0,0.9)' }, { x: -40, y: -40, b: 90, c: 'rgba(245,184,44,0.9)' }] })], 'a'])
  cases.push(['photo-tynn-rotert-linje', [shapeLayer({ id: 'a', kind: 'rect', x: 540, y: 540, w: 24, h: 900, rot: 33, fill: '#ffffff' })], 'a'])
  cases.push(['photo-glod', [glowLayer({ id: 'a', x: 540, y: 400, w: 700, h: 500, color: '#f5b82c' })], 'a'])
  cases.push(['photo-bred-lav', [shapeLayer({ id: 'a', kind: 'rect', x: 540, y: 540, w: 1060, h: 40, fill: '#e4411f' })], 'a'])
  const out: CaseResult[] = []
  for (const [name, layers, id] of cases) {
    if (only && !only.includes(name)) continue
    const doc = pdDoc(layers)
    await docFonts(doc)
    const before = JSON.stringify(doc)
    const ids = photoExportIds(doc, id, [])
    const spec = photoLayerSpec(doc, ids, media)!
    const sub: PdDoc = { ...doc, layers: doc.layers.filter((q) => ids.includes(q.id)), bg: null }
    const drawRef: LayerExportSpec['draw'] = async (g, s, ox, oy) => {
      await pdStyledReady(sub, s, media)
      pdRender(g, sub, s, media, { full: true, noPh: true, transparent: true, ox, oy })
    }
    // lerretsgjengivelsen: hele dokumentet (alle lag, med bakgrunn) som vanlig eksport
    const drawDoc = (g: CanvasRenderingContext2D, s: number) => pdRender(g, doc, s, media, { full: true, noPh: true })
    const drawBg = (g: CanvasRenderingContext2D, s: number) => pdRender(g, { ...doc, layers: [] }, s, media, { full: true, noPh: true })
    out.push(await check(name, spec, doc.w, doc.h, drawRef, drawDoc, drawBg, before, () => JSON.stringify(doc), ids.length))
  }
  return out
}

// ---------- Thumbnail ----------

export async function thumbCases(only?: string[]): Promise<CaseResult[]> {
  const blob = await testImage()
  const images = new ImageCache(async (src) => (src === 'm:test' ? blob : null))
  const renderer = new Renderer(images)
  const base = emptyDoc()
  base.bg = { ...base.bg, type: 'color', color: BG } as Doc['bg']
  const cases: [string, Layer[], string, string[]][] = []
  cases.push(['thumb-tekst-montserrat-400', [tL('text', { id: 'a', text: 'Mønster Åpen', font: 'Montserrat', weight: 400, size: 110, fit: false, x: 300, y: 300, w: 1000, h: 160 })], 'a', []])
  cases.push(['thumb-tekst-montserrat-900', [tL('text', { id: 'a', text: 'Mønster Åpen', font: 'Montserrat', weight: 900, size: 110, fit: false, x: 300, y: 300, w: 1000, h: 160 })], 'a', []])
  cases.push(['thumb-tekst-anton-skygge-strek-gradient', [tL('text', { id: 'a', text: 'SKYGGE', font: 'Anton', weight: 400, size: 200, fit: false, x: 200, y: 300, w: 1000, h: 260, shadow: 1, stroke: 8, strokeColor: '#000000', paint: [{ k: 'lin', x1: 0, y1: 0, x2: 1000, y2: 260, st: [[0, '#ff3b30'], [1, '#3d8bff']] }], shadows: [{ x: 40, y: 30, b: 60, c: 'rgba(255,0,180,0.8)' }] })], 'a', []])
  cases.push(['thumb-bilde-beskjaering-ellipse-kant', [tL('image', { id: 'a', src: 'm:test', x: 400, y: 200, w: 600, h: 600, shape: 'ellipse', cL: 0.1, cT: 0.05, cR: 0.2, cB: 0.1, zoom: 1.4, px: 0.3, py: 0.6, border: 12, borderColor: '#ffffff', shadow: 0.8 })], 'a', []])
  cases.push(['thumb-bilde-avrundet-rotert', [tL('image', { id: 'a', src: 'm:test', x: 700, y: 300, w: 640, h: 400, shape: 'rounded', radius: 60, rot: -14 })], 'a', []])
  cases.push(['thumb-form-avrundet-gjennomsiktig', [tL('shape', { id: 'a', kind: 'rounded', radius: 70, x: 500, y: 300, w: 700, h: 400, op: 0.5, fill: '#f5b800', fill2: '#e84393', angle: 45, stroke: 10, strokeColor: '#ffffff' })], 'a', []])
  cases.push(['thumb-markering-gruppe', [tL('shape', { id: 'a', kind: 'ellipse', x: 200, y: 200, w: 300, h: 300, fill: '#0495c0' }), tL('text', { id: 'b', text: 'Gruppe', size: 120, fit: false, x: 400, y: 400, w: 600, h: 160 }), tL('shape', { id: 'c', kind: 'rect', x: 1500, y: 100, w: 100, h: 100, fill: '#ffffff' })], 'b', ['a', 'b']])
  cases.push(['thumb-koblet-lag', [tL('shape', { id: 'a', kind: 'rect', x: 300, y: 600, w: 800, h: 120, fill: '#e4411f' }), tL('text', { id: 'b', text: 'Navn', size: 90, fit: false, x: 320, y: 610, w: 600, h: 110, link: 'a' }), tL('shape', { id: 'c', kind: 'rect', x: 1500, y: 100, w: 100, h: 100, fill: '#ffffff' })], 'a', []])
  cases.push(['thumb-skygge-utenfor-rammen', [tL('shape', { id: 'a', kind: 'rect', x: 1700, y: 900, w: 300, h: 300, fill: '#7b3fe4', shadows: [{ x: 280, y: 240, b: 160, s: 30, c: 'rgba(0,0,0,0.9)' }] })], 'a', []])
  cases.push(['thumb-glod', [tL('glow', { id: 'a', x: 600, y: 200, w: 700, h: 500, color: '#f5b800' })], 'a', []])
  const out: CaseResult[] = []
  for (const [name, layers, id, multi] of cases) {
    if (only && !only.includes(name)) continue
    const doc: Doc = { ...base, layers }
    await ensureFonts(doc)
    await images.loadAll(doc)
    const before = JSON.stringify(doc)
    const ids = thumbExportIds(doc, id, multi)
    const spec = thumbLayerSpec(doc, ids, renderer, images)!
    const sub: Doc = { ...doc, layers: doc.layers.filter((q) => ids.includes(q.id)) }
    const shift = (d: Doc, ox: number, oy: number, s: number): Doc => ({ ...d, layers: d.layers.map((l) => ({ ...l, x: l.x - ox / s, y: l.y - oy / s })) })
    const drawRef: LayerExportSpec['draw'] = async (g, s, ox, oy) => {
      await renderer.styledReady(sub, s)
      renderer.render(g, shift(sub, ox, oy, s), { s, edit: false, transparent: true })
    }
    // lerretsgjengivelsen: hele dokumentet (alle lag, med bakgrunn) som vanlig eksport
    const drawDoc = async (g: CanvasRenderingContext2D, s: number) => {
      await renderer.styledReady(doc, s)
      renderer.render(g, doc, { s, edit: false })
    }
    const drawBg = (g: CanvasRenderingContext2D, s: number) => renderer.render(g, { ...doc, layers: [] }, { s, edit: false })
    out.push(await check(name, spec, 1920, 1080, drawRef, drawDoc, drawBg, before, () => JSON.stringify(doc), ids.length))
  }
  return out
}
