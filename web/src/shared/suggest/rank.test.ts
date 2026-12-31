import { describe, expect, it } from 'vitest'
import catalog from '../../test/gamle-maler/katalog.json'
import { MAX_SUGGESTIONS, MIN_SUGGESTIONS, POINTS, sameAspect, suggest } from './rank'
import { deriveTags, type CatalogEntry, type TemplateTags } from './tags'

const tags = (catalog as CatalogEntry[]).map((e) => deriveTags(e))
const byId = new Map(tags.map((t) => [t.id, t]))
const DEC = new Date(2026, 11, 2)
const t = (o: Partial<TemplateTags>): TemplateTags => ({ id: 'x', kind: 'info', occasions: [], styles: ['moderne'], tone: 'lys', w: 1080, h: 1080, family: o.id ?? 'x', ...o })

describe('designforslag: rangering', () => {
  it('gir 3–5 forslag, også uten valg', () => {
    const r = suggest(tags, { date: DEC })
    expect(r.length).toBeGreaterThanOrEqual(MIN_SUGGESTIONS)
    expect(r.length).toBeLessThanOrEqual(MAX_SUGGESTIONS)
    expect(suggest(tags, { date: DEC }, 3)).toHaveLength(3)
    expect(suggest(tags, { date: DEC }, 1)).toHaveLength(MIN_SUGGESTIONS)
  })

  it('anledningen gir de første forslagene, med grunner', () => {
    const r = suggest(tags, { date: DEC, occasion: 'paske' })
    expect(r[0]?.id).toBe('P1-01')
    expect(r[0]?.reasons.map((x) => x.k)).toContain('occasion')
    const jul = suggest(tags, { date: DEC, occasion: 'jul' })
    expect(jul.slice(0, 2).map((x) => x.id).sort()).toEqual(['053', '074'])
    for (const s of jul) expect(s.score).toBe(s.reasons.reduce((a, x) => a + x.pts, 0))
  })

  it('høytidsmaler for en annen høytid kommer ikke med', () => {
    const r = suggest(tags, { date: DEC, occasion: 'paske' })
    for (const s of r) expect(byId.get(s.id)?.occasions.some((o) => ['jul', 'advent', 'pinse', '17mai', 'allehelgen', 'hosttakk'].includes(o)), s.id).toBe(false)
  })

  it('uten anledning: kirkeåret løfter maler for det som er nå (advent i desember)', () => {
    const r = suggest(tags, { date: DEC })
    expect(r.some((s) => s.reasons.some((x) => x.k === 'season'))).toBe(true)
    const may = suggest(tags, { date: new Date(2027, 4, 14) })
    expect(may.map((s) => s.id)).toContain('P1-10')
    expect(may.some((s) => s.id === '053')).toBe(false)
  })

  it('format: samme størrelse > samme sideforhold > samme retning', () => {
    expect(sameAspect({ w: 1748, h: 2480 }, { w: 2480, h: 3508 })).toBe(true)
    const T = [t({ id: 'a', w: 1920, h: 1080 }), t({ id: 'b', w: 1080, h: 1350 }), t({ id: 'c', w: 3840, h: 2160 }), t({ id: 'd', w: 1200, h: 628 })]
    const r = suggest(T, { date: DEC, format: { w: 1920, h: 1080 } }, 4)
    expect(r.map((s) => s.id)).toEqual(['a', 'c', 'd', 'b'])
    expect(r.map((s) => s.score)).toEqual([POINTS.format, POINTS['format-adapt'], POINTS['format-orient'], 0])
  })

  it('variasjon: ikke fem av samme stil, kategori eller malfamilie', () => {
    for (const input of [{ date: DEC }, { date: DEC, kind: 'konsert' as const }, { date: DEC, style: 'moderne' as const }, { date: DEC, occasion: 'konsert' as const }]) {
      const r = suggest(tags, input).map((s) => byId.get(s.id) as TemplateTags)
      expect(new Set(r.map((x) => x.family)).size, JSON.stringify(input)).toBe(r.length)
      const per = (k: (x: TemplateTags) => string | null) => Math.max(...[...new Set(r.map(k))].map((v) => r.filter((x) => k(x) === v).length))
      expect(per((x) => x.styles[0] ?? null), JSON.stringify(input)).toBeLessThanOrEqual(2)
      if (!input.kind) expect(per((x) => x.kind), JSON.stringify(input)).toBeLessThanOrEqual(2)
    }
  })

  it('variasjonen løsnes når det ellers blir for få forslag', () => {
    const T = [1, 2, 3, 4].map((i) => t({ id: 'm' + i, family: 'same', styles: ['moderne'] }))
    expect(suggest(T, { date: DEC }).map((s) => s.id)).toEqual(['m1', 'm2', 'm3', 'm4'])
  })

  it('stabil: like poeng avgjøres av katalogrekkefølgen, og samme valg gir samme svar', () => {
    const T = ['k', 'b', 'q', 'a', 'z'].map((id, i) => t({ id, styles: [(['moderne', 'elegant', 'leken', 'tradisjonell', 'typografisk'] as const)[i] as TemplateTags['styles'][number]], kind: (['info', 'vers', 'program', 'konsert', 'arrangement'] as const)[i] as TemplateTags['kind'] }))
    expect(suggest(T, { date: DEC }).map((s) => s.id)).toEqual(['k', 'b', 'q', 'a', 'z'])
    const input = { date: DEC, occasion: 'konsert' as const, style: 'elegant' as const, format: { w: 1080, h: 1920 } }
    expect(suggest(tags, input)).toEqual(suggest(tags, input))
  })

  it('stil og profilens lyshet teller', () => {
    const T = [t({ id: 'a', styles: ['moderne'], tone: 'mork' }), t({ id: 'b', styles: ['elegant'], tone: 'lys', kind: 'vers' })]
    expect(suggest(T, { date: DEC, style: 'elegant' })[0]?.id).toBe('b')
    const r = suggest(T, { date: DEC, brandBg: '#111111' })
    expect(r[0]?.id).toBe('a')
    expect(r[0]?.reasons).toEqual([{ k: 'brand-tone', pts: POINTS['brand-tone'] }])
  })
})
