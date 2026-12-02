import { describe, expect, it } from 'vitest'
import katalog from '../../../../docs/maler-katalog.json'
import catalog from './photo-catalog.json'
import { catalogColors, deriveTags, formatSize, KIND_CAT, OCCASIONS, STYLES, toneOf, type CatalogEntry } from './tags'

const entry = (o: Partial<CatalogEntry>): CatalogEntry => ({ id: 'x', name: '', cat: KIND_CAT.info, format: 'Instagram 1:1 · 1080×1080', stil: '', ref: '', bruk: '', fonter: '', farger: '', ...o })

describe('designforslag: merker for malene', () => {
  it('utdraget av katalogen er à jour (node tools/maler/suggest-catalog.mjs)', () => {
    type K = { id: string; name: string; cat: string; format: string; spec?: Record<string, string> }
    const want = (katalog.photo as K[]).map((e) => ({ id: e.id, name: e.name, cat: e.cat, format: e.format, stil: e.spec?.Stil ?? '', ref: e.spec?.Referanse ?? '', bruk: e.spec?.Bruk ?? '', fonter: e.spec?.Fonter ?? '', farger: e.spec?.Farger ?? '', ...(e.spec?.Innhold ? { innhold: e.spec.Innhold } : {}) }))
    expect(catalog).toEqual(want)
  })

  it('anledning fra navn og bruk, med ordgrenser (kor ≠ korn, faste aktiviteter ≠ fastetid)', () => {
    expect(deriveTags(entry({ name: 'Julekonsert – rust', bruk: 'julekonsert, adventskonsert, høytid' })).occasions).toEqual(['advent', 'jul', 'konsert'])
    expect(deriveTags(entry({ name: 'Vårkonsert med koret', bruk: 'konsert, kor' })).occasions).toEqual(['konsert', 'kor'])
    expect(deriveTags(entry({ name: 'Bønneuke', bruk: 'kornet flate' })).occasions).toEqual(['bonn'])
    expect(deriveTags(entry({ name: 'Ukeplan', bruk: 'ukeplan, faste aktiviteter' })).occasions).toEqual([])
    expect(deriveTags(entry({ name: 'Bønneuke', bruk: 'bønneuke, faste, tema-uke' })).occasions).toContain('faste')
    expect(deriveTags(entry({ name: 'Gratulerer med dagen – 17. mai', bruk: 'nasjonaldag' })).occasions).toEqual(['17mai'])
    expect(deriveTags(entry({ name: 'Allehelgensdag – vi minnes' })).occasions).toEqual(['allehelgen'])
  })

  it('stil fra katalogens «Stil» (først), referanse og fonter; aldri tom', () => {
    expect(deriveTags(entry({ stil: 'Illustrativ / leken', fonter: 'Playfair Display' })).styles).toEqual(['illustrativ', 'leken', 'elegant'])
    expect(deriveTags(entry({ ref: 'sveitsisk minimal' })).styles).toEqual(['minimalistisk'])
    expect(deriveTags(entry({ ref: 'Program med dobbel ramme og kors' })).styles).toEqual(['tradisjonell'])
    expect(deriveTags(entry({})).styles).toEqual(['moderne'])
    expect(deriveTags(entry({ cat: KIND_CAT.vers })).styles).toEqual(['typografisk'])
    expect(deriveTags(entry({}), { bg: '#ffffff', photo: 0.8 }).styles).toEqual(['fotografisk'])
  })

  it('lys/mørk fra bakgrunnens lyshet (katalogens «Stil» går foran)', () => {
    expect(toneOf('#ffffff')).toBe('lys')
    expect(toneOf('#12202b')).toBe('mork')
    expect(deriveTags(entry({}), { bg: '#101010', photo: 0 }).tone).toBe('mork')
    expect(deriveTags(entry({ farger: 'Bakgrunn #F5EFE3 · Tekst #111111 · Støttefarge #C0392B' })).tone).toBe('lys')
    expect(deriveTags(entry({ stil: 'Moderne / mørk' }), { bg: '#ffffff', photo: 0 }).tone).toBe('mork')
  })

  it('farger, format og innholdstype fra katalogen', () => {
    expect(catalogColors('Bakgrunn #E8E5DF · Tekst #1C1C1A · Støttefarge #D6A21E')).toEqual(['#e8e5df', '#1c1c1a', '#d6a21e'])
    expect(catalogColors('ingen farger')).toBe(null)
    expect(formatSize('Diplom A4 liggende · 3508×2480')).toEqual([3508, 2480])
    expect(deriveTags(entry({ cat: 'Festival og konsert' })).kind).toBe('konsert')
  })

  it('hele katalogen: gyldige merker, deterministisk, og høytidene er dekket', () => {
    const a = (catalog as CatalogEntry[]).map((e) => deriveTags(e))
    const b = (catalog as CatalogEntry[]).map((e) => deriveTags(e))
    expect(a).toEqual(b)
    for (const t of a) {
      expect(t.styles.length, t.id).toBeGreaterThan(0)
      for (const s of t.styles) expect(STYLES, t.id).toContain(s)
      for (const o of t.occasions) expect(OCCASIONS, t.id).toContain(o)
      expect(t.kind, t.id).not.toBe(null)
    }
    const has = (o: string) => a.filter((t) => (t.occasions as string[]).includes(o)).map((t) => t.id)
    expect(has('jul')).toContain('053')
    expect(has('paske')).toEqual(['P1-01', 'P2-14', 'P2-15', 'P2-16', 'P2-17', 'P2-18', 'P2-19', 'P2-20', 'P2-21', 'P2-22'])
    expect(has('pinse')).toContain('P1-12')
    expect(has('hosttakk')).toContain('P1-13')
    expect(has('allehelgen')).toContain('P1-14')
    expect(has('17mai')).toEqual(['P1-10'])
    // malbølge 2: høytidene og de kirkelige handlingene
    for (const o of ['advent', 'jul', 'nyttar', 'epifani', 'faste', 'pinse', 'allehelgen', 'dap', 'konfirmasjon', 'bryllup', 'gravferd', 'misjon']) expect(has(o).filter((id) => id.startsWith('P2-')).length, o).toBeGreaterThan(0)
    expect(has('gravferd')).toEqual(['P2-33', 'P2-34'])
    expect(has('allehelgen').filter((id) => id.startsWith('P2-'))).toEqual(['P2-27'])
    expect(has('konfirmasjon')).toContain('P1-02')
    expect(has('diplom')).toEqual(['P1-15'])
    // malfamilier: samme forbilde i flere formater
    expect(a.find((t) => t.id === '044')?.family).toBe(a.find((t) => t.id === '001')?.family)
    expect(a.find((t) => t.id === 'P1-12')?.family).not.toBe(a.find((t) => t.id === 'P1-16')?.family)
  })
})
