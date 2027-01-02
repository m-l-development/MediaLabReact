import { describe, expect, it } from 'vitest'
import { cleanEdge, crisp, edgeInput, edgeMask, lone, trimap, sharpen } from './matte'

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
  it('en smal del langt fra resten viskes ikke ut', () => {
    const a = half.slice()
    for (let y = 18; y < 23; y++) for (let x = 80; x < 90; x++) a[y * W + x] = 255
    const t = trimap(a, W, H)
    const o = edgeMask(new Float32Array(W * H), t, W, H, W, lone(a, t, W, H))
    expect([o[20 * W + 85], o[20 * W + 49], o[20 * W + 10]]).toEqual([255, 0, 255])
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

describe('sharpen: kanten fra det store bildet', () => {
  it('en skrå kant blir jevn, ikke trappetrinn fra det lille bildet', () => {
    const w = 64, h = 48, k = 4, W = w * k, H = h * k
    // lyst motiv til venstre for en skrå linje, blå bakgrunn til høyre
    const inside = (x: number, y: number) => x < 90 + y * 0.45
    const big = new Uint8ClampedArray(W * H * 4), px = new Uint8ClampedArray(w * h * 4), a = new Uint8ClampedArray(w * h)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) big.set(inside(x, y) ? [240, 240, 240, 255] : [40, 90, 160, 255], (y * W + x) * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let n = 0
      for (let v = 0; v < k; v++) for (let u = 0; u < k; u++) if (inside(x * k + u, y * k + v)) n++
      const t = n / (k * k), i = y * w + x
      a[i] = Math.round(t * 255)
      px.set([40 + 200 * t, 90 + 150 * t, 160 + 80 * t, 255], i * 4)
    }
    const o = sharpen(px, a, w, h, W, H, (y, n) => big.subarray(y * W * 4, (y + n) * W * 4))
    let wrong = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.abs((o[y * W + x] as number) - (inside(x, y) ? 255 : 0)) > 40) wrong++
    expect(wrong).toBeLessThan(H * 0.05)
  })
})
