import { describe, expect, it } from 'vitest'
import { lensMap } from './LiquidGlass'

describe('LiquidGlass: linsekartet', () => {
  const w = 200, h = 100, map = lensMap(w, h, 24)
  const at = (x: number, y: number) => [map[(y * w + x) * 4], map[(y * w + x) * 4 + 1]] as [number, number]
  it('midten er rolig', () => expect(at(100, 50)).toEqual([128, 128]))
  it('kantene henter bildet innenfra, like mye på hver side', () => {
    expect(at(0, 50)[0]).toBeGreaterThan(220)
    expect(at(199, 50)[0]).toBeLessThan(36)
    expect(at(0, 50)[1]).toBe(128)
    expect(at(100, 0)[1]).toBeGreaterThan(220)
    expect(at(100, 99)[1]).toBeLessThan(36)
  })
})
