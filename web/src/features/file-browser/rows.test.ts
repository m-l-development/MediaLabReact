import { describe, expect, it } from 'vitest'
import { assign, cleanFolders } from './folder-map'
import { bundle, each } from './ops'
import { fileClip, setFileClip, visibleRows, type BrowserRow } from './rows'
import { listZip } from '../../shared/lib/unzip'

const row = (key: string, o: Partial<BrowserRow> = {}): BrowserRow => ({ key, name: key, folder: null, updated: 1, thumb: '', ...o })

describe('filoversikten, felles regler', () => {
  it('alt samlet, bare utenfor grupper, eller én gruppe', () => {
    const l = [row('a', { folder: 'Kor' }), row('b'), row('c', { folder: 'id-1', folderLabel: 'Ungdom' })]
    const see = (o: { folder?: string | null; text?: string }) => visibleRows(l, { text: '', sort: { key: 'name', desc: false }, ...o }).map((r) => r.key)
    expect(see({})).toEqual(['a', 'b', 'c'])
    expect(see({ folder: null })).toEqual(['b'])
    expect(see({ folder: 'kor' })).toEqual(['a'])
    // det viste navnet treffer, ID-en gjør ikke
    expect(see({ folder: null, text: 'ungdom' })).toEqual(['c'])
    expect(see({ text: 'id-1' })).toEqual([])
  })
  it('utklippet gjelder bare verktøyet det kom fra', () => {
    setFileClip({ id: 'photo', keys: ['a'], cut: false })
    expect([fileClip('photo')?.keys, fileClip('motion')]).toEqual([['a'], null])
    setFileClip(null)
  })
  it('én som feiler, stopper ikke de andre', async () => {
    const r = await each([row('a'), row('b'), row('c')], (x) => (x.key === 'a' ? Promise.reject(new Error('x')) : Promise.resolve(x.key !== 'b')))
    expect(r).toMatchObject({ ok: 1, kept: ['a', 'b'] })
  })
  it('flere filer med samme navn blir ikke borte i ZIP-en', async () => {
    const f = (t: string) => ({ name: 'Plakat.mlproj', blob: new Blob([t]) })
    const z = await bundle([f('1'), f('2')], 'alle.zip')
    expect((await listZip(z.blob)).map((e) => e.name)).toEqual(['Plakat.mlproj', 'Plakat (2).mlproj'])
    expect((await bundle([f('1')], 'alle.zip')).name).toBe('Plakat.mlproj')
  })
  it('mappene tåler ødelagte innstillinger, og flytting rører ikke de andre', () => {
    expect(cleanFolders({ names: ['A', 3, ' '], of: { x: 'A', y: 4 } })).toEqual({ names: ['A'], of: { x: 'A' } })
    expect(cleanFolders('feil')).toEqual({ names: [], of: {} })
    const m = assign({ names: ['A'], of: { x: 'A' } }, ['y'], 'A')
    expect([m.of, assign(m, ['x'], null).of]).toEqual([{ x: 'A', y: 'A' }, { y: 'A' }])
  })
})
