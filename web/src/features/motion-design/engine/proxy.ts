/**
 * Lett arbeidskopi av en stor video: liten (540 linjer), høyst 30 bilder i sekundet og et nøkkelbilde i sekundet, så
 * lange opptak og 4K spilles og spoles jevnt i editoren. Lages i nettleseren, ett bilde om gangen, uten å hente filen inn
 * i minnet. Lyden kopieres urørt. Brukes bare i forhåndsvisningen; eksport og stillbilder bruker alltid originalen.
 */
import { loadMuxer, pieces } from './export'
import { openMp4, samples } from './mp4'
import type { Media } from './model'

const SIDE = 540
const RATE = 1_200_000

/** Videoer som blir merkbart lettere å arbeide med som liten kopi. */
export const heavy = (m: Media, bytes: number): boolean => m.kind === 'video' && (m.dur >= 300 || Math.min(m.w, m.h) > 1100 || bytes > 300e6)

export class ProxyNote extends Error {}

export async function makeProxy(blob: Blob, m: Pick<Media, 'w' | 'h' | 'dur'>, o: { aborted: () => boolean; onPct: (pct: number) => void }): Promise<Blob> {
  const cant = () => new ProxyNote('Denne videoen kan ikke gjøres om til arbeidskopi i nettleseren. Den kan brukes som før.')
  if (typeof VideoDecoder === 'undefined' || typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') throw cant()
  const f = await openMp4(blob)
  const v = f?.video
  if (!f || !v || f.otherAudio || !(m.w > 0 && m.h > 0)) throw cant()
  const need = (m.dur * (RATE + 200_000)) / 8
  const est = await navigator.storage?.estimate?.().catch(() => null)
  if (est?.quota && est.quota - (est.usage ?? 0) < need * 1.3) throw new ProxyNote('Nettleseren har ikke plass til arbeidskopien.')

  const dcfg: VideoDecoderConfig = { codec: v.codec, codedWidth: v.w, codedHeight: v.h, description: v.description }
  if (!(await VideoDecoder.isConfigSupported(dcfg).catch(() => null))?.supported) throw cant()
  const k = Math.min(1, SIDE / Math.min(m.w, m.h))
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2)
  const W = even(m.w)
  const H = even(m.h)
  let ecfg: VideoEncoderConfig | null = null
  for (const codec of ['avc1.4d001f', 'avc1.42e01f', 'avc1.64001f', 'avc1.640028']) {
    const c: VideoEncoderConfig = { codec, width: W, height: H, bitrate: RATE, framerate: 30, latencyMode: 'realtime', avc: { format: 'avc' } }
    if (!ecfg && (await VideoEncoder.isConfigSupported(c).catch(() => null))?.supported) ecfg = c
  }
  if (!ecfg) throw cant()

  const Mx = await loadMuxer()
  const out = pieces()
  const a = f.audio
  const mux = new Mx.Muxer({
    target: new Mx.StreamTarget({ onData: out.onData }), fastStart: false, firstTimestampBehavior: 'cross-track-offset',
    video: { codec: 'avc', width: W, height: H, frameRate: 30 },
    ...(a ? { audio: { codec: 'aac', numberOfChannels: a.ch || 2, sampleRate: a.sr || 48000 } } : {}),
  })
  let err: unknown = null
  const enc = new VideoEncoder({
    output: (c, meta) => {
      try {
        mux.addVideoChunk(c, meta)
      } catch (e) {
        err ??= e
      }
    },
    error: (e) => { err ??= e },
  })
  enc.configure(ecfg)
  const cv = new OffscreenCanvas(W, H)
  const g = cv.getContext('2d', { alpha: false })
  if (!g) throw cant()
  const side = v.rot === 90 || v.rot === 270
  let last = -1
  let keyAt = -1
  const dec = new VideoDecoder({
    output: (fr) => {
      const t = fr.timestamp / 1e6
      if (err || t < -0.001 || (last >= 0 && t - last < 1 / 31)) return fr.close()
      last = t
      g.setTransform(1, 0, 0, 1, W / 2, H / 2)
      g.rotate((v.rot * Math.PI) / 180)
      g.drawImage(fr, side ? -H / 2 : -W / 2, side ? -W / 2 : -H / 2, side ? H : W, side ? W : H)
      const x = new VideoFrame(cv, { timestamp: Math.max(0, fr.timestamp), duration: fr.duration ?? 33_333 })
      fr.close()
      const key = keyAt < 0 || t - keyAt >= 1
      if (key) keyAt = t
      enc.encode(x, { keyFrame: key })
      x.close()
    },
    error: (e) => { err ??= e },
  })
  dec.configure(dcfg)
  const check = () => {
    if (o.aborted()) throw new Error('abort')
    if (err) throw err instanceof Error ? err : new Error(String(err))
  }
  // «dequeue» bremses ikke i en fane i bakgrunnen, slik ventetid med setTimeout gjør
  const drain = (c: VideoDecoder | VideoEncoder) => new Promise<void>((r) => {
    const to = setTimeout(r, 1000)
    c.addEventListener('dequeue', () => {
      clearTimeout(to)
      r()
    }, { once: true })
  })
  let ai = 0
  const sound = a ? samples(blob, a, 0, a.n) : null
  /** Lyden legges inn i takt med bildet, så filen kan skrives fortløpende. */
  const audioTo = async (t: number) => {
    if (!a || !sound) return
    while (ai < a.n && (a.pts[ai] as number) <= t) {
      const s = (await sound.next()).value
      if (!s) return
      ai = s.i + 1
      const at = a.pts[s.i] as number
      if (at < -0.001) continue
      mux.addAudioChunkRaw(s.data.slice(), 'key', Math.max(0, Math.round(at * 1e6)), Math.round((a.len[s.i] as number) * 1e6),
        { decoderConfig: { codec: a.codec, sampleRate: a.sr || 48000, numberOfChannels: a.ch || 2, description: a.description } })
    }
  }
  try {
    let pct = -1
    for await (const s of samples(blob, v, 0, v.n)) {
      check()
      const t = v.pts[s.i] as number
      dec.decode(new EncodedVideoChunk({ type: v.key[s.i] ? 'key' : 'delta', timestamp: Math.round(t * 1e6), duration: Math.round((v.len[s.i] as number) * 1e6), data: s.data }))
      while ((dec.decodeQueueSize > 16 || enc.encodeQueueSize > 8) && !err && !o.aborted()) await drain(dec.decodeQueueSize > 16 ? dec : enc)
      if (s.i % 30 === 0) await audioTo(t)
      const p = Math.min(99, Math.floor((s.i / v.n) * 100))
      if (p !== pct) o.onPct((pct = p))
    }
    await dec.flush()
    await enc.flush()
    check()
    await audioTo(Infinity)
    mux.finalize()
    check()
  } catch (e) {
    if (e instanceof ProxyNote || (e instanceof Error && e.message === 'abort')) throw e
    throw cant()
  } finally {
    if (dec.state !== 'closed') dec.close()
    if (enc.state !== 'closed') enc.close()
  }
  return out.blob()
}
