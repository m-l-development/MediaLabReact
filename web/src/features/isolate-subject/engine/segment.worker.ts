/// <reference lib="webworker" />
import type { Mask } from './mask'
import { singleThread } from '../../../services/ai/transformers'
import { makeCanvas } from './raster'
import { Segmenter, type CutKey, type Phase, type SamPrompt, type Size } from './segmenter'

/**
 * Egen tråd for AI-segmenteringen (Segmenter: MODNet, ormbg, SlimSAM). ONNX Runtime bruker WebAssembly-minne som aldri
 * krymper (målt: rundt 1,7 GB etter «Merk i bildet» på et 12 MP-bilde), og i hovedtråden ble det liggende til siden ble
 * lastet på nytt – også etter at verktøyet var lukket. Her frigjøres alt når tråden avsluttes (segment-client.ts).
 */
export type SegRequest =
  | { id: number; op: 'bg'; key: CutKey; bmp: ImageBitmap; size: Size; wasmOnly: boolean }
  | { id: number; op: 'edge'; bmp: ImageBitmap; mask: Mask; size: Size }
  | { id: number; op: 'sam'; imgId: number; bmp: ImageBitmap | null; prompt: SamPrompt; negatives: { x: number; y: number }[]; whole: boolean; size: Size }
  | { id: 0; op: 'forget' }
  /** Avbrutt mens modellen lastes ned: nedlastingen fullføres (nyttig neste gang), men bildet behandles ikke. */
  | { id: number; op: 'drop' }
export type SegReply =
  | { id: number; type: 'phase'; phase: Phase }
  | { id: number; type: 'pct'; pct: number }
  | { id: number; type: 'done'; mask: Mask | null; tired?: boolean }
  | { id: number; type: 'error'; name: string; message: string }

const seg = new Segmenter()
const dropped = new Set<number>()
let cur: { id: number; c: HTMLCanvasElement } | null = null

function canvasOf(bmp: ImageBitmap): HTMLCanvasElement {
  const c = makeCanvas(bmp.width, bmp.height)
  c.getContext('2d')?.drawImage(bmp, 0, 0)
  bmp.close()
  return c
}

self.onmessage = async (ev: MessageEvent<SegRequest & { ios?: boolean }>) => {
  const q = ev.data
  if (q.ios) singleThread()
  if (q.op === 'forget') {
    seg.forgetImage()
    cur = null
    return
  }
  if (q.op === 'drop') {
    dropped.add(q.id)
    return
  }
  const post = (r: SegReply, t: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(r, t)
  const phase = (p: Phase) => {
    if (dropped.has(q.id)) throw new Error('avbrutt')
    post({ id: q.id, type: 'phase', phase: p })
  }
  const pct = (n: number) => post({ id: q.id, type: 'pct', pct: n })
  try {
    let mask: Mask | null
    if (q.op === 'bg') {
      const { key } = q
      mask = key === 'subject' || key === 'people'
        ? await seg.cutout(key, canvasOf(q.bmp), phase, pct, q.size)
        : await seg.removeBackground(key, canvasOf(q.bmp), phase, pct, q.size, q.wasmOnly)
    }
    else if (q.op === 'edge') mask = await seg.edge(canvasOf(q.bmp), q.mask, phase, pct, q.size)
    else {
      if (q.bmp) {
        cur = { id: q.imgId, c: canvasOf(q.bmp) }
        seg.forgetImage()
      }
      if (!cur || cur.id !== q.imgId) throw new Error('Bildet mangler i AI-tråden')
      mask = await seg.samMask(cur.c, q.prompt, q.negatives, phase, pct, q.whole, q.size)
    }
    post({ id: q.id, type: 'done', mask, tired: seg.tired || (!!q.ios && q.op === 'edge') || (!!q.ios && q.op === 'bg' && q.key !== 'fine' && q.key !== 'fast') }, mask ? [mask.buffer] : [])
  } catch (e) {
    post({ id: q.id, type: 'error', name: e instanceof Error ? e.name : 'Error', message: e instanceof Error ? e.message : String(e) })
  }
}
