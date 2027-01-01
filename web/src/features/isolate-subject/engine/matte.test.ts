import { describe, expect, it } from 'vitest'
import { cleanEdge, crisp, edgeInput, edgeMask, trimap } from './matte'

describe('kanten på utklippet', () => {
  const W = 100, H = 40
  const half = new Uint8ClampedArray(W * H).map((_, i) => (i % W < 50 ? 255 : 0))
  it('feltet er smalt: litt inn i motivet, lenger ut i bakgrunnen', () => {
    const t = trimap(half, W, H)
    const row = Array.from(t.slice(0, W))
    expect([row[10], row[90]]).toEqual([255, 0])
    expect([row.indexOf(128), row.lastIndexOf(128)]).toEqual([48, 52])
  })
  it('det modellen er usikker på inne i flaten, er også med', () => {
    const a = half.slice()
    a[20 * W + 20] = 120
    expect(trimap(a, W, H)[20 * W + 20]).toBe(128)
  })
  it('bildet fylles ut til hele 32-deler, og svaret legges tilbake på riktig plass', () => {
    const px = new Uint8ClampedArray(W * H * 4).fill(255), t = trimap(half, W, H)
    const q = edgeInput(px, t, W, H)
    expect([q.W, q.H, q.data.length, q.data[0], q.data[W]]).toEqual([128, 64, 128 * 64 * 4, 1, 0])
    const al = new Float32Array(128 * 64).map((_, i) => (i % 128) / 100)
    const m = edgeMask(al, t, W, H, 128)
    expect([m[5 * W + 10], m[5 * W + 90]]).toEqual([255, 0])
    expect(m[5 * W + 50]).toBe(Math.round(0.5 * 255))
    expect(Array.from(crisp(new Uint8ClampedArray([0, 30, 128, 225, 255])))).toEqual([0, 0, 128, 255, 255])
  })
  it('bakgrunnsfargen tas ut av kanten, resten av bildet røres ikke', () => {
    const a = new Uint8ClampedArray(W * H), px = new Uint8ClampedArray(W * H * 4)
    for (let i = 0; i < a.length; i++) {
      const x = i % W, v = x < 49 ? 1 : x > 51 ? 0 : 0.5
      a[i] = v * 255
      // rødt motiv mot svart bakgrunn
      px.set([200 * v, 0, 0, 255], i * 4)
    }
    cleanEdge(px, a, W, H)
    const at = (x: number) => px[(20 * W + x) * 4] as number
    expect([at(10), at(90)]).toEqual([200, 0])
    expect(at(50)).toBeGreaterThan(180)
  })
})
