import { afterEach, describe, expect, it, vi } from 'vitest'
import { encode, encodeResult, EncodeError, extOf, typeOfMime } from './encode'

/** Lerret uten ekte tegning: toBlob gir en blob med typen nettleseren «støtter». */
function fakeCanvas(w: number, h: number, supports: string[] = ['image/png', 'image/jpeg', 'image/webp']) {
  const calls: { type: string; q: number | undefined }[] = []
  const px = new Uint8ClampedArray(w * h * 4).fill(200)
  const c = {
    width: w,
    height: h,
    ownerDocument: document,
    toBlob(cb: (b: Blob | null) => void, type: string, q?: number) {
      calls.push({ type, q })
      cb(new Blob([type], { type: supports.includes(type) ? type : 'image/png' }))
    },
    getContext: () => ({ getImageData: (_x: number, y: number, ww: number, hh: number) => ({ data: px.subarray(y * ww * 4, (y + hh) * ww * 4) }) }),
  }
  return { c: c as unknown as HTMLCanvasElement, calls }
}

afterEach(() => vi.restoreAllMocks())

describe('encode', () => {
  it('PNG og JPEG kodes av nettleseren som før (PNG uten kvalitet)', async () => {
    const { c, calls } = fakeCanvas(4, 3)
    expect((await encode(c, { type: 'png' })).type).toBe('image/png')
    expect((await encode(c, { type: 'jpeg', quality: 0.95 })).type).toBe('image/jpeg')
    expect(calls).toEqual([{ type: 'image/png', q: undefined }, { type: 'image/jpeg', q: 0.95 }])
  })

  it('WebP når nettleseren kan, ellers PNG med beskjed', async () => {
    const ok = await encodeResult(fakeCanvas(2, 2).c, { type: 'webp' })
    expect(ok).toMatchObject({ type: 'webp', fallback: false })
    expect(ok.blob.type).toBe('image/webp')
    const old = await encodeResult(fakeCanvas(2, 2, ['image/png', 'image/jpeg']).c, { type: 'webp' })
    expect(old).toMatchObject({ type: 'png', fallback: true })
    expect(old.blob.type).toBe('image/png')
    expect(extOf(old.blob)).toBe('png')
  })

  it('TIFF med den egne koderen', async () => {
    const b = await encode(fakeCanvas(5, 70).c, { type: 'tiff' })
    expect(b.type).toBe('image/tiff')
    const head = new Uint8Array(await b.arrayBuffer()).subarray(0, 4)
    expect([...head]).toEqual([0x49, 0x49, 42, 0])
  })

  it('tom fil fra nettleseren gir en forståelig minnefeil', async () => {
    const c = { width: 1, height: 1, toBlob: (cb: (b: Blob | null) => void) => cb(null) } as unknown as HTMLCanvasElement
    await expect(encode(c, { type: 'png' })).rejects.toBeInstanceOf(EncodeError)
  })

  it('JPEG med bakgrunn legges på flaten og det midlertidige lerretet frigjøres', async () => {
    const ops: string[] = []
    const made: HTMLCanvasElement[] = []
    const orig = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = orig(tag)
      if (tag === 'canvas') {
        const cv = el as HTMLCanvasElement
        made.push(cv)
        cv.getContext = (() => ({ fillRect: () => ops.push('fill'), drawImage: () => ops.push('draw'), set fillStyle(v: string) { ops.push(v) } })) as unknown as HTMLCanvasElement['getContext']
        cv.toBlob = (cb: BlobCallback, type?: string) => cb(new Blob(['x'], { type: type ?? 'image/png' }))
      }
      return el
    })
    const b = await encode(fakeCanvas(8, 6).c, { type: 'jpeg', quality: 0.92, background: '#123456' })
    expect(b.type).toBe('image/jpeg')
    expect(ops).toEqual(['#123456', 'fill', 'draw'])
    expect(made).toHaveLength(1)
    expect(made[0]?.width).toBe(0) // freeCanvas
  })

  it('avbrutt før start', async () => {
    const ctl = new AbortController()
    ctl.abort()
    await expect(encode(fakeCanvas(1, 1).c, { type: 'png', signal: ctl.signal })).rejects.toThrow()
  })

  it('typeOfMime', () => {
    expect(typeOfMime('image/jpeg')).toBe('jpeg')
    expect(typeOfMime('image/gif')).toBeNull()
  })
})
