/// <reference lib="webworker" />
import { loadTransformers, progressTracker, singleThread, type OnnxModelLike, type TransformersLib } from '../../../services/ai/transformers'

/**
 * Egen tråd for MODNet (Apache 2.0) til tekst bak personen i video. Samme modellfil som «Person» i de andre verktøyene,
 * så den lastes ikke ned to ganger. Modellen kjøres direkte på utsnittet vi sender: den vanlige veien skalerer alt til
 * 512 på korteste side, og det er for tregt når hvert bilde i en video skal gjennom.
 */
export type PersonRequest = { op: 'load'; gpu: boolean; ios: boolean } | { op: 'run'; id: number; px: Uint8ClampedArray; w: number; h: number }
export type PersonReply = { type: 'pct'; pct: number } | { type: 'ready' } | { type: 'mask'; id: number; m: Uint8ClampedArray } | { type: 'error'; message: string }

let T: TransformersLib | null = null
let net: OnnxModelLike | null = null

self.onmessage = async (ev: MessageEvent<PersonRequest>) => {
  const q = ev.data
  const post = (r: PersonReply, t: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(r, t)
  try {
    if (q.op === 'load') {
      if (q.ios) singleThread()
      T = await loadTransformers()
      net = await T.AutoModel.from_pretrained('Xenova/modnet', { config: { model_type: 'modnet' }, subfolder: 'onnx', model_file_name: 'model', dtype: 'fp32', device: q.gpu ? 'webgpu' : 'wasm', progress_callback: progressTracker((pct) => post({ type: 'pct', pct })) })
      post({ type: 'ready' })
      return
    }
    if (!T || !net) throw new Error('Modellen er ikke lastet')
    const n = q.w * q.h
    const x = new Float32Array(n * 3)
    for (let i = 0, o = 0; i < n; i++, o += 4) for (let k = 0; k < 3; k++) x[k * n + i] = (q.px[o + k] as number) / 127.5 - 1
    const out = Object.values(await net({ input: new T.Tensor('float32', x, [1, 3, q.h, q.w]) }))[0]?.data
    if (!out || out.length !== n) throw new Error('Tomt svar fra modellen')
    const m = new Uint8ClampedArray(n)
    for (let i = 0; i < n; i++) m[i] = (out[i] as number) * 255
    post({ type: 'mask', id: q.id, m }, [m.buffer])
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
