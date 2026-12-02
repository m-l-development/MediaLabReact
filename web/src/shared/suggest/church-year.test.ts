import { describe, expect, it } from 'vitest'
import { allSaints, churchYear, dayNum, defaultSeason, easter, firstAdvent } from './church-year'

const day = (n: number) => {
  const t = new Date(n * 864e5)
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

describe('kirkeåret', () => {
  it('påskedag etter computus (kjente datoer)', () => {
    const known: Record<number, [number, number]> = {
      2000: [4, 23], 2008: [3, 23], 2011: [4, 24], 2019: [4, 21], 2024: [3, 31], 2025: [4, 20], 2026: [4, 5], 2027: [3, 28], 2028: [4, 16], 2030: [4, 21], 2038: [4, 25],
    }
    for (const [y, md] of Object.entries(known)) expect(easter(Number(y)), y).toEqual(md)
  })

  it('første søndag i advent og allehelgen', () => {
    expect(day(firstAdvent(2024))).toBe('2024-12-01')
    expect(day(firstAdvent(2025))).toBe('2025-11-30')
    expect(day(firstAdvent(2026))).toBe('2026-11-29')
    expect(day(firstAdvent(2027))).toBe('2027-11-28')
    expect(day(firstAdvent(2022))).toBe('2022-11-27')
    expect(day(allSaints(2026))).toBe('2026-11-01')
    expect(day(allSaints(2027))).toBe('2027-11-07')
    expect(day(allSaints(2025))).toBe('2025-11-02')
  })

  it('advent nå, jul snart (2. desember 2026)', () => {
    const cy = churchYear(new Date(2026, 11, 2))
    expect(cy.current).toEqual(['advent'])
    expect(cy.upcoming[0]).toMatchObject({ season: 'jul', days: 22 })
    expect(defaultSeason(new Date(2026, 11, 2))).toBe('advent')
  })

  it('jul og nyttår over årsskiftet, så epifani', () => {
    expect(churchYear(new Date(2026, 11, 24)).current).toEqual(['jul'])
    expect(churchYear(new Date(2027, 0, 1)).current).toEqual(['nyttar', 'jul'])
    expect(churchYear(new Date(2027, 0, 10)).current).toEqual(['epifani'])
  })

  it('faste, påske og pinse følger påskedagen', () => {
    // 2027: påskedag 28. mars, pinsedag 16. mai
    expect(defaultSeason(new Date(2027, 1, 20))).toBe('faste')
    expect(churchYear(new Date(2027, 2, 21)).current).toEqual(['paske'])
    expect(churchYear(new Date(2027, 2, 29)).current).toEqual(['paske'])
    expect(churchYear(new Date(2027, 4, 16)).current).toContain('pinse')
    expect(churchYear(new Date(2027, 4, 16)).current).toContain('17mai')
    expect(churchYear(new Date(2027, 4, 16)).current).toContain('konfirmasjon')
    expect(churchYear(new Date(2027, 2, 1)).upcoming.map((u) => u.season)).toContain('paske')
  })

  it('17. mai, konfirmasjon, sankthans, høsttakkefest og allehelgen', () => {
    expect(defaultSeason(new Date(2026, 4, 17))).toBe('17mai')
    expect(defaultSeason(new Date(2026, 5, 5))).toBe('konfirmasjon')
    expect(defaultSeason(new Date(2026, 5, 23))).toBe('sankthans')
    expect(defaultSeason(new Date(2026, 8, 15))).toBe('hosttakk')
    expect(churchYear(new Date(2026, 9, 28)).current).toEqual(['allehelgen', 'hosttakk'])
    expect(defaultSeason(new Date(2026, 10, 1))).toBe('allehelgen')
  })

  it('mellom høytidene: det som kommer, ellers ingenting', () => {
    // 10. november 2026: advent starter 29. november (19 dager)
    expect(churchYear(new Date(2026, 10, 10)).current).toEqual([])
    expect(defaultSeason(new Date(2026, 10, 10))).toBe('advent')
    // 20. august: høsttakkefest starter 1. september
    expect(defaultSeason(new Date(2026, 7, 20))).toBe('hosttakk')
  })

  it('dagnummer er uavhengig av sommertid', () => {
    expect(dayNum(2026, 3, 30) - dayNum(2026, 3, 28)).toBe(2)
    expect(dayNum(2026, 10, 26) - dayNum(2026, 10, 24)).toBe(2)
  })
})
