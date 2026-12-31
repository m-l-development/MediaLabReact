/**
 * Støyfjerning for tale: demper jevn støy (vifte, sus, brumming) i lyden, i nettleseren og uten eksterne biblioteker.
 * Samme klasse brukes direkte under avspilling (denoise.worklet.ts) og i eksporten (audio.ts), så begge høres like ut.
 *
 * Lyden deles i korte, overlappende vinduer. For hver frekvens følges det laveste nivået de siste sekundene (støygulvet),
 * og frekvenser som ligger nær gulvet dempes. Venstre og høyre får samme demping, så stereobildet står.
 */
export const DN_STD = 0.7

/** Gyldig styrke for støyfjerning, eller undefined (av). */
export function cleanDn(v: unknown): number | undefined {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.min(1, v) : 0
  return n > 0 ? n : undefined
}

/** Sekunder støygulvet følges over (to halve vinduer). Lengre enn en stavelse, kort nok til å følge endringer i rommet. */
const FLOOR_S = 1.5
/** Kraft under dette er digital stillhet (pause, klipp uten lyd) og skal ikke regnes som støygulv. */
const SILENT = 1e-9

export class Denoiser {
  /** Vinduets lengde; lyden ut kommer så mange prøver etter lyden inn. */
  readonly latency: number
  strength: number
  private readonly n: number
  private readonly hop: number
  private readonly win: Float32Array
  private readonly cos: Float32Array
  private readonly sin: Float32Array
  private readonly rev: Uint16Array
  private readonly re: Float32Array
  private readonly im: Float32Array
  private readonly inp: [Float32Array, Float32Array]
  private readonly ola: [Float32Array, Float32Array]
  private readonly out: [Float32Array, Float32Array]
  private pos = 0
  private readonly S: Float32Array
  private readonly lo: Float32Array
  private readonly loTmp: Float32Array
  private readonly noise: Float32Array
  private readonly prev: Float32Array
  private readonly gain: Float32Array
  private frames = 0
  private known = false
  private since = 0
  private readonly floorFrames: number
  /** Korte vinduer i starten, så støygulvet er på plass innen et sekund. */
  private span = 24

  constructor(sr: number, strength = DN_STD) {
    this.strength = strength
    const n = sr > 64000 ? 2048 : sr > 24000 ? 1024 : 512
    const h = n / 2
    this.n = n
    this.hop = h
    this.latency = n
    this.floorFrames = Math.max(8, Math.round((FLOOR_S * sr) / h))
    this.win = Float32Array.from({ length: n }, (_, i) => Math.sin((Math.PI * i) / n))
    this.cos = Float32Array.from({ length: h }, (_, i) => Math.cos((2 * Math.PI * i) / n))
    this.sin = Float32Array.from({ length: h }, (_, i) => Math.sin((2 * Math.PI * i) / n))
    const bits = Math.log2(n)
    this.rev = Uint16Array.from({ length: n }, (_, i) => {
      let r = 0
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b)
      return r
    })
    const f = (k: number) => new Float32Array(k)
    this.re = f(n)
    this.im = f(n)
    this.inp = [f(n), f(n)]
    this.ola = [f(n), f(n)]
    this.out = [f(h), f(h)]
    this.S = f(h + 1)
    this.lo = f(h + 1)
    this.loTmp = f(h + 1)
    this.noise = f(h + 1)
    this.prev = f(h + 1)
    this.gain = f(h + 1).fill(1)
  }

  /** Tar over støyprofilen fra et tidligere utsnitt av samme fil, så et nytt klipp ikke starter med støy. */
  adopt(o: Denoiser): void {
    if (o.n !== this.n || (o.frames < 24 && !o.known)) return
    this.S.set(o.S)
    this.lo.set(o.lo)
    this.loTmp.set(o.loTmp)
    this.noise.set(o.noise)
    this.known = true
  }

  /** Behandler `len` prøver fra `src` til `dst` (ett eller to lydspor; samme buffer kan brukes til begge). */
  process(src: readonly Float32Array[], dst: readonly Float32Array[], from: number, len: number): void {
    const { n, hop } = this
    const stereo = src.length > 1
    const a = src[0] as Float32Array
    const b = (stereo ? src[1] : a) as Float32Array
    const da = dst[0] as Float32Array
    const db = dst.length > 1 ? dst[1] : undefined
    const [ia, ib] = this.inp
    const [oa, ob] = this.out
    for (let i = from; i < from + len; i++) {
      const p = this.pos
      const x = a[i] ?? 0
      const y = stereo ? (b[i] ?? 0) : 0
      da[i] = oa[p] as number
      if (db) db[i] = (stereo ? ob[p] : oa[p]) as number
      ia[n - hop + p] = x
      ib[n - hop + p] = y
      if (++this.pos === hop) {
        this.pos = 0
        this.frame()
      }
    }
  }

  /** Lærer støygulvet av et utdrag uten å lage lyd, så også starten av opptaket blir renset. */
  prime(src: readonly Float32Array[], from: number, len: number): void {
    const t = [new Float32Array(from + len), new Float32Array(from + len)]
    this.process(src, t, from, len)
    for (const x of [...this.inp, ...this.ola, ...this.out]) x.fill(0)
    this.pos = 0
  }

  private fft(): void {
    const { n, re, im, cos, sin, rev } = this
    for (let i = 0; i < n; i++) {
      const j = rev[i] as number
      if (j > i) {
        const r = re[i] as number
        re[i] = re[j] as number
        re[j] = r
        const q = im[i] as number
        im[i] = im[j] as number
        im[j] = q
      }
    }
    for (let s = 2; s <= n; s <<= 1) {
      const h = s >> 1
      const st = n / s
      for (let k = 0; k < h; k++) {
        const c = cos[k * st] as number
        const d = sin[k * st] as number
        for (let i = k; i < n; i += s) {
          const j = i + h
          const xr = (re[j] as number) * c + (im[j] as number) * d
          const xi = (im[j] as number) * c - (re[j] as number) * d
          re[j] = (re[i] as number) - xr
          im[j] = (im[i] as number) - xi
          re[i] = (re[i] as number) + xr
          im[i] = (im[i] as number) + xi
        }
      }
    }
  }

  private frame(): void {
    const { n, hop, win, re, im } = this
    const [ia, ib] = this.inp
    // begge lydsporene i én transform: venstre som reell og høyre som imaginær del
    for (let i = 0; i < n; i++) {
      const w = win[i] as number
      re[i] = (ia[i] as number) * w
      im[i] = (ib[i] as number) * w
    }
    this.fft()
    this.gains()
    const g = this.gain
    for (let k = 0; k <= hop; k++) {
      const v = g[k] as number
      re[k] = (re[k] as number) * v
      im[k] = (im[k] as number) * v
      if (k > 0 && k < hop) {
        re[n - k] = (re[n - k] as number) * v
        im[n - k] = (im[n - k] as number) * v
      }
    }
    // invers: samme transform på det konjugerte
    for (let i = 0; i < n; i++) im[i] = -(im[i] as number)
    this.fft()
    const [qa, qb] = this.ola
    const [oa, ob] = this.out
    for (let i = 0; i < n; i++) {
      const w = (win[i] as number) / n
      qa[i] = (qa[i] as number) + (re[i] as number) * w
      qb[i] = (qb[i] as number) - (im[i] as number) * w
    }
    oa.set(qa.subarray(0, hop))
    ob.set(qb.subarray(0, hop))
    for (const x of [qa, qb, ia, ib]) x.copyWithin(0, hop)
    qa.fill(0, n - hop)
    qb.fill(0, n - hop)
  }

  private gains(): void {
    const { n, hop, re, im, S, lo, loTmp, noise, prev, gain } = this
    const s = Math.max(0, Math.min(1, this.strength))
    if (s === 0) {
      gain.fill(1)
      return
    }
    let tot = 0
    for (let k = 0; k < n; k++) tot += (re[k] as number) ** 2 + (im[k] as number) ** 2
    if (tot / n < SILENT) {
      prev.fill(0)
      return
    }
    // det aller første vinduet er bare delvis fylt og ville gitt et altfor lavt gulv
    if (this.frames++ === 0) return
    const first = this.frames === 2 && !this.known
    const roll = ++this.since >= this.span
    if (roll) {
      this.since = 0
      this.span = Math.min(this.floorFrames, this.span * 2)
    }
    const min = 10 ** (-(6 + 24 * s) / 20)
    const over = 1 + s
    for (let k = 0; k <= hop; k++) {
      const j = k === 0 ? 0 : n - k
      const P = ((re[k] as number) ** 2 + (im[k] as number) ** 2 + (re[j] as number) ** 2 + (im[j] as number) ** 2) / 2 + 1e-12
      const sm = first ? P : 0.8 * (S[k] as number) + 0.2 * P
      S[k] = sm
      let m = first ? sm : Math.min(lo[k] as number, sm)
      const mt = first ? sm : Math.min(loTmp[k] as number, sm)
      if (roll) {
        m = mt
        loTmp[k] = sm
      } else loTmp[k] = mt
      lo[k] = m
      // nær det laveste nivået: støy, og støyprofilen følger med; langt over: tale, og profilen står
      let q = noise[k] as number
      if (first) q = P
      else if (sm < 4 * m) q = 0.92 * q + 0.08 * P
      // profilen kan aldri ligge langt over gulvet (tale i starten av opptaket)
      q = Math.min(q, 4 * m)
      noise[k] = q
      const ref = q * over + 1e-12
      const post = P / ref
      // «decision directed»: jevn overgang mellom vinduene, så resten av støyen ikke plystrer
      const pri = 0.96 * ((prev[k] as number) / ref) + 0.04 * Math.max(0, post - 1)
      const g = Math.max(min, pri / (1 + pri), post > 12 ? 1 - 1 / post : 0)
      prev[k] = g * g * P
      gain[k] = g
    }
  }
}

/** Slipper siden til et øyeblikk. MessageChannel, fordi setTimeout bremses til ett kall i sekundet eller minuttet i en fane i bakgrunnen. */
export const breathe = () => new Promise<void>((r) => {
  const c = new MessageChannel()
  c.port1.onmessage = () => {
    c.port1.close()
    r()
  }
  c.port2.postMessage(0)
})

/** Renser [a, b) (prøver) av lydsporene på stedet. Deler opp arbeidet, så siden svarer underveis. */
export async function denoiseInPlace(chs: readonly Float32Array[], sr: number, strength: number, a: number, b: number, o: { aborted?: () => boolean; onPct?: (pct: number) => void } = {}): Promise<void> {
  const n = chs[0]?.length ?? 0
  const s0 = Math.max(0, Math.min(n, Math.floor(a)))
  const s1 = Math.max(s0, Math.min(n, Math.ceil(b)))
  const pairs: { c: Float32Array[]; d: Denoiser }[] = []
  for (let i = 0; i < chs.length; i += 2) {
    const c = chs.slice(i, i + 2)
    const d = new Denoiser(sr, strength)
    d.prime(c.map((x) => x.subarray(s0, Math.min(s1, s0 + 4 * sr))), 0, Math.min(s1 - s0, 4 * sr))
    pairs.push({ c, d })
  }
  const STEP = 1 << 16
  let t = performance.now()
  for (let s = s0; s < s1; s += STEP) {
    const len = Math.min(STEP, s1 - s)
    for (const { c, d } of pairs) {
      const lat = d.latency
      const src = c.map((x) => x.slice(s, s + len))
      const dst = c.map(() => new Float32Array(len))
      d.process(src, dst, 0, len)
      // lyden kommer `latency` prøver for sent ut; den legges tilbake der den hører hjemme
      c.forEach((x, i) => {
        const y = dst[i] as Float32Array
        const skip = Math.max(0, s0 + lat - s)
        if (skip < len) x.set(y.subarray(skip), s + skip - lat)
      })
    }
    if (performance.now() - t > 40) {
      o.onPct?.(Math.round(((s + len - s0) / (s1 - s0)) * 100))
      await breathe()
      if (o.aborted?.()) throw new Error('abort')
      t = performance.now()
    }
  }
  // de siste prøvene ligger igjen i filteret
  for (const { c, d } of pairs) {
    const lat = Math.min(d.latency, s1 - s0)
    const pad = d.latency - lat
    const dst = c.map(() => new Float32Array(d.latency))
    d.process(c.map(() => new Float32Array(d.latency)), dst, 0, d.latency)
    c.forEach((x, i) => x.set((dst[i] as Float32Array).subarray(pad), s1 - lat))
  }
}
