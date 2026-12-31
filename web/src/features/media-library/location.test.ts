import { describe, expect, it } from 'vitest'
import { parsePlace, placeHash, type Place } from './location'

describe('stedet i Dine medier (adressen)', () => {
  it('fram og tilbake, også med æøå, skråstrek og prosent i navnet', () => {
    const places: Place[] = [{ at: 'local', folder: null }, { at: 'local', folder: 'Påske / 50 % æøå' }, { at: 'dropbox', path: '' }, { at: 'dropbox', path: '/Bilder/Jul 2027' }]
    for (const p of places) expect(parsePlace(placeHash(p))).toEqual(p)
  })
  it('ukjent eller ødelagt adresse gir øverste nivå', () => {
    expect(parsePlace('#annet')).toEqual({ at: 'local', folder: null })
    expect(parsePlace('#mappe/')).toEqual({ at: 'local', folder: null })
    expect(parsePlace('#mappe/%E0%A4%A')).toEqual({ at: 'local', folder: '%E0%A4%A' })
  })
})
