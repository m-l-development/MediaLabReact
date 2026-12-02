import { describe, expect, it } from 'vitest'
import { classifyRefs, collectRefs, refKind } from './project-refs'

describe('Prosjektreferanser (manglende filer)', () => {
  it('kjenner typene og ignorerer andre strenger', () => {
    expect(refKind('m:abc')).toBe('local')
    expect(refKind('ch:11111111-0000-4000-8000-000000000000')).toBe('church')
    expect(refKind('dbx:/Apps/MediaLab/a.jpg')).toBe('dropbox')
    expect(refKind('m:')).toBeNull()
    expect(refKind('images/logo.png')).toBeNull()
    expect(refKind('data:image/png;base64,xx')).toBeNull()
  })

  it('samler referanser dypt, uten duplikater, i rekkefølge', () => {
    const shared = { src: 'm:a' }
    const doc = { pages: [{ layers: [shared, { src: 'ch:f1' }, shared, { fill: { img: 'dbx:/x.png' } }] }], bg: 'm:a', note: 'hei', n: 3, z: null }
    expect(collectRefs(doc)).toEqual(['m:a', 'ch:f1', 'dbx:/x.png'])
  })

  it('tåler sirkulære objekter', () => {
    const a: Record<string, unknown> = { src: 'm:1' }
    a.self = a
    expect(collectRefs(a)).toEqual(['m:1'])
  })

  it('deler i ok og manglende med de innsendte kontrollene', async () => {
    const r = await classifyRefs(['m:here', 'm:gone', 'ch:ok', 'ch:nope', 'dbx:/a.jpg', 'images/x.png', 'm:here'], {
      local: (id) => id === 'here',
      church: async (id) => id === 'ok',
      dropbox: async () => true,
    })
    expect(r.ok).toEqual(['m:here', 'ch:ok', 'dbx:/a.jpg'])
    expect(r.missing).toEqual([{ ref: 'm:gone', kind: 'local' }, { ref: 'ch:nope', kind: 'church' }])
  })

  it('uten kontroll: menighetens filer regnes som tilgjengelige, Dropbox som manglende; feil gir manglende', async () => {
    const r = await classifyRefs(['ch:a', 'dbx:/b.jpg', 'm:c'], { local: () => { throw new Error('IndexedDB') } })
    expect(r.ok).toEqual(['ch:a'])
    expect(r.missing).toEqual([{ ref: 'dbx:/b.jpg', kind: 'dropbox' }, { ref: 'm:c', kind: 'local' }])
  })
})
