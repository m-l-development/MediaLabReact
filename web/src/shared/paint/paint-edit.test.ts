import { describe, expect, it } from 'vitest'
import { patternPaint, patternSize, PATTERNS } from '../../features/photo-design/engine/patterns'
import { addStop, alphaOf, angleOf, convert, hexOf, lengthOf, moveStop, newGrad, setLine, toneOf, withAlpha, withHex, type Grad } from './paint-edit'

describe('paint-edit', () => {
  const g = newGrad('#f5b82c', 400, 200) as Grad & { k: 'lin' }
  it('retning og lengde kan settes og leses tilbake hver for seg', () => {
    for (const angle of [0, 45, 90, 200, 359]) {
      const a = setLine(g, 400, 200, { angle }) as Grad & { k: 'lin' }
      expect(angleOf(a)).toBeCloseTo(angle, 3)
      const b = setLine(a, 400, 200, { length: 0.5 }) as Grad & { k: 'lin' }
      expect(lengthOf(b, 400, 200)).toBeCloseTo(0.5, 3)
      expect(angleOf(b)).toBeCloseTo(angle, 3)
    }
  })
  it('typebytte beholder fargene', () => {
    for (const k of ['rad', 'con', 'lin'] as const) expect((convert(g, k, 400, 200) as Grad).st).toEqual(g.st)
  })
  it('fargene står i rekkefølge når en flyttes, og en ny legges inn mellom to', () => {
    expect(addStop(g.st)).toHaveLength(g.st.length + 1)
    const p = moveStop(addStop(g.st), 1, 0.9).map((x) => x[0])
    expect([...p].sort((a, b) => a - b)).toEqual(p)
  })
  it('farge og dekkevne endres uavhengig', () => {
    const c = withAlpha('#ff0000', 0.4)
    expect(hexOf(c)).toBe('#ff0000')
    expect(alphaOf(c)).toBeCloseTo(0.4, 2)
    expect(alphaOf(withHex(c, '#00ff00'))).toBeCloseTo(0.4, 2)
    expect(hexOf(withHex(c, '#00ff00'))).toBe('#00ff00')
  })
  it('F-18: toningen starter ut fra formens farge, ikke med svart', () => {
    expect(toneOf('#f5b82c')).not.toBe('#000000')
    expect(toneOf('#f5b82c')).not.toBe('#f5b82c')
  })
  it('mønsterets avstand leses tilbake fra malingen', () => {
    for (const p of PATTERNS.map((x) => (Array.isArray(x) ? x[0] : x) as Parameters<typeof patternPaint>[0]).filter((k) => !['none', 'grain', 'barcode', 'stars'].includes(k) /* uten rute: ingen avstand å velge */)) {
      const s = patternSize(p, patternPaint(p, '#ffffff', 400, 300, 24))
      expect(s, String(p)).toBeCloseTo(24, 1)
    }
  })
})
