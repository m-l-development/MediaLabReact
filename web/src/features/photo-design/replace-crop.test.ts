import { describe, expect, it, vi } from 'vitest'
import type { MediaEntry } from './engine/render'

// bildedekoding finnes ikke i testmiljøet: loadImg gir størrelsen fra blobens navn («WxH»)
vi.mock('./engine/render', async (orig) => {
  const m = await orig<typeof import('./engine/render')>()
  return {
    ...m,
    loadImg: async (b: Blob) => {
      const [w, h] = (await b.text()).split('x').map(Number)
      return { img: {} as never, w, h, url: '', cache: new Map() } as MediaEntry
    },
  }
})

const { PhotoController } = await import('./controller')
const { imageLayer, newDoc } = await import('./engine/model')
type PDeps = import('./controller').PDeps
type ImageLayer = import('./engine/model').ImageLayer

function setup(o: Partial<ImageLayer>, oldDims: { w: number; h: number } | null = { w: 1080, h: 1920 }) {
  const m = new Map<string, string>()
  const deps = {
    storage: { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) },
    t: (p: string) => p,
    confirm: () => true,
    repo: { save: async () => 'p1', list: async () => [] },
    putImage: async () => 'm:put',
  } as unknown as PDeps
  const c = new PhotoController(deps)
  const d = newDoc(1080, 1080, 'blank')
  const L = imageLayer({ id: 'img1', src: 'm:old', x: 540, y: 540, w: 1080, h: 540, cz: 1.25, cx: 0.3, cy: -0.9, ...o })
  d.layers = [...d.layers, L]
  c.openDoc(d, null, true)
  const M = (c as unknown as { M: { media: Map<string, MediaEntry> } }).M
  if (oldDims && L.src) M.media.set(L.src, { img: {} as never, ...oldDims, url: '', cache: new Map() } as MediaEntry)
  const layer = () => c.s.doc!.layers.find((q) => q.id === 'img1') as ImageLayer
  const swap = (w: number, h: number, src = 'm:new') => c.addBlob(new Blob([`${w}x${h}`], { type: 'image/png' }), 'nytt.png', null, src, 'img1')
  return { c, layer, swap }
}

describe('N-02: «Bytt bilde» beholder utsnittet', () => {
  it('samme bildeform gir identisk cz/cx/cy', async () => {
    const { layer, swap } = setup({})
    await swap(540, 960)
    const L = layer()
    expect(L.src).toBe('m:new')
    expect(L.cz).toBe(1.25)
    expect(L.cx).toBeCloseTo(0.3, 9)
    expect(L.cy).toBeCloseTo(-0.9, 9)
    expect([L.srcW, L.srcH]).toEqual([540, 960])
  })

  it('samme bilde på nytt gir identisk utsnitt', async () => {
    const { layer, swap } = setup({})
    await swap(1080, 1920, 'm:old')
    expect([layer().cz, +layer().cx.toFixed(9), +layer().cy.toFixed(9)]).toEqual([1.25, 0.3, -0.9])
  })

  it('annen bildeform: samme motivpunkt (relativt) og samme zoom', async () => {
    const { layer, swap } = setup({})
    await swap(1200, 1600)
    const L = layer()
    expect(L.cz).toBe(1.25)
    expect(L.focus?.y).toBeCloseTo(290.4 / 1920, 6)
    // motivpunktet i det nye bildet (3:4) ligger på samme andel
    const s = Math.max(1080 / 1200, 540 / 1600) * 1.25
    const my = (1600 - 540 / s) / 2
    expect((800 + L.cy * my) / 1600).toBeCloseTo(290.4 / 1920, 6)
  })

  it('tom bildeplass blir midtstilt (0/0/1) som før', async () => {
    const { layer, swap } = setup({ src: null, cz: 1.4, cx: 0.5, cy: 0.5 }, null)
    await swap(1200, 1600)
    expect([layer().cz, layer().cx, layer().cy]).toEqual([1, 0, 0])
    expect(layer().focus).toBeNull()
  })

  it('urørt utsnitt forblir 0/0/1', async () => {
    const { layer, swap } = setup({ cz: 1, cx: 0, cy: 0 })
    await swap(1600, 1200)
    expect([layer().cz, layer().cx, layer().cy]).toEqual([1, 0, 0])
  })

  it('ett angresteg gir det gamle bildet med det gamle utsnittet', async () => {
    const { c, layer, swap } = setup({})
    const steps = () => (c as unknown as { past: unknown[] }).past.length
    const before = steps()
    await swap(1600, 1200)
    expect(steps()).toBe(before + 1)
    c.undo()
    expect(layer().src).toBe('m:old')
    expect([layer().cz, layer().cx, layer().cy]).toEqual([1.25, 0.3, -0.9])
    c.redo()
    expect(layer().src).toBe('m:new')
  })
})
