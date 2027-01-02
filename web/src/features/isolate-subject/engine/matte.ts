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

/**
 * Masken der det ikke er noe sikkert motiv i nærheten (ellers 0): en fot, en liten person i lufta. Kantmodellen har ingenting å
 * gå ut fra der og visket dem ut, så der gjelder det modellene alt hadde funnet.
 */
export function lone(a: ArrayLike<number>, tri: ArrayLike<number>, w: number, h: number): Uint8ClampedArray {
  const near = extreme(tri, w, h, Math.max(3, Math.round((12 * Math.max(w, h)) / 1024)), false)
  const o = new Uint8ClampedArray(w * h)
  for (let i = 0; i < o.length; i++) if ((near[i] as number) < 255) o[i] = a[i] as number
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

/** Svaret fra modellen som maske. Utenfor feltet gjelder det modellene alt var sikre på. `least` = aldri mindre enn dette (`lone`). */
export function edgeMask(alpha: ArrayLike<number>, tri: ArrayLike<number>, w: number, h: number, W: number, least?: ArrayLike<number>): Mask {
  const o = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, t = tri[i] as number
    o[i] = t === 128 ? Math.max(Math.round((alpha[y * W + x] as number) * 255), least?.[i] ?? 0) : t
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

/**
 * Masken i full størrelse, med kanten fra det store bildet (raskt guidet filter med farge, He og Sun). Skaleres den bare opp, står
 * modellens piksler igjen som trappetrinn langs rette kanter. `px` og `a` er det lille bildet og masken, `rows` leser linjer av
 * det store. Bare kanten regnes ut; resten er 0 eller 255 som før.
 */
export function sharpen(px: ArrayLike<number>, a: ArrayLike<number>, w: number, h: number, W: number, H: number, rows: (y: number, n: number) => ArrayLike<number>): Mask {
  const r = 2, lo = extreme(a, w, h, r + 2, true), hi = extreme(a, w, h, r + 2, false)
  // fire tall per punkt: masken ≈ k0·r + k1·g + k2·b + k3 i nærheten
  const K = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    if (hi[i] === lo[i]) {
      K[i * 4 + 3] = (a[i] as number) / 255
      continue
    }
    let n = 0, mr = 0, mg = 0, mb = 0, mp = 0, rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0, pr = 0, pg = 0, pb = 0
    for (let v = Math.max(0, y - r), e = Math.min(h - 1, y + r); v <= e; v++) for (let u = Math.max(0, x - r), f = Math.min(w - 1, x + r); u <= f; u++) {
      const j = v * w + u, R = (px[j * 4] as number) / 255, G = (px[j * 4 + 1] as number) / 255, B = (px[j * 4 + 2] as number) / 255, p = (a[j] as number) / 255
      n++
      mr += R; mg += G; mb += B; mp += p
      rr += R * R; rg += R * G; rb += R * B; gg += G * G; gb += G * B; bb += B * B
      pr += p * R; pg += p * G; pb += p * B
    }
    mr /= n; mg /= n; mb /= n; mp /= n
    const eps = 2e-4
    const A = rr / n - mr * mr + eps, B = rg / n - mr * mg, C = rb / n - mr * mb, D = gg / n - mg * mg + eps, E = gb / n - mg * mb, F = bb / n - mb * mb + eps
    const s = pr / n - mp * mr, t = pg / n - mp * mg, q = pb / n - mp * mb
    const a0 = D * F - E * E, a1 = C * E - B * F, a2 = B * E - C * D, det = A * a0 + B * a1 + C * a2
    const k0 = (a0 * s + a1 * t + a2 * q) / det, k1 = (a1 * s + (A * F - C * C) * t + (B * C - A * E) * q) / det, k2 = (a2 * s + (B * C - A * E) * t + (A * D - B * B) * q) / det
    K[i * 4] = k0
    K[i * 4 + 1] = k1
    K[i * 4 + 2] = k2
    K[i * 4 + 3] = mp - k0 * mr - k1 * mg - k2 * mb
  }
  const M = new Float32Array(K.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4
    if (hi[i / 4] === lo[i / 4]) {
      M[i + 3] = K[i + 3] as number
      continue
    }
    let n = 0
    for (let v = Math.max(0, y - r), e = Math.min(h - 1, y + r); v <= e; v++) for (let u = Math.max(0, x - r), f = Math.min(w - 1, x + r); u <= f; u++, n++) for (let c = 0; c < 4; c++) M[i + c] = (M[i + c] as number) + (K[(v * w + u) * 4 + c] as number)
    for (let c = 0; c < 4; c++) M[i + c] = (M[i + c] as number) / n
  }
  const o = new Uint8ClampedArray(W * H), step = 256
  for (let Y0 = 0; Y0 < H; Y0 += step) {
    const n = Math.min(step, H - Y0), big = rows(Y0, n)
    for (let Y = 0; Y < n; Y++) {
      const fy = Math.max(0, Math.min(h - 1, ((Y0 + Y + 0.5) * h) / H - 0.5)), y = Math.min(h - 1, Math.floor(fy)), y2 = Math.min(h - 1, y + 1), ty = fy - y
      for (let X = 0; X < W; X++) {
        const fx = Math.max(0, Math.min(w - 1, ((X + 0.5) * w) / W - 0.5)), x = Math.floor(fx), x2 = Math.min(w - 1, x + 1), tx = fx - x
        const at = (Y0 + Y) * W + X, i = y * w + x
        if (hi[i] === lo[i]) {
          o[at] = a[i] as number
          continue
        }
        const p = (Y * W + X) * 4, q = y2 * w + x, d = x2 - x
        let v = 0
        for (let c = 0; c < 4; c++) {
          const k = (1 - ty) * ((1 - tx) * (M[i * 4 + c] as number) + tx * (M[(i + d) * 4 + c] as number)) + ty * ((1 - tx) * (M[q * 4 + c] as number) + tx * (M[(q + d) * 4 + c] as number))
          v += c < 3 ? (k * (big[p + c] as number)) / 255 : k
        }
        o[at] = Math.round(v * 255)
      }
    }
  }
  return o
}
