import { describe, expect, it } from 'vitest'
import { fixedW, textBox, textLayer, wrapText } from './model'

const n = (s: string) => s.length
describe('fast tekstbredde', () => {
  it('bryter ved mellomrom, deler for lange ord og beholder linjeskift', () => {
    expect(wrapText(['en to tre fire', '', 'fem'], 6, n)).toEqual({ lines: ['en to', 'tre', 'fire', '', 'fem'], ends: [false, false, true, true, true] })
    expect(wrapText(['abcdefgh ij'], 3, n).lines).toEqual(['abc', 'def', 'gh', 'ij'])
    expect(wrapText(['  ab cd  ef'], 5, n).lines).toEqual(['  ab', 'cd', 'ef']) // innrykk beholdes, mellomrom ved linjebrudd ikke
    expect(wrapText(['a'], 0, n).lines).toEqual(['a']) // aldri evig løkke
  })
  it('uten bredde er boksen som før, med bredde er den fast og vokser nedover', () => {
    const L = textLayer({ text: 'en ganske lang setning som må brytes', size: 50 })
    const a = textBox(L)
    const b = textBox({ ...L, bw: 300 })
    expect(a.ends).toBeUndefined()
    expect([b.w, b.lines.length > 2, b.h]).toEqual([300, true, b.lines.length * 55])
    expect(b.lines.join(' ')).toBe(L.text)
    expect(fixedW({ ...L, bw: 300, arc: 200 })).toBeNull()
  })
})
