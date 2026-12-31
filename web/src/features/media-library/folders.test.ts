import { describe, expect, it } from 'vitest'
import type { Asset } from '../../domain/asset'
import { allFolders, folderName, inView } from './folders'

const a = (id: string, folder?: string) => ({ id, name: id, ...(folder ? { folder } : {}) }) as unknown as Asset

describe('mapper i Dine medier', () => {
  it('navn ryddes, og tomme navn avvises', () => {
    expect(folderName('  Påske \n 2027 ')).toBe('Påske 2027')
    expect(folderName('   ')).toBe(null)
  })
  it('en mappe som bare finnes på filene, vises også (ingen fil blir usynlig)', () => {
    expect(allFolders(['Jul'], [a('1', 'Påske'), a('2')])).toEqual(['Jul', 'Påske'])
    expect(allFolders(undefined, [])).toEqual([])
  })
  it('viser mappens filer, filene utenfor, og alt ved søk', () => {
    const rows = [a('1', 'Jul'), a('2')]
    expect(inView(rows, 'Jul', false).map((x) => x.id)).toEqual(['1'])
    expect(inView(rows, null, false).map((x) => x.id)).toEqual(['2'])
    expect(inView(rows, null, true).length).toBe(2)
  })
})
