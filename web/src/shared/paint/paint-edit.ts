import type { Paint, Stop } from '../../features/thumbnail-studio/engine/paint'

/**
 * Ren regning for redigering av fargeoverganger, korn og skygger (F-05, G1–G5 og G12–G14). Alt skriver til feltene
 * malene allerede bruker, så tegningen er uendret.
 */
export type Grad = Exclude<Paint, { k: 'grain' }>
export type GradKind = Grad['k']
export const MAX_STOPS = 8
export const MAX_PAINTS = 6

const RAD = Math.PI / 180
const norm = (a: number) => ((a % 360) + 360) % 360

/** Vinkelen til en rett overgang i grader (0 = mot høyre, 90 = nedover), eller startvinkelen til en kjegle. */
export function angleOf(p: Grad): number {
  if (p.k === 'lin') return norm(Math.atan2(p.y2 - p.y1, p.x2 - p.x1) / RAD)
  return p.k === 'con' ? norm(p.a / RAD) : 0
}

/** Lengden som akkurat dekker flaten i en gitt retning. */
const cover = (a: number, w: number, h: number) => Math.max(1e-6, Math.abs(w * Math.cos(a * RAD)) + Math.abs(h * Math.sin(a * RAD)))

/** Hvor mye av flaten overgangen dekker (1 = fra kant til kant). Ruter (`tile`) regnes mot ruten. */
export function lengthOf(p: Grad, w: number, h: number): number {
  const [W, H] = p.tile ?? [w, h]
  if (p.k === 'lin') return Math.hypot(p.x2 - p.x1, p.y2 - p.y1) / cover(angleOf(p), W, H)
  return p.k === 'rad' ? p.rx / Math.max(1e-6, W / 2) : 1
}

/** Rett overgang med ny vinkel eller lengde; midtpunktet blir stående. */
export function setLine(p: Extract<Grad, { k: 'lin' }>, w: number, h: number, o: { angle?: number; length?: number }): Paint {
  const [W, H] = p.tile ?? [w, h]
  const a = o.angle ?? angleOf(p)
  const half = ((o.length ?? lengthOf(p, w, h)) * cover(a, W, H)) / 2
  const mx = (p.x1 + p.x2) / 2
  const my = (p.y1 + p.y2) / 2
  const dx = Math.cos(a * RAD) * half
  const dy = Math.sin(a * RAD) * half
  return { ...p, x1: mx - dx, y1: my - dy, x2: mx + dx, y2: my + dy }
}

/** Samme farger i en annen type overgang, lagt over hele flaten (eller ruten). */
export function convert(p: Grad, k: GradKind, w: number, h: number): Paint {
  if (p.k === k) return p
  const [W, H] = p.tile ?? [w, h]
  const base = { st: p.st, ...(p.rep ? { rep: true } : {}), ...(p.tile ? { tile: p.tile } : {}) }
  if (k === 'lin') return { k, x1: 0, y1: H / 2, x2: W, y2: H / 2, ...base }
  if (k === 'rad') return { k, cx: W / 2, cy: H / 2, rx: W / 2, ry: H / 2, ...base }
  return { k, cx: W / 2, cy: H / 2, a: 0, ...base }
}

export const newGrad = (from: string, w: number, h: number): Paint => ({ k: 'lin', x1: 0, y1: 0, x2: 0, y2: h || w, st: [[0, from], [1, withAlpha(from, 0)]] })

/** Ny farge midt i det største mellomrommet (samme farge som den foran, så ingenting hopper). */
export function addStop(st: readonly Stop[]): Stop[] {
  if (st.length >= MAX_STOPS || st.length < 1) return [...st]
  let at = 0
  let gap = -1
  for (let i = 0; i + 1 < st.length; i++) {
    const g = (st[i + 1] as Stop)[0] - (st[i] as Stop)[0]
    if (g > gap) {
      gap = g
      at = i
    }
  }
  const a = st[at] as Stop
  const b = st[at + 1] ?? a
  return [...st.slice(0, at + 1), [(a[0] + b[0]) / 2, mix(a[1], b[1])], ...st.slice(at + 1)]
}

/** Flytter en farge; den kan ikke passere naboene (canvas trenger stigende plassering). */
export function moveStop(st: readonly Stop[], i: number, to: number): Stop[] {
  const lo = st[i - 1]?.[0] ?? Math.min(0, st[0]?.[0] ?? 0)
  const hi = st[i + 1]?.[0] ?? Math.max(1, st[st.length - 1]?.[0] ?? 1)
  return st.map((x, j) => (j === i ? [Math.max(lo, Math.min(hi, to)), x[1]] : x))
}

export interface Rgba { r: number; g: number; b: number; a: number }
const RGB = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i

/** Fargen delt opp; ukjente fargenavn gir null. */
export function parseColor(c: string): Rgba | null {
  const t = c.trim()
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(t)?.[1]
  if (h) {
    const f = h.length === 3 ? [...h].map((x) => x + x).join('') : h
    const n = (i: number) => parseInt(f.slice(i, i + 2), 16)
    return { r: n(0), g: n(2), b: n(4), a: f.length === 8 ? n(6) / 255 : 1 }
  }
  if (t === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  const m = RGB.exec(t)
  return m ? { r: +(m[1] as string), g: +(m[2] as string), b: +(m[3] as string), a: m[4] == null ? 1 : +m[4] / (m[5] ? 100 : 1) } : null
}
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
export const hexOf = (c: string): string => {
  const p = parseColor(c)
  return p ? `#${hex2(p.r)}${hex2(p.g)}${hex2(p.b)}` : '#000000'
}
export const alphaOf = (c: string): number => parseColor(c)?.a ?? 1
const out = (c: Rgba): string => (c.a >= 1 ? `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}` : `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${+Math.max(0, c.a).toFixed(3)})`)
export const withAlpha = (c: string, a: number): string => out({ ...(parseColor(c) ?? { r: 0, g: 0, b: 0, a: 1 }), a })
/** Ny farge med samme gjennomsiktighet. */
export const withHex = (c: string, hex: string): string => out({ ...(parseColor(hex) ?? { r: 0, g: 0, b: 0, a: 1 }), a: alphaOf(c) })
/** Midt mellom to farger. En helt gjennomsiktig farge teller bare med gjennomsiktigheten, slik overgangen tegnes. */
function mix(x: string, y: string): string {
  const a = parseColor(x)
  const b = parseColor(y)
  if (!a || !b) return x
  const p = a.a === 0 ? b : a
  const q = b.a === 0 ? a : b
  return out({ r: (p.r + q.r) / 2, g: (p.g + q.g) / 2, b: (p.b + q.b) / 2, a: (a.a + b.a) / 2 })
}

/** En passende andre farge til en toning: en mørkere utgave av fargen, eller en lysere når den alt er mørk (F-18). */
export function toneOf(c: string): string {
  const p = parseColor(c)
  if (!p) return '#000000'
  const lum = (0.299 * p.r + 0.587 * p.g + 0.114 * p.b) / 255
  const f = (v: number) => (lum > 0.25 ? v * 0.45 : v + (255 - v) * 0.4)
  return `#${hex2(f(p.r))}${hex2(f(p.g))}${hex2(f(p.b))}`
}
