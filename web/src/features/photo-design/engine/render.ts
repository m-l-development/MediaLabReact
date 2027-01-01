import { isFront, paints, syncFront, type Front } from './front'
import { blobBitmap } from '../../../shared/lib/blob-image'
import { freeCanvas } from '../../../shared/lib/free-canvas'
import { drawFill, fillOn } from '../../../shared/fill/fill'
import { loadFonts, loadStretch } from '../../../shared/fonts/loader'
import { fractalNoise, noiseTexture } from '../../../shared/lib/noise-texture'
import { castShadows, cornersPath } from '../../../shared/render/outline'
import { fillPaint } from '../../thumbnail-studio/engine/paint'
import { drawQr } from '../../../shared/qr/qr'
import { loadGrain } from '../../thumbnail-studio/engine/filters'
import { curveFn } from '../../../shared/fill/curve'
import { draw as drawFx } from '../../../shared/fx/fx'
import { CROP_SHAPES, ADJ, BLEED, BLEED_MM, clamp, dims, mmOf, pdFont, textBox, type Adj, type PdDoc, type PdLayer, type ShapeLayer, type Side, type TextLayer } from './model'
import { applyDev, cleanDev, histogram, type Dev, type Histogram } from './develop'
import { StyledLayers } from '../../../components/fontpicker/styled-raster'
import { styledSpec } from '../../../components/fontpicker/styled-layer'
import { DEFAULT_PALETTE } from '../../../components/fontpicker/app-fonts'
import type { FontEntry } from '../../../components/fontpicker/FontPicker.jsx'
import { fontLoads } from '../../../components/text/legacy-style'

type G = CanvasRenderingContext2D

export function mk(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

const ctx = (c: HTMLCanvasElement, opt?: CanvasRenderingContext2DSettings): G => {
  const g = c.getContext('2d', opt)
  if (!g) throw new Error('2d')
  return g
}

/** Et innlastet bilde med hurtigbuffer for nedskalering og justering. */
export interface MediaEntry {
  img: CanvasImageSource
  w: number
  h: number
  url: string
  cache: Map<string, HTMLCanvasElement>
  pk?: string
  p?: HTMLCanvasElement
  ak?: string
  a?: HTMLCanvasElement
}

/** Maske for et bildelag (hvit = synlig). `v` øker ved hver endring. */
export interface MaskCanvas { c: HTMLCanvasElement; v: number }

export interface Media {
  media: Map<string, MediaEntry>
  masks: Map<string, MaskCanvas>
  /** Før/etter (Avansert): dette bildelaget vises uten justeringer og framkalling. */
  before?: string | null
}

export async function loadImg(blob: Blob): Promise<MediaEntry> {
  const u = URL.createObjectURL(blob)
  // Chromium: ImageBitmap – et <img> fra blob:-adresse ble liggende i minnet (≈ filstørrelsen per bilde, se blob-image.ts)
  const bm = await blobBitmap(blob)
  if (bm) return { img: bm, w: bm.naturalWidth, h: bm.naturalHeight, url: u, cache: new Map() }
  const im = new Image()
  im.src = u
  try {
    await im.decode()
  } catch (e) {
    URL.revokeObjectURL(u)
    throw e
  }
  return { img: im, w: im.naturalWidth, h: im.naturalHeight, url: u, cache: new Map() }
}

// ---------- bildebehandling ----------

export { curveFn }


function luts(a: Adj): [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray] {
  const R = new Uint8ClampedArray(256)
  const Gc = new Uint8ClampedArray(256)
  const B = new Uint8ClampedArray(256)
  const cf = curveFn(a.curve)
  const cr = curveFn(a.curveR), cg = curveFn(a.curveG), cb = curveFn(a.curveB)
  const ex = Math.pow(2, (a.exp || 0) / 50)
  const c = a.con || 0
  const cm = c > 0 ? 1 + (c / 100) * 1.4 : 1 + (c / 100) * 0.9
  const f = (a.fade || 0) / 100
  const t = (a.temp || 0) / 100
  const ti = (a.tint || 0) / 100
  const gr = 1 + t * 0.14 + ti * 0.05
  const gg = 1 - ti * 0.1
  const gb = 1 - t * 0.16 + ti * 0.05
  for (let v = 0; v < 256; v++) {
    let x = (v / 255) * ex
    x += ((a.sh || 0) / 100) * 0.35 * Math.pow(1 - clamp(x, 0, 1), 2) * (1 - (1 - clamp(x, 0, 1)) * 0.4)
    x += ((a.hi || 0) / 100) * 0.3 * Math.pow(clamp(x, 0, 1), 2)
    x += ((a.bri || 0) / 100) * 0.28
    x = (x - 0.5) * cm + 0.5
    x = clamp(x, 0, 1)
    x = x * (1 - f * 0.28) + f * 0.14
    if (cf) x = cf(x)
    const r = x * gr, g2 = x * gg, b2 = x * gb
    R[v] = (cr ? cr(clamp(r, 0, 1)) : r) * 255
    Gc[v] = (cg ? cg(clamp(g2, 0, 1)) : g2) * 255
    B[v] = (cb ? cb(clamp(b2, 0, 1)) : b2) * 255
  }
  return [R, Gc, B]
}

function satHue(a: Adj): number[] {
  const s = 1 + (a.sat || 0) / 100
  const h = ((a.hue || 0) * Math.PI) / 180
  const cs = Math.cos(h)
  const sn = Math.sin(h)
  const H = [0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928, 0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.14, 0.072 - cs * 0.072 - sn * 0.283, 0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072]
  const lr = 0.2126
  const lg = 0.7152
  const lb = 0.0722
  const S = [lr + (1 - lr) * s, lg - lg * s, lb - lb * s, lr - lr * s, lg + (1 - lg) * s, lb - lb * s, lr - lr * s, lg - lg * s, lb + (1 - lb) * s]
  const M: number[] = []
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) M[i * 3 + j] = (S[i * 3] ?? 0) * (H[j] ?? 0) + (S[i * 3 + 1] ?? 0) * (H[3 + j] ?? 0) + (S[i * 3 + 2] ?? 0) * (H[6 + j] ?? 0)
  }
  return M
}

export function neutral(a: Adj): boolean {
  for (const k of Object.keys(ADJ) as (keyof Adj)[]) {
    if (k === 'curve') {
      if (a.curve?.length || a.curveR?.length || a.curveG?.length || a.curveB?.length) return false
    } else if (a[k]) return false
  }
  return true
}

let FILT: boolean | null = null
function hasFilter(): boolean {
  if (FILT == null) {
    try {
      const g = ctx(mk(2, 2))
      g.filter = 'blur(1px)'
      FILT = g.filter === 'blur(1px)'
    } catch {
      FILT = false
    }
  }
  return FILT
}

function blurInto(src: HTMLCanvasElement, r: number): HTMLCanvasElement {
  const W = src.width
  const H = src.height
  const o = mk(W, H)
  const g = ctx(o)
  if (hasFilter()) {
    g.filter = `blur(${r}px)`
    g.drawImage(src, 0, 0)
    g.filter = 'none'
    return o
  }
  const k = Math.max(1, r / 1.6)
  const s = mk(W / k, H / k)
  ctx(s).drawImage(src, 0, 0, s.width, s.height)
  g.imageSmoothingQuality = 'high'
  g.drawImage(s, 0, 0, W, H)
  free(s)
  return o
}

/**
 * Klarer nettleseren et lerret på w × h? iOS Safari (og enheter med lite minne) tegner ingenting på et lerret over
 * grensen (iOS: 4096² = 16,7 M piksler) – uten feil. Et bilde fra et 48 MP-kamera ble da tomt («hvitt bilde»), f.eks. i
 * eksporten. Prøves én gang per størrelse: tegn en piksel i hjørnet og les den tilbake.
 */
const FITS = new Map<number, boolean>()
export function canvasFits(w: number, h: number): boolean {
  const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(h))
  if (W * H <= 4096 * 4096) return true
  const k = Math.ceil((W * H) / 1e6)
  const have = FITS.get(k)
  if (have !== undefined) return have
  let ok = false
  try {
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    const g = c.getContext('2d', { willReadFrequently: true })
    if (g) {
      g.fillStyle = '#fff'
      g.fillRect(W - 1, H - 1, 1, 1)
      ok = (g.getImageData(W - 1, H - 1, 1, 1).data[3] ?? 0) === 255
    }
    c.width = 0
    c.height = 0
  } catch {
    ok = false
  }
  FITS.set(k, ok)
  return ok
}

/** Bildet nedskalert til høyst `maxD` (hurtigbufret) – og aldri større enn nettleseren klarer å tegne. */
export function baseOf(E: MediaEntry, maxD: number): HTMLCanvasElement {
  let s = Math.min(1, maxD / Math.max(E.w, E.h))
  while (s > 0.05 && !canvasFits(E.w * s, E.h * s)) s *= 0.85
  const k = 'b' + Math.round(E.w * s)
  const have = E.cache.get(k)
  if (have) {
    // sist brukt bakerst (nøklene holdes i bruksrekkefølge)
    E.cache.delete(k)
    E.cache.set(k, have)
    return have
  }
  const c = mk(E.w * s, E.h * s)
  ctx(c).drawImage(E.img, 0, 0, c.width, c.height)
  E.cache.set(k, c)
  // høyst tre størrelser per bilde (visning, miniatyr, eksport); før vokste bufferen med én kopi per zoomnivå, og
  // eksportens kopi i full størrelse ble liggende resten av økten
  for (const [old, oc] of E.cache) {
    if (E.cache.size <= 3) break
    E.cache.delete(old)
    free(oc)
  }
  return c
}

const free = freeCanvas

/** Store mellomlagre (over `px` piksler) frigjøres – brukes etter eksport i full oppløsning; de lages på nytt ved behov. */
export function releaseLarge(media: Map<string, MediaEntry>, px = 2048 * 2048): void {
  for (const E of media.values()) {
    for (const [k, c] of E.cache) if (c.width * c.height > px) { E.cache.delete(k); free(c) }
    const big = (c?: HTMLCanvasElement) => !!c && c.width * c.height > px
    if (big(E.p) || big(E.a)) {
      const p = E.p, a = E.a
      delete E.p
      delete E.pk
      delete E.a
      delete E.ak
      free(p)
      if (a !== p) free(a)
    }
  }
}

/** Alle mellomlagre for et bilde frigjøres (bildet selv beholdes, f.eks. for Angre etter «Bytt bilde»). */
export function dropCaches(E: MediaEntry | undefined): void {
  if (!E) return
  for (const c of E.cache.values()) free(c)
  E.cache.clear()
  const p = E.p, a = E.a
  delete E.p
  delete E.pk
  delete E.a
  delete E.ak
  free(p)
  if (a !== p) free(a)
}

function adjusted(E: MediaEntry, a: Adj, maxD: number): HTMLCanvasElement {
  const b = baseOf(E, maxD)
  const W = b.width
  const H = b.height
  const out = mk(W, H)
  const g = ctx(out, { willReadFrequently: true })
  if (neutral(a)) {
    g.drawImage(b, 0, 0)
    return out
  }
  const src = a.blur > 0 ? blurInto(b, (a.blur / 100) * 0.025 * Math.max(W, H)) : b
  g.drawImage(src, 0, 0)
  if (src !== b) free(src)
  const id = g.getImageData(0, 0, W, H)
  const d = id.data
  const [R, Gc, B] = luts(a)
  const M = satHue(a)
  const mx = (a.sat || 0) !== 0 || (a.hue || 0) !== 0
  const gr = (a.grain || 0) * 0.5
  let seed = 1234567
  for (let i = 0; i < d.length; i += 4) {
    let r = R[d[i] ?? 0] ?? 0
    let gg = Gc[d[i + 1] ?? 0] ?? 0
    let bb = B[d[i + 2] ?? 0] ?? 0
    if (mx) {
      const r2 = (M[0] ?? 0) * r + (M[1] ?? 0) * gg + (M[2] ?? 0) * bb
      const g2 = (M[3] ?? 0) * r + (M[4] ?? 0) * gg + (M[5] ?? 0) * bb
      const b2 = (M[6] ?? 0) * r + (M[7] ?? 0) * gg + (M[8] ?? 0) * bb
      r = r2
      gg = g2
      bb = b2
    }
    if (gr) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const n = ((seed >>> 8) / 16777216 - 0.5) * gr
      r += n
      gg += n
      bb += n
    }
    d[i] = r
    d[i + 1] = gg
    d[i + 2] = bb
  }
  g.putImageData(id, 0, 0)
  if (a.vig) {
    const v = a.vig / 100
    const rg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.hypot(W, H) / 2)
    rg.addColorStop(0, 'rgba(0,0,0,0)')
    rg.addColorStop(1, v > 0 ? `rgba(0,0,0,${v * 0.85})` : `rgba(255,255,255,${-v * 0.8})`)
    g.globalCompositeOperation = 'source-atop'
    g.fillStyle = rg
    g.fillRect(0, 0, W, H)
    g.globalCompositeOperation = 'source-over'
  }
  return out
}

function processed(E: MediaEntry, adj: Adj | undefined, mask: MaskCanvas | undefined, maxD: number, dev: Dev | null = null): HTMLCanvasElement {
  const a = adj ?? ADJ
  // uten avansert framkalling er nøkkelen (og resultatet) nøyaktig som før
  const ak = `a${maxD}|${JSON.stringify(a)}${dev ? `|d${JSON.stringify(dev)}` : ""}`
  const key = `${ak}|${mask ? mask.v : 0}`
  if (E.pk === key && E.p) return E.p
  // forrige resultat frigjøres når det erstattes (penselstrøk i masken, dra i en glider = nytt lerret i bildets
  // størrelse per endring; Safari gir dem ellers først tilbake ved søppeltømming). Kallerne tegner resultatet straks.
  const oldP = E.p, oldA = E.a
  let out: HTMLCanvasElement
  if (E.ak === ak && E.a) out = E.a
  else {
    out = adjusted(E, a, maxD)
    if (dev) {
      const g = ctx(out, { willReadFrequently: true })
      const id = g.getImageData(0, 0, out.width, out.height)
      applyDev(id, dev)
      g.putImageData(id, 0, 0)
    }
    E.ak = ak
    E.a = out
  }
  if (mask) {
    const fin = mk(out.width, out.height)
    const fg = ctx(fin)
    fg.drawImage(out, 0, 0)
    fg.globalCompositeOperation = 'destination-in'
    fg.imageSmoothingQuality = 'high'
    fg.drawImage(mask.c, 0, 0, fin.width, fin.height)
    out = fin
  }
  E.pk = key
  E.p = out
  if (oldP && oldP !== out && oldP !== E.a) free(oldP)
  if (oldA && oldA !== E.a && oldA !== oldP && oldA !== out) free(oldA)
  return out
}

const foreign = new WeakMap<object, MediaEntry>()

/** Frigjør de justerte kopiene av et bilde fra et annet verktøy (når bildet ikke brukes lenger, f.eks. editoren lukkes). */
export function releaseAdjusted(img: object | null | undefined): void {
  if (!img) return
  dropCaches(foreign.get(img))
  foreign.delete(img)
}

/**
 * Justert kopi av et bilde for andre verktøy (Thumbnail Studio, Loop Studio): de samme justeringene og RGB-kurvene som i
 * Photo. Hurtigbufret per bilde og innstilling; null når bildet ikke er lastet.
 */
export function adjustImage(img: HTMLImageElement | HTMLCanvasElement | ImageBitmap, a: Partial<Adj>, maxD = 2400): HTMLCanvasElement | null {
  const w = img instanceof HTMLImageElement ? img.naturalWidth : img.width
  const h = img instanceof HTMLImageElement ? img.naturalHeight : img.height
  if (!w || !h) return null
  let E = foreign.get(img)
  if (!E || E.w !== w || E.h !== h) {
    E = { img, w, h, url: '', cache: new Map() }
    foreign.set(img, E)
  }
  return processed(E, { ...ADJ, ...a }, undefined, maxD)
}

/** Om justeringene gjør noe (alle mangler eller er 0 → bildet tegnes urørt). */
export function adjActive(a: Partial<Adj> | null | undefined): boolean {
  return !!a && !neutral({ ...ADJ, ...a })
}

/** Histogram for Avansert framkalling: originalen (raw) eller etter justeringer og framkalling, i liten størrelse. */
export function histOf(E: MediaEntry, adj: Adj | null, dev: Dev | null): Histogram {
  const c = adj ? adjusted(E, adj, 256) : baseOf(E, 256)
  const id = ctx(c, { willReadFrequently: true }).getImageData(0, 0, c.width, c.height)
  if (adj && dev) applyDev(id, dev)
  return histogram(id)
}

/** Høyeste mellomlager i visningen (piksler): utsnitt av store bilder kan trenge mer enn `preview` for hele bildet. */
export const PREVIEW_MAX = 4096

/**
 * Lengste side i mellomlageret som visningen tegner bildet fra (F-26). Kopien må ha minst tegneskalaen: bildets
 * lengste side × `cover`-skalaen × visningsskalaen. Før ble feltets lengste side × zoom brukt, som bare stemmer når
 * feltet har samme form som bildet: en beskåret del av en bred logo ble tegnet fra en kopi på en tredjedel av
 * oppløsningen (uskarp). `preview` begrenser den **synlige delen** (ikke hele bildet), med PREVIEW_MAX som tak, og
 * aldri over originalen (baseOf skalerer aldri opp). Eksport bruker `full` og er uendret.
 */
export function previewSize(iw: number, ih: number, w: number, h: number, cz: number, scale: number, preview: number): number {
  const s = Math.max(Math.abs(w) / iw, Math.abs(h) / ih) * (cz || 1)
  const need = Math.max(iw, ih) * s * scale * 1.15
  // andelen av bildet som vises (1 = hele): taket gjelder den synlige delen
  const frac = Math.min(1, Math.max(Math.abs(w) / s / iw, Math.abs(h) / s / ih))
  const cap = Math.round(Math.min(PREVIEW_MAX, Math.max(preview, preview / Math.max(frac, 1e-3))))
  return clamp(Math.ceil(need / 256) * 256, 256, Math.max(256, cap))
}

/** Utsnitt: innholdet dekker rammen (w × h) med zoom cz og forskyvning cx/cy (−1…1). */
export function cover(sw: number, sh: number, w: number, h: number, cz: number, cx: number, cy: number) {
  const s = Math.max(w / sw, h / sh) * (cz || 1)
  const vw = w / s
  const vh = h / s
  const mx = (sw - vw) / 2
  const my = (sh - vh) / 2
  return { sx: mx + clamp(cx || 0, -1, 1) * mx, sy: my + clamp(cy || 0, -1, 1) * my, sw: vw, sh: vh, s }
}

// ---------- former ----------

export function shapePath(g: G, kind: string, w: number, h: number, rad: number): void {
  const x = -w / 2
  const y = -h / 2
  const aw = Math.abs(w) / 2
  const ah = Math.abs(h) / 2
  g.beginPath()
  if (kind === 'ellipse') {
    g.ellipse(0, 0, aw, ah, 0, 0, Math.PI * 2)
    return
  }
  if (kind === 'ring') {
    g.ellipse(0, 0, aw, ah, 0, 0, Math.PI * 2)
    g.moveTo(aw * 0.62, 0)
    g.ellipse(0, 0, aw * 0.62, ah * 0.62, 0, 0, Math.PI * 2)
    return
  }
  if (kind === 'triangle') {
    g.moveTo(0, y)
    g.lineTo(-x, -y)
    g.lineTo(x, -y)
    g.closePath()
    return
  }
  if (kind === 'diamond') {
    g.moveTo(0, y)
    g.lineTo(-x, 0)
    g.lineTo(0, -y)
    g.lineTo(x, 0)
    g.closePath()
    return
  }
  if (kind === 'hexagon') {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i
      if (i) g.lineTo(Math.cos(a) * aw, Math.sin(a) * ah)
      else g.moveTo(Math.cos(a) * aw, Math.sin(a) * ah)
    }
    g.closePath()
    return
  }
  if (kind === 'star') {
    for (let i = 0; i < 10; i++) {
      const b = -Math.PI / 2 + (Math.PI / 5) * i
      const q = i % 2 ? 0.45 : 1
      if (i) g.lineTo(Math.cos(b) * aw * q, Math.sin(b) * ah * q)
      else g.moveTo(Math.cos(b) * aw * q, Math.sin(b) * ah * q)
    }
    g.closePath()
    return
  }
  if (kind === 'arrow') {
    const hx = aw * 0.2
    const sh = ah * 0.42
    g.moveTo(-aw, -sh)
    g.lineTo(hx, -sh)
    g.lineTo(hx, -ah)
    g.lineTo(aw, 0)
    g.lineTo(hx, ah)
    g.lineTo(hx, sh)
    g.lineTo(-aw, sh)
    g.closePath()
    return
  }
  const poly = (pts: [number, number][]) => {
    pts.forEach((p, j) => (j ? g.lineTo(p[0] * aw, p[1] * ah) : g.moveTo(p[0] * aw, p[1] * ah)))
    g.closePath()
  }
  const ngon = (n: number, rot: number, inner?: number) => {
    const o: [number, number][] = []
    const N = n * (inner ? 2 : 1)
    for (let j = 0; j < N; j++) {
      const an = rot + ((Math.PI * 2) / N) * j
      const q = inner && j % 2 ? inner : 1
      o.push([Math.cos(an) * q, Math.sin(an) * q])
    }
    poly(o)
  }
  if (kind === 'pentagon') return ngon(5, -Math.PI / 2)
  if (kind === 'octagon') return ngon(8, Math.PI / 8)
  if (kind === 'burst') return ngon(12, -Math.PI / 2, 0.78)
  if (kind === 'plus') {
    const t = 0.34
    return poly([[-t, -1], [t, -1], [t, -t], [1, -t], [1, t], [t, t], [t, 1], [-t, 1], [-t, t], [-1, t], [-1, -t], [-t, -t]])
  }
  if (kind === 'parallelogram') return poly([[-0.5, -1], [1, -1], [0.5, 1], [-1, 1]])
  if (kind === 'trapezoid') return poly([[-0.6, -1], [0.6, -1], [1, 1], [-1, 1]])
  if (kind === 'chevron') return poly([[-1, -1], [0.3, -1], [1, 0], [0.3, 1], [-1, 1], [-0.3, 0]])
  if (kind === 'half') {
    g.moveTo(-aw, ah)
    g.ellipse(0, ah, aw, ah * 2, 0, Math.PI, Math.PI * 2)
    g.closePath()
    return
  }
  if (kind === 'heart') {
    g.moveTo(0, -ah * 0.4)
    g.bezierCurveTo(0, -ah * 0.95, -aw, -ah * 0.95, -aw, -ah * 0.3)
    g.bezierCurveTo(-aw, ah * 0.3, -aw * 0.15, ah * 0.6, 0, ah)
    g.bezierCurveTo(aw * 0.15, ah * 0.6, aw, ah * 0.3, aw, -ah * 0.3)
    g.bezierCurveTo(aw, -ah * 0.95, 0, -ah * 0.95, 0, -ah * 0.4)
    g.closePath()
    return
  }
  if (kind === 'bubble') {
    const bt = -ah
    const bb = ah * 0.55
    const br = Math.min(rad || Math.min(aw, ah) * 0.35, aw, (bb - bt) / 2)
    g.moveTo(-aw + br, bt)
    g.lineTo(aw - br, bt)
    g.arcTo(aw, bt, aw, bt + br, br)
    g.lineTo(aw, bb - br)
    g.arcTo(aw, bb, aw - br, bb, br)
    g.lineTo(-aw * 0.15, bb)
    g.lineTo(-aw * 0.55, ah)
    g.lineTo(-aw * 0.45, bb)
    g.lineTo(-aw + br, bb)
    g.arcTo(-aw, bb, -aw, bb - br, br)
    g.lineTo(-aw, bt + br)
    g.arcTo(-aw, bt, -aw + br, bt, br)
    g.closePath()
    return
  }
  const rr = kind === 'line' ? Math.min(aw, ah) : Math.min(rad || 0, aw, ah)
  if (g.roundRect && rr) g.roundRect(x, y, w, h, rr)
  else g.rect(x, y, w, h)
}

export function rgba(c: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || '')
  if (!m?.[1]) return c || `rgba(255,255,255,${a})`
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

// ---------- tegning ----------

export interface RenderOptions {
  scale?: number
  /** Full oppløsning (eksport). */
  full?: boolean
  /** Største bildeside i forhåndsvisning. */
  preview?: number
  /** Ingen plassholder for tomme bildefelt. */
  noPh?: boolean
  phText?: string
  transparent?: boolean
  bleed?: number
  ox?: number
  oy?: number
  t?: number
  /** Fonten som forhåndsvises i fontpopupen for laget `id` (bare i visningen, lagres aldri). */
  fontPreview?: { id: string; font: FontEntry } | null
}

function drawLayer(g: G, L: PdLayer, M: Media, o: RenderOptions & { scale: number }) {
  const dm = dims(L)
  g.save()
  g.translate(L.x, L.y)
  if (L.rot) g.rotate((L.rot * Math.PI) / 180)
  g.globalAlpha = clamp(L.op == null ? 1 : L.op, 0, 1)
  g.globalCompositeOperation = L.blend || 'source-over'
  // fase 4: uskarphet og klippemaske (polygon) per lag; mangler = som før
  if ((L.blur ?? 0) > 0) g.filter = `blur(${((L.blur ?? 0) * o.scale).toFixed(2)}px)`
  if (L.poly && L.poly.length >= 6) {
    const p = L.poly
    g.beginPath()
    for (let i = 0; i + 1 < p.length; i += 2) {
      const px = -dm.w / 2 + (p[i] ?? 0) * dm.w
      const py = -dm.h / 2 + (p[i + 1] ?? 0) * dm.h
      if (i) g.lineTo(px, py)
      else g.moveTo(px, py)
    }
    g.closePath()
    g.clip()
  }
  if (L.type === 'image') {
    const E = L.src ? M.media.get(L.src) : undefined
    const w = dm.w
    const h = dm.h
    if (!E) {
      // et utklipp som ikke er klart (eller mangler), tegnes ikke: teksten står foran bildet
      if (!o.noPh && !L.cutOf) {
        g.fillStyle = '#2a2a2a'
        g.fillRect(-w / 2, -h / 2, w, h)
        g.strokeStyle = '#555'
        g.lineWidth = Math.max(2, Math.min(w, h) * 0.006)
        g.setLineDash([Math.min(w, h) * 0.03, Math.min(w, h) * 0.02])
        g.strokeRect(-w / 2, -h / 2, w, h)
        g.setLineDash([])
        g.fillStyle = '#9d998f'
        g.font = `600 ${Math.max(14, Math.min(w, h) * 0.06)}px Archivo, sans-serif`
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(o.phText || 'Dra inn et bilde', 0, 0)
      }
    } else {
      const maxD = o.full ? 8192 : previewSize(E.w, E.h, w, h, L.cz, o.scale, o.preview || 1600)
      const before = M.before === L.id
      const P = processed(E, before ? ADJ : L.adj, M.masks.get(L.id), maxD, before ? null : cleanDev(L.dev))
      const k = P.width / E.w
      const r = cover(E.w, E.h, w, h, L.cz, L.cx, L.cy)
      // beskjæringsform: klipp bildet til formen (før speiling, så formen står som valgt)
      const cs = L.cshape
      if (cs && cs !== 'rect' && CROP_SHAPES.some(([k]) => k === cs)) {
        shapePath(g, cs === 'rounded' ? 'rect' : cs, w, h, cs === 'rounded' ? Math.min(Math.abs(w), Math.abs(h)) * 0.14 : 0)
        g.clip()
      }
      if (L.radii?.length === 8 || L.shadows?.length) {
        const rp = new Path2D()
        if (L.radii?.length === 8) cornersPath(rp, -w / 2, -h / 2, w, h, L.radii)
        else rp.rect(-w / 2, -h / 2, w, h)
        castShadows(g, L.shadows, false, () => {
          g.fillStyle = '#000'
          g.fill(rp)
        })
        if (L.radii?.length === 8) g.clip(rp)
      }
      g.scale(L.flipX ? -1 : 1, L.flipY ? -1 : 1)
      g.imageSmoothingQuality = 'high'
      if (L.tint) {
        const tw = Math.max(1, Math.min(4096, Math.ceil(Math.abs(w) * o.scale * 1.5)))
        const th = Math.max(1, Math.min(4096, Math.ceil(Math.abs(h) * o.scale * 1.5)))
        const tc = mk(tw, th)
        const tg = ctx(tc)
        tg.drawImage(P, r.sx * k, r.sy * k, r.sw * k, r.sh * k, 0, 0, tw, th)
        tg.globalCompositeOperation = 'source-in'
        tg.fillStyle = L.tint
        tg.fillRect(0, 0, tw, th)
        g.drawImage(tc, -w / 2, -h / 2, w, h)
        free(tc)
      } else g.drawImage(P, r.sx * k, r.sy * k, r.sw * k, r.sh * k, -w / 2, -h / 2, w, h)
    }
  } else if (L.type === 'fx') {
    drawFx(g, L, dm.w, dm.h, { t: o.t ?? 0, ...(o.full ? { full: true } : {}), scale: o.scale })
  } else if (L.type === 'shape' && L.kind === 'qr') {
    // QR-kode: skarpe moduler i lagets størrelse; plassholder i redigering til innholdet er skrevet
    drawQr(g, L.qr, -L.w / 2, -L.h / 2, L.w, L.h, !o.noPh)
  } else if (L.type === 'shape') {
    let fs: string | CanvasGradient = L.fill
    if (L.fill2) {
      const an = ((L.gAng || 0) * Math.PI) / 180
      const dx = (Math.sin(an) * L.w) / 2
      const dy = (-Math.cos(an) * L.h) / 2
      const lg = g.createLinearGradient(-dx, -dy, dx, dy)
      lg.addColorStop(0, L.fill || 'rgba(0,0,0,0)')
      lg.addColorStop(1, L.fill2)
      fs = lg
    }
    const rule: CanvasFillRule = L.kind === 'ring' || L.path?.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'
    // fase 4: fri form og egne hjørner som sti; ellers de faste formene som før
    const custom = customPath(L)
    castShadows(g, L.shadows, false, (sh) => {
      g.fillStyle = '#000'
      if (custom) g.fill(custom, rule)
      else {
        const sp = sh.s ?? 0
        shapePath(g, L.kind, L.w + 2 * sp, L.h + 2 * sp, L.radius + sp)
        g.fill(rule)
      }
    })
    if (custom) {
      g.fillStyle = fs
      g.fill(custom, rule)
    } else {
      shapePath(g, L.kind, L.w, L.h, L.radius)
      g.fillStyle = fs
      g.fill(rule)
    }
    if (L.paint?.length) {
      g.save()
      if (custom) g.clip(custom, rule)
      else g.clip(rule)
      g.translate(-L.w / 2, -L.h / 2)
      fillPaint(g, L.paint, L.w, L.h, devScale(g))
      g.restore()
    }
    if (L.strokeW > 0) {
      g.lineWidth = L.strokeW
      g.strokeStyle = L.strokeC
      if (L.dash?.length) g.setLineDash(L.dash)
      if (custom) g.stroke(custom)
      else g.stroke()
      g.setLineDash([])
    }
  } else if (L.type === 'glow') {
    const gw = Math.max(1, Math.abs(dm.w) / 2)
    const gh = Math.max(1, Math.abs(dm.h) / 2)
    const sf = clamp(L.soft == null ? 0.6 : L.soft, 0, 1)
    g.scale(1, gh / gw)
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, gw)
    gr.addColorStop(0, rgba(L.color, 1))
    gr.addColorStop(Math.max(0.02, (1 - sf) * 0.7), rgba(L.color, 0.8))
    gr.addColorStop(1, rgba(L.color, 0))
    g.fillStyle = gr
    g.beginPath()
    g.arc(0, 0, gw, 0, Math.PI * 2)
    g.fill()
  } else if (L.textStyle) drawStyledPd(g, L, M, o)
  else drawPdText(g, L, M)
  g.restore()
}

/**
 * Et lag bak et motiv i bildet: laget tegnes for seg, motivet viskes ut av det, og resten legges på bildet. Bildet under
 * røres ikke, så motivet er alltid de originale bildepunktene (også i hår og myke kanter).
 */
function drawBehind(g: G, d: Pick<PdDoc, 'layers'>, L: PdLayer, fronts: Front[], M: Media, o: RenderOptions & { scale: number }) {
  const c = mk(g.canvas.width, g.canvas.height)
  const t = c.getContext('2d') as G | null
  if (!t) return drawLayer(g, L, M, o)
  t.setTransform(g.getTransform())
  drawLayer(t, { ...L, blend: 'source-over' }, M, o)
  for (const F of fronts) {
    const on = { ...F, id: F.cutOf, op: 1, shadows: null }
    drawLayer(t, paints(d, F, L.id) ? { ...on, blend: 'source-atop' } : { ...on, blend: 'destination-out', adj: ADJ, dev: null, tint: null }, M, o)
  }
  g.save()
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalCompositeOperation = L.blend || 'source-over'
  g.drawImage(c, 0, 0)
  g.restore()
  free(c)
}

/** Tegneskalaen (lerretets piksler per dokumentpiksel) i nåværende transform. */
function devScale(g: G): number {
  const m = g.getTransform()
  return Math.hypot(m.a, m.b) || 1
}

/** Fri form (SVG-sti strukket over formen) eller egne hjørner, sentrert som formene; null = en av de faste formene. */
function customPath(L: ShapeLayer): Path2D | null {
  if (L.kind === 'path' && L.path?.d) {
    const p = new Path2D()
    p.addPath(new Path2D(L.path.d), new DOMMatrix().translate(-L.w / 2, -L.h / 2).scale(L.w / (L.path.vw || 1), L.h / (L.path.vh || 1)))
    return p
  }
  if (L.radii?.length === 8) {
    const p = new Path2D()
    cornersPath(p, -L.w / 2, -L.h / 2, L.w, L.h, L.radii)
    return p
  }
  return null
}

// slitt tekst som i materialet (.grunge): støy (feTurbulence .55, 3 oktaver, 420 px) med alfa-terskel
// (-15 · a + 10,6) brukt som maske i 520 px-ruter. Styrken flytter terskelen: 100 % = materialets maske, 0 = ingen hull.
const grungeImgs = new Map<number, CanvasImageSource | null>()
const grungeKey = (amt: number) => Math.round(clamp(amt, 0, 1) * 20) / 20
function grungeSvg(k: number): string {
  const off = (15 - 4.4 * k).toFixed(2)
  return "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='420' height='420'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='.55' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -15 " + off + "'/></filter><rect width='100%' height='100%' filter='url(%23g)'/></svg>"
}
/** Laster masken for styrken (tegning før den er klar viser teksten uten slitasje; eksporten venter, se docFonts). */
export function loadGrunge(amt: number): Promise<void> {
  const k = grungeKey(amt)
  if (grungeImgs.has(k) || typeof Image === 'undefined') return Promise.resolve()
  grungeImgs.set(k, null)
  // Safari forurenser lerretet med SVG-filtre (eksporten feilet): da lages samme maske direkte (shared/lib/noise-texture)
  const off = 15 - 4.4 * k
  return noiseTexture(grungeSvg(k), 420, 420, (d) => {
    const n = fractalNoise(420, 420, 0.55, 3, 7)
    for (let i = 0; i < n.length; i++) d.data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, -15 * n[i]! + off)) * 255)
  }).then((c) => { grungeImgs.set(k, c) })
}
function grungeMask(amt: number): CanvasImageSource | null {
  const k = grungeKey(amt)
  const im = grungeImgs.get(k)
  if (im === undefined) void loadGrunge(amt)
  return im ?? null
}

/**
 * Tekstlaget. Uten de nye feltene (fase 4) nøyaktig som før. Med dem: grunnlinje (`bl`), kursiv og bredde (pdFont),
 * bakgrunnsboks (`hl`), skygger og glød (`shadows`), sirkelbane (`arc`), gradient/tekstur (`paint`), bilde i teksten
 * (`fillSrc`) og slitt tekst (`grunge`).
 */
function drawPdText(g: G, L: TextLayer, M: Media) {
  const tsx = L.tsx || 1
  const tsy = L.tsy || 1
  const b0 = textBox(L)
  const b = { w: b0.w / tsx, h: b0.h / tsy, lines: b0.lines, ends: b0.ends }
  g.scale(tsx, tsy)
  const lh = L.size * (L.lh || 1.1)
  const ax = L.align === 'left' ? -b.w / 2 : L.align === 'right' ? b.w / 2 : 0
  const font = pdFont(L)
  const setup = (gg: G) => {
    gg.font = font
    try {
      gg.letterSpacing = `${L.ls || 0}px`
    } catch {
      // eldre nettlesere
    }
    gg.textAlign = L.align || 'center'
    gg.textBaseline = L.bl != null ? 'alphabetic' : 'middle'
    gg.lineJoin = 'round'
  }
  setup(g)
  const yOf = (i: number) => (L.bl != null ? -b.h / 2 + L.bl + lh * i : -b.h / 2 + lh * (i + 0.5))
  const arc = L.arc || 0
  const each = (gg: G, op: 'fill' | 'stroke') => {
    b.lines.forEach((line, i) => {
      // blokkjustering: ordene fordeles over hele bredden (ikke siste linje, som i CSS)
      const words = L.justify && !arc && !(b.ends ? b.ends[i] : i === b.lines.length - 1) ? line.trim().split(/\s+/) : null
      if (words && words.length > 1) {
        const tw = b.w - (L.strokeW || 0)
        const ws = words.map((w) => gg.measureText(w).width)
        const gap = (tw - ws.reduce((x, y) => x + y, 0)) / (words.length - 1)
        gg.save()
        gg.textAlign = 'left'
        let x = -b.w / 2 + (L.strokeW || 0) / 2
        words.forEach((w, j) => {
          if (op === 'fill') gg.fillText(w, x, yOf(i))
          else gg.strokeText(w, x, yOf(i))
          x += (ws[j] ?? 0) + gap
        })
        gg.restore()
        return
      }
      if (!arc) {
        if (op === 'fill') gg.fillText(line, ax, yOf(i))
        else gg.strokeText(line, ax, yOf(i))
        return
      }
      // tekst på sirkelbane: hver bokstav langs buen, midtstilt
      const R = Math.abs(arc)
      const up = arc > 0
      gg.save()
      try {
        gg.letterSpacing = '0px'
      } catch {
        // eldre nettlesere
      }
      gg.textAlign = 'center'
      const chars = Array.from(line)
      const ws = chars.map((ch) => gg.measureText(ch).width + (L.ls || 0))
      const tw = ws.reduce((x, y) => x + y, 0)
      let acc = -tw / 2
      chars.forEach((ch, j) => {
        const a = (acc + (ws[j] ?? 0) / 2) / R
        acc += ws[j] ?? 0
        gg.save()
        gg.translate(R * Math.sin(a), yOf(i) + (up ? 1 : -1) * (R - R * Math.cos(a)))
        gg.rotate(up ? a : -a)
        if (op === 'fill') gg.fillText(ch, 0, 0)
        else gg.strokeText(ch, 0, 0)
        gg.restore()
      })
      gg.restore()
    })
  }
  // bakgrunnsboks bak hver linje (highlight)
  if (L.hl?.c) {
    const hl = L.hl
    g.save()
    g.fillStyle = hl.c
    b.lines.forEach((line, i) => {
      const lw = g.measureText(line).width
      const x0 = (L.align === 'left' ? ax : L.align === 'right' ? ax - lw : ax - lw / 2) - hl.px
      const cy = L.bl != null ? yOf(i) - L.size * 0.35 : yOf(i)
      g.beginPath()
      g.roundRect(x0, cy - L.size / 2 - hl.py, lw + 2 * hl.px, L.size + 2 * hl.py, Math.max(0, hl.r))
      g.fill()
    })
    g.restore()
  }
  // skygger og glød (farget, uskarp)
  castShadows(g, L.shadows, false, () => {
    g.fillStyle = '#000'
    each(g, 'fill')
  })
  if (L.shadow > 0) {
    g.shadowColor = 'rgba(0,0,0,0.55)'
    g.shadowBlur = (L.shadow / 100) * L.size * 0.6
    g.shadowOffsetY = (L.shadow / 100) * L.size * 0.08
  }
  const E = L.fillSrc ? M.media.get(L.fillSrc) : undefined
  const special = !!(L.paint?.length || E || (L.grunge ?? 0) > 0 || arc || L.justify)
  if (!special) {
    b.lines.forEach((line, i) => {
      const y = yOf(i)
      if (L.strokeW > 0) {
        g.lineWidth = L.strokeW * 2
        g.strokeStyle = L.strokeC
        g.strokeText(line, ax, y)
      }
      g.fillStyle = L.color
      g.fillText(line, ax, y)
    })
  } else {
    // teksten tegnes i et eget lerret (kontur, så fyll med farge/maling/bilde, så slitasje) og legges på med skyggen
    const k = devScale(g)
    const Mg = L.size + (Math.abs(arc) > 0 ? b.w : 0)
    const W = b.w + 2 * Mg
    const H = b.h + 2 * Mg
    const cw = Math.max(1, Math.min(8192, Math.ceil(W * k)))
    const ch = Math.max(1, Math.min(8192, Math.ceil(H * k)))
    const t = mk(cw, ch)
    const tg = ctx(t)
    const loc = (gg: G) => gg.setTransform(cw / W, 0, 0, ch / H, (cw / W) * (Mg + b.w / 2), (ch / H) * (Mg + b.h / 2))
    loc(tg)
    setup(tg)
    if (L.strokeW > 0) {
      tg.lineWidth = L.strokeW * 2
      tg.strokeStyle = L.strokeC
      each(tg, 'stroke')
    }
    // fyllet: bokstavene som maske for farge, maling eller bilde
    const fc = mk(cw, ch)
    const fg = ctx(fc)
    loc(fg)
    setup(fg)
    fg.fillStyle = L.paint?.length || E ? '#000' : L.color
    each(fg, 'fill')
    if (L.paint?.length || E) {
      const pc = mk(cw, ch)
      const pg = ctx(pc)
      loc(pg)
      pg.translate(-b.w / 2, -b.h / 2)
      if (E) {
        const r = cover(E.w, E.h, b.w, b.h, 1, 0.5, 0.5)
        pg.drawImage(E.img, r.sx, r.sy, r.sw, r.sh, 0, 0, b.w, b.h)
      } else {
        pg.beginPath()
        pg.rect(0, 0, b.w, b.h)
        pg.clip()
        fillPaint(pg, L.paint, b.w, b.h, k)
      }
      fg.setTransform(1, 0, 0, 1, 0, 0)
      fg.globalCompositeOperation = 'source-in'
      fg.drawImage(pc, 0, 0)
      free(pc)
    }
    tg.setTransform(1, 0, 0, 1, 0, 0)
    tg.drawImage(fc, 0, 0)
    const gm = (L.grunge ?? 0) > 0 ? grungeMask(L.grunge ?? 0) : null
    if (gm) {
      const pat = tg.createPattern(gm, 'repeat')
      if (pat) {
        // masken i 520 px-ruter (dokumentpiksler), som mask-size i materialet; bare det masken dekker blir igjen
        pat.setTransform(new DOMMatrix().scale((520 / 420) * k))
        tg.globalCompositeOperation = 'destination-in'
        tg.fillStyle = pat
        tg.fillRect(0, 0, cw, ch)
      }
    }
    g.drawImage(t, -b.w / 2 - Mg, -b.h / 2 - Mg, W, H)
    // tekstens hjelpelerreter lages ved hver tegning: frigjøres straks (Safari)
    free(t)
    free(fc)
  }
  if (L.bar) {
    const bw = b.w * clamp(L.barW == null ? 1 : +L.barW, 0.05, 3)
    const bh = L.barH == null ? L.size * 0.07 : +L.barH
    const bx = L.align === 'left' ? -b.w / 2 : L.align === 'right' ? b.w / 2 - bw : -bw / 2
    g.fillStyle = L.barColor || L.color
    g.fillRect(bx, b.h / 2 + L.size * 0.18 * (L.barGap == null ? 1 : +L.barGap), bw, bh)
  }
}

function drawVig(g: G, doc: PdDoc, bl: number) {
  const v = doc.vig
  if (!v) return
  const W = doc.w
  const H = doc.h
  const R = Math.hypot(W, H) / 2
  const sz = clamp(v.size == null ? 0.55 : v.size, 0, 1)
  const rg = g.createRadialGradient(W / 2, H / 2, R * sz * 0.9, W / 2, H / 2, R * 1.02)
  rg.addColorStop(0, rgba(v.color || '#000000', 0))
  rg.addColorStop(1, rgba(v.color || '#000000', clamp(v.amt == null ? 0.6 : v.amt, 0, 1)))
  g.save()
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
  g.fillStyle = rg
  g.fillRect(-bl, -bl, W + 2 * bl, H + 2 * bl)
  g.restore()
}

/** Tekstlagene med fontpopupens stil (felles tegnemotor: components/fontpicker/styled-raster). */
export const pdStyled = new StyledLayers()

function pdSpec(L: TextLayer, M: Media, preview: FontEntry | null) {
  const b = textBox(L)
  return styledSpec({
    text: b.ends ? b.lines.join('\n') : L.text, font: L.font, stretch: L.stretch, size: L.size, color: L.color, textStyle: L.textStyle,
    width: b.w / (L.tsx || 1), height: b.h / (L.tsy || 1), upper: L.upper, palette: DEFAULT_PALETTE, preview,
    resolveImage: (r) => M.media.get(r)?.url || null,
  })
}

/** Tekst med fontpopupens stil: bildet av <StyledText> i lagets boks (midtstilt i laget), med lagets skygge. */
function drawStyledPd(g: G, L: TextLayer, M: Media, o: RenderOptions) {
  if (!String(L.text || '').trim()) return
  const isPrev = o.fontPreview?.id === L.id
  const spec = pdSpec(L, M, isPrev ? o.fontPreview!.font : null)
  g.scale(L.tsx || 1, L.tsy || 1)
  const m = g.getTransform()
  const s = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d))
  if (L.shadow > 0) {
    g.shadowColor = 'rgba(0,0,0,0.55)'
    g.shadowBlur = (L.shadow / 100) * L.size * 0.6 * s
    g.shadowOffsetY = (L.shadow / 100) * L.size * 0.08 * s
  }
  g.translate(-spec.width / 2, -spec.height / 2)
  const img = pdStyled.draw(g, L.id, spec, s, spec.width, spec.height, isPrev)
  // understrek: under selve teksten slik <StyledText> plasserte den
  const c = img?.content
  if (L.bar && c) {
    g.shadowColor = 'transparent'
    const bw = c.w * Math.max(0.05, L.barW ?? 1)
    const a = spec.style.alignH
    const bx = a === 'center' ? c.x + (c.w - bw) / 2 : a === 'right' ? c.x + c.w - bw : c.x
    g.fillStyle = L.barColor || L.color
    g.fillRect(bx, c.y + c.h + img.size * 0.12 * (L.barGap ?? 1), bw, L.barH ?? Math.max(2, Math.round(L.size * 0.07)))
  }
}

/** Venter til tekstbildene (fontpopupens stil) er ferdige for eksport i skala `scale` (begge sider). */
export async function pdStyledReady(d: PdDoc, scale: number, M: Media): Promise<void> {
  const texts = [...d.layers, ...(d.back?.layers ?? [])].filter((l): l is TextLayer => l.type === 'text' && !!l.textStyle && !l.hidden && !!String(l.text || '').trim())
  await Promise.all(texts.map((L) => pdStyled.ready([{ id: L.id, spec: pdSpec(L, M, null) }], scale * Math.max(L.tsx || 1, L.tsy || 1))))
}

/** Laster fontene tekstlagene bruker (begge sider). Fonter fra biblioteket hentes ved bruk, så tegning og eksport venter på dem. */
export function docFonts(d: PdDoc): Promise<unknown> {
  const texts = [...d.layers, ...(d.back?.layers ?? [])].filter((l): l is TextLayer => l.type === 'text')
  return Promise.all([
    // N-03: lag med fontpopupens stil laster også stilens tykkelse/kursiv (lagets egne felt kan være eldre)
    loadFonts(texts.flatMap((l) => fontLoads(l))),
    ...texts.filter((l) => l.stretch && l.stretch !== 100).map((l) => loadStretch(l.font, l.stretch ?? 100, l.weight, !!l.italic)),
    loadGrain(),
    ...texts.filter((l) => (l.grunge ?? 0) > 0).map((l) => loadGrunge(l.grunge ?? 0)),
  ])
}

/** Tegner dokumentet i skala `scale` (bakgrunn, fyll, lag og vignett). */
export function render(g: G, docIn: PdDoc, scale: number, M: Media, oIn: RenderOptions = {}): void {
  // «Tekst bak motivet»: utklippet følger alltid bildet under (også i dokumenter endret utenfor editoren)
  const doc = syncFront(docIn)
  const o = { ...oIn, scale }
  const bl = o.bleed || 0
  g.save()
  g.setTransform(scale, 0, 0, scale, bl * scale - (o.ox || 0), bl * scale - (o.oy || 0))
  g.clearRect(-bl, -bl, doc.w + 2 * bl, doc.h + 2 * bl)
  // et avslått fyll tegnes ikke: bakgrunnsfargen under vises (også i eksporten)
  if (fillOn(doc.fill) && !o.transparent) {
    g.save()
    g.translate(-bl, -bl)
    // fargekurve-gradient med transparens: bakgrunnsfargen under skinner gjennom (samme i visning og eksport)
    if (doc.fill.mode === 'curves' && doc.bg) {
      g.fillStyle = doc.bg
      g.fillRect(0, 0, doc.w + 2 * bl, doc.h + 2 * bl)
    }
    drawFill(g, doc.fill, doc.w + 2 * bl, doc.h + 2 * bl)
    g.restore()
  } else if (doc.bg && !o.transparent) {
    let bf: string | CanvasGradient = doc.bg
    if (doc.bg2) {
      const ba = ((doc.bgAng == null ? 135 : doc.bgAng) * Math.PI) / 180
      const bdx = (Math.sin(ba) * doc.w) / 2
      const bdy = (-Math.cos(ba) * doc.h) / 2
      const bgr = g.createLinearGradient(doc.w / 2 - bdx, doc.h / 2 - bdy, doc.w / 2 + bdx, doc.h / 2 + bdy)
      bgr.addColorStop(0, doc.bg)
      bgr.addColorStop(1, doc.bg2)
      bf = bgr
    }
    g.fillStyle = bf
    g.fillRect(-bl, -bl, doc.w + 2 * bl, doc.h + 2 * bl)
  }
  const vg = !!doc.vig?.on
  let vi = vg ? doc.layers.findIndex((L) => L.type === 'text' && !L.hidden) : -1
  if (vg && (doc.vig?.top || vi < 0)) vi = doc.layers.length
  const cuts = doc.layers.filter(isFront).filter((F) => !F.hidden && !!F.src && M.media.has(F.src))
  doc.layers.forEach((L, i) => {
    if (i === vi) drawVig(g, doc, bl)
    // et motiv med egen liste tegnes ikke selv: det viskes ut av tekstene som står bak det
    if (L.hidden || (isFront(L) && L.behind)) return
    const over = cuts.filter((F) => F.behind?.includes(L.id))
    if (over.length) drawBehind(g, doc, L, over, M, o)
    else drawLayer(g, L, M, o)
  })
  if (vg && vi === doc.layers.length) drawVig(g, doc, bl)
  g.restore()
}

export function toLocal(L: PdLayer, x: number, y: number): [number, number] {
  const a = (-(L.rot || 0) * Math.PI) / 180
  const dx = x - L.x
  const dy = y - L.y
  return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]
}

/** Laget under punktet. Effektlag treffes bare nær midten (så de ikke stjeler klikk fra lagene under). */
export function hit(doc: Pick<PdDoc, 'layers'>, x: number, y: number): PdLayer | null {
  const pad = 6
  const ls = doc.layers
  for (let i = ls.length - 1; i >= 0; i--) {
    const L = ls[i] as PdLayer
    if (L.hidden || L.locked || L.type !== 'fx') continue
    const d = dims(L)
    const p = toLocal(L, x, y)
    if (Math.abs(p[0]) <= Math.abs(d.w) * 0.12 && Math.abs(p[1]) <= Math.abs(d.h) * 0.12) return L
  }
  for (let i = ls.length - 1; i >= 0; i--) {
    const L = ls[i] as PdLayer
    if (L.hidden || L.type === 'fx') continue
    const d = dims(L)
    const p = toLocal(L, x, y)
    if (Math.abs(p[0]) <= Math.abs(d.w) / 2 + pad && Math.abs(p[1]) <= Math.abs(d.h) / 2 + pad) {
      if (L.locked) continue
      return L
    }
  }
  for (let i = ls.length - 1; i >= 0; i--) {
    const L = ls[i] as PdLayer
    if (L.hidden || L.locked || L.type !== 'fx') continue
    const d = dims(L)
    const p = toLocal(L, x, y)
    if (Math.abs(p[0]) <= Math.abs(d.w) * 0.4 && Math.abs(p[1]) <= Math.abs(d.h) * 0.4) return L
  }
  return null
}

// ---------- trykk-PDF (CMYK, 300 dpi, TrimBox/BleedBox) ----------

async function deflate(u8: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null
  const s = new Blob([u8 as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(s).arrayBuffer())
}

/** Hver side blir én PDF-side med et CMYK-bilde. Tegnes i bånd så store ark (A3) holder seg under lerretsgrensen. */
export async function printPDF(sides: Side[], doc: PdDoc, M: Media, opt: { bleed?: boolean; onProgress?: (p: number) => void } = {}): Promise<Blob> {
  const bl = opt.bleed ? BLEED : 0
  const mm = mmOf(doc)
  const pt = 72 / 25.4
  const bmm = bl ? BLEED_MM : 0
  const PW = (mm[0] + 2 * bmm) * pt
  const PH = (mm[1] + 2 * bmm) * pt
  const TX = bmm * pt
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const off: number[] = []
  let len = 0
  const push = (x: string | Uint8Array) => {
    const u = typeof x === 'string' ? enc.encode(x) : x
    parts.push(u)
    len += u.length
  }
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    off[n] = len
    push(`${n} 0 obj\n${body}`)
    if (stream) {
      push('\nstream\n')
      push(stream)
      push('\nendstream')
    }
    push('\nendobj\n')
  }
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const n = sides.length
  const W = doc.w + 2 * bl
  const H = doc.h + 2 * bl
  const kids: string[] = []
  for (let i = 0; i < n; i++) kids.push(`${3 + i * 3} 0 R`)
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${kids.join(' ')}] >>`)
  for (let s = 0; s < n; s++) {
    const side = sides[s] as Side
    const BH = Math.max(64, Math.min(H, Math.floor(4e6 / W)))
    const c = mk(W, BH)
    const g = ctx(c, { willReadFrequently: true })
    const cm = new Uint8Array(W * H * 4)
    const sd: PdDoc = { ...doc, layers: side.layers, bg: side.bg }
    for (let y0 = 0; y0 < H; y0 += BH) {
      const bh = Math.min(BH, H - y0)
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = '#ffffff'
      g.fillRect(0, 0, W, BH)
      render(g, sd, 1, M, { full: true, noPh: true, bleed: bl, oy: y0 })
      g.setTransform(1, 0, 0, 1, 0, 0)
      await new Promise((r) => setTimeout(r, 0))
      const px = g.getImageData(0, 0, W, bh).data
      for (let p = 0, q = y0 * W * 4; p < px.length; p += 4, q += 4) {
        const a = (px[p + 3] ?? 255) / 255
        const r = ((px[p] ?? 0) * a + 255 * (1 - a)) / 255
        const gg = ((px[p + 1] ?? 0) * a + 255 * (1 - a)) / 255
        const b = ((px[p + 2] ?? 0) * a + 255 * (1 - a)) / 255
        const k = 1 - Math.max(r, gg, b)
        const dd = k < 1 ? 1 - k : 1
        cm[q] = Math.round(((1 - r - k) / dd) * 255)
        cm[q + 1] = Math.round(((1 - gg - k) / dd) * 255)
        cm[q + 2] = Math.round(((1 - b - k) / dd) * 255)
        cm[q + 3] = Math.round(k * 255)
      }
      opt.onProgress?.((s + ((y0 + bh) / H) * 0.9) / n)
    }
    const z = await deflate(cm)
    const data = z ?? cm
    const base = 3 + s * 3
    const trim = `[${[TX, TX, PW - TX, PH - TX].map((v) => v.toFixed(2)).join(' ')}]`
    const box = `[0 0 ${PW.toFixed(2)} ${PH.toFixed(2)}]`
    obj(base, `<< /Type /Page /Parent 2 0 R /MediaBox ${box} /BleedBox ${box} /TrimBox ${trim} /Resources << /XObject << /Im${s} ${base + 1} 0 R >> >> /Contents ${base + 2} 0 R >>`)
    obj(base + 1, `<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceCMYK /BitsPerComponent 8${z ? ' /Filter /FlateDecode' : ''} /Length ${data.length} >>`, data)
    const cs = `q ${PW.toFixed(2)} 0 0 ${PH.toFixed(2)} 0 0 cm /Im${s} Do Q`
    obj(base + 2, `<< /Length ${cs.length} >>`, enc.encode(cs))
    opt.onProgress?.((s + 1) / n)
  }
  const total = 3 + n * 3
  const xref = len
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`
  for (let j = 1; j < total; j++) x += `${('000000000' + (off[j] ?? 0)).slice(-10)} 00000 n \n`
  push(`${x}trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
