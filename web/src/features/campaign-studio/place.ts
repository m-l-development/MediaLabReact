import { bounds } from '../photo-design/engine/layout'
import { textBox, type PdLayer, type TextLayer } from '../photo-design/engine/model'
import type { Built } from './layouts'

/**
 * F-09: plassering av parkert innhold (tekst og bilder som ikke fikk eget felt ved layoutbytte, se remap.ts `park:`).
 * Rent og uten avhengighet til UI.
 *
 * Flaten deles i et rutenett (40 × 40). En rute er opptatt når noe av layouten ligger der: tekstboksene (`built.boxes`),
 * tekst, bilder (også tomme bildeplasser), dekkende flater (fylt form med dekkevne ≥ 0,5) og lag som allerede er lagt på
 * siden (egne lag, pynt brukeren har endret, og parkert innhold som er plassert før). Margen utenfor det sikre området
 * er også opptatt. Malens pynt fra F-04 (`built.doc`) kommer med av seg selv.
 *
 * - Bilder får den største ledige flaten med samme form som feltet de kom fra (så utsnittet er det samme), i opprinnelig
 *   størrelse (skalert til formatet), men minst 35 % av flatens korteste side. Er det ikke ledig flate til det, legges
 *   bildet i opprinnelig størrelse og plassering (skalert, innenfor lerretet) *under* layoutens tekst (`behind`).
 * - Tekst beholder størrelsen (krympes bare til den sikre bredden) og legges i den minste ledige flaten den får plass i
 *   (så de store flatene blir igjen til bildene). Ellers nederst som før (`bottom`).
 */

export const GRID = 40
/** Minste korteste side for et parkert bilde på ledig flate, som andel av flatens korteste side. */
export const MIN_IMG = 0.35
/** Flater som dekker mer enn dette av lerretet, er bakgrunn (malens bakgrunnsflate), ikke opptatt flate. */
const BACKDROP = 0.7

export interface Rect { x0: number; y0: number; x1: number; y1: number }
export interface Grid { n: number; w: number; h: number; cw: number; ch: number; occ: Uint8Array }

export type Room = 'boxes' | 'texts' | 'full' | 'empty'

const area = (r: Rect): number => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0)

/** Er formen en dekkende flate (fylt, dekkevne ≥ 0,5)? Rammer (bare strek) og svake toninger er ikke det. */
function covering(L: PdLayer, w: number, h: number): boolean {
  if (L.type !== 'shape' || L.hidden || (L.op ?? 1) < 0.5) return false
  const fill = (L.fill ?? '').replace(/\s+/g, '').toLowerCase()
  const clear = fill === '' || fill === 'transparent' || /^rgba\([^)]*,0(\.0*)?\)$/.test(fill) || /^#[0-9a-f]{6}00$/.test(fill)
  if (clear && !L.fill2) return false
  const b = bounds([L])
  return area(b) < w * h * BACKDROP
}

/** Merker rutene som rektangelet berører (helt eller delvis) som opptatt. */
export function mark(g: Grid, r: Rect, pad = 0): void {
  const i0 = Math.max(0, Math.floor((r.x0 - pad) / g.cw))
  const i1 = Math.min(g.n - 1, Math.ceil((r.x1 + pad) / g.cw) - 1)
  const j0 = Math.max(0, Math.floor((r.y0 - pad) / g.ch))
  const j1 = Math.min(g.n - 1, Math.ceil((r.y1 + pad) / g.ch) - 1)
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) g.occ[j * g.n + i] = 1
}

/**
 * Rutenettet for siden: `layers` er lagene som ligger på siden nå (standard: layoutens egne), `margin` det sikre området.
 * `room` er hvor strengt det regnes (reserver for tekst): 'boxes' = hele tekstboksene i layouten er opptatt, også når
 * teksten er kortere; 'texts' = bare selve tekstene; 'full' = i tillegg er helsides bilder
 * ledige; 'empty' = også tomme bildeplasser (de tegnes ikke i eksporten).
 */
export function occupancy(built: Pick<Built, 'doc' | 'boxes'>, margin: number, layers: readonly PdLayer[] = built.doc.layers, n = GRID, room: Room = 'boxes'): Grid {
  const { w, h } = built.doc
  const g: Grid = { n, w, h, cw: w / n, ch: h / n, occ: new Uint8Array(n * n) }
  // utenfor det sikre området
  mark(g, { x0: -1, y0: -1, x1: margin, y1: h + 1 })
  mark(g, { x0: w - margin, y0: -1, x1: w + 1, y1: h + 1 })
  mark(g, { x0: -1, y0: -1, x1: w + 1, y1: margin })
  mark(g, { x0: -1, y0: h - margin, x1: w + 1, y1: h + 1 })
  if (room === 'boxes') for (const b of Object.values(built.boxes)) mark(g, b)
  for (const L of layers) {
    if (L.hidden || (L.type === 'image' && ((room === 'full' || room === 'empty') && area(bounds([L])) >= w * h * BACKDROP || (room === 'empty' && !L.src)))) continue
    if (L.type === 'text' || L.type === 'image' || covering(L, w, h)) mark(g, bounds([L]))
  }
  return g
}

/** Alle maksimale ledige rektangler (i px). Histogrammetoden: O(n³), ~64 000 steg for 40 × 40. */
export function freeRects(g: Grid): Rect[] {
  const { n } = g
  const ht = new Int32Array(n)
  const out: Rect[] = []
  const seen = new Set<string>()
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) ht[i] = g.occ[j * n + i] ? 0 : (ht[i] as number) + 1
    for (let i = 0; i < n; i++) {
      const hh = ht[i] as number
      if (!hh) continue
      let l = i
      while (l > 0 && (ht[l - 1] as number) >= hh) l--
      let r = i
      while (r < n - 1 && (ht[r + 1] as number) >= hh) r++
      const k = `${l},${r},${j},${hh}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ x0: l * g.cw, x1: (r + 1) * g.cw, y0: (j - hh + 1) * g.ch, y1: (j + 1) * g.ch })
    }
  }
  return out
}

const inset = (r: Rect, d: number): Rect => ({ x0: r.x0 + d, y0: r.y0 + d, x1: r.x1 - d, y1: r.y1 - d })

/**
 * Største ledige plass med forholdet `aspect` (b/h), høyst `max` (b, h) og minst `minShort` på korteste side.
 * Midt i den ledige flaten. null = ikke ledig flate nok.
 */
export function freeRect(g: Grid, aspect: number, minShort: number, max: { w: number; h: number }, gap = 0): Rect | null {
  let best: Rect | null = null
  let bestA = 0
  for (const r0 of freeRects(g)) {
    const r = inset(r0, gap)
    const W = r.x1 - r.x0
    const H = r.y1 - r.y0
    if (W <= 0 || H <= 0) continue
    let fw = Math.min(W, H * aspect, max.w)
    let fh = fw / aspect
    if (fh > max.h) {
      fh = max.h
      fw = fh * aspect
    }
    if (Math.min(fw, fh) < minShort - 1e-6) continue
    if (fw * fh > bestA + 1e-6) {
      bestA = fw * fh
      const cx = (r.x0 + r.x1) / 2
      const cy = (r.y0 + r.y1) / 2
      best = { x0: cx - fw / 2, y0: cy - fh / 2, x1: cx + fw / 2, y1: cy + fh / 2 }
    }
  }
  return best
}

/** Minste ledige flate som rommer w × h (så de store flatene blir igjen). Midt i flaten. null = ingen. */
export function fitRect(g: Grid, w: number, h: number, gap = 0): Rect | null {
  let best: Rect | null = null
  let bestA = Infinity
  for (const r0 of freeRects(g)) {
    const r = inset(r0, gap)
    if (r.x1 - r.x0 < w || r.y1 - r.y0 < h) continue
    const a = area(r)
    if (a < bestA) {
      bestA = a
      const cx = (r.x0 + r.x1) / 2
      const cy = (r.y0 + r.y1) / 2
      best = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 }
    }
  }
  return best
}

/** Andelen av `r` som dekkes av `o`. */
export function overlap(r: Rect, o: Rect): number {
  const a = area(r)
  if (!a) return 0
  return area({ x0: Math.max(r.x0, o.x0), y0: Math.max(r.y0, o.y0), x1: Math.min(r.x1, o.x1), y1: Math.min(r.y1, o.y1) }) / a
}

export type Where = 'free' | 'behind' | 'bottom'

/** Plass for et parkert bilde: på ledig flate, ellers opprinnelig størrelse og plassering under teksten. */
export function placeImage(g: Grid, o: { x: number; y: number; w: number; h: number }, margin: number): { rect: Rect; where: Where } {
  const { w, h } = g
  const mn = Math.min(w, h)
  const aspect = Math.max(1e-3, o.w) / Math.max(1e-3, o.h)
  // høyst det sikre området, med samme form
  const sw = w - 2 * margin
  const sh = h - 2 * margin
  const kSafe = Math.min(1, sw / o.w, sh / o.h)
  const want = { w: o.w * kSafe, h: o.h * kSafe }
  // minst 35 % av korteste side (eller så stort som det sikre området tillater med denne formen)
  const fullW = Math.min(sw, sh * aspect)
  const capShort = Math.min(fullW, fullW / aspect)
  const minShort = Math.min(MIN_IMG * mn, capShort * 0.999)
  const short = Math.min(want.w, want.h)
  const k = short < minShort && short > 0 ? minShort / short : 1
  const max = { w: Math.min(sw, want.w * k), h: Math.min(sh, want.h * k) }
  const free = freeRect(g, aspect, minShort, max, margin * 0.25)
  if (free) return { rect: free, where: 'free' }
  // F9-1: opprinnelig størrelse og plassering (skalert), trukket inn på flaten
  const bw = want.w
  const bh = want.h
  const cx = Math.min(Math.max(o.x, margin + bw / 2), w - margin - bw / 2)
  const cy = Math.min(Math.max(o.y, margin + bh / 2), h - margin - bh / 2)
  return { rect: { x0: cx - bw / 2, y0: cy - bh / 2, x1: cx + bw / 2, y1: cy + bh / 2 }, where: 'behind' }
}

/** Skaleringene som prøves for parkerte tekster, og minste skriftstørrelse (andel av korteste side). */
export const TEXT_STEPS = [1, 0.8, 0.65, 0.5, 0.4, 0.32] as const
const MIN_TEXT = 0.014

export interface PlacedText { layer: TextLayer; rect: Rect | null; /** plassert på et helsides bilde */ onImage: boolean }

/**
 * Plass for alle de parkerte tekstene samlet. Får ikke alle plass i full størrelse, krympes alle likt til de får det, så
 * ingen havner oppå en annen. `grids` er rutenettene i rekkefølgen de skal prøves ([boxes, texts, full, empty]);
 * bildeplassene brukes først når det er for trangt ellers. Tekster uten plass selv i minste størrelse får `rect: null`. Rutenettene
 * oppdateres med det som er plassert.
 */
export function placeTexts(grids: readonly [Grid, Grid, Grid, Grid], texts: readonly TextLayer[], margin: number): PlacedText[] {
  const floor = Math.max(8, Math.min(grids[0].w, grids[0].h) * MIN_TEXT)
  let best: PlacedText[] = []
  let bestOcc: Uint8Array[] = []
  let bestN = -1
  const tries = [...TEXT_STEPS.slice(0, 3).map((k) => ({ k, use: 2 })), ...TEXT_STEPS.slice(0, 3).map((k) => ({ k, use: 3 })), ...TEXT_STEPS.map((k) => ({ k, use: 4 }))]
  for (const { k, use } of tries) {
    const gs = grids.map((g) => ({ ...g, occ: g.occ.slice() }))
    const out = texts.map((T): PlacedText => {
      const size = Math.min(T.size, Math.max(floor, T.size * k))
      const layer: TextLayer = size === T.size ? T : { ...T, size, ls: (T.ls ?? 0) * (size / T.size), ...(T.bw ? { bw: T.bw * (size / T.size) } : {}) }
      for (let q = 0; q < use; q++) {
        const rect = placeText(gs[q] as Grid, layer, margin)
        if (!rect) continue
        for (const g of gs) mark(g, rect, margin * 0.1)
        return { layer, rect, onImage: q === 2 }
      }
      return { layer, rect: null, onImage: false }
    })
    const n = out.filter((x) => x.rect).length
    if (n > bestN) {
      bestN = n
      best = out
      bestOcc = gs.map((g) => g.occ)
    }
    if (n === texts.length) break
  }
  grids.forEach((g, i) => g.occ.set(bestOcc[i] as Uint8Array))
  return best
}

/** Plass for en parkert tekst (allerede krympet til den sikre bredden): minste ledige flate den får plass i. */
export function placeText(g: Grid, T: TextLayer, margin: number): Rect | null {
  const tb = textBox(T)
  return fitRect(g, tb.w, tb.h, margin * 0.25)
}
