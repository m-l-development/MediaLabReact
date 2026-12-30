import { describe, expect, it } from 'vitest'
import { ThumbController } from './controller'

/** F-10: det Thumbnail melder før eksport (samme metode som eksportvinduet bruker), på en liten stand av dokumentet. */
const run = (o: { bg?: object; layers?: object[]; expT?: boolean; expFmt?: string }) =>
  ThumbController.prototype.missing.call({ s: { doc: { bg: o.bg ?? { type: 'color' }, layers: o.layers ?? [] }, expT: !!o.expT, expFmt: o.expFmt ?? 'png' }, d: { t: (p: string) => p, images: { failed: (x: string) => x === 'borte' } } } as unknown as ThumbController)
const img = (o: object) => ({ type: 'image', name: '', x: 100, y: 100, w: 200, h: 200, rot: 0, op: 1, src: null, ...o })

describe('F-10 Thumbnail', () => {
  it('bakgrunnsbildet meldes når det mangler, men ikke ved gjennomsiktig bakgrunn (JPG har alltid bakgrunn)', () => {
    const bg = { type: 'image', src: 'borte' }
    expect(run({ bg }).missing.lost).toEqual(['Bakgrunn'])
    expect(run({ bg, expT: true }).missing.lost).toEqual([])
    expect(run({ bg, expT: true, expFmt: 'jpg' }).missing.lost).toEqual(['Bakgrunn'])
    expect(run({ bg: { type: 'image', src: 'her' } }).missing.lost).toEqual([])
  })

  it('lag utenfor bildet meldes ikke; et rotert lag som når inn, meldes', () => {
    expect(run({ layers: [img({ x: 1930, y: 90, w: 60, h: 900 })] }).missing.empty).toEqual([])
    expect(run({ layers: [img({ x: 1930, y: 90, w: 60, h: 900, rot: 90 })] }).missing.empty).toEqual(['Bilde'])
    expect(run({ layers: [{ type: 'text', text: 'Hei', font: 'Anton', weight: 400, x: -900, y: 0, w: 300, h: 80, rot: 0, op: 1 }] }).fonts).toEqual([])
  })
})
