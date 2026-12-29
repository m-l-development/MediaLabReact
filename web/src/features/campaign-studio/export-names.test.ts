import { describe, expect, it } from 'vitest'
import { exportBase, exportBases } from './export-names'

const P = (...names: string[]) => names.map((name, i) => ({ id: `p${i}`, name }))
const all = (names: string[]) => [...exportBases(P(...names)).values()]

describe('exportBases: unike eksportnavn i kampanjen (QA Q-03/Q-04)', () => {
  it('ulike navn: bare sidens navn (som før)', () => {
    expect(all(['Story 1', 'Story 2'])).toEqual(['story-1', 'story-2'])
  })

  it('appens standardnavn tre ganger: sidens nummer bak navnet', () => {
    expect(all(['Delt flate', 'Delt flate', 'Delt flate'])).toEqual(['delt-flate-1', 'delt-flate-2', 'delt-flate-3'])
  })

  it('formatkopier med samme navn, blandet med unike navn: nummeret er sidens plass i kampanjen', () => {
    expect(all(['Forside', 'Delt flate – Story 9:16', 'Tekst', 'Delt flate – Story 9:16'])).toEqual(['forside', 'delt-flate-story-9-16-2', 'tekst', 'delt-flate-story-9-16-4'])
  })

  it('navn som bare er like etter rensingen (store/små bokstaver, tegn) regnes som like', () => {
    expect(all(['Påske', 'påske', 'PASKE!'])).toEqual(['paske-1', 'paske-2', 'paske-3'])
  })

  it('et nummerert navn som finnes fra før, kolliderer ikke', () => {
    const names = all(['Delt flate 2', 'Delt flate', 'Delt flate'])
    expect(names).toEqual(['delt-flate-2', 'delt-flate-2-2', 'delt-flate-3'])
    expect(new Set(names).size).toBe(3)
  })

  it('alltid unike, også med tomme navn og mange like sider', () => {
    const names = all(['', '', '***', 'Side', 'Side', 'side-4', ...Array(20).fill('X')])
    expect(new Set(names).size).toBe(names.length)
    expect(names.every((n) => /^[a-z0-9-]+$/.test(n))).toBe(true)
  })

  it('stabilt: samme side får samme navn uansett hvilke sider som eksporteres (avhenger bare av kampanjen)', () => {
    const pages = P('Delt flate', 'Delt flate', 'Delt flate')
    expect(exportBase(pages, 'p1')).toBe('delt-flate-2')
    expect(exportBase(pages, 'p1')).toBe(exportBases(pages).get('p1'))
    expect(exportBase(pages, 'mangler')).toBeNull()
    expect(exportBase(pages, null)).toBeNull()
  })
})
