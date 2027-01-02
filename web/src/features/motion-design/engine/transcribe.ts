/**
 * Motion design – undertekster med AI (Whisper i nettleseren, via den felles transformers.js-lasteren).
 * Lyden hentes fra videoklippene, mikses til mono 16 kHz og gjøres om til tekst lokalt. Ingenting sendes over nett;
 * bare talemodellen lastes ned første gang.
 *
 * Selve gjenkjenningen kjøres i en egen tråd (transcribe.worker.ts) som avsluttes når teksten er ferdig, så modellens
 * minne frigjøres (før ble en ny modell liggende i hovedtråden for hver kjøring). Uten Worker (tester) kjøres den her.
 */
import { hasWebGpu, isIos, keepStored, loadTransformers, progressTracker, type ProgressCallback } from '../../../services/ai/transformers'
import { CancelledError } from '../../isolate-subject/engine/segment-client'
import { renderAudio, type GetBlob } from './audio'
import { totalDur, uid, type Project, type Sub } from './model'
import { subsFromWords, type SpokenWord } from './subs'
import type { AsrReply, AsrRequest } from './transcribe.worker'

export interface AsrChunk { timestamp?: [number | null, number | null]; text?: string }
type Asr = (audio: Float32Array, o: { language: string; task: 'transcribe'; return_timestamps: true | 'word'; chunk_length_s: number; stride_length_s: number; streamer: { put(): void; end(): void } }) => Promise<{ chunks?: AsrChunk[] }>
type AsrPipeline = (task: 'automatic-speech-recognition', model: string, o: { device: string; dtype: string | Record<string, string>; progress_callback?: ProgressCallback }) => Promise<Asr>

export const WHISPER_MODELS = [
  ['onnx-community/whisper-base', 'Rask', 'Mindre modell (ca. 80 MB), raskere'],
  ['onnx-community/whisper-small', 'Nøyaktig', 'Større modell (ca. 250 MB), bedre på norsk'],
] as const

/** Utgavene av modellene som også måler når hvert ord sies (samme modell og størrelse, med oppmerksomheten som utdata). */
export const wordModel = (model: string): string => `${model}_timestamped`

const RATE = 16000
const CHUNK_S = 30
const STRIDE_S = 5
/** Så lenge uten livstegn fra tråden før den regnes som låst. Med WebGPU prøves WASM etterpå. */
export const SILENT_GPU_MS = 60_000
export const SILENT_MS = 180_000

/** Antall biter Whisper deler lyden i (30 s med 5 s overlapp på hver side), til fremdriften. */
export function asrChunks(samples: number): number {
  const jump = RATE * (CHUNK_S - 2 * STRIDE_S)
  return 1 + Math.max(0, Math.ceil((samples - RATE * CHUNK_S) / jump))
}

/** Talegjenkjenningen (samme i tråden og direkte): laster modellen (WebGPU, ellers WASM) og gir tekstbitene. */
export async function asr(pipeline: AsrPipeline, audio: Float32Array, lang: string, model: string, onPct: (pct: number) => void, onListening: (pct: number) => void, gpu: boolean, words = false): Promise<AsrChunk[]> {
  const cb = progressTracker(onPct)
  const mk = (dev: string) => pipeline('automatic-speech-recognition', model, { device: dev, dtype: dev === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8', progress_callback: cb })
  let pipe: Asr
  try {
    pipe = await mk(gpu ? 'webgpu' : 'wasm')
  } catch (e) {
    if (!gpu) throw e
    pipe = await mk('wasm')
  }
  onListening(0)
  const n = asrChunks(audio.length)
  let done = 0
  let last = 0
  const r = await pipe(audio, { language: lang, task: 'transcribe', return_timestamps: words ? 'word' : true, chunk_length_s: CHUNK_S, stride_length_s: STRIDE_S,
    streamer: {
      // hvert ord er et livstegn (høyst ett per sekund), hver ferdig bit er fremdrift
      put: () => {
        if (Date.now() - last < 1000) return
        last = Date.now()
        onListening(Math.round((100 * done) / n))
      },
      end: () => onListening(Math.round((100 * ++done) / n)),
    },
  })
  return r.chunks ?? []
}

/** WebGPU låste seg i tråden: prøv på nytt med WASM. */
class SilentGpuError extends Error {}

function inWorker(audio: Float32Array, lang: string, model: string, gpu: boolean, words: boolean, onPct: (pct: number) => void, onListening: (pct: number) => void, signal?: AbortSignal): Promise<AsrChunk[]> {
  const w = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<AsrChunk[]>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let listening = false
    const end = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      w.terminate()
    }
    const stop = () => {
      end()
      reject(new CancelledError())
    }
    const alive = () => {
      clearTimeout(timer)
      const onGpu = gpu && listening
      timer = setTimeout(() => {
        end()
        reject(onGpu ? new SilentGpuError() : new Error('AI-en stoppet opp. Prøv igjen.'))
      }, onGpu ? SILENT_GPU_MS : SILENT_MS)
    }
    signal?.addEventListener('abort', stop)
    alive()
    w.onmessage = (ev: MessageEvent<AsrReply>) => {
      const m = ev.data
      if (m.type === 'listening') listening = true
      alive()
      if (m.type === 'pct') onPct(m.pct)
      else if (m.type === 'listening') onListening(m.pct)
      else {
        end()
        if (m.type === 'done') resolve(m.chunks)
        else reject(new Error(m.message))
      }
    }
    w.onerror = (e) => {
      end()
      reject(new Error(e.message || 'Talegjenkjenningen stoppet'))
    }
    w.postMessage({ audio, lang, model: words ? wordModel(model) : model, gpu, words, ios: isIos() } satisfies AsrRequest)
  })
}

/**
 * WebGPU når den faktisk lar seg starte, ellers (eller når den låser seg eller feiler) WASM i en ny tråd. Ordene måles
 * hver for seg; går ikke det på denne enheten, brukes den vanlige modellen med tid per setning som siste utvei.
 * iPhone og iPad har lite minne: ordene måles bare med den minste modellen der.
 */
async function runAsr(audio: Float32Array, lang: string, model: string, onPct: (pct: number) => void, onListening: (pct: number) => void, signal?: AbortSignal): Promise<{ chunks: AsrChunk[]; words: boolean }> {
  const gpu = await hasWebGpu()
  if (signal?.aborted) throw new CancelledError()
  const canWords = !(isIos() && /small/.test(model))
  const tries: [boolean, boolean][] = [...(canWords ? [...(gpu ? [[true, true]] : []), [false, true]] : gpu ? [[true, false]] : []), [false, false]] as [boolean, boolean][]
  let last: unknown
  for (const [g, words] of tries) {
    try {
      return { chunks: await inWorker(audio, lang, model, g, words, onPct, onListening, signal), words }
    } catch (e) {
      if (e instanceof CancelledError) throw e
      last = e
    }
  }
  throw last
}

/** Ordene med gyldig tid. Mangler slutten, varer ordet til det neste. */
export function spoken(chunks: readonly AsrChunk[]): SpokenWord[] {
  const out: SpokenWord[] = []
  for (const [i, ch] of chunks.entries()) {
    const start = ch.timestamp?.[0]
    if (typeof start !== 'number' || !ch.text?.trim()) continue
    const next = chunks[i + 1]?.timestamp?.[0]
    out.push({ text: ch.text, start, end: ch.timestamp?.[1] ?? (typeof next === 'number' ? Math.min(next, start + 1) : start + 0.5) })
  }
  return out
}

export async function transcribe(p: Project, getBlob: GetBlob, o: { lang: string; model: string; signal?: AbortSignal; onProgress: (msg: string, vars?: Record<string, string | number>) => void }): Promise<Sub[]> {
  const total = totalDur(p)
  o.onProgress('Henter lyd fra klippene …')
  // «Avbryt» virker med en gang, også mens lyden hentes
  const stopped = new Promise<never>((_, reject) => o.signal?.addEventListener('abort', () => reject(new CancelledError()), { once: true }))
  const buf = await Promise.race([renderAudio(p, getBlob, 16000, total, { noMusic: true, mono: true, raw: true }), stopped])
  if (o.signal?.aborted) throw new CancelledError()
  if (!buf) throw new Error('Fant ingen lyd i videoklippene.')
  keepStored()
  o.onProgress('Starter talemodellen …')
  const onPct = (pct: number) => (pct ? o.onProgress('Laster ned talemodellen … {pct} %', { pct }) : o.onProgress('Starter talemodellen …'))
  const onListening = (pct: number) => (pct ? o.onProgress('Lytter og skriver … {pct} %', { pct }) : o.onProgress('Lytter og skriver … dette kan ta litt tid'))
  // kopi av lyden (bufferen eies av lydkonteksten)
  const audio = Float32Array.from(buf.getChannelData(0))
  const { chunks, words: timed } = typeof Worker !== 'undefined'
    ? await runAsr(audio, o.lang, o.model, onPct, onListening, o.signal)
    : { words: false, chunks: await asr((await loadTransformers()).pipeline as unknown as AsrPipeline, audio, o.lang, o.model, onPct, onListening, await hasWebGpu()) }
  if (timed) return subsFromWords(spoken(chunks), () => uid('s'))
  const out: Sub[] = []
  for (const ch of chunks) {
    const s = ch.timestamp?.[0] ?? 0
    const e = ch.timestamp?.[1] ?? s + 3
    const tx = String(ch.text || '').trim()
    if (!tx || e <= s) continue
    const words = tx.split(/\s+/)
    const parts = Math.max(1, Math.ceil(tx.length / 84))
    const per = Math.ceil(words.length / parts)
    const d = (e - s) / parts
    for (let i = 0; i < parts; i++) out.push({ id: uid('s'), start: s + d * i, end: s + d * (i + 1), text: words.slice(i * per, (i + 1) * per).join(' ') })
  }
  return out
}
