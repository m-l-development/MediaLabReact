import { describe, expect, it } from 'vitest'
import { canCopyImage, fitScale, LAYER_MAX_PX, layerFileName, rotatedRect, shadowReach, unionRect } from './layer-export'
import { photoExportIds } from '../../features/photo-design/engine/layer-export'
import { shapeLayer, textLayer } from '../../features/photo-design/engine/model'
import { thumbExportIds } from '../../features/thumbnail-studio/engine/layer-export'
import { L } from '../../features/thumbnail-studio/engine/model'

describe('lag som bilde – hjelpefunksjoner', () => {
  it('filnavn: bare a–z, 0–9 og bindestrek, med æøå', () => {
    expect(layerFileName('Påskekonsert 2027', 'Tittel – Ære', 'png')).toBe('paskekonsert-2027-tittel-aere.png')
    expect(layerFileName('', '', 'webp')).toBe('lag.webp')
    expect(layerFileName(null, 'Bilde', 'png')).toBe('bilde.png')
  })

  it('rotert boks: 90° bytter bredde og høyde, 45° gir diagonalen', () => {
    expect(rotatedRect(100, 50, 200, 40, 90)).toEqual({ x0: 80, y0: -50, x1: 120, y1: 150 })
    const r = rotatedRect(0, 0, 100, 100, 45)
    expect(r.x1 - r.x0).toBeCloseTo(Math.SQRT2 * 100, 6)
  })

  it('union og skyggerekkevidde (innvendige skygger teller ikke)', () => {
    expect(unionRect([{ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: -5, y0: 4, x1: 8, y1: 20 }])).toEqual({ x0: -5, y0: 0, x1: 10, y1: 20 })
    expect(unionRect([])).toBeNull()
    expect(shadowReach([{ x: 30, y: 40, b: 10, s: 5 }, { x: 500, y: 0, b: 0, inset: true }])).toBeCloseTo(50 + 16 + 5, 6)
    expect(shadowReach(null)).toBe(0)
  })

  it('skala innenfor minnebudsjettet (iOS: 4096² piksler)', () => {
    expect(fitScale(2, 500, 300)).toBe(2)
    const s = fitScale(4, 4000, 4000)
    expect(4000 * s * 4000 * s).toBeLessThanOrEqual(LAYER_MAX_PX + 1)
    expect(fitScale(4, 20000, 10, LAYER_MAX_PX, 16384) * 20000).toBeLessThanOrEqual(16384 + 1e-6)
  })

  it('utklippstavle uten ClipboardItem (eldre Firefox, jsdom): ikke støttet', () => {
    expect(canCopyImage()).toBe(typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write)
  })
})

describe('hvilke lag som eksporteres', () => {
  it('Photo: gruppe → hele gruppen; markering → markeringen; ellers laget; skjult → ingenting', () => {
    const a = shapeLayer({ id: 'a', grp: 'g' })
    const b = textLayer({ id: 'b', grp: 'g' })
    const c = shapeLayer({ id: 'c' })
    const d = shapeLayer({ id: 'd' })
    const h = shapeLayer({ id: 'h', hidden: true })
    const doc = { layers: [a, b, c, d, h] }
    expect(photoExportIds(doc, 'b', [])).toEqual(['a', 'b'])
    expect(photoExportIds(doc, 'c', ['c', 'd'])).toEqual(['c', 'd'])
    expect(photoExportIds(doc, 'c', ['d', 'a'])).toEqual(['c'])
    expect(photoExportIds(doc, 'h', [])).toEqual([])
    expect(photoExportIds(doc, 'x', [])).toEqual([])
  })

  it('Thumbnail: markering → markeringen; ellers laget med koblede lag', () => {
    const a = L('shape', { id: 'a' })
    const b = L('text', { id: 'b', link: 'a' })
    const c = L('shape', { id: 'c' })
    const doc = { layers: [a, b, c] }
    expect(thumbExportIds(doc, 'a', [])).toEqual(['a', 'b'])
    expect(thumbExportIds(doc, 'b', [])).toEqual(['b'])
    expect(thumbExportIds(doc, 'c', ['a', 'c'])).toEqual(['a', 'c'])
    expect(thumbExportIds(doc, 'c', ['a', 'b'])).toEqual(['c'])
  })
})
