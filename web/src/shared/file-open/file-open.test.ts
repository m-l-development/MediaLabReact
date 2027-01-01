import { describe, expect, it } from 'vitest'
import { foreignKind } from './kind'
import { planPsd, type Pixels, type PsdLayer } from './psd-plan'

const px = (w: number, h: number, a = 255): Pixels => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 3; i < data.length; i += 4) data[i] = a
  return { width: w, height: h, data }
}
const alpha = (l: { px: { width: number; data: Uint8ClampedArray } }, x: number, y: number) => l.px.data[(y * l.px.width + x) * 4 + 3]
const plan = (children: PsdLayer[]) => planPsd({ width: 100, height: 100, children })

describe('åpne filer fra andre programmer', () => {
  it('kjenner igjen HEIC, PDF og PSD også uten filtype', () => {
    expect(['IMG_1.HEIC', 'a.heif', 'b.pdf', 'c.psd', 'd.jpg', 'e'].map((name) => foreignKind({ name, type: '' }))).toEqual(['heic', 'heic', 'pdf', 'psd', null, null])
    expect(foreignKind({ name: 'x', type: 'image/vnd.adobe.photoshop' })).toBe('psd')
    // en JPG som bare heter .heic (telefoner gjør dette) er en JPG
    expect(foreignKind({ name: 'x.heic', type: 'image/jpeg' })).toBeNull()
  })

  it('beholder plass, rekkefølge, gjennomsiktighet, blanding og skjulte lag', () => {
    const p = plan([
      { name: 'a', left: 0, top: 0, imageData: px(10, 10) },
      { name: 'g', opacity: 0.5, hidden: true, children: [{ name: 'b', left: 20, top: 30, opacity: 0.5, blendMode: 'multiply', imageData: px(4, 4) }] },
      { name: 'tom', imageData: px(4, 4, 0) },
    ])
    expect(p.layers.map((l) => [l.name, l.left, l.top, l.op, l.blend, l.hidden, l.group])).toEqual([['a', 0, 0, 1, 'source-over', false, null], ['b', 20, 30, 0.25, 'multiply', true, 1]])
    expect(p.lossy).toBe(false)
  })

  it('maske og klippemaske brennes inn', () => {
    const p = plan([
      { name: 'base', left: 10, top: 0, imageData: px(10, 10) },
      { name: 'klippet', clipping: true, left: 0, top: 0, imageData: px(30, 10) },
      { name: 'maske', left: 0, top: 0, imageData: px(10, 10), mask: { left: 0, top: 0, defaultColor: 0, imageData: { width: 5, height: 10, data: new Uint8ClampedArray(200).fill(255) } } },
    ])
    const [, k, m] = p.layers
    expect([alpha(k!, 5, 5), alpha(k!, 15, 5), alpha(k!, 25, 5)]).toEqual([0, 255, 0])
    expect([alpha(m!, 2, 2), alpha(m!, 7, 2)]).toEqual([255, 0])
  })

  it('sier fra når effekter og justeringslag ikke følger med', () => {
    expect(plan([{ imageData: px(2, 2), effects: { scale: 1, dropShadow: [{ enabled: true }] } }]).lossy).toBe(true)
    expect(plan([{ imageData: px(2, 2), effects: { scale: 1, dropShadow: [{ enabled: false }] } }]).lossy).toBe(false)
    expect(plan([{ adjustment: { type: 'levels' } }])).toEqual({ layers: [], lossy: true })
  })

  it('16-bits farger regnes ned til 8', () => {
    const d = new Uint16Array([65535, 32768, 0, 65535])
    expect([...plan([{ imageData: { width: 1, height: 1, data: d } }]).layers[0]!.px.data]).toEqual([255, 128, 0, 255])
  })
})
