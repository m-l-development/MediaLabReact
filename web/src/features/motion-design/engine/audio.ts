/**
 * Motion design – lyd: bølgeform for tidslinjen, miksing for eksport og tale-til-tekst, utjevning, takt og WAV.
 * Typet port av motion-engine.js (lyd). All lyd behandles i nettleseren.
 */
import { denoiseInPlace } from './denoise'
import { BIG_BYTES, envelope, longWindow, soundless, type Envelope } from './long'
import { DUCK_A, DUCK_R, hidden, layout, mixOf, ovDur, voiced, type Project } from './model'

export type GetBlob = (mediaId: string) => Promise<Blob | null>

type AC = typeof AudioContext
const audioCtor = (): AC => (window.AudioContext ?? (window as unknown as { webkitAudioContext: AC }).webkitAudioContext)

/** Bølgeform som PNG (data-URL) til lydspor og videoklipp på tidslinjen. */
export async function wave(blob: Blob | null): Promise<{ url: string; dur: number } | null> {
  if (!blob) return null
  // lange opptak leses bit for bit; hele filen dekodet på én gang ville tatt gigabyte
  if (blob.size > BIG_BYTES) {
    const e = await envelope(blob).catch(() => null)
    if (e) return { url: waveImage(e), dur: e.dur }
  }
  if (blob.size > 450e6) return null
  try {
    const ac = new (audioCtor())()
    const buf = await ac.decodeAudioData(await blob.arrayBuffer())
    void ac.close().catch(() => undefined)
    const d = buf.getChannelData(0)
    const N = Math.min(6000, Math.max(200, Math.round(buf.duration * 40)))
    const step = Math.max(1, Math.floor(d.length / N))
    const c = document.createElement('canvas')
    c.width = N
    c.height = 48
    const g = c.getContext('2d')
    if (!g) return null
    let mx = 0
    const pk = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      let m = 0
      const o = i * step
      for (let j = 0; j < step; j += 4) {
        const v = Math.abs(d[o + j] ?? 0)
        if (v > m) m = v
      }
      pk[i] = m
      if (m > mx) mx = m
    }
    g.fillStyle = 'rgba(255,255,255,0.55)'
    for (let k = 0; k < N; k++) {
      const h = Math.max(1, ((pk[k] ?? 0) / (mx || 1)) * 46)
      g.fillRect(k, 24 - h / 2, 1, h)
    }
    return { url: c.toDataURL('image/png'), dur: buf.duration }
  } catch {
    return null
  }
}

/** Hvorfor lyden i en fil ikke kom med: filen mangler, er for stor for nettleseren, har lyd som ikke kan leses (format eller minne), eller har ingen lyd. */
export type AudioGap = 'missing' | 'size' | 'unreadable' | 'silent'
const WHY = new Map<string, AudioGap>()

/** Ser etter et lydspor i filen (MP4/MOV: «soun»; WebM: «A_OPUS»/«A_VORBIS»), så en feil ikke tas for en stum video. */
export async function hasSound(b: Blob): Promise<boolean> {
  if (b.type.startsWith('audio/')) return true
  const marks = ['soun', 'A_OPUS', 'A_VORBIS', 'A_AAC']
  try {
    for (const part of [b.slice(0, 8e6), b.slice(Math.max(8e6, b.size - 16e6))]) {
      const t = new TextDecoder('latin1').decode(await part.arrayBuffer())
      if (marks.some((m) => t.includes(m))) return true
    }
  } catch {
    return true
  }
  return false
}

function waveImage(e: Envelope): string {
  const N = Math.min(6000, Math.max(200, Math.round(e.dur * 40)))
  const c = document.createElement('canvas')
  c.width = N
  c.height = 48
  const g = c.getContext('2d')
  if (!g) return ''
  const mx = e.peak.reduce((a, b) => Math.max(a, b), 0) || 1
  g.fillStyle = 'rgba(255,255,255,0.55)'
  for (let k = 0; k < N; k++) {
    let m = 0
    for (let i = Math.floor((k / N) * e.peak.length); i < ((k + 1) / N) * e.peak.length; i++) m = Math.max(m, e.peak[i] ?? 0)
    const h = Math.max(1, (m / mx) * 46)
    g.fillRect(k, 24 - h / 2, 1, h)
  }
  return c.toDataURL('image/png')
}

const DEC = new Map<string, Promise<AudioBuffer | null>>()
function decode(ctx: BaseAudioContext, getBlob: GetBlob, id: string, sr: number): Promise<AudioBuffer | null> {
  const key = `${id}@${sr}`
  const hit = DEC.get(key)
  if (hit) return hit
  const pr = (async () => {
    const b = await getBlob(id)
    if (!b) {
      WHY.set(id, 'missing')
      return null
    }
    let ab: ArrayBuffer
    try {
      ab = await b.arrayBuffer()
    } catch {
      // filen er for stor til å leses inn på én gang
      WHY.set(id, 'size')
      return null
    }
    try {
      return await ctx.decodeAudioData(ab)
    } catch {
      WHY.set(id, (await hasSound(b)) ? 'unreadable' : 'silent')
      return null
    }
  })()
  DEC.set(key, pr)
  void pr.then((b) => {
    if (b && b.duration > LONG_S) LONG.add(key)
    // en feil huskes ikke: filen kan legges inn på nytt, og minnet kan være ledig neste gang. En stum video er alltid stum.
    if (!b && WHY.get(id) !== 'silent' && DEC.get(key) === pr) DEC.delete(key)
  })
  if (DEC.size > 24) DEC.delete(DEC.keys().next().value as string)
  return pr
}
/** Glemmer dekodet lyd (ved bytte av prosjekt). */
export function clearAudioCache(): void {
  DEC.clear()
  CLEAN.clear()
  PART.clear()
  WHY.clear()
  REV.clear()
  LONG.clear()
}

/** Renset lyd (støyfjerning) per fil, styrke og område. Lange opptak beholdes ikke etter bruk: de tar mye minne. */
const CLEAN = new Map<string, AudioBuffer>()
const LONG_S = 600
/** Dekodede originaler over grensen; frigjøres når arbeidet som trengte dem er ferdig, også ved avbrudd. */
const LONG = new Set<string>()
export function freeLong(): void {
  for (const k of LONG) DEC.delete(k)
  LONG.clear()
  for (const M of [CLEAN, REV]) for (const [k, b] of M) if (b.duration > LONG_S) M.delete(k)
  for (const [k, b] of PART) if (b.buf.duration > LONG_S) PART.delete(k)
}

/** Området av en fil som prosjektet bruker med denne styrken (bare det renses). */
function usedRange(p: Project, id: string, dn: number | null): [number, number] {
  let a = Infinity
  let b = 0
  for (const x of [...p.clips, ...p.ov, ...p.music]) {
    if (!('media' in x) || x.media !== id || (dn !== null && (x.dn ?? 0) !== dn)) continue
    a = Math.min(a, x.in)
    b = Math.max(b, x.out)
  }
  return b > a ? [a, b] : [0, Infinity]
}

export interface RenderHooks {
  aborted?: () => boolean
  /** Fremdrift for støyfjerningen (prosent av filen som renses nå). */
  onClean?: (pct: number) => void
  /** Lyden i en fil kunne ikke tas med. */
  onGap?: (mediaId: string, why: AudioGap) => void
}

/** Bare den delen av en stor fil som prosjektet bruker: hele filen får ikke alltid plass i minnet, og over 2 GB kan den ikke leses på én gang. */
const PART = new Map<string, { buf: AudioBuffer; t0: number }>()
async function sourcePart(oc: BaseAudioContext, getBlob: GetBlob, p: Project, id: string, sr: number, dn: number, o: RenderHooks & { mono?: boolean; raw?: boolean }): Promise<{ buf: AudioBuffer; key: string; t0: number } | null> {
  const blob = await getBlob(id)
  if (!blob || blob.size < BIG_BYTES) return null
  const [a, b] = usedRange(p, id, o.raw ? null : dn)
  const file = `${id}@${sr}~${o.mono ? 1 : 2}#${dn}:`
  const key = `${file}${a.toFixed(2)}-${b.toFixed(2)}`
  const hit = PART.get(key)
  if (hit) return { ...hit, key }
  let w: { buf: AudioBuffer; t0: number } | null
  try {
    w = await longWindow(oc, blob, a - 0.5, b + 0.5, !!o.mono, o.aborted)
  } catch (e) {
    if (e instanceof Error && e.message === 'abort') throw e
    return null // prøv nettleserens vanlige vei
  }
  if (!w) return null
  if (dn) {
    const { buf } = w
    const chs = Array.from({ length: buf.numberOfChannels }, (_, ch) => buf.getChannelData(ch))
    await denoiseInPlace(chs, buf.sampleRate, dn, 0, buf.length, { ...(o.aborted ? { aborted: o.aborted } : {}), ...(o.onClean ? { onPct: o.onClean } : {}) })
  }
  // et annet utsnitt av samme fil trengs ikke lenger
  for (const k of [...PART.keys()]) if (k.startsWith(file)) PART.delete(k)
  PART.set(key, w)
  if (PART.size > 12) PART.delete(PART.keys().next().value as string)
  return { ...w, key }
}

async function source(oc: BaseAudioContext, getBlob: GetBlob, p: Project, id: string, sr: number, dn: number, o: RenderHooks & { mono?: boolean; raw?: boolean }): Promise<{ buf: AudioBuffer; key: string; t0: number } | null> {
  if (o.aborted?.()) throw new Error('abort')
  const big = await getBlob(id)
  if (big && big.size > BIG_BYTES && await soundless(big)) {
    o.onGap?.(id, 'silent')
    return null
  }
  const part = await sourcePart(oc, getBlob, p, id, sr, dn, o)
  if (part) return part
  const raw = `${id}@${sr}`
  if (!dn) {
    const buf = await decode(oc, getBlob, id, sr)
    if (!buf) o.onGap?.(id, WHY.get(id) ?? 'silent')
    return buf ? { buf, key: raw, t0: 0 } : null
  }
  const [a, b] = usedRange(p, id, dn)
  const key = `${raw}#${dn}:${a.toFixed(2)}-${b.toFixed(2)}`
  const hit = CLEAN.get(key)
  if (hit) return { buf: hit, key, t0: 0 }
  const had = DEC.has(raw)
  const org = await decode(oc, getBlob, id, sr)
  if (!org) {
    o.onGap?.(id, WHY.get(id) ?? 'silent')
    return null
  }
  // avbrutt mens filen ble lest: en ny eksport kan alt være i gang med den samme lyden
  if (o.aborted?.()) throw new Error('abort')
  // brukes originalen også andre steder i prosjektet, renses en kopi; ellers renses den på stedet (halve minnet)
  const shared = had || [...p.clips, ...p.ov, ...p.music].some((x) => 'media' in x && x.media === id && (x.dn ?? 0) !== dn)
  let buf = org
  if (shared) {
    buf = oc.createBuffer(org.numberOfChannels, org.length, org.sampleRate)
    for (let ch = 0; ch < org.numberOfChannels; ch++) buf.copyToChannel(org.getChannelData(ch), ch)
  } else DEC.delete(raw)
  const chs = Array.from({ length: buf.numberOfChannels }, (_, ch) => buf.getChannelData(ch))
  await denoiseInPlace(chs, buf.sampleRate, dn, (a - 0.5) * buf.sampleRate, (b + 0.5) * buf.sampleRate, { ...(o.aborted ? { aborted: o.aborted } : {}), ...(o.onClean ? { onPct: o.onClean } : {}) })
  for (const k of [...CLEAN.keys()]) if (k.startsWith(`${raw}#${dn}:`)) CLEAN.delete(k)
  CLEAN.set(key, buf)
  if (CLEAN.size > 12) CLEAN.delete(CLEAN.keys().next().value as string)
  return { buf, key, t0: 0 }
}

const REV = new Map<string, AudioBuffer>()
function reversed(oc: BaseAudioContext, buf: AudioBuffer, key: string): AudioBuffer {
  const hit = REV.get(key)
  if (hit) return hit
  const r = oc.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate)
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const s = buf.getChannelData(ch)
    const d = r.getChannelData(ch)
    const n = s.length
    for (let i = 0; i < n; i++) d[i] = s[n - 1 - i] ?? 0
  }
  REV.set(key, r)
  if (REV.size > 6) REV.delete(REV.keys().next().value as string)
  return r
}

interface Timed { speed: number; rev: boolean; in: number; out: number }
function schedule(oc: BaseAudioContext, { buf, key, t0 }: { buf: AudioBuffer; key: string; t0: number }, c: Timed, start: number, dur: number, v: number, fi0: number, fo0: number): void {
  const sp = c.speed || 1
  const src = oc.createBufferSource()
  const g = oc.createGain()
  let off: number
  if (c.rev) {
    src.buffer = reversed(oc, buf, key)
    off = Math.max(0, buf.duration - Math.min(c.out - t0, buf.duration))
  } else {
    src.buffer = buf
    off = Math.max(0, Math.min(c.in - t0, buf.duration))
  }
  src.playbackRate.value = sp
  const fi = Math.min(fi0 || 0, dur / 2)
  const fo = Math.min(fo0 || 0, dur / 2)
  g.gain.setValueAtTime(fi ? 0 : v, start)
  if (fi) g.gain.linearRampToValueAtTime(v, start + fi)
  if (fo) {
    g.gain.setValueAtTime(v, start + dur - fo)
    g.gain.linearRampToValueAtTime(0, start + dur)
  }
  src.connect(g)
  g.connect(oc.destination)
  src.start(start, off, dur * sp)
}

/** Lyden i [a, b) av en fil: bare den delen for store filer, ellers hele filen. `t0` = hvor bufferen starter i filen. */
async function range(getBlob: GetBlob, id: string, sr: number, a: number, b: number | null, mono: boolean): Promise<{ buf: AudioBuffer; t0: number } | null> {
  const oc = new OfflineAudioContext(1, 1, sr)
  const blob = await getBlob(id)
  if (blob && blob.size > BIG_BYTES) {
    const w = await longWindow(oc, blob, a, b ?? Infinity, mono).catch(() => null)
    if (w) return w
  }
  const buf = await decode(oc, getBlob, id, sr)
  return buf ? { buf, t0: 0 } : null
}

/** Volum og varighet i [a, b) av en lydfil (for «Utjevn lyd»). */
export async function audioStats(getBlob: GetBlob, id: string, a: number, b: number | null): Promise<{ peak: number; rms: number } | null> {
  const w = await range(getBlob, id, 44100, a || 0, b, false)
  if (!w) return null
  const { buf, t0 } = w
  const sr = buf.sampleRate
  const s0 = Math.max(0, Math.floor(((a || 0) - t0) * sr))
  const s1 = Math.min(buf.length, b === null ? buf.length : Math.ceil((b - t0) * sr))
  let pk = 0
  let sum = 0
  let n = 0
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const x = buf.getChannelData(ch)
    for (let i = s0; i < s1; i += 2) {
      const xi = x[i] ?? 0
      const v = xi < 0 ? -xi : xi
      if (v > pk) pk = v
      sum += v * v
      n++
    }
  }
  return { peak: pk, rms: Math.sqrt(sum / Math.max(1, n)) }
}

/** Finner takten i et lydspor (autokorrelasjon av energiøkninger). */
export async function beats(getBlob: GetBlob, id: string, a: number, b: number | null): Promise<{ period: number; t0: number; bpm: number } | null> {
  const w = await range(getBlob, id, 44100, a || 0, Math.min(b ?? 1e9, (a || 0) + 240), true)
  if (!w) return null
  const { buf, t0 } = w
  const sr = buf.sampleRate
  const x = buf.getChannelData(0)
  const s0 = Math.max(0, Math.floor(((a || 0) - t0) * sr))
  const s1 = Math.min(x.length, Math.ceil((Math.min(b ?? 1e9, (a || 0) + 240) - t0) * sr))
  const hop = 512
  const n = Math.floor((s1 - s0) / hop)
  if (n < 200) return null
  const E = new Float32Array(n)
  const O = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    const o = s0 + i * hop
    for (let j = 0; j < hop; j++) {
      const v = x[o + j] ?? 0
      s += v * v
    }
    E[i] = Math.log(1e-6 + s)
  }
  for (let i = 1; i < n; i++) O[i] = Math.max(0, (E[i] ?? 0) - (E[i - 1] ?? 0))
  const fps = sr / hop
  const lo = Math.floor((fps * 60) / 180)
  const hi = Math.ceil((fps * 60) / 70)
  let best = 0
  let bl = 0
  for (let L = lo; L <= hi; L++) {
    let c = 0
    for (let i = L; i < n; i++) c += (O[i] ?? 0) * (O[i - L] ?? 0)
    c /= n - L
    if (c > best) {
      best = c
      bl = L
    }
  }
  if (!bl || best <= 0) return null
  let bp = bl
  let bo = 0
  let bs = -1
  for (let P = bl - 1.5; P <= bl + 1.5; P += 0.05) {
    for (let off = 0; off < P; off += 0.5) {
      let sm = 0
      let k = 0
      for (let q = off; q < n; q += P) {
        sm += O[Math.round(q)] ?? 0
        k++
      }
      sm /= Math.max(1, k)
      if (sm > bs) {
        bs = sm
        bp = P
        bo = off
      }
    }
  }
  return { period: bp / fps, t0: bo / fps, bpm: (60 * fps) / bp }
}

/** 16-bit WAV: mono (voiceover) eller alle lydsporene (`all`), fra prøve `from`. Lages i biter, så lange opptak ikke dobler minnet. */
export function toWav(buf: AudioBuffer, all = false, from = 0): Blob {
  const chs = Array.from({ length: all ? buf.numberOfChannels : 1 }, (_, i) => buf.getChannelData(i))
  const C = chs.length
  const n = Math.max(0, buf.length - from)
  const sr = buf.sampleRate
  const bytes = n * 2 * C
  const v = new DataView(new ArrayBuffer(44))
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  w(0, 'RIFF')
  v.setUint32(4, 36 + bytes, true)
  w(8, 'WAVE')
  w(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, C, true)
  v.setUint32(24, sr, true)
  v.setUint32(28, sr * 2 * C, true)
  v.setUint16(32, 2 * C, true)
  v.setUint16(34, 16, true)
  w(36, 'data')
  v.setUint32(40, bytes, true)
  const parts: BlobPart[] = [v.buffer as ArrayBuffer]
  const STEP = 1 << 20
  for (let o = 0; o < n; o += STEP) {
    const m = Math.min(STEP, n - o)
    const d = new DataView(new ArrayBuffer(m * 2 * C))
    for (let c = 0; c < C; c++) {
      const ch = chs[c] as Float32Array
      for (let i = 0; i < m; i++) {
        const s = Math.max(-1, Math.min(1, ch[from + o + i] ?? 0))
        d.setInt16((i * C + c) * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      }
    }
    // hver bit blir en egen Blob, så nettleseren kan legge den utenfor minnet
    parts.push(new Blob([d.buffer as ArrayBuffer]))
  }
  return new Blob(parts, { type: 'audio/wav' })
}

/** Mikser hele lydsporet (videoklipp, overlegg, musikk med demping). `raw` = uten volum/mikser (til tale-til-tekst). */
export async function renderAudio(p: Project, getBlob: GetBlob, sr: number, total: number, opt: RenderOpts = {}): Promise<AudioBuffer | null> {
  const job = mix(p, getBlob, sr, total, opt).finally(freeLong)
  const stop = opt.aborted
  if (!stop) return job
  // dekoding og miksing kan ikke stoppes midt i; «Avbryt» svarer likevel med en gang, og resten av jobben stopper ved neste steg
  let watch: ReturnType<typeof setInterval> | undefined
  const stopped = new Promise<never>((_, rej) => { watch = setInterval(() => stop() && rej(new Error('abort')), 150) })
  return Promise.race([job, stopped]).finally(() => clearInterval(watch))
}
type RenderOpts = { mono?: boolean; raw?: boolean; noMusic?: boolean } & RenderHooks

async function mix(p: Project, getBlob: GetBlob, sr: number, total: number, opt: RenderOpts): Promise<AudioBuffer | null> {
  const mono = !!opt.mono
  const L = layout(p)
  let any = false
  const MX = opt.raw ? { video: 1, ov: 1, music: 1, duck: false, duckAmt: 0 } : mixOf(p)
  const oc = new OfflineAudioContext(mono ? 1 : 2, Math.max(1, Math.ceil(total * sr)), sr)
  if (!hidden(p, 'video')) {
    for (let i = 0; i < L.length; i++) {
      const l = L[i]
      if (!l) continue
      const c = l.c
      if (c.kind !== 'video' || (!opt.raw && (c.muted || c.vol <= 0))) continue
      const src = await source(oc, getBlob, p, c.media, sr, opt.raw ? 0 : c.dn ?? 0, opt)
      if (!src) continue
      any = true
      const nx = L[i + 1]
      schedule(oc, src, c, l.start, l.dur, opt.raw ? 1 : c.vol * MX.video,
        Math.max(l.tr, c.afi || 0, i === 0 && p.tin.type !== 'none' ? Math.min(p.tin.dur, l.dur / 2) : 0),
        Math.max(nx?.tr ?? 0, c.afo || 0, !nx && p.tout.type !== 'none' ? Math.min(p.tout.dur, l.dur / 2) : 0))
    }
  }
  if (!hidden(p, 'ov')) {
    for (const o of p.ov) {
      if (o.kind !== 'video' || (!opt.raw && (o.muted || o.vol <= 0))) continue
      const src = await source(oc, getBlob, p, o.media, sr, opt.raw ? 0 : o.dn ?? 0, opt)
      if (!src) continue
      any = true
      schedule(oc, src, o, o.start, ovDur(o), opt.raw ? 1 : o.vol * o.opacity * MX.ov, o.fadeIn, o.fadeOut)
    }
  }
  let mbus: AudioNode = oc.destination
  if (!opt.noMusic && !hidden(p, 'music') && p.music.length) {
    const dg = oc.createGain()
    dg.gain.setValueAtTime(MX.music, 0)
    dg.connect(oc.destination)
    mbus = dg
    if (MX.duck) {
      for (const r of voiced(p)) {
        const lo = MX.music * (1 - MX.duckAmt)
        dg.gain.setValueAtTime(MX.music, Math.max(0, r[0] - DUCK_A))
        dg.gain.linearRampToValueAtTime(lo, Math.max(0.001, r[0]))
        dg.gain.setValueAtTime(lo, r[1])
        dg.gain.linearRampToValueAtTime(MX.music, r[1] + DUCK_R)
      }
    }
  }
  if (!opt.noMusic && !hidden(p, 'music')) {
    for (const m of p.music) {
      // dempet lydspor (Avansert) kommer ikke med i miksen
      if (p.muteA?.includes(m.lane || 0)) continue
      const ms = await source(oc, getBlob, p, m.media, sr, opt.raw ? 0 : m.dn ?? 0, opt)
      const mb = ms?.buf
      if (!ms || !mb) continue
      any = true
      const len = m.loop ? Math.max(0, total - m.start) : Math.min(m.out - m.in, total - m.start)
      if (len <= 0) continue
      const s2 = oc.createBufferSource()
      const g2 = oc.createGain()
      s2.buffer = mb
      if (m.loop) {
        s2.loop = true
        s2.loopStart = Math.max(0, m.in - ms.t0)
        s2.loopEnd = Math.min(m.out - ms.t0, mb.duration)
      }
      const fi = Math.min(m.fadeIn, len / 2)
      const fo = Math.min(m.fadeOut, len / 2)
      g2.gain.setValueAtTime(fi ? 0 : m.vol, m.start)
      if (fi) g2.gain.linearRampToValueAtTime(m.vol, m.start + fi)
      if (fo) {
        g2.gain.setValueAtTime(m.vol, m.start + len - fo)
        g2.gain.linearRampToValueAtTime(0, m.start + len)
      }
      s2.connect(g2)
      g2.connect(mbus)
      s2.start(m.start, Math.max(0, Math.min(m.in - ms.t0, mb.duration)))
      s2.stop(m.start + len)
    }
  }
  if (opt.aborted?.()) throw new Error('abort')
  if (!any) return null
  return oc.startRendering()
}

/** Lydsporet som mono PCM (for Music Sync-analysen), fra a til b sekunder i kilden; 22 050 Hz holder for takt og intensitet. */
export async function pcm(getBlob: GetBlob, id: string, a = 0, b: number | null = null): Promise<{ x: Float32Array; sr: number } | null> {
  const sr = 22050
  const oc = new OfflineAudioContext(1, 1, sr)
  const buf = await decode(oc, getBlob, id, sr)
  if (!buf) return null
  const s0 = Math.max(0, Math.floor(a * buf.sampleRate))
  const s1 = Math.min(buf.length, b === null ? buf.length : Math.ceil(b * buf.sampleRate))
  const x = new Float32Array(Math.max(0, s1 - s0))
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch)
    for (let i = 0; i < x.length; i++) x[i] = (x[i] ?? 0) + (d[s0 + i] ?? 0) / buf.numberOfChannels
  }
  return { x, sr: buf.sampleRate }
}
