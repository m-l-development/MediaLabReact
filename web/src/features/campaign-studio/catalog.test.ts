import { describe, expect, it } from 'vitest'
import { bounds } from '../photo-design/engine/layout'
import { FORMATS, type PdDoc } from '../photo-design/engine/model'
import { loadLibrary } from '../../test/gamle-maler'
import { type LibPhoto } from '../photo-design/engine/templates'
import { loadPhotoCatalog } from '../../shared/suggest'
import { campaignCompat, filterEntries, incompatible, libraryEntries } from './catalog'
import { themeFromTemplate } from './derive-theme'
import { buildPageFull, CONTENT_ROLES, LAYOUTS, roleOf, themeFonts } from './layouts'

const SQ = FORMATS.find((f) => f.k === 'sq')!
const STORY = FORMATS.find((f) => f.k === 'story')!

describe('Campaign Studio: hele Photo-biblioteket som kampanjegrunnlag', () => {
  it('alle Photo-maler er med (ingen egen liste, ingen kopier); bare ukompatible holdes utenfor, med grunn', async () => {
    const lib = await loadLibrary()
    const entries = libraryEntries(lib, await loadPhotoCatalog())
    const bad = incompatible(lib)
    expect(entries.length + bad.length).toBe(lib.length)
    expect(entries.length).toBeGreaterThanOrEqual(150)
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length)
    // samme dokument som i Photo Design (referanse, ikke kopi)
    for (const e of entries.slice(0, 5)) expect(e.doc).toBe(lib.find((t) => t.id === e.id)!.doc)
  })

  it('en ny Photo-mal blir kampanjegrunnlag automatisk; en ukompatibel blir det ikke', async () => {
    const lib = await loadLibrary()
    const base = lib.find((t) => campaignCompat(t.doc).ok)!
    const ny: LibPhoto = { ...base, id: 'NY-01', name: 'Ny testmal for innhøsting', doc: { ...base.doc, id: 'ny' } }
    const serie: LibPhoto = { ...base, id: 'NY-02', name: 'Serie', doc: { ...base.doc, batch: { items: [] } } as unknown as PdDoc }
    const e = libraryEntries([...lib, ny, serie])
    expect(e.some((x) => x.id === 'NY-01')).toBe(true)
    expect(e.some((x) => x.id === 'NY-02')).toBe(false)
    expect(filterEntries(e, { cat: '*', q: 'innhøsting', shape: 'alle' }).map((x) => x.id)).toEqual(['NY-01'])
  })

  it('søk på høytid og arrangement finner malene (katalogens metadata), og formatfilteret virker', async () => {
    const e = libraryEntries(await loadLibrary(), await loadPhotoCatalog())
    for (const q of ['påske', 'jul', 'konfirmasjon', 'konsert']) expect(filterEntries(e, { cat: '*', q, shape: 'alle' }).length, q).toBeGreaterThan(0)
    const tall = filterEntries(e, { cat: '*', q: '', shape: 'staende' })
    expect(tall.length).toBeGreaterThan(0)
    expect(tall.every((x) => x.h > x.w)).toBe(true)
  })

  it('hver kompatible mal gir en identitet, og alle layoutene bygges i den (kvadrat og story), innenfor flaten', async () => {
    const e = libraryEntries(await loadLibrary(), await loadPhotoCatalog())
    expect(LAYOUTS.length).toBeGreaterThanOrEqual(20)
    for (const t of e) {
      const theme = themeFromTemplate(t.doc, { kind: 'library', id: t.id, name: t.name })
      const fonts = themeFonts(theme).map((x) => x.font)
      for (const l of LAYOUTS) {
        for (const f of [SQ, STORY]) {
          const b = buildPageFull(theme, l, f)
          const texts = b.doc.layers.filter((L) => L.type === 'text')
          // identiteten følger malen: tekstene bruker malens fonter
          for (const L of texts) expect(fonts, `${t.id} ${l.id}`).toContain(L.type === 'text' ? L.font : '')
          for (const L of b.doc.layers.filter((x) => (CONTENT_ROLES as readonly string[]).includes(roleOf(b.info.slots[x.id]) ?? ''))) {
            const bb = bounds([L])
            expect(bb.x0 >= -1 && bb.y0 >= -1 && bb.x1 <= f.w + 1 && bb.y1 <= f.h + 1, `${t.id} ${l.id} ${f.k} ${L.name}`).toBe(true)
          }
        }
      }
    }
  }, 120_000)
})
