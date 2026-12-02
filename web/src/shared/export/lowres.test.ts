import { describe, expect, it } from 'vitest'
import { lowResLayers, upscale } from './lowres'

describe('lav oppløsning', () => {
  it('regner forstørrelsen som tegningen (cover/contain, zoom, eksportskala)', () => {
    expect(upscale(1920, 1080, 1920, 1080, 1)).toBe(1)
    expect(upscale(1920, 1080, 1920, 1080, 2)).toBe(2) // 4K
    expect(upscale(1000, 1000, 1920, 1080, 1, 'cover')).toBeCloseTo(1.92)
    expect(upscale(1000, 1000, 1920, 1080, 1, 'contain')).toBeCloseTo(1.08)
    expect(upscale(1000, 1000, 500, 500, 1, 'cover', 3)).toBe(1.5)
    expect(upscale(0, 10, 10, 10, 1)).toBe(0)
  })
  it('varsler bare over grensen, størst først', () => {
    const r = lowResLayers([{ name: 'a', factor: 1.2 }, { name: 'b', factor: 3 }, { name: 'c', factor: 1.6 }, { name: 'd', factor: NaN }])
    expect(r.map((x) => x.name)).toEqual(['b', 'c'])
  })
})
