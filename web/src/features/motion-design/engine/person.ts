/**
 * Tekst bak personen: hvor personen er i hvert bilde av en video, målt på forhånd av AI-en og lagret kompakt.
 *
 * Maskene hører til kildefilen og tiden i den, ikke til klippet: klipp som deles, flyttes eller får ny fart bruker de
 * samme. De slås opp med tiden videoen faktisk viser, så masken og bildet alltid er samme øyeblikk, både i
 * forhåndsvisningen og i eksporten. Alt her er rent og uten nettleser; selve AI-en ligger i person-client.ts.
 */
import { clipDur, layout, srcTime, type Project } from './model'

/** Bilder i sekundet og lengste side i maskene. */
export const MASK_FPS = 30
export const MASK_SIDE = 640

/** Masker for kildetiden `a`–`b`. Bilde nummer `i` gjelder fra `a + i / MASK_FPS`. */
export interface MaskRun { a: number; b: number; w: number; h: number; f: Uint8Array[] }
export interface Span { a: number; b: number }

/* ---------- lagring: 16 nivåer, og like punkter etter hverandre som én lengde ---------- */

/** Hvert par er (nivå, lengde − 1): det meste av en maske er store flater, så et bilde blir noen få tusen byte. */
export function pack(m: Uint8Array | Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(m.length * 2)
  let n = 0
  for (let i = 0; i < m.length;) {
    const v = ((m[i] as number) + 8) / 17 | 0
    let j = i + 1
    while (j < m.length && j - i < 256 && (((m[j] as number) + 8) / 17 | 0) === v) j++
    out[n++] = v
    out[n++] = j - i - 1
    i = j
  }
  return out.slice(0, n)
}

/** Pakker ut til alfakanalen i `rgba` (resten er hvitt). */
export function unpackAlpha(p: Uint8Array, rgba: Uint8ClampedArray): void {
  rgba.fill(255)
  let o = 3
  for (let k = 0; k + 1 < p.length; k += 2) {
    const v = (p[k] as number) * 17
    for (let n = p[k + 1] as number; n >= 0 && o < rgba.length; n--, o += 4) rgba[o] = v
  }
  for (; o < rgba.length; o += 4) rgba[o] = 0
}

const MAGIC = 0x4d4c5031 // «MLP1»

export function toBlob(r: MaskRun): Blob {
  const head = new DataView(new ArrayBuffer(32 + r.f.length * 4))
  head.setUint32(0, MAGIC)
  head.setFloat64(4, r.a)
  head.setFloat64(12, r.b)
  head.setUint32(20, r.w)
  head.setUint32(24, r.h)
  head.setUint32(28, r.f.length)
  r.f.forEach((f, i) => head.setUint32(32 + i * 4, f.length))
  return new Blob([head.buffer, ...(r.f as Uint8Array<ArrayBuffer>[])])
}

/** Leser maskene tilbake. En ødelagt fil gir null, og maskene lages på nytt. */
export function fromBuffer(buf: ArrayBuffer): MaskRun | null {
  if (buf.byteLength < 32) return null
  const d = new DataView(buf)
  const [a, b, w, h, n] = [d.getFloat64(4), d.getFloat64(12), d.getUint32(20), d.getUint32(24), d.getUint32(28)]
  if (d.getUint32(0) !== MAGIC || !(b > a) || !w || !h || w > 4096 || h > 4096 || !n || 32 + n * 4 > buf.byteLength) return null
  const f: Uint8Array[] = []
  let o = 32 + n * 4
  for (let i = 0; i < n; i++) {
    const len = d.getUint32(32 + i * 4)
    if (o + len > buf.byteLength) return null
    f.push(new Uint8Array(buf, o, len))
    o += len
  }
  return { a, b, w, h, f }
}

/** Bildet som gjelder ved kildetiden `t`, eller −1 når maskene ikke dekker den. */
export function indexAt(r: MaskRun, t: number): number {
  if (t < r.a - 0.05 || t > r.b + 0.05) return -1
  return Math.min(r.f.length - 1, Math.max(0, Math.floor((t - r.a) * MASK_FPS + 0.01)))
}

/* ---------- hva som trengs ---------- */

/** Om noe i prosjektet skal ligge bak personen. */
export const usesPerson = (p: Project): boolean => p.texts.some((x) => x.behind) || (!!p.subStyle.behind && p.subs.length > 0)

/** Litt ekstra på hver side, så små flyttinger ikke krever nye masker. */
const PAD = 0.3

export function merge(list: readonly Span[], gap = 0.6): Span[] {
  const out: Span[] = []
  for (const s of list.slice().sort((x, y) => x.a - y.a)) {
    const last = out[out.length - 1]
    if (last && s.a <= last.b + gap) last.b = Math.max(last.b, s.b)
    else out.push({ ...s })
  }
  return out
}

/** Kildetiden som trenger masker, per mediefil: der tekst bak personen ligger over et klipp på videosporet. */
export function needed(p: Project): Record<string, Span[]> {
  const when = [
    ...p.texts.filter((x) => x.behind).map((x) => ({ a: x.start, b: x.start + x.dur })),
    ...(p.subStyle.behind ? p.subs.map((s) => ({ a: s.start, b: s.end })) : []),
  ]
  const out: Record<string, Span[]> = {}
  for (const l of when.length ? layout(p) : []) {
    const c = l.c
    if (c.kind === 'color') continue
    for (const w of when) {
      const a = Math.max(w.a, l.start), b = Math.min(w.b, l.end)
      if (b - a < 0.01) continue
      const list = (out[c.media] ??= [])
      if (c.kind === 'image') {
        list.push({ a: 0, b: 1 / MASK_FPS })
        continue
      }
      const s = srcTime(c, a - l.start), e = srcTime(c, Math.min(clipDur(c), b - l.start))
      const end = p.media.find((m) => m.id === c.media)?.dur || Infinity
      list.push({ a: Math.max(0, Math.min(s, e) - PAD), b: Math.min(end, Math.max(s, e) + PAD) })
    }
  }
  for (const k of Object.keys(out)) out[k] = merge(out[k] as Span[])
  return out
}

/** Det av `want` som ikke er dekket av `have`. */
export function lacking(want: readonly Span[], have: readonly Span[]): Span[] {
  const out: Span[] = []
  for (const w of want) {
    let at = w.a
    for (const h of merge(have, 1 / MASK_FPS)) {
      if (h.b <= at || h.a >= w.b) continue
      if (h.a > at + 1 / MASK_FPS) out.push({ a: at, b: h.a })
      at = Math.max(at, h.b)
    }
    if (w.b - at > 1 / MASK_FPS + 1e-6 || (at === w.a && w.b > w.a)) out.push({ a: at, b: w.b })
  }
  return out
}

/* ---------- personen fra bilde til bilde ---------- */

export interface Box { x: number; y: number; w: number; h: number }

/** Beholder de store sammenhengende delene (personen, eller flere), og fjerner løse flekker av bakgrunnen. */
export function keepBig(m: Uint8ClampedArray, W: number, H: number, part = 0.1): void {
  const id = new Int32Array(W * H)
  const size = [0]
  const stack = new Int32Array(W * H)
  for (let i = 0; i < m.length; i++) {
    if (id[i] || (m[i] as number) < 26) continue
    const k = size.length
    let n = 0, top = 0
    stack[top++] = i
    id[i] = k
    while (top) {
      const q = stack[--top] as number
      n++
      const x = q % W
      if (x > 0 && !id[q - 1] && (m[q - 1] as number) >= 26) { id[q - 1] = k; stack[top++] = q - 1 }
      if (x < W - 1 && !id[q + 1] && (m[q + 1] as number) >= 26) { id[q + 1] = k; stack[top++] = q + 1 }
      if (q >= W && !id[q - W] && (m[q - W] as number) >= 26) { id[q - W] = k; stack[top++] = q - W }
      if (q + W < m.length && !id[q + W] && (m[q + W] as number) >= 26) { id[q + W] = k; stack[top++] = q + W }
    }
    size.push(n)
  }
  const min = Math.max(W * H * 0.0008, size.reduce((a, b) => Math.max(a, b), 0) * part)
  for (let i = 0; i < m.length; i++) if (!id[i] || (size[id[i] as number] as number) < min) m[i] = 0
}

/** Området personen dekker, med margin. Null når bildet er uten person. */
export function boxOf(m: Uint8ClampedArray, W: number, H: number, margin = 0.15): Box | null {
  let x0 = W, y0 = H, x1 = -1, y1 = -1
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    if ((m[i] as number) < 128) continue
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  if (x1 < 0) return null
  const p = margin * Math.max(x1 - x0, y1 - y0) + 8
  const x = Math.max(0, x0 - p), y = Math.max(0, y0 - p)
  return { x, y, w: Math.min(W, x1 + 1 + p) - x, h: Math.min(H, y1 + 1 + p) - y }
}

/** Den nye rammen følger personen mykt, men dekker alltid hele personen. */
export function follow(old: Box | null, now: Box): Box {
  if (!old) return now
  const mix = (a: number, b: number) => a * 0.7 + b * 0.3
  const x = Math.min(now.x, mix(old.x, now.x)), y = Math.min(now.y, mix(old.y, now.y))
  return { x, y, w: Math.max(now.x + now.w, mix(old.x + old.w, now.x + now.w)) - x, h: Math.max(now.y + now.h, mix(old.y + old.h, now.y + now.h)) - y }
}

/** Gråtoner av et RGBA-bilde. */
export function grayOf(px: Uint8ClampedArray): Uint8Array {
  const g = new Uint8Array(px.length / 4)
  for (let i = 0, o = 0; i < g.length; i++, o += 4) g[i] = ((px[o] as number) * 77 + (px[o + 1] as number) * 150 + (px[o + 2] as number) * 29) >> 8
  return g
}

/** Gjennomsnittlig forskjell mellom to bilder (0–255). */
export function change(a: Uint8Array, b: Uint8Array): number {
  let s = 0
  for (let i = 0; i < a.length; i += 3) s += Math.abs((a[i] as number) - (b[i] as number))
  return s / Math.ceil(a.length / 3)
}

/** Forskjellen mellom to bilder, glattet over 9 × 9 punkter. */
function blurDiff(a: Uint8Array, b: Uint8Array, W: number, H: number): Float32Array {
  const R = 4
  const t = new Float32Array(W * H), out = new Float32Array(W * H)
  for (let y = 0; y < H; y++) {
    let s = 0
    const o = y * W
    const d = (x: number) => (x < 0 || x >= W ? 0 : Math.abs((a[o + x] as number) - (b[o + x] as number)))
    for (let x = -R; x < R; x++) s += d(x)
    for (let x = 0; x < W; x++) { s += d(x + R); t[o + x] = s; s -= d(x - R) }
  }
  for (let x = 0; x < W; x++) {
    let s = 0
    const d = (y: number) => (y < 0 || y >= H ? 0 : (t[y * W + x] as number))
    for (let y = -R; y < R; y++) s += d(y)
    for (let y = 0; y < H; y++) { s += d(y + R); out[y * W + x] = s / 81; s -= d(y - R) }
  }
  return out
}

/** Jevner masken over tid der bildet står stille, så kanten ikke flimrer. Der noe beveger seg, gjelder den nye. */
export function steady(now: Uint8ClampedArray, before: Uint8ClampedArray, gNow: Uint8Array, gBefore: Uint8Array, W: number, H: number): void {
  const d = blurDiff(gNow, gBefore, W, H)
  for (let i = 0; i < now.length; i++) {
    const a = now[i] as number, b = before[i] as number
    if (a !== b) now[i] = a + (b - a) * 0.55 * Math.exp(-(d[i] as number) / 4)
  }
}
