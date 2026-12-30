import { bounds } from '../photo-design/engine/layout'
import type { Format, PdDoc } from '../photo-design/engine/model'
import { render } from '../photo-design/engine/render'
import type { Underlay } from './identity'
import type { LayoutVariant } from './layouts'

/**
 * Hvor innholdet kan stå på malens egen grafikk (F-04). Underlaget tegnes i liten størrelse og måles: et felt er «rolig» når
 * nabopunktene har nesten samme farge, så stier, buer og gradienter vurderes slik de faktisk ser ut (ikke etter omsluttende
 * boks). Finnes det en stor nok rolig flate, står teksten rett på malen der; ellers legges innholdet på et kort i malens
 * bakgrunnsfarge, plassert der det dekker minst av grafikken. Uten lerret (enhetstester) brukes alltid kortet.
 */
export interface Rect { x: number; y: number; w: number; h: number }
export interface Spot {
  mode: 'free' | 'card'
  /** Området i dokumentpiksler. */
  rect: Rect
  /** Mørkeste og lyseste farge i området (bare `free`), for lesbar tekstfarge. */
  range: [string, string] | null
  /** Indekser i underlagets lagliste som utelates: småpynt og tynne streker som ellers ville gått gjennom teksten. */
  drop: number[]
}

const LONG = 96
const EDGE = 20
const MIN_W = 0.52
const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const lumOf = (r: number, g: number, b: number): number => 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255)
const rgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
/** WCAG-kontrast mellom to farger (#rrggbb). */
export function contrast(a: string, b: string): number {
  const x = lumOf(...rgb(a)), y = lumOf(...rgb(b))
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

interface Pix { w: number; h: number; d: Uint8ClampedArray }
function paint(doc: PdDoc): Pix | null {
  if (typeof document === 'undefined') return null
  const z = LONG / Math.max(doc.w, doc.h)
  // tegnes i dobbel størrelse og skaleres ned, så korn og tynt mønster jevnes ut
  const big = document.createElement('canvas')
  big.width = Math.max(1, Math.round(doc.w * z * 2))
  big.height = Math.max(1, Math.round(doc.h * z * 2))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(doc.w * z))
  c.height = Math.max(1, Math.round(doc.h * z))
  try {
    const g = big.getContext('2d')
    const s = c.getContext('2d', { willReadFrequently: true })
    if (!g || !s) return null
    render(g, doc, z * 2, { media: new Map(), masks: new Map() })
    s.imageSmoothingQuality = 'high'
    s.drawImage(big, 0, 0, c.width, c.height)
    return { w: c.width, h: c.height, d: s.getImageData(0, 0, c.width, c.height).data }
  } catch {
    return null
  } finally {
    big.width = big.height = 0
    c.width = c.height = 0
  }
}

function busyOf(p: Pix): Uint8Array {
  const out = new Uint8Array(p.w * p.h)
  const diff = (a: number, b: number) => Math.max(...[0, 1, 2].map((k) => Math.abs((p.d[a * 4 + k] as number) - (p.d[b * 4 + k] as number))))
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    const i = y * p.w + x
    for (const j of [x + 1 < p.w ? i + 1 : -1, y + 1 < p.h ? i + p.w : -1]) if (j >= 0 && diff(i, j) > EDGE) out[i] = out[j] = 1
  }
  return out
}

/** Største rolige rektangel (i rutepunkter) med minst `mw` × `mh`; litt fordel til det som står midt på bredden. */
function largest(b: Uint8Array, w: number, h: number, mw: number, mh: number): Rect | null {
  const up = new Int32Array(w)
  let best: Rect | null = null
  let top = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) up[x] = b[y * w + x] ? 0 : (up[x] as number) + 1
    for (let x = 0; x < w; x++) {
      let hh = up[x] as number
      for (let x2 = x; x2 < w && hh >= mh; x2++) {
        hh = Math.min(hh, up[x2] as number)
        const ww = x2 - x + 1
        if (hh < mh || ww < mw) continue
        const off = Math.abs((x + x2 + 1) / 2 - w / 2) / w
        const score = ww * hh * (1 - off)
        if (score > top) { top = score; best = { x, y: y - hh + 1, w: ww, h: hh } }
      }
    }
  }
  return best
}

function rangeOf(p: Pix, r: Rect): [string, string] {
  const all: [number, string][] = []
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const i = (y * p.w + x) * 4
    const c = [p.d[i], p.d[i + 1], p.d[i + 2]] as [number, number, number]
    all.push([lumOf(...c), '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')])
  }
  all.sort((a, b) => a[0] - b[0])
  return [(all[Math.floor(all.length * 0.02)] as [number, string])[1], (all[Math.floor(all.length * 0.98)] as [number, string])[1]]
}

/** Laveste kontrast fargen har mot området. */
export const worstContrast = (c: string, r: [string, string]): number => Math.min(contrast(c, r[0]), contrast(c, r[1]))

// samme underlag måles én gang (velgeren bygger over 20 layouter på det)
const pics = new WeakMap<Underlay, { full: Pix | null; calm?: Pix | null }>()

export function spotFor(layout: LayoutVariant, u: Underlay, f: Pick<Format, 'w' | 'h'>, onCard = false): Spot {
  const z = LONG / Math.max(f.w, f.h)
  let pic = pics.get(u)
  if (!pic) pics.set(u, (pic = { full: paint(u.doc) }))
  const { full } = pic
  if (full && !onCard && !layout.slots.some((s) => s.role === 'image')) {
    const minH = layout.kind === 'program' || layout.kind === 'tekstside' ? 0.48 : 0.32
    const boxes = u.layers.map((x) => bounds([x.layer]))
    const near = Math.min(f.w, f.h) * 0.01
    // småting som henger sammen med annen pynt (blader i en krans, vimpler på en snor), er deler av en figur og beholdes
    const grouped = (i: number): boolean => {
      const a = boxes[i] as (typeof boxes)[number]
      let n = 0
      for (let k = 0; k < boxes.length; k++) {
        const b = boxes[k] as (typeof boxes)[number]
        if (k !== i && u.layers[k]?.cls !== 'bg' && b.x1 > a.x0 - near && b.x0 < a.x1 + near && b.y1 > a.y0 - near && b.y0 < a.y1 + near) n++
      }
      return n >= 2
    }
    const small = u.layers.flatMap((x, i) => {
      const b = boxes[i] as (typeof boxes)[number]
      const bw = b.x1 - b.x0, bh = b.y1 - b.y0
      const thin = Math.min(bw, bh) <= Math.min(f.w, f.h) * 0.012
      return x.cls !== 'bg' && !x.stay && (thin || bw * bh < f.w * f.h * 0.012) && !grouped(i) ? [i] : []
    })
    const calm = pic.calm !== undefined ? pic.calm : (pic.calm = small.length ? paint({ ...u.doc, layers: u.doc.layers.filter((_, i) => !small.includes(i)) }) : null)
    for (const [p, drops] of [[full, false], [calm, true]] as const) {
      if (!p) continue
      const r = largest(busyOf(p), p.w, p.h, Math.ceil(p.w * MIN_W), Math.ceil(p.h * minH))
      if (!r) continue
      const range = rangeOf(p, r)
      if (Math.max(worstContrast('#ffffff', range), worstContrast('#111111', range)) < 4.5) continue
      const rect = { x: r.x / z, y: r.y / z, w: r.w / z, h: r.h / z }
      const drop = drops ? small.filter((i) => {
        const b = boxes[i] as (typeof boxes)[number]
        return b.x1 > rect.x && b.x0 < rect.x + rect.w && b.y1 > rect.y && b.y0 < rect.y + rect.h
      }) : []
      return { mode: 'free', rect, range, drop }
    }
  }
  // kortet: nesten full bredde, plassert i høyden der det dekker minst av grafikken
  const land = f.w > f.h * 1.15
  const mx = land ? f.w * 0.09 : f.w * 0.08
  const ch = land ? f.h * 0.8 : f.h * (layout.slots.some((s) => s.role === 'image') ? 0.64 : 0.72)
  const b = full ? busyOf(full) : null
  let y = (f.h - ch) / 2
  if (full && b) {
    let min = Infinity
    const edge = Math.min(f.w, f.h) * 0.08
    const steps = 6
    for (let k = 0; k <= steps; k++) {
      const yy = edge + ((f.h - ch - 2 * edge) * k) / steps
      let n = 0
      for (let py = Math.floor(yy * z); py < Math.min(full.h, (yy + ch) * z); py++) for (let px = Math.floor(mx * z); px < (f.w - mx) * z; px++) n += b[py * full.w + px] as number
      if (n < min) { min = n; y = yy }
    }
  }
  return { mode: 'card', rect: { x: mx, y, w: f.w - 2 * mx, h: ch }, range: null, drop: [] }
}
