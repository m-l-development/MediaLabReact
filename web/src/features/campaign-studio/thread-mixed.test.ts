import { describe, expect, it } from 'vitest'
import { FORMATS, type PdDoc, type TextLayer } from '../photo-design/engine/model'
import { loadLibrary } from '../photo-design/engine/templates'
import { planPages, tplFormat, type TplPick } from './compose'
import { themeFromTemplate } from './derive-theme'
import { CONTENT_ROLES, roleOf, TPL_LAYOUT } from './layouts'
import { DEFAULT_THREAD, type Group, type Page } from './model'
import { CUSTOM_LAYOUT, customPage, groupTheme, threadPages } from './thread'

/**
 * Sluttkontroll før push (2026-12): en blandet kampanje (rød, lys, mørk og fargerik julemal + egne sider) i mange
 * rekkefølger. Rød tråd: felles skrift for alle, hver mal beholder sin bakgrunn og sin layout, resultatet er det samme
 * uansett rekkefølge; egne sider har ingen malinnhold eller malplasser; AV gir alle sidene tilbake slik de var.
 */
const SQ = FORMATS.find((f) => f.k === 'sq')!
const IDS = ['003', 'P2-03', '028', 'P2-05'] // rød, lys, mørk, fargerik jul

async function campaign() {
  const lib = await loadLibrary()
  const groups: Group[] = []
  const pages: Page[] = []
  for (const id of IDS) {
    const t = lib.find((x) => x.id === id)!
    const ref = { kind: 'library' as const, id, name: t.name }
    const pick: TplPick = { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
    const r = planPages(pick, [TPL_LAYOUT, 'tekstside', 'program'], tplFormat(pick)!, { title: 'Sommerfest', date: '', time: '', place: '', desc: '', contact: '' })
    groups.push(...r.groups)
    pages.push(...r.pages)
  }
  const custom: Group = { id: 'egne', name: 'Egne sider', themeId: null, custom: true }
  groups.push(custom)
  // to egne sider: én i lys identitet (ved P2-03) og én i mørk (ved 028)
  const g = (i: number) => groups[i]!.id
  const c1 = customPage({ groups }, groupTheme({ groups }, g(1)), null, SQ, custom.id)
  const c2 = customPage({ groups }, groupTheme({ groups }, g(2)), null, SQ, custom.id)
  pages.push(c1, c2)
  return { groups, pages, lead: g(1) }
}

const texts = (d: PdDoc) => d.layers.filter((L): L is TextLayer => L.type === 'text')
function shuffle<T>(a: T[], seed: number): T[] {
  const out = [...a]
  let s = seed
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280
    const j = Math.floor((s / 233280) * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

describe('sluttkontroll: rød tråd i en blandet kampanje', () => {
  it('samme resultat for hver side uansett rekkefølge (10 rekkefølger)', async () => {
    const { groups, pages, lead } = await campaign()
    const t = DEFAULT_THREAD(lead)
    const ref = new Map(threadPages({ groups, pages }, t).pages.map((p) => [p.id, JSON.stringify(p.stored.doc)]))
    for (let s = 1; s <= 10; s++) {
      const out = threadPages({ groups, pages: shuffle(pages, s) }, t).pages
      for (const p of out) expect(JSON.stringify(p.stored.doc), `${p.name} (rekkefølge ${s})`).toBe(ref.get(p.id))
    }
  })

  it('felles skrift for alle sidene; hver mal beholder bakgrunn og layout; egne sider får tråden uten malinnhold', async () => {
    const { groups, pages, lead } = await campaign()
    const L = groupTheme({ groups }, lead)!
    const out = threadPages({ groups, pages }, DEFAULT_THREAD(lead)).pages
    const fonts = new Set([L.fonts.heading, L.fonts.body])
    out.forEach((p, i) => {
      const b = pages[i]!
      // hovedmalens egne sider er uendret (de er identiteten); de andre får hovedmalens skrift
      if (p.groupId === lead) expect(p.stored.doc).toEqual(b.stored.doc)
      // (ornamenter i malens egen grafikk er pynt, ikke tekst, og beholder malens skrift)
      else for (const T of texts(p.stored.doc).filter((x) => !p.layout?.slots[x.id]?.startsWith('deco:mal:'))) expect(fonts.has(T.font), `${p.name}: ${T.font}`).toBe(true)
      // egen identitet: bakgrunnen er malens (eller den egne sidens) – ikke hovedmalens
      expect(p.stored.doc.bg, p.name).toBe(b.stored.doc.bg)
      // samme layout: like mange lag av hver type, og samme layout-ID
      const kinds = (d: PdDoc) => d.layers.map((x) => x.type).sort().join()
      expect(kinds(p.stored.doc), p.name).toBe(kinds(b.stored.doc))
      expect(p.layout?.layoutId, p.name).toBe(b.layout?.layoutId)
    })
    // bakgrunnene er fortsatt ulike: malene er ikke gjort like
    expect(new Set(out.map((p) => p.stored.doc.bg)).size).toBeGreaterThanOrEqual(4)
    // egne sider: ingen tekst, bilder eller malplasser (ikke tvunget inn i en mal eller layout)
    for (const p of out.filter((x) => x.layout?.layoutId === CUSTOM_LAYOUT.id)) {
      expect(p.stored.doc.layers.filter((x) => x.type === 'text' || x.type === 'image')).toHaveLength(0)
      expect(Object.values(p.layout?.slots ?? {}).filter((k) => (CONTENT_ROLES as readonly string[]).includes(roleOf(k) ?? ''))).toHaveLength(0)
    }
  })

  it('AV: alle sidene er nøyaktig som før tråden (malenes originale farger og uttrykk)', async () => {
    const { groups, pages, lead } = await campaign()
    const on = threadPages({ groups, pages }, DEFAULT_THREAD(lead)).pages
    const off = threadPages({ groups, pages: on }, null).pages
    off.forEach((p, i) => {
      const b = pages[i]!
      const sig = (d: PdDoc) => JSON.stringify(d.layers.map((x) => [x.type, Math.round(x.x), Math.round(x.y), x.type === 'text' ? [x.font, x.size, x.color] : x.type === 'shape' ? [x.fill, x.fill2] : null]))
      expect(sig(p.stored.doc), p.name).toBe(sig(b.stored.doc))
      expect(p.stored.doc.bg, p.name).toBe(b.stored.doc.bg)
    })
  })
})
