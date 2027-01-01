import type { Mask } from './mask'

/**
 * Kanten på utklippet. Modellene som finner motivet ser bildet lite, så kanten blir grov rundt fingre og hår. ViTMatte (liten,
 * Apache 2.0) får bildet og et smalt felt langs kanten, og regner ut hvor gjennomsiktig hvert punkt der er.
 * Målt på 12 ekte bilder (2027-01-01): et bredere felt gir mer av håret, men spiser mørkt hår mot mørk bakgrunn.
 */
export const EDGE_ID = 'Xenova/vitmatte-small-composition-1k'
/** Lengste side modellen ser, og på telefon og nettbrett (2 mot 5 sekunder på PC, og mye mindre minne). */
export const EDGE_SIDE = 1024
export const EDGE_SIDE_SMALL = 704

/** Masker og lerret der kanten alt er regnet ut. De skal ikke filtreres en gang til. */
export const matted = new WeakSet<object>()

/** Minste (`low`) eller største verdi i en rute på (2r+1)² rundt hvert punkt. */
function extreme(a: ArrayLike<number>, w: number, h: number, r: number, low: boolean): Uint8ClampedArray {
  const t = new Uint8ClampedArray(w * h), o = new Uint8ClampedArray(w * h)
  const pick = low ? Math.min : Math.max
  const line = (src: ArrayLike<number>, out: Uint8ClampedArray, at: number, step: number, n: number) => {
    for (let i = 0; i < n; i++) {
      let v = src[at + i * step] as number
      for (let k = Math.max(0, i - r), e = Math.min(n - 1, i + r); k <= e; k++) v = pick(v, src[at + k * step] as number)
      out[at + i * step] = v
    }
  }
  for (let y = 0; y < h; y++) line(a, t, y * w, 1, w)
  for (let x = 0; x < w; x++) line(t, o, x, w, h)
  return o
}

/** 255 = sikkert motiv, 0 = sikkert bakgrunn, 128 = kanten. Feltet går lengst utover, for der er hårstråene. */
export function trimap(a: ArrayLike<number>, w: number, h: number): Uint8ClampedArray {
  const k = Math.max(w, h) / 1024
  const lo = extreme(a, w, h, Math.max(2, Math.round(8 * k)), true), hi = extreme(a, w, h, Math.max(3, Math.round(12 * k)), false)
  const o = new Uint8ClampedArray(w * h)
  for (let i = 0; i < o.length; i++) o[i] = (lo[i] as number) > 230 ? 255 : (hi[i] as number) < 25 ? 0 : 128
  return o
}

/** Det modellen skal ha: bildet og feltet i fire kanaler, fylt ut til hele 32-deler. */
export function edgeInput(px: ArrayLike<number>, tri: ArrayLike<number>, w: number, h: number): { data: Float32Array; W: number; H: number } {
  const W = Math.ceil(w / 32) * 32, H = Math.ceil(h / 32) * 32, n = W * H
  const data = new Float32Array(n * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, j = y * W + x
    for (let c = 0; c < 3; c++) data[c * n + j] = (px[i * 4 + c] as number) / 127.5 - 1
    data[3 * n + j] = (tri[i] as number) / 255
  }
  return { data, W, H }
}

/** Svaret fra modellen som maske. Utenfor feltet gjelder det modellene alt var sikre på. */
export function edgeMask(alpha: ArrayLike<number>, tri: ArrayLike<number>, w: number, h: number, W: number): Mask {
  const o = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, t = tri[i] as number
    o[i] = t === 128 ? Math.round((alpha[y * W + x] as number) * 255) : t
  }
  return o
}

/** Strammer kanten i full størrelse: svaret er regnet ut på et mindre bilde, og ble uskarpt rundt fingre. Endrer masken. */
export function crisp(a: Mask): Mask {
  for (let i = 0; i < a.length; i++) a[i] = Math.round((((a[i] as number) / 255 - 0.16) / 0.68) * 255)
  return a
}

/**
 * Tar bakgrunnsfargen ut av kanten: et halvt gjennomsiktig punkt er en blanding av motivet og det som var bak, og ga en mørk
 * eller lys rand mot teksten. Motivets og bakgrunnens farge regnes ut i nærheten, på et grovt rutenett. Endrer `px`; bare
 * farger i kanten, aldri gjennomsiktigheten.
 */
export function cleanEdge(px: Uint8ClampedArray, a: ArrayLike<number>, W: number, H: number): void {
  const k = Math.max(1, Math.ceil(Math.max(W, H) / 700)), w = Math.ceil(W / k), h = Math.ceil(H / k)
  const r = Math.max(2, Math.round(Math.max(w, h) / 120))
  // vekt + tre farger, for motivet (0–3) og bakgrunnen (4–7)
  let S: Float32Array[] = Array.from({ length: 8 }, () => new Float32Array(w * h))
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, j = Math.floor(y / k) * w + Math.floor(x / k), v = (a[i] as number) / 255
    for (const [o, t] of [[0, v ** 4], [4, (1 - v) ** 4]] as const) {
      if (t < 1e-3) continue
      ;(S[o] as Float32Array)[j] = ((S[o] as Float32Array)[j] as number) + t
      for (let c = 0; c < 3; c++) (S[o + 1 + c] as Float32Array)[j] = ((S[o + 1 + c] as Float32Array)[j] as number) + t * (px[i * 4 + c] as number)
    }
  }
  for (let n = 0; n < 2; n++) S = S.map((s) => blur(s, w, h, r))
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = (a[i] as number) / 255
    if (v < 0.01 || v > 0.98) continue
    const j = Math.floor(y / k) * w + Math.floor(x / k), f = (S[0] as Float32Array)[j] as number, b = (S[4] as Float32Array)[j] as number
    if (f < 1e-3 || b < 1e-3) continue
    for (let c = 0; c < 3; c++) {
      const F = ((S[1 + c] as Float32Array)[j] as number) / f, B = ((S[5 + c] as Float32Array)[j] as number) / b
      px[i * 4 + c] = F + ((px[i * 4 + c] as number) - v * F - (1 - v) * B) * v
    }
  }
}

function blur(s: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(s.length), o = new Float32Array(s.length)
  const line = (src: Float32Array, out: Float32Array, at: number, step: number, n: number) => {
    let v = 0
    for (let i = -r; i < n; i++) {
      if (i + r < n) v += src[at + (i + r) * step] as number
      if (i - r - 1 >= 0) v -= src[at + (i - r - 1) * step] as number
      if (i >= 0) out[at + i * step] = Math.max(0, v)
    }
  }
  for (let y = 0; y < h; y++) line(s, t, y * w, 1, w)
  for (let x = 0; x < w; x++) line(t, o, x, w, h)
  return o
}
