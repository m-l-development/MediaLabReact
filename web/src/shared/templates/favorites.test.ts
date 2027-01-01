import { beforeEach, describe, expect, it } from 'vitest'
import { ALL, filterTemplates } from './filter'
import { FAV, PHOTO_FAVS, readFavs, THUMB_FAVS, toggleFav } from './favorites'

const items = ['a', 'b', 'c'].map((id, order) => ({ id, name: id, cat: 'x', order }))

describe('favoritter i malbiblioteket', () => {
  beforeEach(() => localStorage.clear())
  it('huskes, nyeste først, og verktøyene har hver sin liste', () => {
    toggleFav(PHOTO_FAVS, 'a')
    toggleFav(PHOTO_FAVS, 'c')
    expect(readFavs(PHOTO_FAVS)).toEqual(['c', 'a'])
    expect(readFavs(THUMB_FAVS)).toEqual([])
    toggleFav(PHOTO_FAVS, 'c')
    expect(readFavs(PHOTO_FAVS)).toEqual(['a'])
  })
  it('ødelagt lagring gir tom liste', () => {
    localStorage.setItem(PHOTO_FAVS, '{')
    expect(readFavs(PHOTO_FAVS)).toEqual([])
  })
  it('fanen viser bare favorittene', () => {
    const o = { q: '', sort: 'std' as const, cats: ['x'], favs: new Set(['b']) }
    expect(filterTemplates(items, { ...o, cat: FAV }).map((x) => x.id)).toEqual(['b'])
    expect(filterTemplates(items, { ...o, cat: ALL })).toHaveLength(3)
  })
})
