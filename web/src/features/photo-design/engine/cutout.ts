import { AiSegmenter } from '../../isolate-subject/engine/segment-client'
import type { CutKey } from '../../isolate-subject/engine/segmenter'
import { matted } from '../../isolate-subject/engine/matte'
import { mk } from './render'

/**
 * AI-utklipp i Photo Design (PD-10): Person og hovedmotiv = modellene stemmer sammen (fuse.ts), Objekt = ormbg, lokalt i nettleseren.
 * Gir en maske (hvit med alfa) i bildets størrelse, eller null når modellen ikke fant et tydelig motiv.
 */
export class PhotoCutout {
  private seg = new AiSegmenter()

  async run(src: HTMLCanvasElement, kind: 'person' | 'object' | 'subject', onProgress: (phase: 'model' | 'run', pct: number) => void): Promise<HTMLCanvasElement | null> {
    const key: CutKey = kind === 'person' ? 'people' : kind === 'subject' ? 'subject' : 'fine'
    let phase: 'model' | 'run' = 'model'
    onProgress('model', 0)
    const a = await this.seg.removeBackground(key, src, (p) => {
      phase = p === 'model' ? 'model' : 'run'
      onProgress(phase, 0)
    }, (pct) => onProgress(phase, pct))
    const m = mk(src.width, src.height)
    const g = m.getContext('2d')
    if (!g) return null
    const id = g.createImageData(m.width, m.height)
    const d = id.data
    let n = 0
    for (let i = 0; i < a.length; i++) {
      const v = a[i] ?? 0
      d[i * 4] = 255
      d[i * 4 + 1] = 255
      d[i * 4 + 2] = 255
      d[i * 4 + 3] = v
      if (v > 128) n++
    }
    const f = n / a.length
    if (f < 0.002 || f > 0.998) return null
    g.putImageData(id, 0, 0)
    if (matted.has(a)) matted.add(m)
    return m
  }

  /** Jevnere kant på det brukeren har merket selv (samme maske tilbake når det ikke går). */
  async edge(image: HTMLCanvasElement, mask: HTMLCanvasElement): Promise<HTMLCanvasElement> {
    const g = mask.getContext('2d', { willReadFrequently: true })
    if (!g) return mask
    const id = g.getImageData(0, 0, mask.width, mask.height)
    const a = new Uint8ClampedArray(mask.width * mask.height)
    for (let i = 0; i < a.length; i++) a[i] = id.data[i * 4 + 3] as number
    const o = await this.seg.edge(image, a)
    if (!matted.has(o)) return mask
    const c = mk(mask.width, mask.height)
    for (let i = 0; i < a.length; i++) id.data[i * 4 + 3] = o[i] as number
    c.getContext('2d')?.putImageData(id, 0, 0)
    matted.add(c)
    return c
  }

  /** «Velg objekt» i den felles maskeredigeringen (SlimSAM, hele objektet). */
  select(image: HTMLCanvasElement, x: number, y: number): Promise<Uint8ClampedArray | null> {
    return this.seg.samMask(image, { points: [{ x: x / image.width, y: y / image.height, label: 1 }] }, [], () => undefined, () => undefined, true)
  }

  /** Avbryter det som pågår (run/select avvises med CancelledError). */
  cancel(): void {
    this.seg.cancel()
  }

  dispose(): void {
    this.seg.dispose()
  }
}
