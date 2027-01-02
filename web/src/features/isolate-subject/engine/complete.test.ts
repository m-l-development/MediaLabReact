import { describe, expect, it } from 'vitest'
import { fill, fits, parts } from './complete'

const W = 400, H = 300
type Rgb = [number, number, number]
/** Et lyst, loddrett tårn (x 150–250, y 40–300) mot blå himmel. `table`: nedre halvdel er en annen ting med en tydelig kant. */
const inTower = (x: number, y: number) => x >= 150 && x < 250 && y >= 40
const image = (table = false) => {
  const px = new Uint8ClampedArray(W * H * 4)
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) px.set([...(inTower(x, y) ? (table && y < 170 ? [20, 20, 20] : [240, 240, 240]) : [40, 90, 160]) as Rgb, 255], i * 4)
  return px
}
const mask = (f: (x: number, y: number) => number) => {
  const a = new Uint8ClampedArray(W * H)
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) a[i] = f(x, y)
  return a
}
const tower = mask((x, y) => (inTower(x, y) ? 255 : 0))
/** Slik ormbg svarte: sikker nederst, toner ut, og ingenting øverst. */
const faded = mask((x, y) => (inTower(x, y) ? Math.max(0, Math.min(255, (y - 140) * 4)) : 0))

describe('complete: motivet gjøres helt', () => {
  it('en god maske koster ingenting ekstra', () => {
    expect(parts(tower, W, H)).toEqual([])
    expect(parts(mask(() => 0), W, H)).toEqual([])
  })

  it('et tårn som toner ut, får punkter der modellen var sikker, og blir helt', () => {
    const p = parts(faded, W, H)
    expect(p).toHaveLength(1)
    for (const q of p[0]!.more) expect(faded[Math.floor(q.y * H) * W + Math.floor(q.x * W)]).toBeGreaterThan(190)
    expect(p[0]!.more).toHaveLength(3)
    expect(fits(faded, tower, image(), p[0]!.more, W, H)).toBeGreaterThan(0.95)
    const o = fill(faded, [tower], W, H)
    let wrong = 0
    for (let i = 0; i < o.length; i++) if (Math.abs(o[i]! - tower[i]!) > 60) wrong++
    expect(wrong).toBeLessThan(W * H * 0.003)
  })

  it('en annen ting med en kant mellom tas ikke med', () => {
    // modellen er usikker i et smalt felt rundt kanten mellom de to
    const a = mask((x, y) => (inTower(x, y) ? Math.max(0, Math.min(255, (y - 162) * 16)) : 0))
    expect(fits(a, tower, image(true), [{ x: 0.5, y: 0.8, label: 1 }], W, H)).toBe(0)
  })

  it('støy, hele bildet og svar som bommer, brukes ikke', () => {
    const at = parts(faded, W, H)[0]!.more, px = image()
    expect(fits(faded, mask((x, y) => ((x >> 1) + (y >> 1)) % 2 ? 255 : 0), px, at, W, H)).toBe(0)
    expect(fits(faded, mask(() => 255), px, at, W, H)).toBe(0)
    expect(fits(faded, mask((x) => (x < 100 ? 255 : 0)), px, at, W, H)).toBe(0)
  })

  it('uten brukbart svar blir tvilen ja eller nei, ikke et slør', () => {
    const o = fill(faded, [], W, H)
    let half = 0
    for (const v of o) if (v > 25 && v < 230) half++
    expect(half).toBeLessThan(100 * 30)
  })
})
