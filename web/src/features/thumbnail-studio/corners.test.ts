import { describe, expect, it } from 'vitest'
import type { LayerPatch } from './controller'
import { cornerCtrl } from './ctrl-defs'
import type { ImageLayer, Layer, ShapeLayer } from './engine/model'
import thumbs from './engine/templates/thumbs.json'

/** F-05 QA: «Hjørner» på lag med malens egne hjørner (`radii`) skal runde, vise riktig verdi og bli stående. */
const layers = (thumbs as unknown as { doc: { layers: Layer[] } }[]).flatMap((t) => t.doc.layers)
  .filter((l): l is ImageLayer | ShapeLayer => (l.type === 'shape' || l.type === 'image') && !!l.radii?.length)

function move(l: ImageLayer | ShapeLayer, v: number): ImageLayer | ShapeLayer {
  let out = l
  const k = cornerCtrl(l, (p: LayerPatch) => { out = { ...l, ...p } as typeof l })
  if (k.k !== 'slider') throw new Error('glider')
  k.set(v)
  return out
}
const rounded = (l: ImageLayer | ShapeLayer) => l.radii?.length === 8 || (l.type === 'image' ? l.shape : l.kind) === 'rounded'

describe('Thumbnail: glideren «Hjørner» på malenes egne hjørner', () => {
  it('alle mallag: hjørnene rundes, firkantede hjørner forblir firkantet, og glideren blir stående', () => {
    expect(layers.length).toBeGreaterThan(400)
    for (const l of layers) {
      const was = l.radii as number[]
      let q = move(l, 80)
      expect(rounded(q)).toBe(true)
      if (was.some((x) => x > 0) && was.some((x) => x <= 0)) {
        expect(q.radii).toEqual(was.map((x) => (x > 0 ? 80 : 0)))
        q = move(move(q, 1), 60)
        expect(q.radii).toEqual(was.map((x) => (x > 0 ? 60 : 0)))
      } else expect(q.radii).toEqual(Array(8).fill(80))
      // samme område før, under og etter draingen
      const span = (x: typeof l) => { const k = cornerCtrl(x, () => undefined); return k.k === 'slider' ? [k.min, k.max] : [] }
      expect(span(q)).toEqual(span(l))
    }
  })
  it('viser malens radius, ikke 0', () => {
    for (const l of layers) {
      const k = cornerCtrl(l, () => undefined)
      if (k.k !== 'slider') continue
      expect(k.val).toBe(Math.min(k.max, Math.round(Math.max(...(l.radii as number[])))))
    }
  })
})
