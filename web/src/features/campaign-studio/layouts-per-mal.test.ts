import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FORMATS } from '../photo-design/engine/model'
import { loadLibrary } from '../photo-design/engine/templates'
import { loadPhotoCatalog } from '../../shared/suggest'
import { incompatible, libraryEntries } from './catalog'
import { themeFromTemplate } from './derive-theme'
import { buildPageFull, LAYOUTS, structureDiff, structureOf } from './layouts'

/**
 * «Én mal er ikke én layout»: hver kompatible Photo-mal skal gi mange reelt forskjellige layouter i sin egen identitet.
 * For hver mal bygges alle layoutene i malens tema (kvadrat), og vi teller hvor mange som er tydelig forskjellige
 * (grådig utvalg: en layout teller bare hvis strukturen skiller seg ≥ 0,3 fra alle som allerede er talt – samme mål som
 * layouts-distinct.test.ts). Krav: minst 8 per mal. MAL_RAPPORT=<fil> skriver oversikten per mal (markdown).
 */
const SQ = FORMATS.find((f) => f.k === 'sq')!
const STORY = FORMATS.find((f) => f.k === 'story')!

function distinctCount(sigs: Uint8Array[]): number {
  const kept: Uint8Array[] = []
  for (const s of sigs) if (kept.every((k) => structureDiff(k, s) >= 0.3)) kept.push(s)
  return kept.length
}

describe('Campaign Studio: flere layouter for hver eneste Photo-mal', () => {
  it('hver kompatible mal har minst 8 reelt forskjellige layouter i sin identitet (kvadrat og story)', async () => {
    const lib = await loadLibrary()
    const entries = libraryEntries(lib, await loadPhotoCatalog())
    const rows: string[] = []
    const low: string[] = []
    for (const t of entries) {
      const theme = themeFromTemplate(t.doc, { kind: 'library', id: t.id, name: t.name })
      const counts = [SQ, STORY].map((f) => {
        // byggingen må lykkes og gi redigerbare lag (tekst i malens fonter) for alle layoutene
        for (const l of LAYOUTS) expect(buildPageFull(theme, l, f).doc.layers.length, `${t.id} ${l.id}`).toBeGreaterThan(1)
        return distinctCount(LAYOUTS.map((l) => structureOf(l, f, theme)))
      })
      // malens egen komposisjon (nøyaktig kopi i malens format) kommer i tillegg
      const own = t.doc ? 1 : 0
      const min = Math.min(...counts)
      if (min < 8) low.push(`${t.id} ${min}`)
      rows.push(`| ${t.id} | ${t.name.replace(/\|/g, '/')} | ${t.cat} | ja | ${LAYOUTS.length + own} | ${counts[0]} / ${counts[1]} | ${min >= 8 ? 'ja' : 'NEI'} |`)
    }
    for (const b of incompatible(lib)) rows.push(`| ${b.id} | ${b.name.replace(/\|/g, '/')} | – | nei (${b.reason}) | 0 | – | – |`)
    if (process.env.MAL_RAPPORT) {
      const head = '| ID | Navn | Kategori | I Campaign Studio | Layouter å velge | Tydelig forskjellige (kvadrat / story) | ≥ 8 forskjellige |\n|---|---|---|---|---|---|---|'
      fs.writeFileSync(process.env.MAL_RAPPORT, `${head}\n${rows.join('\n')}\n`)
    }
    expect(low).toEqual([])
  }, 180_000)
})
