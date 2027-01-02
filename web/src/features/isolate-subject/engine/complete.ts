import type { Mask } from './mask'

/**
 * Gjør et motiv helt når modellen bare fant en del av det. ormbg blir usikker på store, jevne flater (et hvitt tårn mot himmelen,
 * en fasade): masken toner ut midt i motivet, og en tekst bak det skinte gjennom eller lå foran (meldt 2027-01-02). SlimSAM får
 * punkter der modellen var sikker, og svaret brukes bare når det ligner på det samme motivet. Alt her er rene regnestykker.
 */
export interface Pt { x: number; y: number; label: 1 }
export interface Part { one: Pt[]; more: Pt[] }

/** Lengste side på rutenettet det regnes på. */
const SIDE = 512
const SOFT_LO = 25, SOFT_HI = 230

interface Grid { w: number; h: number; k: number }
const gridOf = (W: number, H: number): Grid => {
  const k = Math.max(1, Math.max(W, H) / SIDE)
  return { k, w: Math.max(1, Math.round(W / k)), h: Math.max(1, Math.round(H / k)) }
}

/** Masken lest av i midten av hver rute. */
function sample(a: ArrayLike<number>, W: number, H: number, { w, h }: Grid): Uint8ClampedArray {
  const o = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = a[Math.min(H - 1, Math.floor(((y + 0.5) * H) / h)) * W + Math.min(W - 1, Math.floor(((x + 0.5) * W) / w))] as number
  return o
}

/** Rutene der alle (`all`) eller minst én av naboene innen `r` er på. Utenfor bildet teller som på for `all`. */
function near(a: Uint8Array, w: number, h: number, r: number, all: boolean): Uint8Array {
  const line = (src: Uint8Array, at: number, step: number, n: number, out: Uint8Array) => {
    for (let i = 0; i < n; i++) {
      let v = all ? 1 : 0
      for (let j = Math.max(0, i - r), e = Math.min(n - 1, i + r); j <= e; j++) if (!!src[at + j * step] !== all) { v = all ? 0 : 1; break }
      out[at + i * step] = v
    }
  }
  const t = new Uint8Array(w * h), o = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) line(a, y * w, 1, w, t)
  for (let x = 0; x < w; x++) line(t, x, w, h, o)
  return o
}

const where = (n: number, f: (i: number) => boolean): Uint8Array => {
  const o = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (f(i)) o[i] = 1
  return o
}
const count = (a: Uint8Array): number => a.reduce((s, v) => s + v, 0)

/** Usikkert på en flate, ikke bare langs en kant (der skal masken være myk). */
const softOf = (m: Uint8ClampedArray, w: number, h: number): Uint8Array =>
  near(near(where(m.length, (i) => (m[i] as number) > SOFT_LO && (m[i] as number) < SOFT_HI), w, h, 2, true), w, h, 2, false)

/**
 * Delene av motivet som må gjøres hele, størst først, med punkter inni det modellen var sikrest på. Tom liste: masken er god
 * nok, og det koster ingenting ekstra.
 */
export function parts(a: Mask, W: number, H: number): Part[] {
  const G = gridOf(W, H), { w, h } = G
  const m = sample(a, W, H, G), soft = softOf(m, w, h)
  const id = new Int32Array(w * h), found: { n: number; cells: number[] }[] = []
  for (let s = 0; s < m.length; s++) {
    if ((m[s] as number) <= SOFT_LO || id[s]) continue
    const cells = [s]
    id[s] = found.length + 1
    for (let q = 0; q < cells.length; q++) {
      const v = cells[q] as number, x = v % w
      for (const u of [v - w, v + w, x > 0 ? v - 1 : -1, x < w - 1 ? v + 1 : -1]) if (u >= 0 && u < m.length && (m[u] as number) > SOFT_LO && !id[u]) {
        id[u] = found.length + 1
        cells.push(u)
      }
    }
    found.push({ n: cells.length, cells })
  }
  const all = found.reduce((s, c) => s + c.n, 0)
  return found.filter((c) => c.n > w * h * 0.002 && c.n > all * 0.05 && c.cells.filter((i) => soft[i]).length > c.n * 0.03)
    .sort((p, q) => q.n - p.n).slice(0, 2).flatMap(({ cells }) => {
      const top = Math.min(200, 0.85 * cells.reduce((s, i) => Math.max(s, m[i] as number), 0))
      const sure = where(m.length, () => false)
      for (const i of cells) if ((m[i] as number) >= top) sure[i] = 1
      let inner = sure
      for (const r of [5, 3, 1]) {
        inner = near(sure, w, h, r, true)
        if (count(inner) > 8) break
      }
      const c = cells.filter((i) => inner[i])
      if (!c.length) return []
      const mx = c.reduce((s, i) => s + (i % w), 0) / c.length, my = c.reduce((s, i) => s + Math.floor(i / w), 0) / c.length
      const dist = (i: number, x: number, y: number) => Math.hypot((i % w) - x, Math.floor(i / w) - y)
      const best = (f: (i: number) => number) => c.reduce((p, i) => (f(i) > f(p) ? i : p))
      const pick = [best((i) => -dist(i, mx, my))]
      for (let n = 0; n < 2; n++) pick.push(best((i) => Math.min(...pick.map((p) => dist(i, p % w, Math.floor(p / w))))))
      const pts = pick.map((i): Pt => ({ x: ((i % w) + 0.5) / w, y: (Math.floor(i / w) + 0.5) / h, label: 1 }))
      return [{ one: pts.slice(0, 1), more: pts }]
    })
}

/**
 * Hvor godt et svar fra SlimSAM passer med delen punktene ligger i (0 = brukes ikke). Det må dekke det modellen var sikker på, være
 * en jevn flate og ikke støy, og grensen mellom det modellen fant og det som kommer til, kan ikke være en kant i bildet: da er
 * det en annen ting (bordet under koppen).
 */
export function fits(a: Mask, s: Mask, px: ArrayLike<number>, pts: readonly Pt[], W: number, H: number): number {
  const G = gridOf(W, H), { w, h } = G, n = w * h
  const m = sample(a, W, H, G), q = sample(s, W, H, G)
  const S = where(n, (i) => (q[i] as number) > 127), area = count(S)
  if (!area || area > n * 0.85) return 0
  // støy: ruter som er ulike de fleste rundt seg
  let odd = 0
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    let c = 0
    for (const d of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) c += S[i + d] as number
    if (S[i] ? c < 4 : c > 4) odd++
  }
  if (odd > area * 0.03) return 0
  // det sikre i samme del som punktene
  const sure = where(n, (i) => (m[i] as number) > SOFT_HI - 30), seen = new Uint8Array(n), stack: number[] = []
  for (const p of pts) stack.push(Math.min(h - 1, Math.floor(p.y * h)) * w + Math.min(w - 1, Math.floor(p.x * w)))
  let own = 0, hit = 0
  while (stack.length) {
    const i = stack.pop() as number
    if (seen[i] || !sure[i]) continue
    seen[i] = 1
    own++
    hit += S[i] as number
    const x = i % w
    if (x > 0) stack.push(i - 1)
    if (x < w - 1) stack.push(i + 1)
    if (i >= w) stack.push(i - w)
    if (i < n - w) stack.push(i + w)
  }
  const cover = own ? hit / own : 1
  if (cover < 0.85) return 0
  const extra = count(where(n, (i) => !!S[i] && (m[i] as number) <= SOFT_LO))
  if (extra > area * 0.08) {
    // en fasade med vinduer har kanter overalt: der teller det at svaret avklarer det meste av tvilen
    const soft = softOf(m, w, h), doubt = count(soft)
    const clears = cover > 0.95 && extra < area * 0.45 && doubt > area * 0.05 && count(where(n, (i) => !!soft[i] && !!S[i])) > doubt * 0.6
    if (!clears && !joined(m, S, px, W, H, G)) return 0
  }
  return cover
}

/** Går motivet jevnt over i det som kommer til? Sammenligner kantene i bildet der med kanten rundt hele motivet. */
function joined(m: Uint8ClampedArray, S: Uint8Array, px: ArrayLike<number>, W: number, H: number, { w, h }: Grid): boolean {
  const at = (x: number, y: number, c: number) => px[(Math.min(H - 1, Math.floor(((y + 0.5) * H) / h)) * W + Math.min(W - 1, Math.floor(((x + 0.5) * W) / w))) * 4 + c] as number
  const inner = near(S, w, h, 4, true), outer = near(S, w, h, 1, true)
  const into: number[] = [], rim: number[] = []
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x
    const between = inner[i] && (m[i] as number) > SOFT_LO && (m[i] as number) < SOFT_HI
    if (!between && !(S[i] && !outer[i])) continue
    let d = 0
    for (let c = 0; c < 3; c++) d += Math.hypot(at(x + 2, y, c) - at(x - 2, y, c), at(x, y + 2, c) - at(x, y - 2, c))
    ;(between ? into : rim).push(d)
  }
  if (into.length < 20 || !rim.length) return false
  // en kant er smal: den skal synes også når det meste av feltet rundt den er jevnt
  const rank = (v: number[], t: number) => v.sort((p, q) => p - q)[Math.floor(v.length * t)] as number
  return rank(into, 0.8) < rank(rim, 0.5) * 0.4
}

/**
 * Masken med motivet fylt ut fra svarene som passet. Det modellen var i tvil om på flaten, avgjøres av dem; kantene er fortsatt
 * modellens egne der den var sikker. Endrer ikke `a`.
 */
export function fill(a: Mask, found: readonly Mask[], W: number, H: number): Mask {
  const G = gridOf(W, H), { w, h } = G, n = w * h
  const m = sample(a, W, H, G), soft = near(softOf(m, w, h), w, h, 2, false)
  const o = a.slice()
  const cell = (x: number, y: number) => Math.min(h - 1, Math.floor((y * h) / H)) * w + Math.min(w - 1, Math.floor((x * w) / W))
  for (const s of found) {
    const q = sample(s, W, H, G)
    // bare hele flater legges til, ikke smale striper langs en kant modellen alt hadde
    const add = near(near(where(n, (i) => (q[i] as number) > 127 && (m[i] as number) < 128), w, h, 2, true), w, h, 4, false)
    const holes = near(soft, w, h, 1, false)
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      const c = cell(x, y)
      if ((s[i] as number) > (o[i] as number) && (add[c] || holes[c])) o[i] = s[i] as number
    }
  }
  // resten av tvilen blir ja eller nei, ellers ligger motivet som et slør over bokstavene
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (soft[cell(x, y)]) {
    const t = Math.max(0, Math.min(1, ((o[i] as number) / 255 - 0.35) / 0.3))
    o[i] = Math.round(255 * t * t * (3 - 2 * t))
  }
  return o
}
