import { describe, expect, it } from 'vitest'
import { fuse, hasPeople, isolated } from './fuse'

const W = 100, H = 60
/** En maske med firkanter: [x0, y0, x1, y1, styrke]. */
const mask = (...r: [number, number, number, number, number][]) => {
  const a = new Uint8ClampedArray(W * H)
  for (const [x0, y0, x1, y1, v] of r) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[y * W + x] = v
  return a
}
const at = (a: Uint8ClampedArray, x: number, y: number) => a[y * W + x]

describe('modellene stemmer sammen', () => {
  // kroppen ser alle; armen ser bare person-modellene; glasset ser bare ormbg; flagget bare MODNet; hår i bakgrunnen bare personmodellen
  const o = mask([10, 10, 40, 60, 255], [40, 30, 45, 40, 255], [10, 50, 40, 60, 110], [60, 0, 70, 5, 110])
  const n = mask([10, 10, 40, 60, 255], [40, 10, 60, 16, 255], [70, 30, 90, 60, 255])
  const q = mask([10, 10, 40, 60, 255], [40, 10, 60, 16, 255], [90, 0, 98, 12, 255])
  const a = fuse(o, n, q, W, H)
  it('legger til det ormbg mistet, når de to andre er enige', () => expect(at(a, 50, 12)).toBe(255))
  it('beholder det folk holder', () => expect(at(a, 42, 35)).toBe(255))
  it('det ormbg er usikker på, blir helt eller borte', () => {
    expect(at(a, 20, 55)).toBe(255)
    expect(at(a, 65, 2)).toBe(0)
  })
  it('det bare én tilleggsmodell så, tas ikke med', () => {
    expect(at(a, 80, 45)).toBe(0)
    expect(at(a, 94, 5)).toBe(0)
  })
  it('«Person» tar bort løse deler uten mennesker', () => {
    const dog = mask([10, 10, 40, 60, 255], [60, 30, 95, 60, 255])
    const p = mask([10, 10, 40, 60, 255])
    expect(at(fuse(dog, p, p, W, H), 80, 45)).toBe(255)
    expect(at(fuse(dog, p, p, W, H, true), 80, 45)).toBe(0)
    expect(at(fuse(dog, p, p, W, H, true), 20, 30)).toBe(255)
  })
  it('«Person» tar bort puten inntil personen, men beholder det personen holder', () => {
    const m = mask([10, 10, 40, 60, 255], [40, 30, 60, 50, 255], [10, 10, 15, 15, 130])
    const only = mask([10, 10, 40, 60, 255], [10, 10, 15, 15, 0])
    const near = mask([10, 10, 40, 60, 255], [40, 30, 60, 50, 117])
    expect(at(fuse(m, only, near, W, H), 50, 40)).toBe(255)
    expect(at(fuse(m, only, near, W, H, true), 50, 40)).toBe(0)
    expect(at(fuse(mask([10, 10, 45, 60, 255]), only, mask([10, 10, 45, 60, 230]), W, H, true), 43, 40)).toBe(255)
  })
  it('flekker tas bort, også på store bilder', () => {
    const big = new Uint8ClampedArray(1200 * 900)
    for (let y = 100; y < 800; y++) for (let x = 100; x < 700; x++) big[y * 1200 + x] = 255
    for (let y = 50; y < 60; y++) for (let x = 1000; x < 1010; x++) big[y * 1200 + x] = 255
    isolated(big, 1200, 900, null)
    expect([big[55 * 1200 + 1005], big[400 * 1200 + 400]]).toEqual([0, 255])
  })
  it('uten mennesker i bildet', () => {
    expect(hasPeople(mask([0, 0, 3, 3, 255]))).toBe(false)
    expect(hasPeople(q)).toBe(true)
  })
})
