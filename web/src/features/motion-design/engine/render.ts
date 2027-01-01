import { drawStyled, StyledLayers, type StyledImage, type StyledSpec } from '../../../components/fontpicker/styled-raster'
import { styledSpec } from '../../../components/fontpicker/styled-layer'
import { drawSprites, spritesOf, wordsOf, type Sprite } from '../../../components/fontpicker/glyph-sprites'
import { DEFAULT_PALETTE } from '../../../components/fontpicker/app-fonts'
import { normalizeStyle, SHAPES as TS_SHAPES } from '../../../components/fontpicker/TextStyle.jsx'
import type { FontEntry } from '../../../components/fontpicker/FontPicker.jsx'
/**
 * Motion design – tegning av ett bilde på et lerret. Typet port av motion-engine.js (rendering), med samme utseende:
 * overganger (36), tekstanimasjoner (17), looks, kurver, grønnskjerm, undertekster og logo.
 * Nettlesere uten `ctx.filter` (Safari) får samme farger via piksel-fallback.
 */
import {
  clamp, easeBack, easeInOut, easeOut, fmtCount, hidden, layout, ovDur,
  type Clip, type MediaClip, type Crop, type Curves, type Grade, type Overlay, type Placed, type Project, type Pt, type Sub, type SubStyle, type TextItem,
} from './model'
import { fxAlpha, fxBars, fxBlur, fxFilter, type Effect } from './fx'
import { animAt } from './kf'
import { pageOf, pagesOf, plainSubs, subAt, wordAt, wordsIn, wordStarts, type Page } from './subs'

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Src = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas

/** Mediene editoren har klare: video per klipp/overlegg-ID, bilder per media-ID (og logo-sti). */
export interface MediaEls {
  vids: Record<string, HTMLVideoElement>
  imgs: Record<string, HTMLImageElement | HTMLCanvasElement | ImageBitmap>
  /** Masken for personen i en fil ved en tid i kilden (null = ikke laget). Brukes når tekst ligger bak personen. */
  person?: (media: string, t: number) => CanvasImageSource | null
}

export interface Rect { x: number; y: number; w: number; h: number }
export type Rects = Record<string, Rect>

function setFont(ctx: Ctx2D, x: { italic?: boolean; weight?: number; font?: string; track?: number }, px: number): void {
  ctx.font = `${x.italic ? 'italic ' : ''}${Math.round(x.weight || 700)} ${Math.max(1, px).toFixed(1)}px "${x.font || 'Archivo'}", Archivo, Helvetica, Arial, sans-serif`
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${((x.track || 0) * px).toFixed(2)}px`
}
function wrap(ctx: Ctx2D, s: string, maxW: number): string[] {
  const out: string[] = []
  for (const para of String(s).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean)
    if (!words.length) {
      out.push('')
      continue
    }
    let line = ''
    for (const w of words) {
      const t = line ? `${line} ${w}` : w
      if (line && ctx.measureText(t).width > maxW) {
        out.push(line)
        line = w
      } else line = t
    }
    out.push(line)
  }
  return out
}
function rr(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.max(0, r))
  else ctx.rect(x, y, w, h)
}
function srcSize(s: Src | undefined | null): [number, number] {
  if (!s) return [0, 0]
  if (s instanceof HTMLVideoElement) return [s.videoWidth, s.videoHeight]
  if (s instanceof HTMLImageElement) return [s.naturalWidth || s.width, s.naturalHeight || s.height]
  return [s.width, s.height]
}
export function hexA(hx: string, a: number): string {
  let s = String(hx || '#000').slice(1)
  if (s.length === 3) s = s.replace(/./g, '$&$&')
  return `rgba(${parseInt(s.slice(0, 2), 16)},${parseInt(s.slice(2, 4), 16)},${parseInt(s.slice(4, 6), 16)},${a})`
}
function rnd(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

interface LookF { f: string; temp?: number; tint?: number; vig?: number; grain?: number; glow?: number }
const LOOKF: Record<string, LookF> = {
  warm: { f: 'saturate(1.08)', temp: 0.45 }, cool: { f: 'saturate(0.95)', temp: -0.45 }, film: { f: 'contrast(1.1) saturate(0.85)', temp: 0.15, vig: 0.35, grain: 0.25 },
  bw: { f: 'grayscale(1) contrast(1.08)' }, noir: { f: 'grayscale(1) contrast(1.45) brightness(0.92)', vig: 0.55 }, faded: { f: 'contrast(0.82) saturate(0.7) brightness(1.08)' },
  vivid: { f: 'saturate(1.45) contrast(1.08)' }, sepia: { f: 'sepia(0.75) contrast(1.05)' }, dream: { f: 'brightness(1.08) saturate(1.15) contrast(0.9)', glow: 0.5 },
  teal: { f: 'contrast(1.12) saturate(1.2)', temp: 0.2, tint: -0.25 }, night: { f: 'brightness(0.72) saturate(0.7) hue-rotate(-12deg)', temp: -0.5, vig: 0.4 },
}
function filterOf(c: Pick<Grade, 'look' | 'bri' | 'con' | 'sat' | 'blur'> & { effects?: Effect[] | undefined }, blur: number): string {
  const f: string[] = []
  const lk = LOOKF[c.look]
  if (lk) f.push(lk.f)
  if (c.bri) f.push(`brightness(${(1 + c.bri).toFixed(3)})`)
  if (c.con) f.push(`contrast(${(1 + c.con).toFixed(3)})`)
  if (c.sat) f.push(`saturate(${(1 + c.sat).toFixed(3)})`)
  // effektene (Avansert), i listens rekkefølge, etter grunnkorreksjonen
  const ef = fxFilter(c.effects)
  if (ef) f.push(ef)
  const b = (blur || 0) + (c.blur || 0) + fxBlur(c.effects)
  if (b > 0.3) f.push(`blur(${b.toFixed(1)}px)`)
  return f.join(' ')
}

let GRAIN: HTMLCanvasElement | null = null
function grainCanvas(): HTMLCanvasElement {
  if (GRAIN) return GRAIN
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')
  if (g) {
    const d = g.createImageData(256, 256)
    for (let i = 0; i < d.data.length; i += 4) {
      const v = 128 + (Math.random() - 0.5) * 255
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v
      d.data[i + 3] = 255
    }
    g.putImageData(d, 0, 0)
  }
  GRAIN = c
  return c
}

/* ---------- kurver ---------- */

const curveIdent = (a: Pt[] | undefined): boolean => !a || (a.length === 2 && a[0]?.[0] === 0 && a[0]?.[1] === 0 && a[1]?.[0] === 1 && a[1]?.[1] === 1)
export function hasCurve(c: Pick<Grade, 'cS' | 'cM' | 'cH' | 'curves'>): boolean {
  return !!(c.cS || c.cM || c.cH || (c.curves && (!curveIdent(c.curves.m) || !curveIdent(c.curves.r) || !curveIdent(c.curves.g) || !curveIdent(c.curves.b))))
}
/** Monoton kubisk spline gjennom punktene (Fritsch–Carlson), som i dagens app. */
export function spline(pts: readonly Pt[]): (x: number) => number {
  const n = pts.length
  const X = pts.map((p) => p[0])
  const Y = pts.map((p) => p[1])
  if (n < 2) return () => 0
  const d: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const dx = (X[i + 1] ?? 0) - (X[i] ?? 0)
    d.push(dx > 1e-6 ? ((Y[i + 1] ?? 0) - (Y[i] ?? 0)) / dx : 0)
  }
  m[0] = d[0] ?? 0
  m[n - 1] = d[n - 2] ?? 0
  for (let i = 1; i < n - 1; i++) m[i] = (d[i - 1] ?? 0) * (d[i] ?? 0) <= 0 ? 0 : ((d[i - 1] ?? 0) + (d[i] ?? 0)) / 2
  for (let i = 0; i < n - 1; i++) {
    const di = d[i] ?? 0
    if (di === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = (m[i] ?? 0) / di
    const b = (m[i + 1] ?? 0) / di
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * di
      m[i + 1] = t * b * di
    }
  }
  return (x) => {
    if (x <= (X[0] ?? 0)) return Y[0] ?? 0
    if (x >= (X[n - 1] ?? 1)) return Y[n - 1] ?? 1
    let k = 0
    while (k < n - 2 && x > (X[k + 1] ?? 0)) k++
    const h = (X[k + 1] ?? 0) - (X[k] ?? 0)
    if (h < 1e-6) return Y[k] ?? 0
    const t = (x - (X[k] ?? 0)) / h
    const t2 = t * t
    const t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * (Y[k] ?? 0) + (t3 - 2 * t2 + t) * h * (m[k] ?? 0) + (-2 * t3 + 3 * t2) * (Y[k + 1] ?? 0) + (t3 - t2) * h * (m[k + 1] ?? 0)
  }
}
export const curveEval = (pts: readonly Pt[], x: number): number => clamp(spline(pts)(x), 0, 1)

interface Lut { r: Uint8ClampedArray; g: Uint8ClampedArray; b: Uint8ClampedArray }
let LUTC: Record<string, Lut> = {}
let LUTN = 0
function curveLut(c: Pick<Grade, 'cS' | 'cM' | 'cH' | 'curves'>): Lut {
  const k = JSON.stringify([c.cS || 0, c.cM || 0, c.cH || 0, c.curves || 0])
  const hit = LUTC[k]
  if (hit) return hit
  const C: Curves = c.curves || {}
  const id = (x: number) => x
  const fm = curveIdent(C.m) ? id : spline(C.m ?? [])
  const fr = curveIdent(C.r) ? id : spline(C.r ?? [])
  const fg = curveIdent(C.g) ? id : spline(C.g ?? [])
  const fb = curveIdent(C.b) ? id : spline(C.b ?? [])
  const R = new Uint8ClampedArray(256)
  const G = new Uint8ClampedArray(256)
  const B = new Uint8ClampedArray(256)
  for (let i = 0; i < 256; i++) {
    const x = i / 255
    let y = clamp(x + 0.25 * ((c.cS || 0) * 6.75 * x * (1 - x) * (1 - x) + (c.cM || 0) * 4 * x * (1 - x) + (c.cH || 0) * 6.75 * x * x * (1 - x)), 0, 1)
    y = clamp(fm(y), 0, 1)
    R[i] = Math.round(clamp(fr(y), 0, 1) * 255)
    G[i] = Math.round(clamp(fg(y), 0, 1) * 255)
    B[i] = Math.round(clamp(fb(y), 0, 1) * 255)
  }
  const L = { r: R, g: G, b: B }
  if (++LUTN > 60) {
    LUTC = {}
    LUTN = 0
  }
  LUTC[k] = L
  return L
}

/* ---------- piksel-fallback (Safari) ---------- */

let FILT: boolean | null = null
function hasFilter(): boolean {
  if (FILT !== null) return FILT
  try {
    const c = document.createElement('canvas').getContext('2d')
    if (!c || !('filter' in c)) FILT = false
    else {
      c.filter = 'blur(2px)'
      FILT = c.filter === 'blur(2px)'
    }
  } catch {
    FILT = false
  }
  return FILT
}
type Op = [string, number]
function colorOps(f: string): Op[] {
  const ops: Op[] = []
  const re = /([a-z-]+)\(([-\d.]+)(deg|px)?\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(f || ''))) if (m[1] && m[1] !== 'blur') ops.push([m[1], Number(m[2])])
  return ops
}
function applyOps(d: Uint8ClampedArray, ops: Op[]): void {
  if (!ops.length) return
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    let r = (d[i] ?? 0) / 255
    let g = (d[i + 1] ?? 0) / 255
    let b = (d[i + 2] ?? 0) / 255
    for (const [n, a] of ops) {
      let R: number
      let G: number
      let B: number
      if (n === 'brightness') {
        r *= a
        g *= a
        b *= a
      } else if (n === 'contrast') {
        r = (r - 0.5) * a + 0.5
        g = (g - 0.5) * a + 0.5
        b = (b - 0.5) * a + 0.5
      } else if (n === 'saturate' || n === 'grayscale') {
        const s = n === 'saturate' ? a : 1 - Math.min(1, a)
        R = (0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b
        G = (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b
        B = (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b
        r = R
        g = G
        b = B
      } else if (n === 'sepia') {
        const q = 1 - Math.min(1, a)
        R = (0.393 + 0.607 * q) * r + (0.769 - 0.769 * q) * g + (0.189 - 0.189 * q) * b
        G = (0.349 - 0.349 * q) * r + (0.686 + 0.314 * q) * g + (0.168 - 0.168 * q) * b
        B = (0.272 - 0.272 * q) * r + (0.534 - 0.534 * q) * g + (0.131 + 0.869 * q) * b
        r = R
        g = G
        b = B
      } else if (n === 'hue-rotate') {
        const h = (a * Math.PI) / 180
        const co = Math.cos(h)
        const si = Math.sin(h)
        R = (0.213 + co * 0.787 - si * 0.213) * r + (0.715 - co * 0.715 - si * 0.715) * g + (0.072 - co * 0.072 + si * 0.928) * b
        G = (0.213 - co * 0.213 + si * 0.143) * r + (0.715 + co * 0.285 + si * 0.14) * g + (0.072 - co * 0.072 - si * 0.283) * b
        B = (0.213 - co * 0.213 - si * 0.787) * r + (0.715 - co * 0.715 + si * 0.715) * g + (0.072 + co * 0.928 + si * 0.072) * b
        r = R
        g = G
        b = B
      }
      r = r < 0 ? 0 : r > 1 ? 1 : r
      g = g < 0 ? 0 : g > 1 ? 1 : g
      b = b < 0 ? 0 : b > 1 ? 1 : b
    }
    d[i] = r * 255
    d[i + 1] = g * 255
    d[i + 2] = b * 255
  }
}

const SCR: Record<string, HTMLCanvasElement | OffscreenCanvas> = {}
function ctx2d(c: HTMLCanvasElement | OffscreenCanvas): Ctx2D {
  const g = c.getContext('2d') as Ctx2D | null
  if (!g) throw new Error('canvas')
  return g
}
/** Gjenbrukte hjelpelerreter (samme nøkkel og størrelse gir samme lerret, tømt). */
function scratch(k: string, W: number, H: number): HTMLCanvasElement | OffscreenCanvas {
  let c = SCR[k]
  if (!c || c.width !== W || c.height !== H) {
    c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H })
    SCR[k] = c
  }
  const g = ctx2d(c)
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
  if ('filter' in g) g.filter = 'none'
  g.clearRect(0, 0, W, H)
  return c
}
function softBlur(cx: Ctx2D, w: number, h: number, b: number): void {
  if (b <= 0.3) return
  const k = Math.min(24, 1 + b / 1.5)
  const sw = Math.max(1, Math.round(w / k))
  const sh = Math.max(1, Math.round(h / k))
  const sc = scratch('blur', sw, sh)
  const g = ctx2d(sc)
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.clearRect(0, 0, sw, sh)
  g.drawImage(cx.canvas, 0, 0, w, h, 0, 0, sw, sh)
  cx.save()
  cx.setTransform(1, 0, 0, 1, 0, 0)
  cx.globalAlpha = 1
  cx.globalCompositeOperation = 'copy'
  cx.imageSmoothingEnabled = true
  cx.imageSmoothingQuality = 'high'
  cx.drawImage(sc, 0, 0, sw, sh, 0, 0, w, h)
  cx.restore()
}
interface PixOpts extends Pick<Grade, 'cS' | 'cM' | 'cH' | 'curves'> { ops?: Op[]; keyOn?: boolean; keyColor?: string; keySim?: number; keySmooth?: number; keySpill?: number }
function pixFx(cx: Ctx2D, w: number, h: number, o: PixOpts): void {
  let im: ImageData
  try {
    im = cx.getImageData(0, 0, w, h)
  } catch {
    return
  }
  const d = im.data
  if (o.ops) applyOps(d, o.ops)
  const L = hasCurve(o) ? curveLut(o) : null
  const key = !!o.keyOn
  if (!L && !key) {
    cx.putImageData(im, 0, 0)
    return
  }
  let kcb = 0
  let kcr = 0
  let sim = 0
  let sm = 1
  let sp = 0
  if (key) {
    const n = parseInt((o.keyColor || '#00ff00').slice(1), 16)
    const kr = (n >> 16) & 255
    const kg = (n >> 8) & 255
    const kb = n & 255
    kcb = -0.1687 * kr - 0.3313 * kg + 0.5 * kb
    kcr = 0.5 * kr - 0.4187 * kg - 0.0813 * kb
    sim = (o.keySim ?? 0.35) * 100
    sm = Math.max(0.5, (o.keySmooth ?? 0.1) * 100)
    sp = o.keySpill ?? 0.5
  }
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] ?? 0
    let g = d[i + 1] ?? 0
    let b = d[i + 2] ?? 0
    if (key) {
      const cb = -0.1687 * r - 0.3313 * g + 0.5 * b - kcb
      const cr = 0.5 * r - 0.4187 * g - 0.0813 * b - kcr
      const dist = Math.sqrt(cb * cb + cr * cr)
      const a = (dist - sim) / sm
      if (a <= 0) {
        d[i + 3] = 0
        continue
      }
      if (a < 1) d[i + 3] = (d[i + 3] ?? 0) * a
      let t = 1 - (dist - sim) / (sm + 60)
      if (t > 0 && sp > 0) {
        t *= sp
        const Y = 0.299 * r + 0.587 * g + 0.114 * b
        r += (Y - r) * t
        g += (Y - g) * t
        b += (Y - b) * t
      }
    }
    if (L) {
      r = L.r[r | 0] ?? r
      g = L.g[g | 0] ?? g
      b = L.b[b | 0] ?? b
    }
    d[i] = r
    d[i + 1] = g
    d[i + 2] = b
  }
  cx.putImageData(im, 0, 0)
}

type ClipFx = Pick<Grade, 'look'> & { temp?: number; tint?: number; vig?: number; grain?: number }
function postFx(ctx: Ctx2D, W: number, H: number, c: ClipFx, t: number): void {
  const lk = LOOKF[c.look] ?? { f: '' }
  const temp = (c.temp || 0) + (lk.temp || 0)
  const tint = (c.tint || 0) + (lk.tint || 0)
  const vig = Math.min(1, (c.vig || 0) + (lk.vig || 0))
  const gr = Math.min(1, (c.grain || 0) + (lk.grain || 0))
  const glow = lk.glow || 0
  ctx.save()
  if (Math.abs(temp) > 0.01) {
    ctx.globalCompositeOperation = 'soft-light'
    ctx.fillStyle = temp > 0 ? `rgba(255,140,40,${(Math.abs(temp) * 0.8).toFixed(3)})` : `rgba(40,130,255,${(Math.abs(temp) * 0.8).toFixed(3)})`
    ctx.fillRect(0, 0, W, H)
  }
  if (Math.abs(tint) > 0.01) {
    ctx.globalCompositeOperation = 'soft-light'
    ctx.fillStyle = tint > 0 ? `rgba(255,60,200,${(Math.abs(tint) * 0.7).toFixed(3)})` : `rgba(40,220,120,${(Math.abs(tint) * 0.7).toFixed(3)})`
    ctx.fillRect(0, 0, W, H)
  }
  if (glow > 0) {
    ctx.globalCompositeOperation = 'screen'
    ctx.fillStyle = `rgba(255,240,230,${(glow * 0.12).toFixed(3)})`
    ctx.fillRect(0, 0, W, H)
  }
  if (vig > 0.01) {
    ctx.globalCompositeOperation = 'source-over'
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.6)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(1, `rgba(0,0,0,${(vig * 0.85).toFixed(3)})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
  if (gr > 0.01 && typeof document !== 'undefined') {
    const pat = ctx.createPattern(grainCanvas(), 'repeat')
    const ox = Math.floor(rnd(Math.floor(t * 24)) * 256)
    const oy = Math.floor(rnd(Math.floor(t * 24) + 7) * 256)
    if (pat) {
      ctx.globalCompositeOperation = 'overlay'
      ctx.globalAlpha = gr * 0.45
      ctx.translate(-ox, -oy)
      ctx.fillStyle = pat
      ctx.fillRect(ox, oy, W, H)
    }
  }
  ctx.restore()
}

function cropRect(c: { crop?: Crop }, sz: [number, number]): [number, number, number, number] {
  const cr = c.crop ?? { l: 0, t: 0, r: 0, b: 0 }
  return [sz[0] * cr.l, sz[1] * cr.t, Math.max(1, sz[0] * (1 - cr.l - cr.r)), Math.max(1, sz[1] * (1 - cr.t - cr.b))]
}

const PC = new WeakSet<object>()
function paintClip(ctx: Ctx2D, W: number, H: number, p: Project, c: Clip, M: MediaEls, lt: number, dur: number, blur: number, t: number): void {
  // opasitet og fade (effekter) kommer i tillegg til overgangen
  const fa = fxAlpha(c.effects, lt, dur) * ((c as { op?: number }).op ?? 1)
  if (fa < 0.999) ctx.globalAlpha *= fa
  if (ctx.globalAlpha <= 0.001) return
  if (!hasFilter() && !PC.has(ctx)) {
    const ops = colorOps(filterOf(c, 0))
    const bb = (blur || 0) + (c.blur || 0) + fxBlur(c.effects)
    if (ops.length || bb > 0.3 || hasCurve(c)) {
      const cv = ctx.canvas
      const tf = ctx.getTransform()
      const sc = scratch('pc', cv.width, cv.height)
      const g = ctx2d(sc)
      g.clearRect(0, 0, cv.width, cv.height)
      g.setTransform(tf)
      PC.add(g)
      paintClipRaw(g, W, H, p, c, M, lt, dur, 0, t, () => {
        if (bb > 0.3) softBlur(g, cv.width, cv.height, bb * Math.hypot(tf.a, tf.b))
        if (ops.length || hasCurve(c)) {
          g.save()
          g.setTransform(1, 0, 0, 1, 0, 0)
          pixFx(g, cv.width, cv.height, { ...c, ops, keyOn: false })
          g.restore()
        }
      })
      PC.delete(g)
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(sc, 0, 0)
      ctx.restore()
      return
    }
  }
  paintClipRaw(ctx, W, H, p, c, M, lt, dur, blur, t, null)
}

/** Klippets/overleggets størrelse som andel av bildets bredde/høyde (uten Ken Burns), for ankerpunktet i editoren. */
export function boxFrac(it: { kind: string; scale?: number; zoom?: number; fit?: string; crop?: Crop } & Record<string, unknown>, W: number, H: number, sz: [number, number] | null, ov: boolean): [number, number] {
  if (!sz || !sz[0] || !sz[1]) return ov ? [it.scale ?? 1, it.scale ?? 1] : [it.scale ?? 1, it.scale ?? 1]
  const cr = cropRect(it as never, sz)
  if (ov) {
    const dw = (it.scale ?? 1) * W
    return [dw / W, (dw * cr[3]) / cr[2] / H]
  }
  const sc = (it.fit === 'contain' ? Math.min(W / cr[2], H / cr[3]) : Math.max(W / cr[2], H / cr[3])) * (it.zoom || 1) * (it.scale || 1)
  return [(cr[2] * sc) / W, (cr[3] * sc) / H]
}

/** Legger bildet til et klipp på plass. `has` er målene på det som tegnes (en maske er mindre enn kilden, `sz`). */
function putClip(ctx: Ctx2D, W: number, H: number, c: MediaClip, s: CanvasImageSource, sz: [number, number], has: [number, number], lt: number, dur: number): void {
  const qx = has[0] / sz[0], qy = has[1] / sz[1]
  const cr = cropRect(c, sz)
  let sc = c.fit === 'contain' ? Math.min(W / cr[2], H / cr[3]) : Math.max(W / cr[2], H / cr[3])
  let z = (c.zoom || 1) * (c.scale || 1)
  if (c.kb) z *= 1 + 0.08 * clamp(lt / dur, 0, 1)
  sc *= z
  const dw = cr[2] * sc
  const dh = cr[3] * sc
  const fx = c.fx ?? 0.5
  const fy = c.fy ?? 0.5
  ctx.save()
  // ankerpunkt (0 = midten, som før): x/y er der ankeret står, og skalering (også med keyframes), rotasjon og
  // speiling skjer rundt det – ankeret blir stående når størrelsen endres. Endres ankeret, flytter editoren x/y
  // tilsvarende (controller.setProp), så klippet ikke hopper.
  const ax = (c.ax || 0) * dw, ay = (c.ay || 0) * dh
  ctx.translate(W / 2 + (c.x || 0) * W, H / 2 + (c.y || 0) * H)
  if (c.rot) ctx.rotate((c.rot * Math.PI) / 180)
  if (c.flipH || c.flipV) ctx.scale(c.flipH ? -1 : 1, c.flipV ? -1 : 1)
  if (ax || ay) ctx.translate(-ax, -ay)
  ctx.drawImage(s, cr[0] * qx, cr[1] * qy, cr[2] * qx, cr[3] * qy, -dw / 2 + (W - dw) * (fx - 0.5), -dh / 2 + (H - dh) * (fy - 0.5), dw, dh)
  ctx.restore()
}

function paintClipRaw(ctx: Ctx2D, W: number, H: number, p: Project, c: Clip, M: MediaEls, lt: number, dur: number, blur: number, t: number, mid: (() => void) | null): void {
  const F = hasFilter()
  if (c.kind === 'color') {
    let g: CanvasGradient | string
    if (c.grad === 'radial') {
      const rg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) / 2)
      rg.addColorStop(0, c.c2)
      rg.addColorStop(1, c.c1)
      g = rg
    } else if (c.grad === 'linear') {
      const a = (((c.ang || 0) + (c.spin || 0) * lt) * Math.PI) / 180
      const R = Math.hypot(W, H) / 2
      const dx = Math.cos(a) * R
      const dy = Math.sin(a) * R
      const lg = ctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy)
      lg.addColorStop(0, c.c1)
      lg.addColorStop(1, c.c2)
      g = lg
    } else g = c.c1
    const f0 = filterOf(c, blur)
    if (f0 && F) ctx.filter = f0
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    if (c.ph) phMark(ctx, c.ph, W / 2, H / 2, W, H, c.c1)
  } else {
    const s = c.kind === 'video' ? M.vids[c.id] : M.imgs[c.media]
    const sz = srcSize(s)
    const ready = !!s && !!sz[0] && (c.kind !== 'video' || (s as HTMLVideoElement).readyState >= 2)
    ctx.fillStyle = ready ? p.bg || '#000' : '#141414'
    ctx.fillRect(0, 0, W, H)
    if (ready && s) {
      const f = filterOf(c, blur)
      if (f && F) ctx.filter = f
      putClip(ctx, W, H, c, s, sz, sz, lt, dur)
    }
  }
  if (F) ctx.filter = 'none'
  if (mid) mid()
  else if (hasCurve(c)) pixFx(ctx, W, H, { ...c, keyOn: false })
  if (c.dim > 0) {
    ctx.fillStyle = `rgba(0,0,0,${c.dim.toFixed(3)})`
    ctx.fillRect(0, 0, W, H)
  }
  postFx(ctx, W, H, c, t || 0)
  // filmstriper (effekt): sorte felt øverst og nederst, over klippet og under tekst og overlegg
  const bh = fxBars(c.effects, lt)
  if (bh > 0.001) {
    ctx.save()
    ctx.filter = 'none'
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H * bh)
    ctx.fillRect(0, H * (1 - bh), W, H * bh + 1)
    ctx.restore()
  }
}

/* ---------- overganger ---------- */

function outFx(ctx: Ctx2D, W: number, H: number, ty: string, k: number): number {
  const e = easeInOut(k)
  if (/^push-/.test(ty) || ty === 'whip') {
    const d = ty === 'whip' ? 'l' : ty.slice(5)
    ctx.translate(d === 'l' ? -e * W : d === 'r' ? e * W : 0, d === 'u' ? -e * H : d === 'd' ? e * H : 0)
  } else if (ty === 'zoom-in') {
    ctx.globalAlpha = 1 - e * 0.6
    const s = 1 + 0.5 * e
    ctx.translate(W / 2, H / 2)
    ctx.scale(s, s)
    ctx.translate(-W / 2, -H / 2)
  } else if (ty === 'zoom-out') {
    const s2 = 1 - 0.3 * e
    ctx.translate(W / 2, H / 2)
    ctx.scale(s2, s2)
    ctx.translate(-W / 2, -H / 2)
  } else if (ty === 'xzoom' || ty === 'ramp') {
    const s9 = 1 + (ty === 'xzoom' ? 0.6 : 0.25) * e
    ctx.translate(W / 2, H / 2)
    ctx.scale(s9, s9)
    ctx.translate(-W / 2, -H / 2)
  }
  return ty === 'whip' ? Math.sin(Math.PI * k) * 30 : ty === 'xzoom' ? Math.sin(Math.PI * k) * 26 : ty === 'ramp' ? Math.sin(Math.PI * k) * 18 : 0
}
function inPath(ctx: Ctx2D, W: number, H: number, ty: string, e: number): void {
  ctx.beginPath()
  if (ty === 'wipe-r') ctx.rect(0, 0, W * e, H)
  else if (ty === 'wipe-l') ctx.rect(W * (1 - e), 0, W * e, H)
  else if (ty === 'wipe-d') ctx.rect(0, 0, W, H * e)
  else if (ty === 'wipe-u') ctx.rect(0, H * (1 - e), W, H * e)
  else if (ty === 'iris') ctx.arc(W / 2, H / 2, (Math.hypot(W, H) / 2) * e + 0.5, 0, Math.PI * 2)
  else if (ty === 'diamond') {
    const r = ((W + H) / 2) * e * 1.02 + 0.5
    ctx.moveTo(W / 2, H / 2 - r)
    ctx.lineTo(W / 2 + r, H / 2)
    ctx.lineTo(W / 2, H / 2 + r)
    ctx.lineTo(W / 2 - r, H / 2)
    ctx.closePath()
  } else if (ty === 'clock') {
    const R = Math.hypot(W, H)
    ctx.moveTo(W / 2, H / 2)
    ctx.arc(W / 2, H / 2, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * e)
    ctx.closePath()
  } else if (ty === 'blinds') {
    const n = 8
    const bh = H / n
    for (let i = 0; i < n; i++) ctx.rect(0, i * bh, W, bh * e + 0.5)
  } else if (ty === 'doors') ctx.rect((W / 2) * (1 - e), 0, W * e, H)
  else if (ty === 'bars') {
    const m = 10
    const bw = W / m
    for (let j = 0; j < m; j++) {
      const kk = clamp(e * 1.6 - (j / m) * 0.6, 0, 1)
      ctx.rect(j * bw, 0, bw + 0.5, H * kk)
    }
  }
  ctx.clip()
}
const CLIPT = ['wipe-r', 'wipe-l', 'wipe-d', 'wipe-u', 'iris', 'diamond', 'clock', 'blinds', 'doors', 'bars']

/** Hvor langt et klipp er inn i (eller ut av) overgangen sin ved tiden `t`. */
function phase(p: Project, l: Placed, t: number): { c: Clip; lt: number; k: number; ty: string } {
  const c = l.c
  const lt = t - l.start
  let k = l.tr ? clamp(lt / l.tr, 0, 1) : 1
  let ty = k < 1 ? c.trans.type : 'none'
  if (p.tin.type !== 'none' && p.clips[0]?.id === c.id) {
    const k0 = clamp(lt / Math.min(p.tin.dur, l.dur / 2), 0, 1)
    if (k0 < k) {
      k = k0
      ty = p.tin.type
    }
  }
  if (p.tout.type !== 'none' && p.clips[p.clips.length - 1]?.id === c.id) {
    const k1 = clamp((l.end - t) / Math.min(p.tout.dur, l.dur / 2), 0, 1)
    if (k1 < k) {
      k = k1
      ty = p.tout.type
    }
  }
  return { c, lt, k, ty }
}

/** Plassering, synlighet og utsnitt for et klipp på vei inn i en overgang. Gir uskarpheten når overgangen har det. */
function enter(ctx: Ctx2D, W: number, H: number, ty: string, k: number, e: number, S: number): number | undefined {
  let blur: number | undefined
  if (ty === 'fade') ctx.globalAlpha = e
  else if (ty === 'flash') ctx.globalAlpha = k > 0.5 ? 1 : 0
  else if (/^push-/.test(ty) || ty === 'whip') {
    const d = ty === 'whip' ? 'l' : ty.slice(5)
    ctx.translate(d === 'l' ? (1 - e) * W : d === 'r' ? -(1 - e) * W : 0, d === 'u' ? (1 - e) * H : d === 'd' ? -(1 - e) * H : 0)
    if (ty === 'whip') blur = Math.sin(Math.PI * k) * 30 * S
  } else if (/^cover-/.test(ty)) {
    const d2 = ty.slice(6)
    ctx.translate(d2 === 'l' ? (1 - e) * W : d2 === 'r' ? -(1 - e) * W : 0, d2 === 'u' ? (1 - e) * H : d2 === 'd' ? -(1 - e) * H : 0)
  } else if (ty === 'zoom-in') {
    ctx.globalAlpha = e
    const s = 1.3 - 0.3 * e
    ctx.translate(W / 2, H / 2)
    ctx.scale(s, s)
    ctx.translate(-W / 2, -H / 2)
  } else if (ty === 'zoom-out') {
    ctx.globalAlpha = e
    const s3 = 0.7 + 0.3 * e
    ctx.translate(W / 2, H / 2)
    ctx.scale(s3, s3)
    ctx.translate(-W / 2, -H / 2)
  } else if (ty === 'spin') {
    ctx.globalAlpha = e
    ctx.translate(W / 2, H / 2)
    ctx.rotate(((1 - e) * -Math.PI) / 2)
    const s4 = 0.4 + 0.6 * e
    ctx.scale(s4, s4)
    ctx.translate(-W / 2, -H / 2)
  } else if (ty === 'blur') {
    ctx.globalAlpha = e
    blur = (1 - e) * 36 * S
  } else if (ty === 'xzoom' || ty === 'ramp') {
    ctx.globalAlpha = clamp((k - (ty === 'xzoom' ? 0.3 : 0.35)) / (ty === 'xzoom' ? 0.4 : 0.3), 0, 1)
    const s5 = 1 + (ty === 'xzoom' ? 0.6 : 0.18) * (1 - e)
    ctx.translate(W / 2, H / 2)
    ctx.scale(s5, s5)
    ctx.translate(-W / 2, -H / 2)
    blur = Math.sin(Math.PI * k) * (ty === 'xzoom' ? 26 : 18) * S
  } else if (ty === 'match') ctx.globalAlpha = e
  else if (ty === 'leak') ctx.globalAlpha = clamp((k - 0.25) / 0.5, 0, 1)
  else if (ty === 'mask') {
    const mbw = W * 0.3
    const mbx = -mbw / 2 + e * (W + mbw)
    ctx.beginPath()
    ctx.rect(0, 0, Math.max(0, mbx), H)
    ctx.clip()
  } else if (CLIPT.includes(ty)) inPath(ctx, W, H, ty, e)
  return blur
}

function drawClip(ctx: Ctx2D, W: number, H: number, p: Project, l: Placed, M: MediaEls, t: number, S: number, outTy: string | null, outK: number): void {
  const { c, lt, k, ty } = phase(p, l, t)
  let blur = 0
  const e = easeInOut(k)
  ctx.save()
  if (outTy && outK > 0) blur = outFx(ctx, W, H, outTy, outK) * S
  if (ty === 'dip' || ty === 'dipw') {
    ctx.fillStyle = ty === 'dip' ? '#000' : '#fff'
    ctx.globalAlpha = clamp(k * 2, 0, 1)
    ctx.fillRect(0, 0, W, H)
    ctx.globalAlpha = clamp(k * 2 - 1, 0, 1)
  } else blur = enter(ctx, W, H, ty, k, e, S) ?? blur
  if (ty === 'glitch' || ty === 'pixel' || ty === 'chroma') {
    const sc = scratch('tr', W, H)
    paintClip(ctx2d(sc), W, H, p, c, M, lt, l.dur, 0, t)
    if (ty === 'chroma') {
      const amp2 = (Math.sin(Math.PI * k) * 0.03 + (1 - k) * 0.012) * W
      const mix = scratch('chmix', W, H)
      const mg = ctx2d(mix)
      const chs: [string, number][] = [['#ff0000', -amp2], ['#00ff00', 0], ['#0000ff', amp2]]
      for (const [colr, off] of chs) {
        const cs = scratch('ch', W, H)
        const cg = ctx2d(cs)
        cg.drawImage(sc, 0, 0)
        cg.globalCompositeOperation = 'multiply'
        cg.fillStyle = colr
        cg.fillRect(0, 0, W, H)
        cg.globalCompositeOperation = 'destination-in'
        cg.drawImage(sc, 0, 0)
        mg.globalCompositeOperation = 'lighter'
        mg.drawImage(cs, off, 0)
      }
      ctx.globalAlpha = clamp(k * 1.5, 0, 1)
      const nb = 9
      const sbh = H / nb
      const sd = Math.floor(t * 24)
      for (let si = 0; si < nb; si++) {
        const so = rnd(sd * 17 + si) > 0.55 ? (rnd(sd + si * 5) - 0.5) * amp2 * 3 : 0
        ctx.drawImage(mix, 0, si * sbh, W, sbh, so, si * sbh, W, sbh)
      }
    } else if (ty === 'pixel') {
      const px = Math.max(1, Math.round((Math.min(W, H) / 12) * Math.sin(Math.PI * (0.5 + k / 2)) + 1))
      const sm = scratch('px', Math.max(1, Math.ceil(W / px)), Math.max(1, Math.ceil(H / px)))
      ctx2d(sm).drawImage(sc, 0, 0, sm.width, sm.height)
      ctx.imageSmoothingEnabled = false
      ctx.globalAlpha = clamp(k * 2, 0, 1)
      ctx.drawImage(sm, 0, 0, W, H)
      ctx.imageSmoothingEnabled = true
    } else {
      const n = 14
      const bh = H / n
      const amp = (1 - k) * W * 0.12
      const seed = Math.floor(t * 30)
      ctx.globalAlpha = clamp(k * 1.6, 0, 1)
      for (let i = 0; i < n; i++) {
        const off = (rnd(seed * 31 + i) - 0.5) * 2 * amp * (rnd(seed + i * 7) > 0.4 ? 1 : 0)
        ctx.drawImage(sc, 0, i * bh, W, bh, off, i * bh, W, bh)
      }
      if (k < 0.8) {
        ctx.globalCompositeOperation = 'screen'
        ctx.globalAlpha = 0.35 * (1 - k)
        ctx.drawImage(sc, amp * 0.3, 0)
        ctx.globalCompositeOperation = 'source-over'
      }
    }
  } else if (ctx.globalAlpha > 0.001) paintClip(ctx, W, H, p, c, M, lt, l.dur, blur, t)
  if (ty === 'flash') {
    ctx.globalAlpha = 1 - Math.abs(2 * k - 1)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, W, H)
  }
  ctx.restore()
  if (ty === 'mask' && k < 1) {
    const bw2 = W * 0.3
    const bx2 = -bw2 / 2 + e * (W + bw2)
    const mgr = ctx.createLinearGradient(bx2 - bw2 / 2, 0, bx2 + bw2 / 2, 0)
    mgr.addColorStop(0, 'rgba(5,5,5,0)')
    mgr.addColorStop(0.3, 'rgba(5,5,5,1)')
    mgr.addColorStop(0.7, 'rgba(5,5,5,1)')
    mgr.addColorStop(1, 'rgba(5,5,5,0)')
    ctx.save()
    ctx.fillStyle = mgr
    ctx.fillRect(bx2 - bw2 / 2, 0, bw2, H)
    ctx.restore()
  }
  if (ty === 'leak' && k < 1) {
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    ctx.globalAlpha = Math.sin(Math.PI * k)
    const gx = W * (0.15 + 0.7 * k)
    const gy = H * 0.35
    const lr = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(W, H) * 0.8)
    lr.addColorStop(0, 'rgba(255,238,200,1)')
    lr.addColorStop(0.28, 'rgba(255,150,60,0.9)')
    lr.addColorStop(0.62, 'rgba(190,40,20,0.45)')
    lr.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = lr
    ctx.fillRect(0, 0, W, H)
    ctx.restore()
  }
}

/* ---------- tekst bak personen ---------- */

/** Personen i klippet, på samme plass som i bildet. Gir false når masken ikke er laget. */
function personIn(g: Ctx2D, W: number, H: number, c: Clip, M: MediaEls, lt: number, dur: number): boolean {
  if (c.kind === 'color') return true
  const s = c.kind === 'video' ? M.vids[c.id] : M.imgs[c.media]
  const sz = srcSize(s)
  if (!s || !sz[0]) return true
  // tiden videoen faktisk viser, ikke den den skulle vist: ellers kan masken komme et bilde foran eller bak
  const m = M.person?.(c.media, c.kind === 'video' ? (s as HTMLVideoElement).currentTime : 0)
  if (!m) return false
  putClip(g, W, H, c, m, sz, srcSize(m as HTMLCanvasElement), lt, dur)
  return true
}

/**
 * Det som skal ligge bak personen tegnes med `behind`, og personen fra videoen legges oppå igjen. Masken følger klippenes
 * plassering og overganger. Mangler masken, blir teksten liggende foran.
 */
function behindPerson(ctx: Ctx2D, W: number, H: number, p: Project, M: MediaEls, t: number, behind: () => void): void {
  const S = W / p.w
  const mask = scratch('pm', W, H)
  const g = ctx2d(mask)
  const L = layout(p)
  let ok = false
  L.forEach((l0, i) => {
    if (t < l0.start || t >= l0.end) return
    const nx = L[i + 1]
    const out = nx && nx.tr && t >= nx.start ? clamp((t - nx.start) / nx.tr, 0, 1) : 0
    const l = l0.c.kf ? { ...l0, c: animAt(l0.c, t - l0.start) } : l0
    const { c, lt, k, ty } = phase(p, l, t)
    g.save()
    if (out && nx) outFx(g, W, H, nx.c.trans.type, out)
    if (ty === 'dip' || ty === 'dipw') g.globalAlpha = clamp(k * 2, 0, 1)
    else enter(g, W, H, ty, k, easeInOut(k), S)
    // klippet dekker det som var under, og så kommer personen i dette klippet
    const a = g.globalAlpha
    g.globalCompositeOperation = 'destination-out'
    g.fillRect(0, 0, W, H)
    g.globalCompositeOperation = 'lighter'
    g.globalAlpha = (ty === 'dip' || ty === 'dipw' ? clamp(k * 2 - 1, 0, 1) : a) * fxAlpha(c.effects, lt, l.dur)
    if (personIn(g, W, H, c, M, lt, l.dur)) ok = ok || c.kind !== 'color'
    g.restore()
  })
  if (!ok) return behind()
  // bildet slik det er uten teksten, klippet til personen
  const tf = ctx.getTransform()
  const cw = ctx.canvas.width, ch = ctx.canvas.height
  const base = scratch('pb', cw, ch)
  const b = ctx2d(base)
  b.drawImage(ctx.canvas, 0, 0)
  b.globalCompositeOperation = 'destination-in'
  b.setTransform(tf)
  b.drawImage(mask, 0, 0, W, H)
  b.setTransform(1, 0, 0, 1, 0, 0)
  b.globalCompositeOperation = 'source-over'
  behind()
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.drawImage(base, 0, 0)
  ctx.restore()
}

/* ---------- overlegg ---------- */

function drawOv(ctx: Ctx2D, W: number, H: number, o: Overlay, M: MediaEls, t: number, rects: Rects | null): void {
  const F = hasFilter()
  const lt = t - o.start
  const d = ovDur(o)
  // ramme (form): ingen media, størrelsen er bredde × sideforhold
  const shp = o.shape ?? null
  const s = shp ? null : o.kind === 'video' ? M.vids[o.id] : M.imgs[o.media]
  // ramme som fyller hele bildet (bakgrunnslag i en mal): sideforholdet følger bildet
  const far = o.fill ? H / W : o.ar > 0 ? o.ar : 0.5625
  const sz: [number, number] = shp ? [1000, 1000 * far] : srcSize(s)
  if (!shp && (!s || !sz[0] || (o.kind === 'video' && (s as HTMLVideoElement).readyState < 2))) return
  const cr = shp ? [0, 0, sz[0], sz[1]] as [number, number, number, number] : cropRect(o, sz)
  const dw = o.scale * W
  const dh = (dw * cr[3]) / cr[2]
  const cx = o.x * W
  const cy = o.y * H
  const inD = Math.min(0.5, d / 3)
  const kIn = o.anim === 'none' ? 1 : clamp(lt / inD, 0, 1)
  const kOut = o.anim === 'none' ? 1 : clamp((d - lt) / inD, 0, 1)
  const k = Math.min(kIn, kOut)
  const e = easeOut(k)
  let a = o.opacity * fxAlpha(o.effects, lt, d)
  if (o.fadeIn > 0) a *= clamp(lt / o.fadeIn, 0, 1)
  if (o.fadeOut > 0) a *= clamp((d - lt) / o.fadeOut, 0, 1)
  ctx.save()
  // ankerpunkt (0 = midten, som før): x/y er der ankeret står; skalering (også keyframes), inn-/ut-animasjon,
  // rotasjon og speiling skjer rundt det
  const ax = (o.ax || 0) * dw, ay = (o.ay || 0) * dh
  if (rects) rects[`ov:${o.id}`] = { x: cx - ax - dw / 2, y: cy - ay - dh / 2, w: dw, h: dh }
  ctx.translate(cx, cy)
  if (o.anim === 'fade') a *= e
  else if (o.anim === 'pop') {
    a *= clamp(k * 3, 0, 1)
    const ps = 0.5 + 0.5 * easeBack(k)
    ctx.scale(ps, ps)
  } else if (o.anim === 'slide') {
    a *= e
    ctx.translate((1 - e) * -W * 0.2, 0)
  } else if (o.anim === 'zoom') {
    a *= e
    const zs = 1.4 - 0.4 * e
    ctx.scale(zs, zs)
  } else if (o.anim === 'rise') {
    a *= e
    ctx.translate(0, (1 - e) * H * 0.12)
  }
  if (a <= 0.001) {
    ctx.restore()
    return
  }
  ctx.globalAlpha = a
  ctx.globalCompositeOperation = o.blend || 'source-over'
  if (o.rot) ctx.rotate((o.rot * Math.PI) / 180)
  if (o.flipH || o.flipV) ctx.scale(o.flipH ? -1 : 1, o.flipV ? -1 : 1)
  if (ax || ay) ctx.translate(-ax, -ay)
  const rad = ((o.radius || 0) * Math.min(dw, dh)) / 2
  // skyggen er et fylt rektangel bak overlegget; med grønnskjerm er overlegget gjennomsiktig der nøkkelfargen var, så
  // skyggen følger da det som er igjen (under), ellers ble hele rektangelet svart i stedet for klippet bak
  if (o.shadow && !o.keyOn) {
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.55)'
    ctx.shadowBlur = Math.min(W, H) * 0.03
    ctx.shadowOffsetY = Math.min(W, H) * 0.01
    ctx.fillStyle = '#000'
    rr(ctx, -dw / 2, -dh / 2, dw, dh, rad)
    ctx.fill()
    ctx.restore()
  }
  if (rad > 0 || o.border > 0) {
    rr(ctx, -dw / 2, -dh / 2, dw, dh, rad)
    ctx.save()
    ctx.clip()
  }
  const f = filterOf(o, 0)
  const ops0 = F ? [] : colorOps(f)
  const oblur = (o.blur || 0) + fxBlur(o.effects)
  if (o.keyOn || hasCurve(o) || ops0.length || (!F && oblur > 0.3)) {
    const sw = Math.max(1, Math.round(Math.min(Math.abs(dw), 1600)))
    const sh = Math.max(1, Math.round(sw * Math.abs(dh / dw)))
    const pc = scratch(`px:${o.id}`, sw, sh)
    const px = ctx2d(pc)
    px.clearRect(0, 0, sw, sh)
    if (f && F) px.filter = f
    if (shp) {
      px.fillStyle = shapeFill(px, shp, sw, sh, 0, 0)
      px.fillRect(0, 0, sw, sh)
    } else if (s) px.drawImage(s, cr[0], cr[1], cr[2], cr[3], 0, 0, sw, sh)
    if (F) px.filter = 'none'
    if (!F && oblur > 0.3) softBlur(px, sw, sh, oblur)
    pixFx(px, sw, sh, ops0.length ? { ...o, ops: ops0 } : o)
    if (o.shadow && o.keyOn) {
      ctx.save()
      ctx.shadowColor = 'rgba(0,0,0,0.55)'
      ctx.shadowBlur = Math.min(W, H) * 0.03
      ctx.shadowOffsetY = Math.min(W, H) * 0.01
      ctx.drawImage(pc, -dw / 2, -dh / 2, dw, dh)
      ctx.restore()
    } else ctx.drawImage(pc, -dw / 2, -dh / 2, dw, dh)
  } else {
    if (f && F) ctx.filter = f
    if (shp) {
      ctx.fillStyle = shapeFill(ctx, shp, dw, dh, -dw / 2, -dh / 2)
      ctx.fillRect(-dw / 2, -dh / 2, dw, dh)
      if (o.ph) phMark(ctx, o.ph, 0, 0, dw, dh, shp.fill)
    } else if (s) ctx.drawImage(s, cr[0], cr[1], cr[2], cr[3], -dw / 2, -dh / 2, dw, dh)
  }
  if ('filter' in ctx) ctx.filter = 'none'
  if (rad > 0 || o.border > 0) {
    ctx.restore()
    if (o.border > 0) {
      ctx.globalCompositeOperation = 'source-over'
      ctx.lineWidth = o.border * Math.min(W, H) * 0.01
      ctx.strokeStyle = o.borderColor || '#fff'
      rr(ctx, -dw / 2, -dh / 2, dw, dh, rad)
      ctx.stroke()
    }
  }
  ctx.restore()
}

/** Fyll for en ramme: farge eller lineær gradient (vinkel i grader) over flaten. */
function shapeFill(g: Ctx2D, sh: { fill: string; fill2?: string | null; ang?: number; a1?: number; a2?: number }, w: number, h: number, x0: number, y0: number): string | CanvasGradient {
  const al = (hex: string, a: number | undefined) => {
    if (a === undefined || a >= 1) return hex
    const n = parseInt(hex.slice(1), 16)
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, a)})`
  }
  if (!sh.fill2) return al(sh.fill, sh.a1)
  const a = ((sh.ang ?? 135) * Math.PI) / 180, r = Math.hypot(w, h) / 2, cx = x0 + w / 2, cy = y0 + h / 2
  const gr = g.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r)
  gr.addColorStop(0, al(sh.fill, sh.a1))
  gr.addColorStop(1, al(sh.fill2, sh.a2))
  return gr
}

/**
 * Tydelig plassholder for eget bilde/video: stiplet ramme innenfor flaten, et lite bilde-/videoikon og nummeret
 * («Klipp 3»). Vises til feltet er byttet (klikk på det i forhåndsvisningen: «Bytt bilde eller video»).
 */
function phMark(ctx: Ctx2D, s: string, cx: number, cy: number, w: number, h: number, bg: string): void {
  const n = parseInt(bg.slice(1), 16)
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
  const ink = lum > 140 ? 'rgba(20,20,20,' : 'rgba(255,255,255,'
  const m = Math.min(w, h)
  ctx.save()
  if ('filter' in ctx) ctx.filter = 'none'
  ctx.globalAlpha = 1
  // stiplet ramme
  const ins = m * 0.05
  ctx.strokeStyle = ink + '0.35)'
  ctx.lineWidth = Math.max(1, m * 0.004)
  ctx.setLineDash([m * 0.02, m * 0.014])
  rr(ctx, cx - w / 2 + ins, cy - h / 2 + ins, w - ins * 2, h - ins * 2, m * 0.03)
  ctx.stroke()
  ctx.setLineDash([])
  // ikon: bilde med «play»
  const iw = m * 0.11, ih = iw * 0.72, iy = cy - m * 0.07
  ctx.strokeStyle = ink + '0.6)'
  ctx.lineWidth = Math.max(1, m * 0.006)
  rr(ctx, cx - iw / 2, iy - ih / 2, iw, ih, iw * 0.12)
  ctx.stroke()
  ctx.fillStyle = ink + '0.6)'
  ctx.beginPath()
  ctx.moveTo(cx - iw * 0.12, iy - ih * 0.2)
  ctx.lineTo(cx + iw * 0.18, iy)
  ctx.lineTo(cx - iw * 0.12, iy + ih * 0.2)
  ctx.closePath()
  ctx.fill()
  // nummer
  ctx.font = `500 ${Math.max(9, m * 0.045).toFixed(1)}px "Archivo", Helvetica, Arial, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = ink + '0.7)'
  ctx.fillText(s, cx, cy + m * 0.045)
  ctx.restore()
}


/** Et lite lerret til mål (tekstens ramme) uten å tegne på bildet. */
function scratchCtx(): Ctx2D {
  const c = scratch('mt-r', 4, 4)
  const g = ctx2d(c)
  g.clearRect(0, 0, 4, 4)
  return g
}

/**
 * Overlegg med tekstmaske (matte): overlegget tegnes på et eget lag og vises bare der tekstlaget har bokstaver
 * (med tekstens animasjoner og keyframes – også «zoom gjennom bokstavene») og der penselvinduet er tørket frem.
 * Forhåndsvisning og eksport bruker samme vei.
 */
function drawMatted(ctx: Ctx2D, W: number, H: number, o: Overlay, M: MediaEls, t: number, rects: Rects | null, x: TextItem, U: number): void {
  const cv = ctx.canvas
  const tf = ctx.getTransform()
  const lay = scratch('mt-l', cv.width, cv.height)
  const lg = ctx2d(lay)
  lg.setTransform(1, 0, 0, 1, 0, 0)
  lg.globalAlpha = 1
  lg.globalCompositeOperation = 'source-over'
  lg.clearRect(0, 0, cv.width, cv.height)
  lg.setTransform(tf)
  drawOv(lg, W, H, o, M, t, rects)
  const mk = scratch('mt-m', cv.width, cv.height)
  const mg = ctx2d(mk)
  mg.setTransform(1, 0, 0, 1, 0, 0)
  mg.globalAlpha = 1
  mg.globalCompositeOperation = 'source-over'
  mg.clearRect(0, 0, cv.width, cv.height)
  mg.setTransform(tf)
  const lt = t - x.start
  if (t >= x.start && t < x.start + x.dur) {
    KN.add(mg)
    drawText(mg, W, H, animAt({ ...x, knock: undefined, color: '#ffffff', grad: false, box: 'none', stroke: 0, shadow: false }, lt), lt, U, null, t)
    KN.delete(mg)
  }
  const b = o.matte?.brush
  if (b) {
    const k = clamp((t - b.t0) / Math.max(0.1, b.dur), 0, 1)
    // den første klatten kommer litt ut i forløpet (som når fingeren treffer glasset)
    if (k > 0.02) {
      // penselvindu som i originalen (målt bilde for bilde): fingeren tørker glasset i loddrette strøk fra venstre mot
      // høyre – runde kapsler side om side, hver med sin egen topp og bunn (håndtegnet, uregelmessig silhuett med buede
      // bunner). Nye strøk kommer etter hvert som fronten (målt vekst) passerer, og vokser kort ut fra midten.
      const bx = b.x * W, by = b.y * H, bw = b.w * W, bh = b.h * H
      const cw = Math.max(6, Math.min(bw * 0.25, W * 0.11))
      const step = cw * 0.72
      const n = Math.max(1, Math.ceil((bw - cw) / step) + 1)
      const sk = clamp((k - 0.22) / 0.6, 0, 1)
      const front = Math.max(0.16, sk * sk * (3 - 2 * sk)) * bw
      const rnd = (i: number) => (((Math.sin(i * 12.9898 + 78.233) * 43758.5453) % 1) + 1) % 1
      mg.save()
      mg.globalAlpha = 1
      mg.fillStyle = '#ffffff'
      mg.beginPath()
      for (let i = 0; i < n; i++) {
        const left = i * step
        const vis = clamp((front - left) / (cw * 0.9), 0, 1)
        if (vis <= 0) break
        // topp og bunn per strøk (andeler av høyden): toppene varierer mye, bunnene litt (som i originalen)
        const top = 0.02 + 0.2 * rnd(i) + (i === 0 ? -0.02 : 0)
        const bot = 0.97 - 0.1 * rnd(i + 31)
        const cy = by + bh * ((top + bot) / 2)
        const half = (bh * (bot - top)) / 2 * (0.35 + 0.65 * vis)
        const x0 = bx + left, r = cw / 2
        const y0 = cy - half, y1 = cy + half
        // kapsel: halvsirkel oppe og nede
        mg.moveTo(x0 + cw, y0 + r)
        mg.arc(x0 + r, y0 + r, r, 0, Math.PI, true)
        mg.lineTo(x0, Math.max(y0 + r, y1 - r))
        mg.arc(x0 + r, Math.max(y0 + r, y1 - r), r, Math.PI, 0, true)
        mg.closePath()
      }
      mg.fill()
      mg.restore()
    }
  }
  lg.setTransform(1, 0, 0, 1, 0, 0)
  lg.globalCompositeOperation = 'destination-in'
  lg.drawImage(mk, 0, 0)
  lg.globalCompositeOperation = 'source-over'
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(lay, 0, 0)
  ctx.restore()
}

/* ---------- tekst ---------- */

function textFill(ctx: Ctx2D, x: TextItem, top: number, bh: number): string | CanvasGradient {
  if (!x.grad) return x.color
  const g = ctx.createLinearGradient(0, top, 0, top + bh)
  g.addColorStop(0, x.color)
  g.addColorStop(1, x.color2 || x.color)
  return g
}

const KN = new WeakSet<object>()

/**
 * Tekstmaske: bildet under synes bare gjennom bokstavene. Resten av bildet dekkes av en farge (solid) eller av et
 * uskarpt, litt tonet bilde av seg selv (blur, «dugget glass»). Teksten tegnes med alle animasjonene som maske, så
 * f.eks. penselstrøk avdekker vinduet gradvis. Forhåndsvisning og eksport bruker samme vei.
 */
function knockText(ctx: Ctx2D, W: number, H: number, x: TextItem, lt: number, U: number, rects: Rects | null, t: number): void {
  const cv = ctx.canvas
  const tf = ctx.getTransform()
  const m = scratch('kn-m', cv.width, cv.height)
  const g = ctx2d(m)
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
  g.clearRect(0, 0, cv.width, cv.height)
  g.setTransform(tf)
  KN.add(g)
  drawText(g, W, H, { ...x, color: '#000000', grad: false, box: 'none', stroke: 0, shadow: false }, lt, U, rects, t)
  KN.delete(g)
  const cover = scratch('kn-c', cv.width, cv.height)
  const c2 = ctx2d(cover)
  c2.setTransform(1, 0, 0, 1, 0, 0)
  c2.globalAlpha = 1
  c2.globalCompositeOperation = 'source-over'
  c2.clearRect(0, 0, cv.width, cv.height)
  if (x.knock === 'blur') {
    c2.drawImage(cv as CanvasImageSource, 0, 0)
    softBlur(c2, cv.width, cv.height, Math.max(6, cv.width * 0.018))
    c2.globalAlpha = 0.28
    c2.fillStyle = x.knockColor || '#dfe6ec'
    c2.fillRect(0, 0, cv.width, cv.height)
    c2.globalAlpha = 1
  } else {
    c2.fillStyle = x.knockColor || '#000000'
    c2.fillRect(0, 0, cv.width, cv.height)
  }
  c2.globalCompositeOperation = 'destination-out'
  c2.drawImage(m, 0, 0)
  c2.globalCompositeOperation = 'source-over'
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = clamp(x.opacity, 0, 1)
  ctx.drawImage(cover, 0, 0)
  ctx.restore()
}

/** Penselstrøk: en sikksakk av runde strøk over tekstboksen som tegnes frem (k = 0…1), brukt som utsnitt. */
function brushClip(ctx: Ctx2D, bx: number, by: number, bw: number, bh: number, k: number): void {
  const rows = Math.max(2, Math.min(6, Math.round(bh / Math.max(1, bw) * 6) + 2))
  const rh = bh / rows
  const r = rh * 0.85
  const total = rows * bw
  let left = total * k
  ctx.beginPath()
  for (let i = 0; i < rows && left > 0; i++) {
    const y = by + rh * (i + 0.5)
    const len = Math.min(bw, left)
    left -= len
    const step = Math.max(2, r * 0.45)
    for (let d = 0; d <= len; d += step) {
      const xx = i % 2 ? bx + bw - d : bx + d
      // litt ujevnt, som en pensel
      const jy = Math.sin((d / bw) * 9 + i * 1.7) * rh * 0.18
      ctx.moveTo(xx + r, y + jy)
      ctx.arc(xx, y + jy, r, 0, Math.PI * 2)
    }
  }
  ctx.clip()
}

function drawText(ctx: Ctx2D, W: number, H: number, x: TextItem, lt: number, U: number, rects: Rects | null, t: number): void {
  if (x.knock && !KN.has(ctx)) {
    knockText(ctx, W, H, x, lt, U, rects, t)
    return
  }
  const dur = x.dur
  const an = x.anim
  const none = an === 'none'
  const inD = Math.min(0.7, dur / 3)
  const outD = none ? 0 : Math.min(0.4, dur / 4)
  const kIn = none ? 1 : clamp(lt / inD, 0, 1)
  const kOut = outD ? clamp((dur - lt) / outD, 0, 1) : 1
  const e = easeOut(kIn)
  let s = x.text
  if (x.countdown && x.cdTo !== undefined) {
    // opptelling (eller nedtelling) fra cdFrom til cdTo, myk start og slutt; «{n}» i teksten byttes med tallet
    const from = x.cdFrom ?? 0
    const n = Math.round(from + (x.cdTo - from) * easeInOut(clamp(lt / Math.max(0.1, x.cdDur ?? dur * 0.8), 0, 1)))
    s = x.text.includes('{n}') ? x.text.split('{n}').join(String(n)) : String(n)
  } else if (x.countdown) s = fmtCount((x.cdFrom ?? dur) - lt, x.cdFmt)
  if (x.upper) s = s.toLocaleUpperCase('nb')
  if (x.fonts?.length) {
    // fontskifte: bytter font hver fontRate s, ender på tekstens egen font
    const fi = Math.floor(lt / Math.max(0.05, x.fontRate ?? 0.3))
    if (fi < x.fonts.length) x = { ...x, font: x.fonts[fi] ?? x.font }
  }
  const px = x.size * U
  setFont(ctx, x, px)
  const lines = wrap(ctx, s, x.maxW * W)
  const lh = px * x.lh
  const ws = lines.map((l) => ctx.measureText(l).width)
  let bw = Math.max(...ws, 1)
  let bh = lines.length * lh
  const ax = x.x * W
  const ay = x.y * H
  let left = x.align === 'left' ? ax : x.align === 'right' ? ax - bw : ax - bw / 2
  let top = x.valign === 'top' ? ay : x.valign === 'bottom' ? ay - bh : ay - bh / 2
  // fontpopupens stil: teksten er <StyledText> i en boks (Bredde × tekstens høyde, mer for former som trenger plass)
  let spec: StyledSpec | null = null
  if (x.textStyle) {
    const ts = normalizeStyle(x.textStyle)
    const kind = TS_SHAPES.find((q) => q.type === ts.shape.type)?.kind
    const sz = (ts.size || x.size) * U
    bw = Math.max(px, x.maxW * W)
    bh = Math.max(lines.length * sz * ts.lineHeight * 1.15, kind && kind !== 'css' ? bw * 0.55 : 0)
    spec = styledSpec({
      text: s, font: x.font, size: px, color: x.color, textStyle: { ...x.textStyle, size: ts.size ? ts.size * U : null },
      width: bw, height: bh, palette: DEFAULT_PALETTE, preview: mdPreview?.id === x.id ? mdPreview.font : null, resolveImage: mdResolve,
    })
    bw = spec.width
    bh = spec.height
    left = x.align === 'left' ? ax : x.align === 'right' ? ax - bw : ax - bw / 2
    top = x.valign === 'top' ? ay : x.valign === 'bottom' ? ay - bh : ay - bh / 2
  }
  const pad = x.box !== 'none' ? px * 0.38 : px * 0.08
  if (rects) rects[x.id] = { x: left - pad, y: top - pad, w: bw + pad * 2, h: bh + pad * 2 }
  let a = kOut * x.opacity
  if (a <= 0.001) return
  const tok = an === 'words' || an === 'letters' || an === 'wave' || an === 'bounce' || an === 'scatter' || an === 'ldrop'
  ctx.save()
  if (an === 'fade' || an === 'type') a *= an === 'type' ? Math.min(1, kIn * 6) : e
  else if (an === 'rise') {
    a *= e
    ctx.translate(0, (1 - e) * px * 0.7)
  } else if (an === 'pop') {
    a *= clamp(kIn * 3, 0, 1)
    const sc = 0.55 + 0.45 * easeBack(kIn)
    const cx = left + bw / 2
    ctx.translate(cx, ay)
    ctx.scale(sc, sc)
    ctx.translate(-cx, -ay)
  } else if (an === 'slide') {
    a *= e
    ctx.translate((x.align === 'right' ? 1 : -1) * (1 - e) * W * 0.12, 0)
  } else if (an === 'blur') {
    a *= e
    if ('filter' in ctx) ctx.filter = `blur(${((1 - e) * px * 0.3).toFixed(1)}px)`
  } else if (an === 'zoomout') {
    a *= e
    const zs = 1.8 - 0.8 * e
    const zx = left + bw / 2
    ctx.translate(zx, ay)
    ctx.scale(zs, zs)
    ctx.translate(-zx, -ay)
  } else if (an === 'drop') {
    a *= clamp(kIn * 3, 0, 1)
    ctx.translate(0, -(1 - easeBack(kIn)) * H * 0.25)
  } else if (an === 'flip') {
    a *= clamp(kIn * 2, 0, 1)
    ctx.translate(0, ay)
    ctx.scale(1, Math.max(0.01, easeBack(kIn)))
    ctx.translate(0, -ay)
  } else if (an === 'spread') {
    a *= e
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(((x.track || 0) + (1 - e) * 0.6) * px).toFixed(2)}px`
  } else if (an === 'scroll') {
    // rulletekst: fra under bildet til over bildet i løpet av hele varigheten (jevn fart)
    const k = clamp(lt / Math.max(0.1, dur), 0, 1)
    ctx.translate(0, H - top - k * (H + bh))
  } else if (an === 'orbit') {
    a *= e
  } else if (an === 'brush') {
    brushClip(ctx, left - pad * 2, top - pad * 2, bw + pad * 4, bh + pad * 4, easeInOut(clamp(lt / Math.max(0.3, Math.min(dur * 0.6, 1.8)), 0, 1)))
  } else if (an === 'wipe') {
    const wx = left - pad + (bw + pad * 2) * e
    ctx.beginPath()
    ctx.rect(left - pad - 2, top - pad * 2, wx - left + pad + 2, bh + pad * 4)
    ctx.clip()
  }
  ctx.globalAlpha = a
  if (x.box === 'block') {
    ctx.fillStyle = x.bg
    rr(ctx, left - pad, top - pad * 0.7, bw + pad * 2, bh + pad * 1.4, px * 0.12)
    ctx.fill()
  }
  if (spec) {
    drawStyledMd(ctx, x, spec, { an, a, lt, dur, kIn, px, left, top, bw, bh, ax, ay, W, t, pad })
    ctx.restore()
    return
  }
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  const fill = textFill(ctx, x, top, bh)
  const sw = x.stroke > 0 ? x.stroke * px * 0.06 : 0
  const total = lines.reduce((n, l) => n + l.length, 0)
  let budget = an === 'type' ? Math.floor(total * clamp(lt / Math.max(0.5, Math.min(dur * 0.6, total * 0.06)), 0, 1)) : Infinity
  const glitch = an === 'glitch' && lt < Math.min(1.2, dur * 0.5)
  const gs = Math.floor((t || lt) * 24)
  const paint = (str: string, lx0: number, ly: number) => {
    let lx = lx0
    if (sw) {
      ctx.lineWidth = sw * 2
      ctx.strokeStyle = x.strokeColor || '#000'
      ctx.strokeText(str, lx, ly)
    }
    if (glitch) {
      const j = (rnd(gs) - 0.5) * px * 0.25
      ctx.save()
      ctx.globalAlpha = a * 0.8
      ctx.fillStyle = '#ff2a6d'
      ctx.fillText(str, lx + j - px * 0.05, ly)
      ctx.fillStyle = '#05d9e8'
      ctx.fillText(str, lx - j + px * 0.05, ly)
      ctx.restore()
      lx += (rnd(gs + 3) - 0.5) * px * 0.1
    }
    ctx.fillStyle = fill
    ctx.fillText(str, lx, ly)
  }
  let nTok = 0
  if (tok) for (const l of lines) nTok += an === 'words' ? l.split(' ').filter(Boolean).length : l.length
  let ti = 0
  if (an === 'orbit') {
    // bane: teksten står på en sirkel rundt (x, y) og går rundt; ett tegn om gangen langs sirkelen
    const R = (x.orbitR ?? 0.3) * W
    const str = lines.join(' ')
    let ang = -Math.PI / 2 + lt * (x.orbitV ?? 0.12) * Math.PI * 2
    for (const ch of str) {
      const w = ctx.measureText(ch).width
      const am = ang + w / 2 / R
      ctx.save()
      ctx.translate(ax + Math.cos(am) * R, ay + Math.sin(am) * R)
      ctx.rotate(am + Math.PI / 2)
      paint(ch, -w / 2, 0)
      ctx.restore()
      ang += w / R
    }
    ctx.restore()
    return
  }
  lines.forEach((l, i) => {
    const wi = ws[i] ?? 0
    const lx = x.align === 'left' ? left : x.align === 'right' ? left + bw - wi : left + (bw - wi) / 2
    const ly = top + lh * (i + 0.5) + px * 0.04
    if (an === 'roll') {
      // tallrull: hvert siffer ruller opp fra rollFrom (eller fra 0 en hel runde) til målet, fra høyre mot venstre
      const from = x.rollFrom ?? ''
      const n = l.length
      const rd = Math.max(0.3, Math.min(1.6, dur * 0.5))
      ctx.save()
      ctx.beginPath()
      ctx.rect(lx - px, ly - lh * 0.55, wi + px * 2, lh * 1.1)
      ctx.clip()
      let cur = lx
      for (let j = 0; j < n; j++) {
        const ch = l[j] ?? ''
        const w = ctx.measureText(ch).width
        const d = ch.charCodeAt(0) - 48
        if (d >= 0 && d <= 9) {
          const fc = from.length - n + j >= 0 ? from.charCodeAt(from.length - n + j) - 48 : -1
          const f0 = fc >= 0 && fc <= 9 ? fc : 0
          const steps = (x.rollFrom !== undefined ? (d - f0 + 10) % 10 : 10 + d) + 10 * (x.rollSpin ?? 0)
          const order = x.rollLtr ? j : n - 1 - j
          const kk = clamp((lt - order * (x.rollStag ?? 0.12)) / rd, 0, 1)
          // med ekstra runder lander sifferet med et lite overslag (som i referansen)
          const pos = (x.rollSpin ? Math.min(steps + 0.12, easeBack(kk) * steps) : easeOut(kk) * steps)
          const b0 = Math.floor(pos)
          const fr = pos - b0
          for (const [k, off] of [[b0, -fr], [b0 + 1, 1 - fr]] as const) {
            if (k > steps) continue
            const dg = String((f0 + k) % 10)
            paint(dg, cur + (w - ctx.measureText(dg).width) / 2, ly + off * lh)
          }
        } else paint(ch, cur, ly)
        cur += w
      }
      ctx.restore()
      return
    }
    if (x.box === 'line' && l) {
      ctx.save()
      ctx.fillStyle = x.bg
      rr(ctx, lx - pad * 0.6, ly - px * 0.04 - lh * 0.5, wi + pad * 1.2, lh * 0.98, px * 0.08)
      ctx.fill()
      ctx.restore()
    }
    if (x.glow) {
      // glød i tekstens farge
      ctx.shadowColor = x.color
      ctx.shadowBlur = px * 0.35 * x.glow
      ctx.shadowOffsetY = 0
    } else if (x.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)'
      ctx.shadowBlur = px * 0.28
      ctx.shadowOffsetY = px * 0.06
    }
    if (!tok) {
      let part = l
      if (budget !== Infinity) {
        part = l.slice(0, Math.max(0, budget))
        budget -= l.length
      }
      if (part) paint(part, lx, ly)
      return
    }
    const parts = an === 'words' ? l.split(/(\s+)/) : l.split('')
    let cur = lx
    const spread = Math.min(dur * 0.55, nTok * (an === 'words' ? 0.16 : 0.045))
    for (const pt of parts) {
      const w = ctx.measureText(pt).width
      if (!pt.trim()) {
        cur += w
        continue
      }
      const dl = nTok > 1 ? (ti / (nTok - 1)) * spread : 0
      const kk = clamp((lt - dl) / 0.35, 0, 1)
      const ee = easeOut(kk)
      ti++
      ctx.save()
      if (an === 'wave') {
        const wy = Math.sin(lt * 5 - ti * 0.45) * px * 0.12
        ctx.globalAlpha = a * Math.min(1, kIn * 2)
        ctx.translate(0, wy)
      } else if (an === 'bounce') {
        ctx.globalAlpha = a * clamp(kk * 3, 0, 1)
        ctx.translate(0, -(1 - easeBack(kk)) * px * 0.9)
      } else if (an === 'scatter') {
        // spredte bokstaver: fra tilfeldig sted og vinkel inn på plass
        const r1 = rnd(ti * 7.13 + 1), r2 = rnd(ti * 3.71 + 2), r3 = rnd(ti * 5.31 + 3)
        const q = 1 - easeOut(kk)
        ctx.globalAlpha = a * clamp(kk * 2, 0, 1)
        const cxx = cur + w / 2
        ctx.translate((r1 - 0.5) * px * 6 * q, (r2 - 0.5) * px * 4 * q)
        ctx.translate(cxx, ly)
        ctx.rotate((r3 - 0.5) * 2.4 * q)
        ctx.translate(-cxx, -ly)
      } else if (an === 'ldrop') {
        // bokstavene faller inn én og én ovenfra med et lite rykk (ujevn rekkefølge)
        const jit = (rnd(ti * 9.7) - 0.5) * 0.25
        const k2 = clamp((lt - dl * 0.8 - jit * 0.3) / 0.3, 0, 1)
        ctx.globalAlpha = a * clamp(k2 * 3, 0, 1)
        ctx.translate(0, -(1 - easeBack(k2)) * px * 1.3 + (rnd(ti * 4.1) - 0.5) * px * 0.12 * (1 - k2))
      } else if (an === 'letters') {
        ctx.globalAlpha = a * kk
        const ls = 0.3 + 0.7 * easeBack(kk)
        const cxx = cur + w / 2
        ctx.translate(cxx, ly)
        ctx.scale(ls, ls)
        ctx.translate(-cxx, -ly)
      } else {
        ctx.globalAlpha = a * ee
        ctx.translate(0, (1 - ee) * px * 0.45)
      }
      paint(pt, cur, ly)
      ctx.restore()
      cur += w
    }
  })
  ctx.restore()
}

/** Tekstlagene med fontpopupens stil (felles tegnemotor: components/fontpicker/styled-raster). */
export const mdStyled = new StyledLayers(400)
let mdPreview: { id: string; font: FontEntry } | null = null
let mdResolve: (ref: string) => string | null = () => null
/** Fonten som forhåndsvises i fontpopupen (bare i visningen; eksporten setter null). */
export function setMdPreview(p: { id: string; font: FontEntry } | null): void {
  mdPreview = p
}
/** Adressen til Bildefyll-bilder (prosjektets medier). */
export function setMdResolve(f: (ref: string) => string | null): void {
  mdResolve = f
}

/** Animasjoner som flytter tekstbiter (bokstaver/ord) hver for seg: tegnes med bokstavbiter av tekstbildet. */
const MD_TOKEN = new Set(['type', 'words', 'letters', 'wave', 'bounce', 'scatter', 'ldrop', 'orbit', 'spread', 'roll'])
const tints = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>()
/** Tekstbildet i én farge (glitch-kopiene). */
function tinted(img: HTMLCanvasElement, color: string): HTMLCanvasElement {
  let m = tints.get(img)
  if (!m) tints.set(img, (m = new Map()))
  let c = m.get(color)
  if (!c) {
    c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')
    if (g) {
      g.drawImage(img, 0, 0)
      g.globalCompositeOperation = 'source-in'
      g.fillStyle = color
      g.fillRect(0, 0, c.width, c.height)
    }
    m.set(color, c)
  }
  return c
}

interface MdO { an: string; a: number; lt: number; dur: number; kIn: number; px: number; left: number; top: number; bw: number; bh: number; ax: number; ay: number; W: number; t: number; pad: number }

/**
 * Tekst med fontpopupens stil i Motion. Transformasjonene for animasjonen (ton, stig, sprett, skyv, zoom, vend, avdekk,
 * pensel, rulletekst …) er allerede satt; her tegnes bildet av <StyledText>. Animasjoner bokstav for bokstav / ord for
 * ord bruker bokstavbiter av det samme bildet med de samme bevegelsene som før.
 */
function drawStyledMd(ctx: Ctx2D, x: TextItem, spec: StyledSpec, o: MdO): void {
  const g = ctx as CanvasRenderingContext2D
  if (x.glow) {
    ctx.shadowColor = x.color
    ctx.shadowBlur = o.px * 0.35 * x.glow
    ctx.shadowOffsetY = 0
  } else if (x.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.55)'
    ctx.shadowBlur = o.px * 0.28
    ctx.shadowOffsetY = o.px * 0.06
  }
  if (o.an === 'roll') {
    rollStyled(g, x, spec, o)
    return
  }
  const needG = MD_TOKEN.has(o.an)
  const im = mdStyled.get(x.id, spec, 1, needG)
  if (!im) return
  // linjebakgrunn («Linjer»): bak hver tekstlinje
  if (x.box === 'line' && im.content) {
    ctx.save()
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = x.bg
    const sp = needG ? spritesOf(im) : []
    const bands = new Map<number, [number, number, number, number]>()
    for (const q of sp) {
      const b = bands.get(q.line) ?? [Infinity, Infinity, -Infinity, -Infinity]
      bands.set(q.line, [Math.min(b[0], q.cx), Math.min(b[1], q.cy), Math.max(b[2], q.cx), Math.max(b[3], q.cy)])
    }
    if (!bands.size) {
      const c = im.content
      rr(ctx, o.left + c.x - o.pad * 0.6, o.top + c.y, c.w + o.pad * 1.2, c.h, o.px * 0.08)
      ctx.fill()
    }
    ctx.restore()
  }
  if (o.an === 'orbit') {
    const R = (x.orbitR ?? 0.3) * o.W
    let ang = -Math.PI / 2 + o.lt * (x.orbitV ?? 0.12) * Math.PI * 2
    for (const q of spritesOf(im)) {
      const w = q.w
      const am = ang + w / 2 / R
      ctx.save()
      ctx.translate(o.ax + Math.cos(am) * R, o.ay + Math.sin(am) * R)
      ctx.rotate(am + Math.PI / 2)
      ctx.translate(-q.cx, -q.cy)
      drawSprites(g, im, [q])
      ctx.restore()
      ang += w / R
    }
    return
  }
  ctx.translate(o.left, o.top)
  if (!needG) {
    if (o.an === 'glitch' && o.lt < Math.min(1.2, o.dur * 0.5)) {
      const gs = Math.floor((o.t || o.lt) * 24)
      const j = (rnd(gs) - 0.5) * o.px * 0.25
      const a0 = ctx.globalAlpha
      ctx.save()
      ctx.globalAlpha = a0 * 0.8
      for (const [col, dx] of [['#ff2a6d', j - o.px * 0.05], ['#05d9e8', -j + o.px * 0.05]] as const) {
        ctx.drawImage(tinted(im.img, col), im.box.x + dx, im.box.y, im.box.w, im.box.h)
      }
      ctx.restore()
      ctx.translate((rnd(gs + 3) - 0.5) * o.px * 0.1, 0)
    }
    drawStyled(ctx, im, spec.width, spec.height)
    return
  }
  const sp = spritesOf(im)
  if (o.an === 'type') {
    // skrivemaskin: bokstavene kommer én og én
    const n = Math.floor(sp.length * clamp(o.lt / Math.max(0.5, Math.min(o.dur * 0.6, sp.length * 0.06)), 0, 1))
    drawSprites(g, im, sp.slice(0, n))
    return
  }
  if (o.an === 'spread') {
    // trekk sammen: ekstra bokstavavstand som minker (som letterSpacing før)
    const e = easeOut(o.kIn)
    const extra = (1 - e) * 0.6 * o.px
    const byLine = new Map<number, Sprite[]>()
    for (const q of sp) byLine.set(q.line, [...(byLine.get(q.line) ?? []), q])
    for (const l of byLine.values()) {
      l.forEach((q, i) => {
        ctx.save()
        ctx.translate((i - (l.length - 1) / 2) * extra, 0)
        drawSprites(g, im, [q])
        ctx.restore()
      })
    }
    return
  }
  const toks: Sprite[][] = o.an === 'words' ? wordsOf(sp) : sp.map((q) => [q])
  const nTok = toks.length
  const spread = Math.min(o.dur * 0.55, nTok * (o.an === 'words' ? 0.16 : 0.045))
  const a = o.a
  let ti = 0
  for (const tk of toks) {
    const cx = (Math.min(...tk.map((q) => q.x)) + Math.max(...tk.map((q) => q.x + q.w))) / 2
    const ly = tk[0]?.cy ?? 0
    const dl = nTok > 1 ? (ti / (nTok - 1)) * spread : 0
    const kk = clamp((o.lt - dl) / 0.35, 0, 1)
    const ee = easeOut(kk)
    ti++
    ctx.save()
    if (o.an === 'wave') {
      ctx.globalAlpha = a * Math.min(1, o.kIn * 2)
      ctx.translate(0, Math.sin(o.lt * 5 - ti * 0.45) * o.px * 0.12)
    } else if (o.an === 'bounce') {
      ctx.globalAlpha = a * clamp(kk * 3, 0, 1)
      ctx.translate(0, -(1 - easeBack(kk)) * o.px * 0.9)
    } else if (o.an === 'scatter') {
      const r1 = rnd(ti * 7.13 + 1), r2 = rnd(ti * 3.71 + 2), r3 = rnd(ti * 5.31 + 3)
      const q = 1 - easeOut(kk)
      ctx.globalAlpha = a * clamp(kk * 2, 0, 1)
      ctx.translate((r1 - 0.5) * o.px * 6 * q, (r2 - 0.5) * o.px * 4 * q)
      ctx.translate(cx, ly)
      ctx.rotate((r3 - 0.5) * 2.4 * q)
      ctx.translate(-cx, -ly)
    } else if (o.an === 'ldrop') {
      const jit = (rnd(ti * 9.7) - 0.5) * 0.25
      const k2 = clamp((o.lt - dl * 0.8 - jit * 0.3) / 0.3, 0, 1)
      ctx.globalAlpha = a * clamp(k2 * 3, 0, 1)
      ctx.translate(0, -(1 - easeBack(k2)) * o.px * 1.3 + (rnd(ti * 4.1) - 0.5) * o.px * 0.12 * (1 - k2))
    } else if (o.an === 'letters') {
      ctx.globalAlpha = a * kk
      const ls = 0.3 + 0.7 * easeBack(kk)
      ctx.translate(cx, ly)
      ctx.scale(ls, ls)
      ctx.translate(-cx, -ly)
    } else {
      ctx.globalAlpha = a * ee
      ctx.translate(0, (1 - ee) * o.px * 0.45)
    }
    drawSprites(g, im, tk)
    ctx.restore()
  }
}

/**
 * Tallrull med fontpopupens stil: hvert siffer ruller fra rollFrom (eller en hel runde) til målet. Sifrene som vises i
 * et gitt øyeblikk, tegnes som to tekstbilder (sifrene nå og sifrene én over) og flyttes per siffer, klippet til linjen.
 */
function rollStyled(g: CanvasRenderingContext2D, x: TextItem, spec: StyledSpec, o: MdO): void {
  const target = spec.text
  const from = x.rollFrom ?? ''
  const n = target.length
  const rd = Math.max(0.3, Math.min(1.6, o.dur * 0.5))
  const A: string[] = []
  const B: string[] = []
  const fr: number[] = []
  for (let j = 0; j < n; j++) {
    const ch = target[j] ?? ''
    const d = ch.charCodeAt(0) - 48
    if (d >= 0 && d <= 9) {
      const fc = from.length - n + j >= 0 ? from.charCodeAt(from.length - n + j) - 48 : -1
      const f0 = fc >= 0 && fc <= 9 ? fc : 0
      const steps = (x.rollFrom !== undefined ? (d - f0 + 10) % 10 : 10 + d) + 10 * (x.rollSpin ?? 0)
      const order = x.rollLtr ? j : n - 1 - j
      const kk = clamp((o.lt - order * (x.rollStag ?? 0.12)) / rd, 0, 1)
      const pos = x.rollSpin ? Math.min(steps + 0.12, easeBack(kk) * steps) : easeOut(kk) * steps
      const b0 = Math.min(Math.floor(pos), steps)
      A.push(String((f0 + b0) % 10))
      B.push(b0 + 1 > steps ? ' ' : String((f0 + b0 + 1) % 10))
      fr.push(b0 + 1 > steps ? 0 : pos - b0)
    } else {
      A.push(ch)
      B.push(ch)
      fr.push(0)
    }
  }
  const ia = mdStyled.get(x.id + ':a', { ...spec, text: A.join('') }, 1, true)
  const ib = fr.some((f) => f > 0) ? mdStyled.get(x.id + ':b', { ...spec, text: B.join('') }, 1, true) : null
  if (!ia) return
  const sa = spritesOf(ia)
  const sb = ib ? spritesOf(ib) : []
  const lh = o.px * normalizeStyle(spec.style).lineHeight
  g.translate(o.left, o.top)
  const c = ia.content
  g.save()
  if (c) {
    g.beginPath()
    g.rect(ia.box.x, c.y - lh * 0.05, ia.box.w, c.h + lh * 0.1)
    g.clip()
  }
  // bitene følger tegnene (mellomrom har ingen bit)
  let k = 0
  for (let j = 0; j < n; j++) {
    if (!(A[j] ?? '').trim()) continue
    const qa = sa[k]
    const qb = sb[k]
    k++
    const f = fr[j] ?? 0
    if (qa) {
      g.save()
      g.translate(0, -f * lh)
      drawSprites(g, ia, [qa])
      g.restore()
    }
    if (ib && qb && f > 0) {
      g.save()
      g.translate(0, (1 - f) * lh)
      drawSprites(g, ib, [qb])
      g.restore()
    }
  }
  g.restore()
}

/** Venter på tekstbildene til ett bilde i videoen; true = noe manglet (tegn bildet på nytt). */
export function mdStyledFlush(): Promise<boolean> {
  return mdStyled.flush()
}

export type { StyledImage }

/**
 * Underteksten med fontpopupens stil: <StyledText> i en boks på 86 % av bredden. «Ord for ord»: ordet som uthes, tegnes
 * fra et tekstbilde i uthevingsfargen (bokstavbiter av samme oppsett).
 */
function drawSubStyled(ctx: Ctx2D, W: number, H: number, st: SubStyle, sub: Sub, U: number, t: number, rects: Rects | null): void {
  const ts = normalizeStyle(st.textStyle ?? {})
  const px = (ts.size || st.size) * U
  setFont(ctx, { font: st.font, weight: st.weight, track: 0 }, px)
  const s = st.upper ? sub.text.toLocaleUpperCase('nb') : sub.text
  const lines = wrap(ctx, s, W * 0.86)
  const bw = W * 0.86
  const bh = Math.max(px * 1.4, lines.length * px * ts.lineHeight * 1.3)
  const cy = st.pos === 'top' ? H * 0.1 + bh / 2 : st.pos === 'center' ? H * 0.5 : H * 0.9 - bh / 2
  const prev = mdPreview?.id === '__subs' ? mdPreview.font : null
  const spec = styledSpec({ text: s, font: st.font, size: px, color: st.color, textStyle: { ...st.textStyle, size: ts.size ? ts.size * U : null }, width: bw, height: bh, palette: DEFAULT_PALETTE, preview: prev, resolveImage: mdResolve })
  const words = st.mode === 'words'
  const id = 'sub:' + sub.start
  const im = mdStyled.get(id, spec, 1, words)
  if (!im) return
  const g = ctx as CanvasRenderingContext2D
  ctx.save()
  ctx.translate(W / 2 - spec.width / 2, cy - spec.height / 2)
  const c = im.content
  if (rects && c) rects.subs = { x: W / 2 - spec.width / 2 + c.x, y: cy - spec.height / 2 + c.y, w: c.w, h: c.h }
  if (st.bgOn && c) {
    ctx.fillStyle = hexA(st.bg, st.bgA)
    rr(ctx, c.x - px * 0.4, c.y, c.w + px * 0.8, c.h, px * 0.14)
    ctx.fill()
  } else if (!st.bgOn) {
    ctx.shadowColor = 'rgba(0,0,0,0.7)'
    ctx.shadowBlur = px * 0.3
    ctx.shadowOffsetY = px * 0.05
  }
  drawStyled(ctx, im, spec.width, spec.height)
  ctx.shadowColor = 'transparent'
  if (words) {
    const nW = s.split(/\s+/).filter(Boolean).length
    const hlIdx = nW ? Math.min(nW - 1, Math.floor(clamp((t - sub.start) / Math.max(0.2, sub.end - sub.start), 0, 0.9999) * nW)) : -1
    const ih = mdStyled.get(id + ':hl', { ...spec, color: st.hl || '#f5b82c' }, 1, true)
    const ws = ih ? wordsOf(spritesOf(ih)) : []
    const w = ws[hlIdx]
    if (ih && w) drawSprites(g, ih, w)
  }
  ctx.restore()
}

function drawSub(ctx: Ctx2D, W: number, H: number, st: SubStyle, sub: Sub, U: number, t: number, rects: Rects | null): void {
  if (!plainSubs(st, sub)) {
    drawCaption(ctx, W, H, st, sub, U, t, rects)
    return
  }
  if (st.textStyle) {
    drawSubStyled(ctx, W, H, st, sub, U, t, rects)
    return
  }
  const px = st.size * U
  setFont(ctx, { font: st.font, weight: st.weight, track: 0 }, px)
  const s = st.upper ? sub.text.toLocaleUpperCase('nb') : sub.text
  const lines = wrap(ctx, s, W * 0.86)
  const lh = px * 1.22
  const bh = lines.length * lh
  const cy = st.pos === 'top' ? H * 0.1 + bh / 2 : st.pos === 'center' ? H * 0.5 : H * 0.9 - bh / 2
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  const nW = s.split(/\s+/).filter(Boolean).length
  let wi = 0
  let wide = 0
  const hlIdx = st.mode === 'words' && nW ? Math.min(nW - 1, Math.floor(clamp((t - sub.start) / Math.max(0.2, sub.end - sub.start), 0, 0.9999) * nW)) : -1
  lines.forEach((l, i) => {
    const ly = cy - bh / 2 + lh * (i + 0.5)
    const w = ctx.measureText(l).width
    let lx = W / 2 - w / 2
    wide = Math.max(wide, w)
    if (st.bgOn && l) {
      ctx.fillStyle = hexA(st.bg, st.bgA)
      rr(ctx, lx - px * 0.4, ly - lh / 2, w + px * 0.8, lh, px * 0.14)
      ctx.fill()
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.7)'
      ctx.shadowBlur = px * 0.3
      ctx.shadowOffsetY = px * 0.05
    }
    if (hlIdx < 0) {
      ctx.fillStyle = st.color
      ctx.fillText(l, lx, ly + px * 0.04)
    } else {
      for (const pt of l.split(/(\s+)/)) {
        const ww = ctx.measureText(pt).width
        if (pt.trim()) {
          ctx.fillStyle = wi === hlIdx ? st.hl || '#f5b82c' : st.color
          ctx.fillText(pt, lx, ly + px * 0.04)
          wi++
        }
        lx += ww
      }
    }
    ctx.shadowColor = 'transparent'
  })
  ctx.restore()
  if (rects) rects.subs = { x: W / 2 - wide / 2, y: cy - bh / 2, w: wide, h: bh }
}

/** Et ord på lerretet: midten av linjen loddrett, venstre kant vannrett. */
interface CapWord { i: number; line: number; s: string; x: number; y: number; w: number; px: number }
interface Caption { words: CapWord[]; lines: { x: number; y: number; w: number; lh: number }[]; x: number; y: number; w: number; h: number; px: number }

/** Har fontpopupens stil noe lerretet ikke kan tegne selv (effekt, form, understrek …)? Ellers brukes bare målene. */
function needsImage(ts: ReturnType<typeof normalizeStyle>): boolean {
  return ts.effect.type !== 'none' || ts.shape.type !== 'none' || ts.underline !== 'none' || ts.strike || ts.direction !== 'horizontal' || ts.flipH || ts.flipV || !!ts.rotate
}

/** Plasserer et skjermbilde med ord: linjene, størrelsen og hvor hvert ord står. */
function layCaption(ctx: Ctx2D, W: number, H: number, st: SubStyle, sub: Sub, page: Page, px0: number, face: { weight: number; italic: boolean; track: number }, lh: number): Caption {
  const maxW = W * (st.maxW ?? 0.86)
  const set = (px: number) => setFont(ctx, { font: st.font, ...face }, px)
  set(px0)
  const texts = page.lines.map((l) => l.join(' '))
  const ws = texts.map((l) => ctx.measureText(l).width)
  // for lange ord krymper teksten i stedet for å gå ut av bildet
  const shrink = Math.min(1, maxW / Math.max(1, ...ws))
  const sizes = ws.map((w) => (st.fillW ? Math.min(px0 * 3, (px0 * maxW) / Math.max(1, w)) : px0 * shrink))
  const sum = sizes.reduce((a, b) => a + b * lh, 0)
  const room = Math.min(1, (H * (st.fillW ? 0.7 : 0.9)) / Math.max(1, sum))
  const w = Math.max(...sizes.map((z, i) => ((ws[i] as number) * z * room) / px0))
  const h = sum * room
  const a = subAt(st, sub)
  const x = clamp(a.x * W - (a.align === 'center' ? w / 2 : a.align === 'right' ? w : 0), 0, Math.max(0, W - w))
  const y = clamp(a.y * H - (a.pos === 'center' ? h / 2 : a.pos === 'bottom' ? h : 0), 0, Math.max(0, H - h))
  const out: Caption = { words: [], lines: [], x, y, w, h, px: px0 * shrink * room }
  let top = y
  let i = page.from
  page.lines.forEach((l, k) => {
    const px = (sizes[k] as number) * room
    const lw = ((ws[k] as number) * px) / px0
    const lx = a.align === 'center' ? x + (w - lw) / 2 : a.align === 'right' ? x + w - lw : x
    const cy = top + (px * lh) / 2
    set(px)
    let pre = ''
    for (const s of l) {
      const x0 = pre ? ctx.measureText(pre).width : 0
      out.words.push({ i: i++, line: k, s, x: lx + x0, y: cy, w: ctx.measureText(s).width, px })
      pre += `${s} `
    }
    out.lines.push({ x: lx, y: top, w: lw, lh: px * lh })
    top += px * lh
  })
  return out
}

/** Merkeboksen eller streken bak ordet som sies. */
function markShape(ctx: Ctx2D, kind: 'box' | 'under', color: string, r: Rect, px: number): void {
  ctx.fillStyle = color
  if (kind === 'box') rr(ctx, r.x - px * 0.16, r.y + r.h / 2 - px * 0.56, r.w + px * 0.32, px * 1.12, px * 0.16)
  else rr(ctx, r.x, r.y + r.h / 2 + px * 0.5, r.w, Math.max(1, px * 0.1), px * 0.05)
  ctx.fill()
}

/** Tekstbildene til fontpopupens stil for ett skjermbilde (samme linjer som lerretet regner ut). */
function captionImage(st: SubStyle, sub: Sub, n: number, text: string, px: number, W: number, H: number, color: string, hl: boolean): { im: StyledImage | null; spec: StyledSpec } {
  const prev = mdPreview?.id === '__subs' ? mdPreview.font : null
  const spec = styledSpec({ text, font: st.font, size: px, color, textStyle: { ...st.textStyle, size: px, alignV: 'middle', alignH: subAt(st, sub).align }, width: W * 0.98, height: H * 0.6, palette: DEFAULT_PALETTE, preview: prev, resolveImage: mdResolve })
  return { im: mdStyled.get(`sub:${sub.start}:${n}${hl ? ':hl' : ''}`, spec, 1, true), spec }
}

/**
 * Undertekst med de nye valgene (subs.ts): fri plassering, ord og linjer per skjermbilde, merking av ordet som sies,
 * omriss, skygge, felles bakgrunn og bevegelse. Forhåndsvisning og eksport bruker den samme tegningen.
 */
function drawCaption(ctx: Ctx2D, W: number, H: number, st: SubStyle, sub: Sub, U: number, t: number, rects: Rects | null): void {
  const ts = st.textStyle ? normalizeStyle(st.textStyle) : null
  const px0 = (ts?.size || st.size) * U
  const face = ts ? { weight: ts.weight || (ts.bold ? 700 : st.weight), italic: ts.italic, track: ts.tracking / 1000 } : { weight: st.weight, italic: !!st.italic, track: 0 }
  const lh = ts ? ts.lineHeight : st.lh ?? 1.22
  const text = st.upper ? sub.text.toLocaleUpperCase('nb') : sub.text
  const all = wordsIn(text)
  if (!all.length) return
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  setFont(ctx, { font: st.font, ...face }, px0)
  const pages = pagesOf(text, { words: st.words ?? 0, lines: st.lines ?? 0 }, W * (st.maxW ?? 0.86), (s) => ctx.measureText(s).width)
  const starts = wordStarts(sub, all)
  const now = wordAt(starts, sub, t)
  const pi = pageOf(pages, now.i)
  const page = pages[pi]
  if (!page) {
    ctx.restore()
    return
  }
  const L = layCaption(ctx, W, H, st, sub, page, px0, face, lh)
  const mark = st.mode === 'words' ? st.mark ?? 'color' : null
  const hl = st.hl || '#f5b82c'
  const px = L.px
  if (rects) rects.subs = { x: L.x, y: L.y, w: L.w, h: L.h }

  // bevegelse inn, regnet fra det første ordet på skjermbildet
  if (st.anim) {
    const from = sub.start + Math.max(0, pi ? starts[page.from] ?? 0 : 0) * (sub.end - sub.start)
    const k = clamp((t - from) / 0.2, 0, 1)
    ctx.globalAlpha = st.anim === 'pop' ? clamp(k * 3, 0, 1) : easeOut(k)
    if (st.anim === 'rise') ctx.translate(0, (1 - easeOut(k)) * px * 0.5)
    if (st.anim === 'pop') {
      const z = 0.75 + 0.25 * easeBack(k)
      ctx.translate(L.x + L.w / 2, L.y + L.h / 2)
      ctx.scale(z, z)
      ctx.translate(-L.x - L.w / 2, -L.y - L.h / 2)
    }
  }
  const base = ctx.globalAlpha
  if (st.bgOn) {
    ctx.fillStyle = hexA(st.bg, st.bgA)
    if (st.box === 'block') {
      rr(ctx, L.x - px * 0.5, L.y - px * 0.22, L.w + px, L.h + px * 0.44, px * 0.24)
      ctx.fill()
    } else L.lines.forEach((l, k) => {
      // når ordene kommer ett og ett, vokser bakgrunnen med dem (ingen tom boks som venter)
      const seen = mark === 'build' ? L.words.filter((w) => w.line === k && w.i <= now.i).pop() : null
      if (seen === undefined) return
      rr(ctx, l.x - px * 0.4, l.y, (seen ? seen.x + seen.w - l.x : l.w) + px * 0.8, l.lh, px * 0.14)
      ctx.fill()
    })
  }
  const shade = (on: boolean, p: number) => {
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = 0
    if (!on) return
    if (st.shadow === 'hard') {
      ctx.shadowColor = 'rgba(0,0,0,0.9)'
      ctx.shadowOffsetX = ctx.shadowOffsetY = p * 0.06
    } else if (st.shadow === 'glow') {
      ctx.shadowColor = hl
      ctx.shadowBlur = p * 0.45
    } else if (!st.shadow && !st.bgOn) {
      ctx.shadowColor = 'rgba(0,0,0,0.7)'
      ctx.shadowBlur = p * 0.3
      ctx.shadowOffsetY = p * 0.05
    }
  }
  const alphaOf = (i: number) => (mark === 'build' ? (i <= now.i ? 1 : 0) : mark === 'dim' ? (i <= now.i ? 1 : 0.4) : 1)

  if (ts && needsImage(ts)) {
    const str = page.lines.map((l) => l.join(' ')).join('\n')
    const { im, spec } = captionImage(st, sub, pi, str, px, W, H, st.color, false)
    // neste skjermbilde lages på forhånd, så det er klart når ordet kommer
    const nx = pages[pi + 1]
    if (nx) captionImage(st, sub, pi + 1, nx.lines.map((l) => l.join(' ')).join('\n'), px, W, H, st.color, false)
    if (im) {
      const g = ctx as CanvasRenderingContext2D
      const ox = L.x + L.w / 2 - (im.content ? im.content.x + im.content.w / 2 : spec.width / 2)
      const oy = L.y + L.h / 2 - (im.content ? im.content.y + im.content.h / 2 : spec.height / 2)
      const ws = mark ? wordsOf(spritesOf(im)) : []
      const nowW = ws[now.i - page.from]
      const c = nowW?.length ? { x: Math.min(...nowW.map((q) => q.cx)) - px * 0.25, y: Math.min(...nowW.map((q) => q.cy)) - px * 0.5, r: Math.max(...nowW.map((q) => q.cx)) + px * 0.25 } : null
      ctx.translate(ox, oy)
      if (c && (mark === 'box' || mark === 'under')) markShape(ctx, mark, hl, { x: c.x, y: c.y, w: c.r - c.x, h: px }, px)
      shade(true, px)
      if (mark === 'build' || mark === 'dim') ws.forEach((w, k) => {
        ctx.globalAlpha = base * alphaOf(page.from + k)
        if (ctx.globalAlpha > 0) drawSprites(g, im, w)
      })
      else drawStyled(ctx, im, spec.width, spec.height)
      shade(false, px)
      const word = mark === 'box' || mark === 'under' || mark === 'dim' ? st.hlText : mark ? hl : undefined
      if (word) {
        const h = captionImage(st, sub, pi, str, px, W, H, word, true).im
        const hw = h ? wordsOf(spritesOf(h)) : []
        if (h) hw.forEach((w, k) => (k + page.from === now.i || (mark === 'fill' && k + page.from < now.i)) && drawSprites(g, h, w))
      }
    }
    ctx.restore()
    return
  }

  const cur = L.words.find((w) => w.i === now.i)
  if (cur && (mark === 'box' || mark === 'under')) markShape(ctx, mark, hl, { x: cur.x, y: cur.y - cur.px / 2, w: cur.w, h: cur.px }, cur.px)
  const at = (w: CapWord, f: () => void) => {
    const a = alphaOf(w.i)
    if (!a) return
    ctx.save()
    ctx.globalAlpha = base * a
    setFont(ctx, { font: st.font, ...face }, w.px)
    if (mark === 'grow' && w.i === now.i) {
      const z = 1 + 0.14 * easeOut(clamp(((t - sub.start) / (sub.end - sub.start) - (starts[w.i] ?? 0)) * (sub.end - sub.start) / 0.12, 0, 1))
      ctx.translate(w.x + w.w / 2, w.y)
      ctx.scale(z, z)
      ctx.translate(-w.x - w.w / 2, -w.y)
    }
    f()
    ctx.restore()
  }
  const sw = (st.stroke ?? 0) / 100
  // alle omrissene først, så omrisset til ett ord aldri ligger over bokstavene i ordet ved siden av
  if (sw) for (const w of L.words) at(w, () => {
    if (mark === 'box' && w.i === now.i) return
    shade(true, w.px)
    ctx.strokeStyle = st.strokeColor ?? '#000000'
    ctx.lineWidth = w.px * sw * 2
    ctx.strokeText(w.s, w.x, w.y + w.px * 0.04)
  })
  for (const w of L.words) at(w, () => {
    const on = w.i === now.i
    shade(!sw && !(mark === 'box' && on), w.px)
    ctx.fillStyle = on && (mark === 'box' || mark === 'under' || mark === 'dim') ? st.hlText ?? st.color : on && (mark === 'color' || mark === 'grow') ? hl : mark === 'fill' && w.i < now.i ? hl : mark === 'build' && on ? hl : st.color
    ctx.fillText(w.s, w.x, w.y + w.px * 0.04)
    if (mark === 'fill' && on) {
      // fargen glir gjennom ordet mens det sies
      shade(false, w.px)
      ctx.beginPath()
      ctx.rect(w.x - w.px * 0.1, w.y - w.px, w.px * 0.1 + w.w * now.k, w.px * 2)
      ctx.clip()
      ctx.fillStyle = hl
      ctx.fillText(w.s, w.x, w.y + w.px * 0.04)
    }
  })
  ctx.restore()
}

/** Et eksempel på stilen i et lite lerret (stilvelgeren). Samme tegning som i videoen, men større, så den kan leses. */
export function drawSubSample(ctx: Ctx2D, W: number, H: number, st: SubStyle, text: string): void {
  // eksempelet viser hvor teksten ligger, men et bredt bilde på 120 px gir uleselig tekst med ekte størrelse
  const U = (H / 1080) * (st.size > 110 ? 1.15 : st.size > 65 ? 1.9 : 2.7)
  drawCaption(ctx, W, H, { ...st, x: undefined, y: st.pos === 'center' ? 0.5 : 0.9, maxW: Math.max(0.9, st.maxW ?? 0), align: st.align, anim: undefined, textStyle: null }, { id: 'eks', start: 0, end: 1, text }, U, 0.45, null)
}

/** Tegner bildet ved tid `t` i et lerret på W×H. `rects` fylles med områdene til tekst, overlegg og logo (for klikk). */
export function drawFrame(ctx: Ctx2D, W: number, H: number, p: Project, M: MediaEls, t: number, rects: Rects | null): void {
  const S = W / p.w
  const U = (Math.min(p.w, p.h) / 1080) * S
  ctx.save()
  ctx.globalAlpha = 1
  if ('filter' in ctx) ctx.filter = 'none'
  ctx.fillStyle = p.bg || '#000'
  ctx.fillRect(0, 0, W, H)
  if (!hidden(p, 'video')) {
    const L = layout(p)
    L.forEach((l, i) => {
      if (t < l.start || t >= l.end) return
      const nx = L[i + 1]
      const ok = nx && nx.tr && t >= nx.start ? clamp((t - nx.start) / nx.tr, 0, 1) : 0
      // keyframes: klippet med de animerte verdiene ved denne tiden
      drawClip(ctx, W, H, p, l.c.kf ? { ...l, c: animAt(l.c, t - l.start) } : l, M, t, S, ok && nx ? nx.c.trans.type : null, ok)
    })
  }
  const texts = (back: boolean) => {
    if (hidden(p, 'text')) return
    const mattes = new Set(p.ov.filter((o) => o.matte).map((o) => o.matte?.text))
    for (const x of p.texts.slice().sort((a, b) => (b.lane || 0) - (a.lane || 0))) {
      if (!!x.behind !== back || !(t >= x.start && t < x.start + x.dur)) continue
      // tekst som er maske for et overlegg: bare valgrammen (tegnes som en del av overlegget)
      if (mattes.has(x.id)) {
        if (rects) { const r0: Rects = {}; drawText(scratchCtx(), W, H, animAt(x, t - x.start), t - x.start, U, r0, t); if (r0[x.id]) rects[x.id] = r0[x.id] as Rect }
        continue
      }
      drawText(ctx, W, H, animAt(x, t - x.start), t - x.start, U, rects, t)
    }
  }
  const sub = hidden(p, 'subs') ? undefined : p.subs.find((s) => t >= s.start && t < s.end)
  const subs = () => { if (sub?.text) drawSub(ctx, W, H, p.subStyle, sub, U, t, rects) }
  // tekst bak personen hører til videoen: den ligger under overleggene
  if ((p.subStyle.behind && sub?.text) || p.texts.some((x) => x.behind && t >= x.start && t < x.start + x.dur)) {
    const back = () => {
      texts(true)
      if (p.subStyle.behind) subs()
    }
    if (hidden(p, 'video')) back()
    else behindPerson(ctx, W, H, p, M, t, back)
  }
  if (!hidden(p, 'ov')) {
    for (const o of p.ov.slice().sort((a, b) => (b.lane || 0) - (a.lane || 0))) {
      if (!(t >= o.start && t < o.start + ovDur(o))) continue
      const mt = o.matte ? p.texts.find((x) => x.id === o.matte?.text) : null
      if (o.matte && mt) drawMatted(ctx, W, H, animAt(o, t - o.start), M, t, rects, mt, U)
      else drawOv(ctx, W, H, animAt(o, t - o.start), M, t, rects)
    }
  }
  texts(false)
  if (!p.subStyle.behind) subs()
  const lg = p.logo
  if (lg.on && lg.src) {
    const im = M.imgs[lg.src]
    const sz = srcSize(im)
    if (im && sz[0]) {
      const mn = Math.min(W, H)
      const lw = lg.size * mn
      const lh = (lw * sz[1]) / sz[0]
      const mg = mn * 0.045
      const lx = lg.x !== null ? lg.x * W - lw / 2 : lg.pos[1] === 'l' ? mg : W - mg - lw
      const ly = lg.y !== null ? lg.y * H - lh / 2 : lg.pos[0] === 't' ? mg : H - mg - lh
      ctx.globalAlpha = lg.opacity
      ctx.drawImage(im, lx, ly, lw, lh)
      if (rects) rects.logo = { x: lx, y: ly, w: lw, h: lh }
    }
  }
  ctx.restore()
}
