import { describe, expect, it } from 'vitest'
import { bounds } from '../photo-design/engine/layout'
import { FORMATS, type PdLayer } from '../photo-design/engine/model'
import { buildPage, buildPageFull, capacity, CONTENT_ROLES, defaultSequence, LAYOUTS, roleOf, TPL_LAYOUT } from './layouts'
import { THEMES, themeById } from './themes'

const FMT = ['sq', 'p45', 'story', 'wide', 'a4', 'inv-a5', 'ytbanner', 'newsletter', 'card'].map((k) => FORMATS.find((f) => f.k === k)!)

describe('Campaign Studio: temaer og layouter', () => {
  it('minst 8 temaer (lyse og mørke) og 10 layouter, med unike ID-er', () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(8)
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length)
    expect(THEMES.some((t) => t.tone === 'lys') && THEMES.some((t) => t.tone === 'mørk')).toBe(true)
    expect(LAYOUTS.length).toBeGreaterThanOrEqual(20)
    expect(new Set(LAYOUTS.map((l) => l.id)).size).toBe(LAYOUTS.length)
  })

  it('alle layouter × formater: innholdet ligger på flaten, og alle lag har en plassnøkkel', () => {
    const t = themeById('klassisk')!
    for (const l of LAYOUTS) {
      for (const f of FMT) {
        const b = buildPageFull(t, l, f)
        expect(b.doc.w).toBe(f.w)
        expect(b.doc.h).toBe(f.h)
        const content = b.doc.layers.filter((L) => (CONTENT_ROLES as readonly string[]).includes(roleOf(b.info.slots[L.id]) ?? ''))
        expect(content.length, `${l.id} ${f.k}`).toBeGreaterThan(0)
        for (const L of content) {
          const bb = bounds([L])
          expect(bb.x0, `${l.id} ${f.k} ${L.name}`).toBeGreaterThanOrEqual(-1)
          expect(bb.y0, `${l.id} ${f.k} ${L.name}`).toBeGreaterThanOrEqual(-1)
          expect(bb.x1, `${l.id} ${f.k} ${L.name}`).toBeLessThanOrEqual(f.w + 1)
          expect(bb.y1, `${l.id} ${f.k} ${L.name}`).toBeLessThanOrEqual(f.h + 1)
        }
        for (const L of b.doc.layers) expect(b.info.slots[L.id], `${l.id} ${L.name}`).toMatch(/^[a-z]+:[a-z0-9]+$/)
        // bildeplassene i layouten finnes
        expect(b.doc.layers.filter((L) => L.type === 'image').length).toBe(capacity(l, f).images)
      }
    }
  })

  it('temaets fonter og farger brukes, og lagene får Photos malfarger (tc) så fargevalget virker', () => {
    for (const t of THEMES) {
      const d = buildPage(t, LAYOUTS.find((l) => l.id === 'forside-typo')!, FMT[0]!)
      const texts = d.layers.filter((L): L is Extract<PdLayer, { type: 'text' }> => L.type === 'text')
      expect(texts.some((L) => L.font === t.fonts.heading)).toBe(true)
      expect(texts.some((L) => L.font === t.fonts.body)).toBe(true)
      expect(d.bg).toBe(t.colors[0])
      expect(d.scheme?.c).toEqual(t.colors)
      expect(d.layers.every((L) => !!L.tc)).toBe(true)
    }
  })

  it('tekst fra innholdet erstatter plassholderen', () => {
    const d = buildPage(THEMES[0]!, LAYOUTS[0]!, FMT[0]!, { texts: { 'heading:0': 'Påskekonsert' } })
    expect(d.layers.some((L) => L.type === 'text' && L.text === 'Påskekonsert')).toBe(true)
  })

  it('standardvalg per side: ulike komposisjoner med riktig funksjon (forside, program, info, praktisk, påmelding)', () => {
    expect(defaultSequence(3)).toEqual(['forside-bilde', 'dato-program', 'kontakt'])
    expect(defaultSequence(5)).toEqual(['forside-bilde', 'dato-program', 'info', 'kontakt', 'pamelding'])
    expect(defaultSequence(3, true)[0]).toBe(TPL_LAYOUT)
    for (const n of [2, 3, 4, 5, 8, 12]) {
      const s = defaultSequence(n)
      expect(s).toHaveLength(n)
      expect(new Set(s).size).toBe(n)
      for (const id of s) expect(LAYOUTS.some((l) => l.id === id)).toBe(true)
    }
  })
})
