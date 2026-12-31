/**
 * Motion design – eksport av bare lyden (podkast av talen, musikk til andre): M4A (AAC) eller WAV.
 * Samme miks som i videoen (volum, toning, demping, støyfjerning). Alt skjer i nettleseren.
 */
import { renderAudio, toWav, type AudioGap, type GetBlob } from './audio'
import { loadMuxer, rangeOf, type ExportOpts } from './export'
import { breathe } from './denoise'
import { audioDur, type Project } from './model'

/** Tale = M4A i mono (liten fil), musikk = M4A i stereo, wav = ukomprimert stereo. */
export type AudioFormat = 'speech' | 'music' | 'wav'
const SR = 48000
const RATE = { speech: 96000, music: 192000 } as const

export interface AudioExportOpts extends Pick<ExportOpts, 'from' | 'to' | 'aborted' | 'onProgress'> {
  format: AudioFormat
  getBlob: GetBlob
}
export interface AudioExportResult {
  blob: Blob
  ext: 'm4a' | 'wav'
  dur: number
  /** M4A var valgt, men nettleseren kan ikke lage AAC: filen ble WAV. */
  fell: boolean
  /** Filer som er med i prosjektet, men som det ikke fantes lyd i. */
  silent: string[]
}
/** Lyden i en fil kunne ikke leses, så lydfilen ville manglet noe. */
export class AudioGapError extends Error {
  readonly media: string
  readonly why: AudioGap
  constructor(media: string, why: AudioGap) {
    super('gap')
    this.media = media
    this.why = why
  }
}

/** Forklaring som vises som den er (ikke en teknisk feil). */
export class AudioNote extends Error {}

async function aacConfig(format: 'speech' | 'music'): Promise<AudioEncoderConfig | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null
  try {
    const r = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: SR, numberOfChannels: format === 'speech' ? 1 : 2, bitrate: RATE[format] })
    return r.supported && r.config ? r.config : null
  } catch {
    return null
  }
}

export async function exportAudio(p: Project, o: AudioExportOpts): Promise<AudioExportResult> {
  const [from, to] = rangeOf(p, o, audioDur(p))
  const cfg = o.format === 'wav' ? null : await aacConfig(o.format)
  const mono = o.format === 'speech'
  const silent = new Set<string>()
  let gap: AudioGapError | null = null
  o.onProgress(0, 'Lager lydspor …')
  let ab: AudioBuffer | null
  let watch: ReturnType<typeof setInterval> | undefined
  // dekoding og miksing kan ikke stoppes midt i; «Avbryt» svarer likevel med en gang
  const stopped = new Promise<never>((_, rej) => { watch = setInterval(() => o.aborted() && rej(new Error('abort')), 150) })
  try {
    ab = await Promise.race([stopped, renderAudio(p, o.getBlob, SR, to, {
      mono, aborted: o.aborted,
      onClean: (pct) => o.onProgress(Math.round(pct / 2), 'Fjerner støy … {pct} %', { pct }),
      onGap: (id, why) => {
        if (why === 'silent') silent.add(id)
        else gap ??= new AudioGapError(id, why)
      },
    })])
  } catch (e) {
    if (e instanceof Error && e.message === 'abort') throw e
    // nettleseren fikk ikke satt av nok minne til så lang lyd
    throw new AudioNote('Lyden er for lang for minnet på denne enheten. Lukk andre faner og velg «Tale», eller del opp opptaket i kortere filer.', { cause: e })
  } finally {
    clearInterval(watch)
  }
  if (gap) throw gap as AudioGapError
  if (o.aborted()) throw new Error('abort')
  if (!ab) throw new AudioNote('Det er ingen lyd i dette prosjektet.')
  const s0 = Math.min(ab.length, Math.round(from * SR))
  const dur = (ab.length - s0) / SR
  if (!cfg) {
    o.onProgress(90, 'Fullfører filen …')
    return { blob: toWav(ab, true, s0), ext: 'wav', dur, fell: o.format !== 'wav', silent: [...silent] }
  }
  const Mx = await loadMuxer()
  const target = new Mx.ArrayBufferTarget()
  const C = mono ? 1 : 2
  const muxer = new Mx.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', audio: { codec: 'aac', numberOfChannels: C, sampleRate: SR } })
  let err: unknown = null
  const enc = new AudioEncoder({ output: (ch, meta) => muxer.addAudioChunk(ch, meta), error: (e) => { err = e } })
  try {
    enc.configure(cfg)
    const chs = Array.from({ length: C }, (_, i) => (ab as AudioBuffer).getChannelData(i))
    const N = 4800
    for (let s = s0, k = 0; s < ab.length; s += N, k++) {
      if (o.aborted()) throw new Error('abort')
      if (err) throw err instanceof Error ? err : new Error(String(err))
      const n = Math.min(N, ab.length - s)
      const d = new Float32Array(n * C)
      chs.forEach((c, i) => d.set(c.subarray(s, s + n), i * n))
      const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: C, timestamp: Math.round(((s - s0) / SR) * 1e6), data: d })
      enc.encode(ad)
      ad.close()
      while (enc.encodeQueueSize > 40 && !err) await breathe()
      if (k % 50 === 0) {
        const pct = 50 + Math.round(((s - s0) / (ab.length - s0)) * 49)
        o.onProgress(pct, 'Lager lydfilen … {pct} %', { pct })
        await breathe()
      }
    }
    await enc.flush()
    if (err) throw err instanceof Error ? err : new Error(String(err))
    muxer.finalize()
  } finally {
    if (enc.state !== 'closed') enc.close()
  }
  return { blob: new Blob([target.buffer], { type: 'audio/mp4' }), ext: 'm4a', dur, fell: false, silent: [...silent] }
}
