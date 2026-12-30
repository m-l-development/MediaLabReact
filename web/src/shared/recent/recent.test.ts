import { describe, expect, it } from 'vitest'
import { toRecent } from './recent'

const T = 'data:image/jpeg;base64,AAAA'
const row = (doc: unknown) => ({ id: 'p1', name: 'Uke 1', updatedAt: 5, doc })

describe('siste prosjekter på forsiden', () => {
  it('leser bildet og adressen for hvert verktøy', () => {
    expect(toRecent('motion-design', row({ project: { thumb: T } }))).toMatchObject({ thumb: T, query: { p: 'p1' } })
    expect(toRecent('thumbnail-studio', row({ thumb: T, catId: 'sunday' }))).toMatchObject({ thumb: T, query: { cat: 'sunday', tpl: 'p1' } })
    expect(toRecent('photo-design', row({ thumb: T }))).toMatchObject({ thumb: T })
    expect(toRecent('campaign-studio', row({ pages: [{ stored: { thumb: '' } }, { stored: { thumb: T } }] }))).toMatchObject({ thumb: T })
  })
  it('utelater egne maler, prosjekter uten bilde, ukjente data og bilder som ikke er innebygd', () => {
    expect(toRecent('photo-design', row({ thumb: T, tpl: { cat: 'x' } }))).toBeNull()
    expect(toRecent('photo-design', row({ thumb: '' }))).toBeNull()
    expect(toRecent('campaign-studio', row(null))).toBeNull()
    expect(toRecent('photo-design', row({ thumb: 'https://eksempel.no/a.png' }))).toBeNull()
  })
})
