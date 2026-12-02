import { describe, expect, it } from 'vitest'
import { bump, cleanOrigin, newerFor, originOf, parseKept, publishInto, verOf } from './shared-versions'

type S = { id: string; name: string; ver?: number; updated?: number; src?: string }

describe('shared-versions: versjoner av delte maler', () => {
  it('verOf: mangler eller ugyldig = 1 (eldre data)', () => {
    expect(verOf({})).toBe(1)
    expect(verOf({ ver: 0 })).toBe(1)
    expect(verOf({ ver: 2.5 })).toBe(1)
    expect(verOf({ ver: '3' })).toBe(1)
    expect(verOf({ ver: 4 })).toBe(4)
    expect(verOf(null)).toBe(1)
  })

  it('cleanOrigin: bare gyldig {id, ver}; ver mangler = 1', () => {
    expect(cleanOrigin({ id: 's1', ver: 3 })).toEqual({ id: 's1', ver: 3 })
    expect(cleanOrigin({ id: 's1' })).toEqual({ id: 's1', ver: 1 })
    expect(cleanOrigin({ id: '' })).toBeNull()
    expect(cleanOrigin('s1')).toBeNull()
    expect(cleanOrigin(null)).toBeNull()
  })

  it('publishInto: første deling gir ver 1, samme kilde igjen gir ny versjon av samme delte mal', () => {
    const r1 = publishInto<S>([], { id: 'n1', name: 'Plakat', src: 'p1' }, 100, 40)
    expect(r1).toMatchObject({ again: false, entry: { id: 'n1', ver: 1, updated: 100 } })
    const r2 = publishInto<S>(r1.list, { id: 'n2', name: 'Plakat 2', src: 'p1' }, 200, 40)
    expect(r2.again).toBe(true)
    expect(r2.list).toEqual([{ id: 'n1', name: 'Plakat 2', src: 'p1', ver: 2, updated: 200 }])
    // en annen kilde: ny delt mal
    expect(publishInto<S>(r2.list, { id: 'n3', name: 'X', src: 'p2' }, 300, 40).list.length).toBe(2)
  })

  it('publishInto: eldre delte maler uten src/ver blandes ikke sammen; maks gjelder bare nye', () => {
    const old: S[] = [{ id: 'o1', name: 'Gammel' }]
    expect(publishInto<S>(old, { id: 'n', name: 'Ny', src: 'p1' }, 1, 40).list.map((x) => x.id)).toEqual(['o1', 'n'])
    const full: S[] = [{ id: 'a', name: 'A', src: 'p1' }]
    expect(() => publishInto<S>(full, { id: 'b', name: 'B', src: 'p2' }, 1, 1)).toThrow('full')
    expect(publishInto<S>(full, { id: 'b', name: 'B', src: 'p1' }, 1, 1).entry.ver).toBe(2)
  })

  it('bump: «Oppdater for menigheten» øker versjonen fra 1 (mangler) og beholder id', () => {
    expect(bump<S>({ id: 's', name: 'A' }, { name: 'B' }, 9)).toEqual({ id: 's', name: 'B', ver: 2, updated: 9 })
    expect(bump<S>({ id: 's', name: 'A', ver: 5 }, {}, 9).ver).toBe(6)
  })

  it('originOf: kopien husker id og versjon', () => {
    expect(originOf({ id: 's', ver: 3 })).toEqual({ id: 's', ver: 3 })
    expect(originOf({ id: 's' })).toEqual({ id: 's', ver: 1 })
  })

  it('newerFor: «Ny versjon finnes» bare når den delte malen har høyere ver og den ikke er skjult', () => {
    const shared: S[] = [{ id: 's', name: 'A', ver: 3 }, { id: 'o', name: 'Gammel' }]
    expect(newerFor({ id: 's', ver: 2 }, shared)?.id).toBe('s')
    expect(newerFor({ id: 's', ver: 3 }, shared)).toBeNull()
    expect(newerFor({ id: 'o', ver: 1 }, shared)).toBeNull()
    expect(newerFor({ id: 'borte', ver: 1 }, shared)).toBeNull()
    expect(newerFor(null, shared)).toBeNull()
    expect(newerFor({ id: 's', ver: 1 }, null)).toBeNull()
    // «Behold» for v3 skjuler v3, men ikke en senere v4
    expect(newerFor({ id: 's', ver: 1 }, shared, 3)).toBeNull()
    expect(newerFor({ id: 's', ver: 1 }, [{ id: 's', name: 'A', ver: 4 }], 3)?.ver).toBe(4)
  })

  it('parseKept: tåler tomt og ødelagt innhold', () => {
    expect(parseKept(null)).toEqual({})
    expect(parseKept('{')).toEqual({})
    expect(parseKept('[1]')).toEqual({})
    expect(parseKept('{"a":2,"b":"x","c":0}')).toEqual({ a: 2 })
  })
})
