import { describe, expect, it } from 'vitest'
import { create, FORMATS, normalize, text, type MediaClip, type Project } from './model'
import { boxOf, follow, fromBuffer, indexAt, keepBig, lacking, merge, needed, pack, steady, toBlob, unpackAlpha, usesPerson, type MaskRun } from './person'

const base = (): Project => {
  const p = create(FORMATS[0]!, 'blank')
  return normalize({
    ...p, media: [{ id: 'm-a', name: 'a.mp4', kind: 'video', dur: 20, w: 1920, h: 1080 }],
    clips: [{ id: 'c1', kind: 'video', media: 'm-a', name: 'a', in: 5, out: 15, dur: 10, speed: 1, trans: { type: 'none', dur: 0.6 } }],
    texts: [text({ id: 't1', start: 2, dur: 3, text: 'HÅP' })],
  } as unknown as Project)
}

describe('masker', () => {
  it('pakkes tett og kommer tilbake', async () => {
    const m = new Uint8Array(1000).fill(255, 200, 700)
    m[150] = 120
    const p = pack(m)
    expect(p.length).toBeLessThan(30)
    const px = new Uint8ClampedArray(4000)
    unpackAlpha(p, px)
    expect([px[3], px[199 * 4 + 3], px[200 * 4 + 3], px[699 * 4 + 3], px[700 * 4 + 3], px[150 * 4 + 3]]).toEqual([0, 0, 255, 255, 0, 119])
    const r: MaskRun = { a: 1.5, b: 1.6, w: 40, h: 25, f: [p, p, pack(new Uint8Array(1000))] }
    const back = fromBuffer(await new Response(toBlob(r)).arrayBuffer())
    expect(back).toEqual(r)
  })

  it('en ødelagt fil avvises', async () => {
    const buf = await new Response(toBlob({ a: 0, b: 1, w: 4, h: 4, f: [pack(new Uint8Array(16))] })).arrayBuffer()
    expect(fromBuffer(buf.slice(0, buf.byteLength - 1))).toBeNull()
    expect(fromBuffer(new ArrayBuffer(50))).toBeNull()
  })

  it('slås opp på tiden i kilden', () => {
    const r: MaskRun = { a: 2, b: 3, w: 1, h: 1, f: Array.from({ length: 30 }, () => new Uint8Array()) }
    expect(indexAt(r, 1.5)).toBe(-1)
    expect(indexAt(r, 2)).toBe(0)
    expect(indexAt(r, 2.5)).toBe(15)
    expect(indexAt(r, 3)).toBe(29)
    expect(indexAt(r, 3.2)).toBe(-1)
  })
})

describe('hva som trengs', () => {
  it('ingenting når ingen tekst ligger bak', () => {
    const p = base()
    expect(usesPerson(p)).toBe(false)
    expect(needed(p)).toEqual({})
  })

  it('bare delen av kilden som ligger under teksten, også med fart og baklengs', () => {
    const p = base()
    const set = (o: Partial<MediaClip>): Project => ({ ...p, texts: [{ ...p.texts[0]!, behind: true }], clips: [{ ...(p.clips[0] as MediaClip), ...o }] })
    const a = needed(set({}))['m-a']!
    expect(a).toHaveLength(1)
    expect(a[0]!.a).toBeCloseTo(6.7)
    expect(a[0]!.b).toBeCloseTo(10.3)
    const b = needed(set({ speed: 2 }))['m-a']!
    expect(b[0]!.a).toBeCloseTo(8.7)
    const c = needed(set({ rev: true }))['m-a']!
    expect(c[0]!.b).toBeCloseTo(13.28)
    expect(c[0]!.a).toBeCloseTo(9.68)
  })

  it('bare det som mangler lages', () => {
    expect(lacking([{ a: 0, b: 10 }], [])).toEqual([{ a: 0, b: 10 }])
    expect(lacking([{ a: 0, b: 10 }], [{ a: 2, b: 4 }, { a: 4, b: 6 }])).toEqual([{ a: 0, b: 2 }, { a: 6, b: 10 }])
    expect(lacking([{ a: 1, b: 3 }], [{ a: 0, b: 4 }])).toEqual([])
    expect(merge([{ a: 3, b: 4 }, { a: 0, b: 2.8 }])).toEqual([{ a: 0, b: 4 }])
  })

  it('valget huskes på tekst og undertekst, og skrives ikke når det er av', () => {
    const p = base()
    const on = normalize({ ...p, texts: [{ ...p.texts[0]!, behind: true }], subStyle: { ...p.subStyle, behind: true } })
    expect(on.texts[0]!.behind).toBe(true)
    expect(on.subStyle.behind).toBe(true)
    expect('behind' in normalize(p).texts[0]!).toBe(false)
    expect('behind' in normalize(p).subStyle).toBe(false)
  })
})

describe('personen fra bilde til bilde', () => {
  const W = 40, H = 30
  const block = (x0: number, y0: number, x1: number, y1: number, into = new Uint8ClampedArray(W * H)) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) into[y * W + x] = 255
    return into
  }

  it('løse flekker fjernes, men to personer beholdes', () => {
    const m = block(2, 2, 12, 22)
    block(20, 4, 28, 24, m)
    block(36, 1, 38, 3, m)
    keepBig(m, W, H)
    expect(m[5 * W + 5]).toBe(255)
    expect(m[10 * W + 24]).toBe(255)
    expect(m[1 * W + 36]).toBe(0)
  })

  it('utsnittet dekker alltid hele personen', () => {
    expect(boxOf(new Uint8ClampedArray(W * H), W, H)).toBeNull()
    const f = follow({ x: 0, y: 0, w: 10, h: 10 }, { x: 8, y: 2, w: 20, h: 20 })
    expect(f.x).toBeLessThanOrEqual(8)
    expect(f.x + f.w).toBeGreaterThanOrEqual(28)
    expect(f.y + f.h).toBeGreaterThanOrEqual(22)
  })

  it('kanten jevnes der bildet står stille, og følger med der det beveger seg', () => {
    const g = new Uint8Array(W * H).fill(100)
    const still = block(0, 0, 20, 30)
    steady(still, new Uint8ClampedArray(W * H), g, g, W, H)
    expect(still[0]).toBeLessThan(130)
    const moved = block(0, 0, 20, 30)
    steady(moved, new Uint8ClampedArray(W * H), g, new Uint8Array(W * H).fill(200), W, H)
    expect(moved[15 * W + 10]).toBeGreaterThan(250)
  })
})
