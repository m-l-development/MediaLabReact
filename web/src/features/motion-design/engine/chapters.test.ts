import { describe, expect, it } from 'vitest'
import { chapterList } from './chapters'

const list = (m: [number, string][]) => chapterList(m.map(([t, label]) => ({ t, label })), 'Start', (n) => `Kapittel ${n}`)

describe('kapitler til YouTube fra markørene', () => {
  it('sorterer, begynner på 0:00 og gir navn til markører uten navn', () => {
    expect(list([[95.4, 'Tale'], [30, '']])).toEqual({ text: '0:00 Start\n0:30 Kapittel 2\n1:35 Tale', count: 3, ok: true })
  })
  it('bruker timer når videoen er lang, og lager ikke en ekstra start', () => {
    expect(list([[0, 'Velkommen'], [60, 'Sang'], [3725, 'Slutt']]).text).toBe('0:00 Velkommen\n1:00 Sang\n1:02:05 Slutt')
  })
  it('tar ikke med takten, og slår sammen markører i samme sekund', () => {
    expect(list([[0, 'A'], [0.4, 'B'], [2, 'Takt']])).toMatchObject({ text: '0:00 A', count: 1, ok: false })
    expect(list([[2, 'Takt']]).count).toBe(0)
  })
  it('sier fra når kapitlene er for få eller for tette', () => {
    expect(list([[0, 'A'], [5, 'B'], [30, 'C']]).ok).toBe(false)
    expect(list([[0, 'A'], [30, 'C']]).ok).toBe(false)
  })
})
