import { describe, expect, it } from 'vitest'
import { intoView, layerClip, nextOffset, setLayerClip, type LayerClip } from './layer-clip'
import type { PdLayer } from './engine/model'

const clip = (): LayerClip => ({ owner: 'a', stamp: 's', items: [{ L: { id: 'l1', x: 100, y: 100 } as PdLayer, mask: null }], into: null, n: 0 })

describe('kopierte lag', () => {
  it('samme side: forskjøvet for hver kopi; annen side eller etter «Klipp ut»: samme sted først', () => {
    const c = clip()
    expect(nextOffset(c, 'A', new Set(['l1']))).toBe(30)
    expect(nextOffset(c, 'A', new Set(['l1', 'l2']))).toBe(60)
    expect(nextOffset(c, 'B', new Set())).toBe(0)
    expect(nextOffset(c, 'B', new Set())).toBe(30)
  })
  it('et lag som havner utenfor en mindre side, flyttes til midten', () => {
    expect(intoView([{ x: 500, y: 1700 }], 1080, 1080)).toEqual({ dx: 40, dy: -1160 })
    expect(intoView([{ x: 500, y: 1700 }, { x: 10, y: 10 }], 1080, 1080)).toEqual({ dx: 0, dy: 0 })
  })
  it('en annen bruker ser ikke utklippet', () => {
    setLayerClip(clip())
    expect(layerClip('a')).not.toBeNull()
    expect(layerClip('b')).toBeNull()
    setLayerClip(null)
  })
})
