/**
 * Motion design – eksport til MP4 (H.264 og AAC, eller VP9/AV1 og Opus der H.264 mangler) med WebCodecs og
 * mp4-muxer fra egen vert (låst med SHA-384). Uten WebCodecs spilles prosjektet av i sanntid inn i MediaRecorder.
 * Typet port av motion-engine.js (eksport). Videoen lages i nettleseren og sendes aldri over nett.
 */
import { drainEncoder, flushEncoder } from '../../../shared/export/encoder-wait'
import { renderAudio, type GetBlob } from './audio'
import { fmtEta, layout, ovDur, srcTime, totalDur, type Project } from './model'
import { drawFrame, mdStyledFlush, setMdPreview, type Ctx2D, type MediaEls } from './render'

const MUXER_URL = '/vendor/mp4-muxer-5.1.3/mp4-muxer.js'
/** Samme hash som i media-lab/build/vendor-lock.json. */
const MUXER_SRI = 'sha384-SujebcgqCNlLMRSnVkLD+3eWOzsxobv30Bct+0lV+fc1EHHEuvcePwmDgMzpnptj'

interface Muxer {
  addVideoChunk(c: EncodedVideoChunk, m?: EncodedVideoChunkMetadata): void
  addAudioChunkRaw(data: Uint8Array, type: 'key' | 'delta', timestamp: number, duration: number, m?: EncodedAudioChunkMetadata): void
  addAudioChunk(c: EncodedAudioChunk, m?: EncodedAudioChunkMetadata): void
  finalize(): void
}
interface MuxerLib {
  ArrayBufferTarget: new () => { buffer: ArrayBuffer }
  StreamTarget: new (o: { onData: (data: Uint8Array, position: number) => void }) => object
  Muxer: new (o: {
    target: object
    fastStart: 'in-memory' | false
    firstTimestampBehavior: 'offset' | 'cross-track-offset'
    video?: { codec: string; width: number; height: number; frameRate: number }
    audio?: { codec: string; numberOfChannels: number; sampleRate: number }
  }) => Muxer
}

let MUX: Promise<MuxerLib> | null = null
export function loadMuxer(): Promise<MuxerLib> {
  const w = window as unknown as { Mp4Muxer?: MuxerLib }
  if (w.Mp4Muxer) return Promise.resolve(w.Mp4Muxer)
  MUX ??= new Promise<MuxerLib>((res, rej) => {
    const sc = document.createElement('script')
    sc.src = MUXER_URL
    sc.integrity = MUXER_SRI
    sc.crossOrigin = 'anonymous'
    sc.onload = () => (w.Mp4Muxer ? res(w.Mp4Muxer) : rej(new Error('Kunne ikke laste eksportmodulen. Sjekk nettet.')))
    sc.onerror = () => {
      MUX = null
      rej(new Error('Kunne ikke laste eksportmodulen. Sjekk nettet.'))
    }
    document.head.appendChild(sc)
  })
  return MUX
}

/**
 * Tar imot filen i biter som legges i Blob-er: en lang video får ikke plass i ett minneområde (grensen er rundt 2 GB).
 * Mukseren skriver fortløpende, og går bare tilbake for å fylle inn størrelsen helt i starten.
 */
export function pieces(): { onData: (d: Uint8Array, pos: number) => void; blob: () => Blob } {
  const HEAD = 1 << 16
  const parts: BlobPart[] = []
  let head: Uint8Array<ArrayBuffer> | null = null
  let cur: Uint8Array<ArrayBuffer>[] = []
  let have = 0
  let end = 0
  const cut = () => {
    if (!cur.length) return
    parts.push(new Blob(cur))
    cur = []
    have = 0
  }
  return {
    onData(d, pos) {
      if (pos === end) {
        const x = d.slice()
        end += x.length
        if (!head) {
          head = x
          return
        }
        cur.push(x)
        have += x.length
        if (have > 8e6) cut()
      } else if (head && pos + d.length <= head.length) head.set(d, pos)
      else {
        // en rettelse rett etter hodet, før noe er lagt i en Blob
        let o = head?.length ?? 0
        for (const c of parts.length ? [] : cur) {
          if (pos >= o && pos + d.length <= o + c.length && pos < HEAD) {
            c.set(d, pos - o)
            return
          }
          o += c.length
        }
        throw new Error('Filen kunne ikke skrives.')
      }
    },
    blob() {
      cut()
      return new Blob([...(head ? [head] : []), ...parts], { type: 'video/mp4' })
    },
  }
}

export function seek(v: HTMLVideoElement, tt: number): Promise<void> {
  return new Promise((r) => {
    const done = () => {
      v.removeEventListener('seeked', done)
      clearTimeout(to)
      r()
    }
    const to = setTimeout(done, 2500)
    v.addEventListener('seeked', done)
    v.currentTime = tt
  })
}

export interface ExportOpts {
  w: number
  h: number
  fps: number
  /** Eksportområde i sekunder (standard: hele prosjektet, 0 til prosjektslutt). */
  from?: number
  to?: number
  /** Kvalitet (bitrate): lav, middels (standard) eller høy. */
  quality?: 'low' | 'mid' | 'high'
  /** Med lyd (standard: ja). */
  audio?: boolean
  M: MediaEls
  getBlob: GetBlob
  /** Gjør medieelementene ved tiden `t` klare (prosjekter med svært mange klipp har dem ikke alle samtidig). */
  need?: (t: number) => Promise<void> | void
  /** Det samme uten å vente eller spole (sanntidsopptak). */
  near?: (t: number) => void
  aborted: () => boolean
  /** Fremdrift: prosent og en norsk tekstmal med variabler ({pct}, {eta}), som oversettes i grensesnittet. */
  onProgress: (pct: number, phase: string, vars?: Record<string, string | number>) => void
}
export interface ExportResult { blob: Blob; audio: string | null; ext?: string; video?: string; dur?: number }

/** Eksportområdet: [fra, til] innenfor 0 og prosjektets slutt. */
export function rangeOf(p: Project, o: Pick<ExportOpts, 'from' | 'to'>, T = totalDur(p)): [number, number] {
  const a = Math.max(0, Math.min(T, o.from ?? 0))
  const b = Math.max(a, Math.min(T, o.to ?? T))
  return [a, b > a + 0.05 ? b : Math.min(T, a + 0.05)]
}

/** Støyfjerningen skjer før lyden mikses: vis fremdrift, og la «Avbryt» virke. */
const cleanHooks = (o: ExportOpts) => ({ aborted: o.aborted, onClean: (pct: number) => o.onProgress(0, 'Fjerner støy … {pct} %', { pct }) })

const QF = { low: 0.55, mid: 1, high: 1.7 } as const

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

/** Reserve uten WebCodecs: spiller prosjektet i sanntid inn i MediaRecorder (MP4 der nettleseren kan, ellers WebM). */
async function exportRealtime(p: Project, o: ExportOpts): Promise<ExportResult> {
  const W = o.w
  const H = o.h
  const fps = Math.min(30, o.fps)
  const [from, to] = rangeOf(p, o)
  const total = to - from
  if (typeof MediaRecorder === 'undefined') throw new Error('Nettleseren kan ikke eksportere video. Bruk Chrome, Edge, Firefox eller Safari.')
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  if (!cv.captureStream) throw new Error('Nettleseren kan ikke eksportere video. Bruk Chrome, Edge, Firefox eller Safari.')
  const ctx = cv.getContext('2d')
  if (!ctx) throw new Error('canvas')
  const stream = cv.captureStream(fps)
  let ac: AudioContext | null = null
  let src: AudioBufferSourceNode | null = null
  o.onProgress(0, 'Lager lydspor …')
  try {
    const ab = o.audio === false ? null : await renderAudio(p, o.getBlob, 48000, to, cleanHooks(o))
    if (ab) {
      ac = new AudioContext({ sampleRate: 48000 })
      const dst = ac.createMediaStreamDestination()
      src = ac.createBufferSource()
      src.buffer = ab
      src.connect(dst)
      for (const t of dst.stream.getAudioTracks()) stream.addTrack(t)
    }
  } catch (e) {
    if (e instanceof Error && e.message === 'abort') throw e
    ac = null
  }
  const types = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
  const mime = types.find((t) => {
    try {
      return MediaRecorder.isTypeSupported(t)
    } catch {
      return false
    }
  }) ?? ''
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: Math.round(W * H * fps * 0.15 * QF[o.quality ?? 'mid']) } : undefined)
  const chunks: Blob[] = []
  rec.ondataavailable = (ev) => {
    if (ev.data.size) chunks.push(ev.data)
  }
  const stopped = new Promise<void>((r) => {
    rec.onstop = () => r()
  })
  const L = layout(p)
  const vids = o.M.vids
  // sanntidsopptak kan ikke vente per bilde: tekstbildene (fontpopupens stil) lages først for hele lengden
  setMdPreview(null)
  for (let tw = from; tw < to; tw += 1 / fps) {
    drawFrame(ctx, W, H, p, o.M, tw, null)
    await mdStyledFlush()
  }
  await o.need?.(from)
  drawFrame(ctx, W, H, p, o.M, from, null)
  rec.start(500)
  src?.start(0, from)
  const stans = () => {
    for (const v of Object.values(vids)) {
      try {
        v.pause()
      } catch {
        // ingenting å stoppe
      }
    }
  }
  stans()
  const film = [
    ...L.flatMap((l) => (l.c.kind === 'video' ? [{ id: l.c.id, c: l.c, start: l.start, end: l.end }] : [])),
    ...p.ov.flatMap((x) => (x.kind === 'video' ? [{ id: x.id, c: x, start: x.start, end: x.start + ovDur(x) }] : [])),
  ]
  let sist = from
  const t0 = performance.now()
  for (;;) {
    if (o.aborted()) {
      stans()
      rec.stop()
      void ac?.close()
      throw new Error('abort')
    }
    const t = from + (performance.now() - t0) / 1000
    if (t >= to) break
    let klar = true
    for (const { id, c, start, end } of film) {
      const v = vids[id]
      if (v?.error) continue
      if (!v?.duration) {
        // ikke lastet ennå (treg maskin)
        if (t >= start && t < end) klar = false
        continue
      }
      const at = (u: number) => Math.min(v.duration - 0.02, srcTime(c, u))
      if (t < start || t >= end) {
        if (!v.paused) v.pause()
        // neste klipp gjøres klart i forkant, så det ikke starter med et tomt bilde
        else if (t < start && t > start - 1 && !v.seeking && Math.abs(v.currentTime - at(0)) > 0.05) v.currentTime = at(0)
        continue
      }
      const tt = at(t - start)
      if (c.rev) {
        // en ny spoling før den forrige er ferdig ville avbrutt den, og bildet ble aldri klart
        if (!v.seeking && Math.abs(v.currentTime - tt) > 0.06) v.currentTime = tt
      } else {
        v.muted = true
        v.playbackRate = c.speed || 1
        if (!v.seeking && Math.abs(v.currentTime - tt) > 0.3) v.currentTime = tt
        if (v.paused && !v.ended) v.play().catch(() => undefined)
      }
      if (v.seeking || v.readyState < 2) klar = false
    }
    // mens en video spoler, blir forrige bilde stående (høyst to sekunder, så en ødelagt video ikke fryser resten)
    if (klar) sist = t
    if (klar || t - sist > 2) drawFrame(ctx, W, H, p, o.M, t, null)
    o.near?.(t)
    const pct = Math.round(((t - from) / total) * 100)
    o.onProgress(pct, 'Tar opp video i sanntid … {pct} %', { pct })
    await new Promise((r) => setTimeout(r, 1000 / fps / 2))
  }
  stans()
  rec.stop()
  await stopped
  void ac?.close().catch(() => undefined)
  const type = (mime || 'video/webm').split(';')[0] ?? 'video/webm'
  const blob = new Blob(chunks, { type })
  if (blob.size < 1024) throw new Error('Filen ble tom. Prøv igjen.')
  return { blob, audio: ac ? 'opus' : null, ext: type === 'video/mp4' ? 'mp4' : 'webm', video: mime || 'video/webm', dur: total }
}

/** Eksporterer prosjektet til MP4, bilde for bilde. Kaster Error('abort') når brukeren avbryter. */
/** H.264-profiler å prøve: 4K i over 30 fps krever nivå 5.2 (avc1.xx0034); 4K i 30 fps nivå 5.1; ellers 4.0/4.2. */
function avcCands(W: number, H: number, fps: number): string[] {
  const big = W * H > 2300000
  if (big && fps > 30) return ['avc1.640034', 'avc1.4d0034']
  return big ? ['avc1.640033', 'avc1.640034', 'avc1.4d0033'] : fps > 30 ? ['avc1.64002a', 'avc1.4d002a', 'avc1.640033'] : ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640033']
}

/**
 * Om nettleseren kan kode video i denne størrelsen og bildefrekvensen med WebCodecs (H.264, ellers VP9 eller AV1).
 * Brukes før 4K · 60 fps: uten støtte eksporteres 4K · 30 fps i stedet for et tungt sanntidsopptak.
 */
export async function canEncode(W: number, H: number, fps: number): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false
  const br = Math.round(W * H * fps * 0.13)
  for (const codec of [...avcCands(W, H, fps), 'vp09.00.40.08', 'vp09.00.51.08', 'av01.0.12M.08', 'av01.0.08M.08']) {
    try {
      const avc = codec.startsWith('avc1') ? { avc: { format: 'avc' as const }, latencyMode: 'quality' as const } : {}
      const r = await VideoEncoder.isConfigSupported({ codec, width: W, height: H, bitrate: br, bitrateMode: 'variable', framerate: fps, ...avc })
      if (r.supported) return true
    } catch {
      // prøv neste
    }
  }
  return false
}

export async function exportMp4(p: Project, o: ExportOpts): Promise<ExportResult> {
  setMdPreview(null) // forhåndsvist font i popupen kommer aldri med i eksporten
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return exportRealtime(p, o)
  const W = o.w
  const H = o.h
  const fps = o.fps
  const [from, to] = rangeOf(p, o)
  const total = to - from
  const nF = Math.max(1, Math.round(total * fps))
  const big = W * H > 2300000
  const Mx = await loadMuxer()
  const cands = avcCands(W, H, fps)
  const br = Math.round(W * H * fps * (big ? 0.13 : 0.2) * QF[o.quality ?? 'mid'])
  let vcfg: VideoEncoderConfig | null = null
  let vcodec = 'avc'
  for (const codec of cands) {
    if (vcfg) break
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width: W, height: H, bitrate: br, bitrateMode: 'variable', latencyMode: 'quality', framerate: fps, avc: { format: 'avc' } })
      if (r.supported && r.config) vcfg = r.config
    } catch {
      // prøv neste
    }
  }
  // Uten H.264-koder (f.eks. Firefox på enkelte systemer): VP9 eller AV1 i samme MP4-beholder.
  // VP9 nivå 5.1 og AV1 nivå 5.2 (12M) dekker 4K i 60 fps; de lavere nivåene prøves først som før
  for (const [codec, name] of [['vp09.00.40.08', 'vp9'], ['av01.0.08M.08', 'av1'], ...(big && fps > 30 ? [['vp09.00.51.08', 'vp9'], ['av01.0.12M.08', 'av1']] as const : [])] as const) {
    if (vcfg) break
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width: W, height: H, bitrate: br, bitrateMode: 'variable', framerate: fps })
      if (r.supported && r.config) {
        vcfg = r.config
        vcodec = name
      }
    } catch {
      // prøv neste
    }
  }
  if (!vcfg) return exportRealtime(p, o)
  let acfg: AudioEncoderConfig | null = null
  let acodec: string | null = null
  if (typeof AudioEncoder !== 'undefined' && o.audio !== false) {
    for (const [codec, name] of [['mp4a.40.2', 'aac'], ['opus', 'opus']] as const) {
      if (acfg) break
      try {
        const r = await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 })
        if (r.supported && r.config) {
          acfg = r.config
          acodec = name
        }
      } catch {
        // prøv neste
      }
    }
  }
  o.onProgress(0, 'Lager lydspor …')
  // lyden mikses fra 0 til slutten av området, og delen fra «fra» kodes (samme miks som i hele prosjektet)
  const ab = acfg ? await renderAudio(p, o.getBlob, 48000, to, cleanHooks(o)) : null
  const s0 = Math.round(from * 48000)
  if (!ab) acfg = null
  const sink = (br / 8) * total > 400e6 ? pieces() : null
  const buf = sink ? null : new Mx.ArrayBufferTarget()
  let err: unknown = null
  const muxer = new Mx.Muxer({
    target: sink ? new Mx.StreamTarget({ onData: sink.onData }) : buf ?? {}, fastStart: sink ? false : 'in-memory', firstTimestampBehavior: 'offset',
    video: { codec: vcodec, width: W, height: H, frameRate: fps },
    ...(acfg && acodec ? { audio: { codec: acodec, numberOfChannels: 2, sampleRate: 48000 } } : {}),
  })
  let chunks = 0
  const watch = { aborted: o.aborted, error: () => err, done: () => chunks }
  const venc = new VideoEncoder({ output: (ch, meta) => { chunks++; muxer.addVideoChunk(ch, meta) }, error: (e) => { err = e } })
  venc.configure(vcfg)
  try {
    if (acfg && ab) {
      const aenc = new AudioEncoder({ output: (ch, meta) => { chunks++; muxer.addAudioChunk(ch, meta) }, error: (e) => { err = e } })
      aenc.configure(acfg)
      const L0 = ab.getChannelData(0)
      const R0 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L0
      const N = 4800
      for (let s = s0; s < ab.length; s += N) {
        const n = Math.min(N, ab.length - s)
        const d = new Float32Array(n * 2)
        d.set(L0.subarray(s, s + n), 0)
        d.set(R0.subarray(s, s + n), n)
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(((s - s0) / 48000) * 1e6), data: d })
        aenc.encode(ad)
        ad.close()
      }
      await flushEncoder(aenc, watch)
      aenc.close()
    }
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H })
    const ctx = cv.getContext('2d') as Ctx2D | null
    if (!ctx) throw new Error('canvas')
    const L = layout(p)
    const t0 = performance.now()
    for (let f = 0; f < nF; f++) {
      if (o.aborted()) throw new Error('abort')
      if (err) throw err instanceof Error ? err : new Error(String(err))
      const t = from + f / fps
      await o.need?.(t)
      for (const l of L) {
        if (l.c.kind !== 'video' || t < l.start || t >= l.end) continue
        const v = o.M.vids[l.c.id]
        if (!v?.duration) continue
        const tt = Math.min(v.duration - 0.02, srcTime(l.c, t - l.start))
        if (Math.abs(v.currentTime - tt) > 0.45 / fps) await seek(v, tt)
      }
      for (const ov of p.ov) {
        if (ov.kind !== 'video' || t < ov.start || t >= ov.start + ovDur(ov)) continue
        const ovv = o.M.vids[ov.id]
        if (!ovv?.duration) continue
        const ot = Math.min(ovv.duration - 0.02, srcTime(ov, t - ov.start))
        if (Math.abs(ovv.currentTime - ot) > 0.45 / fps) await seek(ovv, ot)
      }
      drawFrame(ctx, W, H, p, o.M, t, null)
      // tekst med fontpopupens stil: bilder som manglet (ny tekst, nedtelling, tallrull) lages, og bildet tegnes på nytt
      while (await mdStyledFlush()) drawFrame(ctx, W, H, p, o.M, t, null)
      const fr = new VideoFrame(cv, { timestamp: Math.round((f / fps) * 1e6), duration: Math.round(1e6 / fps) })
      venc.encode(fr, { keyFrame: f % (fps * 2) === 0 })
      fr.close()
      await drainEncoder(venc, 6, watch)
      if (f % 10 === 0) {
        const el = (performance.now() - t0) / 1000
        const left = f > 20 ? (el / f) * (nF - f) : null
        const pct = Math.round((f / nF) * 100)
        if (left !== null) o.onProgress(pct, 'Lager video … {pct} % · ca. {eta} igjen', { pct, eta: fmtEta(left) })
        else o.onProgress(pct, 'Lager video … {pct} %', { pct })
        await tick()
      }
    }
    o.onProgress(100, 'Fullfører filen …')
    await flushEncoder(venc, watch)
    muxer.finalize()
  } finally {
    try {
      venc.close()
    } catch {
      // allerede lukket
    }
  }
  const blob = sink ? sink.blob() : new Blob(buf ? [buf.buffer] : [], { type: 'video/mp4' })
  if (blob.size < 1024) throw new Error('Filen ble tom. Prøv igjen.')
  return { blob, audio: acfg ? acodec : null, video: vcodec === 'avc' ? 'H.264' : vcodec === 'vp9' ? 'VP9' : 'AV1', dur: nF / fps }
}
