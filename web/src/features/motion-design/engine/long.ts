/**
 * Lyd fra lange og store filer: leser og dekoder bit for bit (MP4, MOV og M4A med AAC), så minnet bare trenger å romme
 * den delen som brukes. Andre filer gir null, og da brukes nettleserens vanlige vei på hele filen.
 */
import { breathe } from './denoise'
import { openMp4, sampleAt, samples, type Mp4, type Mp4Track } from './mp4'

/** Filer over dette leses bit for bit når det går. */
export const BIG_BYTES = 60e6

const INFO = new WeakMap<Blob, Promise<Mp4 | null>>()
function info(blob: Blob): Promise<Mp4 | null> {
  let p = INFO.get(blob)
  if (!p) INFO.set(blob, (p = openMp4(blob)))
  return p
}

/** Filen er lest, og har sikkert ikke noe lydspor (f.eks. et skjermopptak). */
export async function soundless(blob: Blob): Promise<boolean> {
  const m = await info(blob)
  return !!m?.video && !m.audio && !m.otherAudio
}

/** Lydsporet i filen, hvis det kan leses bit for bit i denne nettleseren. */
export async function longTrack(blob: Blob): Promise<Mp4Track | null> {
  if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') return null
  const a = (await info(blob))?.audio
  if (!a) return null
  try {
    const r = await AudioDecoder.isConfigSupported({ codec: a.codec, sampleRate: a.sr || 48000, numberOfChannels: a.ch || 2, description: a.description })
    return r.supported ? a : null
  } catch {
    return null
  }
}

/** Dekoder [a, b) sekunder i rekkefølge. `on` får tidspunktet for første prøve, lydsporene og frekvensen. */
export async function eachPcm(blob: Blob, t: Mp4Track, a: number, b: number, on: (at: number, chs: Float32Array[], sr: number) => void, aborted?: () => boolean): Promise<void> {
  let err: unknown = null
  const dec = new AudioDecoder({
    output: (d) => {
      try {
        const chs = Array.from({ length: d.numberOfChannels }, (_, i) => {
          const x = new Float32Array(d.numberOfFrames)
          d.copyTo(x, { planeIndex: i, format: 'f32-planar' })
          return x
        })
        on(d.timestamp / 1e6, chs, d.sampleRate)
      } catch (e) {
        err ??= e
      } finally {
        d.close()
      }
    },
    error: (e) => { err ??= e },
  })
  const fail = () => {
    if (err) throw err instanceof Error ? err : new Error(String(err))
    if (aborted?.()) throw new Error('abort')
  }
  try {
    dec.configure({ codec: t.codec, sampleRate: t.sr || 48000, numberOfChannels: t.ch || 2, description: t.description })
    const i0 = Math.max(0, sampleAt(t, a) - 2) // AAC overlapper naboene: to ekstra rammer først
    let i1 = i0
    while (i1 < t.n && (t.pts[i1] as number) < b) i1++
    for await (const s of samples(blob, t, i0, i1)) {
      fail()
      dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((t.pts[s.i] as number) * 1e6), duration: Math.round((t.len[s.i] as number) * 1e6), data: s.data }))
      while (dec.decodeQueueSize > 60 && !err) await breathe()
    }
    await dec.flush()
    fail()
  } finally {
    if (dec.state !== 'closed') dec.close()
  }
}

/** Flere enn to kanaler (5.1): mikses til stereo som i nettleseren, så talen i midtkanalen er med. */
function fold(chs: Float32Array[]): Float32Array[] {
  const C = chs.length
  if (C < 3) return chs
  const mid = C === 4 ? null : (chs[2] as Float32Array)
  return [0, 1].map((side) => {
    const a = chs[side] as Float32Array
    const back = C > 3 ? (chs[C - 2 + side] as Float32Array) : null
    return a.map((v, i) => (C === 4 ? 0.5 * (v + (back?.[i] ?? 0)) : v + Math.SQRT1_2 * ((mid?.[i] ?? 0) + (back?.[i] ?? 0))))
  })
}

/** Lyden i [a, b) som én buffer; `t0` er hvor i filen den starter. null = filen kan ikke leses bit for bit. */
export async function longWindow(oc: BaseAudioContext, blob: Blob, a: number, b: number, mono: boolean, aborted?: () => boolean): Promise<{ buf: AudioBuffer; t0: number } | null> {
  const t = await longTrack(blob)
  if (!t) return null
  const from = Math.max(0, a)
  const to = Math.min(b, (t.pts[t.n - 1] as number) + (t.len[t.n - 1] as number))
  if (!(to > from)) return null
  let out: AudioBuffer | null = null
  let d: Float32Array[] = []
  await eachPcm(blob, t, from, to, (at, chs, sr) => {
    if (!out) {
      out = oc.createBuffer(mono ? 1 : Math.min(2, chs.length), Math.max(1, Math.ceil((to - from) * sr)), sr)
      d = Array.from({ length: out.numberOfChannels }, (_, i) => (out as AudioBuffer).getChannelData(i))
    }
    const st = fold(chs)
    const o = Math.round((at - from) * out.sampleRate)
    const n = chs[0]?.length ?? 0
    const s0 = Math.max(0, -o)
    const s1 = Math.min(n, out.length - o)
    if (s1 <= s0) return
    if (d.length === 1 && st.length > 1) {
      const x = d[0] as Float32Array
      const k = 0.5
      for (const c of st) for (let i = s0; i < s1; i++) x[o + i] = (x[o + i] as number) + (c[i] as number) * k
    } else d.forEach((x, c) => x.set((st[c] as Float32Array).subarray(s0, s1), o + s0))
  }, aborted)
  return out ? { buf: out, t0: from } : null
}

export const ENV_HZ = 50
/** Lydstyrken 50 ganger i sekundet gjennom hele filen: til bølgeformen og til å finne pauser. */
export interface Envelope { rms: Float32Array; peak: Float32Array; dur: number }

function meter(dur: number) {
  const n = Math.max(1, Math.ceil(dur * ENV_HZ) + 1)
  const sum = new Float64Array(n)
  const cnt = new Uint32Array(n)
  const peak = new Float32Array(n)
  return {
    add(at: number, chs: readonly Float32Array[], sr: number) {
      const len = chs[0]?.length ?? 0
      for (const c of chs) {
        for (let i = 0; i < len; i += 2) {
          const k = Math.floor((at + i / sr) * ENV_HZ)
          if (k < 0 || k >= n) continue
          const v = c[i] as number
          sum[k] = (sum[k] as number) + v * v
          cnt[k] = (cnt[k] as number) + 1
          const m = v < 0 ? -v : v
          if (m > (peak[k] as number)) peak[k] = m
        }
      }
    },
    done: (): Envelope => ({ rms: Float32Array.from(sum, (s, i) => Math.sqrt(s / Math.max(1, cnt[i] as number))), peak, dur }),
  }
}

/** Lydstyrken gjennom filen. Store filer som ikke kan leses bit for bit, gir null. */
export async function envelope(blob: Blob, o: { aborted?: () => boolean; onPct?: (pct: number) => void } = {}): Promise<Envelope | null> {
  const t = blob.size > BIG_BYTES || /mp4|quicktime|m4a/.test(blob.type) ? await longTrack(blob) : null
  if (t) try {
    const dur = (t.pts[t.n - 1] as number) + (t.len[t.n - 1] as number)
    const m = meter(dur)
    let last = 0
    await eachPcm(blob, t, 0, dur + 1, (at, chs, sr) => {
      m.add(at, chs, sr)
      if (at - last > 10) {
        last = at
        o.onPct?.(Math.round((at / dur) * 100))
      }
    }, o.aborted)
    return m.done()
  } catch (e) {
    // avbrutt, ellers: prøv nettleserens vanlige vei
    if (o.aborted?.()) throw e
  }
  if (blob.size > 600e6) return null
  let buf: AudioBuffer
  try {
    buf = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer())
  } catch {
    return null
  }
  const m = meter(buf.duration)
  const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i))
  const STEP = 1 << 18
  for (let s = 0; s < buf.length; s += STEP) {
    if (o.aborted?.()) throw new Error('abort')
    m.add(s / buf.sampleRate, chs.map((c) => c.subarray(s, s + STEP)), buf.sampleRate)
    await breathe()
  }
  return m.done()
}
