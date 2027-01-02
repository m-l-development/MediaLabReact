import { describe, expect, it } from 'vitest'
import type { CloudProjectMeta } from '../../services/cloud-projects'
import type { CEntry } from './controller'
import { folderList, rangeKeys, visibleRows } from '../file-browser/rows'
import { deletePlan, fileRows, inPlace, nowInCloud, trashRows, unsure } from './files'

const e = (id: string, o: Partial<CEntry> = {}): CEntry => ({ id, name: id, folder: null, cat: null, pages: 1, updated: 1, thumb: '', cloud: null, role: null, ver: 1, ...o })
const m = (id: string, o: Partial<CloudProjectMeta> = {}) => ({ id, name: id, mine: true, role: 'owner', owner_name: 'Test Bo', folder: null, updated_at: '2026-01-01T00:00:00Z', deleted_at: null, version: 1, ...o }) as CloudProjectMeta
const keys = (r: { key: string }[]) => r.map((x) => x.key)

describe('filoversikten', () => {
  const rows = fileRows([e('her'), e('begge', { cloud: 'c1', role: 'owner', folder: 'Høst' }), e('mistet', { cloud: 'borte', role: 'owner' }), e('delt-her', { cloud: 'c3', role: 'viewer', folder: 'Eierens' })],
    [m('c1'), m('c2', { folder: 'høst' }), m('c3', { mine: false, role: 'viewer', folder: 'Eierens' }), m('c4', { mine: false, role: 'editor' })])

  it('samme kampanje står bare én gang, og stedene viser riktig utvalg', () => {
    expect(keys(rows)).toEqual(['her', 'c1', 'mistet', 'c3', 'c2', 'c4'])
    expect(keys(inPlace(rows, 'device'))).toEqual(['her', 'c1', 'mistet', 'c3'])
    expect(keys(inPlace(rows, 'cloud'))).toEqual(['c1', 'mistet', 'c2'])
    expect(keys(inPlace(rows, 'shared'))).toEqual(['c3', 'c4'])
    expect(keys(trashRows([m('x'), m('y', { mine: false })], []))).toEqual(['x'])
  })
  it('eierens mapper vises ikke hos andre, og like navn er samme mappe', () => {
    expect(folderList(['Tom', 'HØST'], rows)).toEqual(['HØST', 'Tom'])
    expect(keys(visibleRows(rows, { folder: 'høst', text: '', sort: { key: 'name', desc: false } }))).toEqual(['c1', 'c2'])
  })
  it('navn og mappe som er endret på en annen enhet, vises før kampanjen er hentet hit', () => {
    const [r] = fileRows([e('gammel', { cloud: 'c1', folder: 'A' })], [m('c1', { name: 'ny', folder: 'B', version: 2 })])
    expect(r).toMatchObject({ name: 'ny', folder: 'B' })
  })
  it('søk går på tvers av mapper, og sorteringen følger valget', () => {
    expect(keys(visibleRows(rows, { folder: null, text: 'HØST', sort: { key: 'name', desc: true } }))).toEqual(['c2', 'c1'])
    expect(keys(visibleRows(rows, { folder: null, text: 'test bo', sort: { key: 'name', desc: false } }))).toEqual(['c4', 'c3'])
  })
  it('Shift+klikk begge veier', () => {
    expect(rangeKeys(rows, 'mistet', 'her')).toEqual(['her', 'c1', 'mistet'])
    expect(rangeKeys(rows, null, 'c2')).toEqual(['c2'])
  })
  it('sletting: egne i skyen til papirkurven, delte bare herfra, og usikre regnes som borte for godt', () => {
    const p = deletePlan(rows, true)
    expect([keys(p.trash), keys(p.gone), keys(p.here), keys(p.skip)]).toEqual([['c1', 'c2'], ['her', 'mistet'], ['c3'], ['c4']])
    expect(keys(deletePlan(rows, false).gone)).toHaveLength(6)
  })
  it('slettet i skyen fra en annen enhet: står bare på enheten, ikke som «I skyen» eller «Delt med meg»', () => {
    const list = [e('min', { cloud: 'x1', role: 'owner', folder: 'Jul' }), e('fått', { cloud: 'x2', role: 'editor', folder: 'Eierens' }), e('ny', { cloud: 'x3', role: 'owner' })]
    // x3 ble lastet opp etter at skylisten ble hentet, og er ikke borte
    const r = fileRows(list, [], ['x1', 'x2'])
    expect(r.map((x) => [x.key, !!x.lost, x.shared, x.folder])).toEqual([['min', true, false, 'Jul'], ['fått', true, false, null], ['ny', false, false, null]])
    expect(keys(inPlace(r, 'cloud'))).toEqual(['ny'])
    expect(inPlace(r, 'shared')).toEqual([])
    expect(r.map(unsure)).toEqual([false, false, true])
    // uten skyliste vet vi ikke
    expect(fileRows(list, null, ['x1']).some((x) => x.lost)).toBe(false)
  })
  it('sletting før skylisten er lastet: raden slås opp på nytt, og skykampanjen går til papirkurven i skyen', () => {
    const before = fileRows([e('a', { cloud: 'c1', role: 'owner' }), e('b', { cloud: 'c3', role: 'editor' }), e('bare-her')], null)
    expect(before.map(unsure)).toEqual([true, true, false])
    const p = deletePlan(nowInCloud(before, [m('c1'), m('c3', { mine: false }), m('annen')], ['c1', 'c3']), true)
    expect([keys(p.trash), keys(p.here), keys(p.gone)]).toEqual([['c1'], ['c3'], ['bare-her']])
    expect(nowInCloud(fileRows([], [m('borte')]), [], [])).toEqual([])
  })
})
