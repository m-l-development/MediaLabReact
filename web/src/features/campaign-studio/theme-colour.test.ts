import { describe, expect, it } from 'vitest'
import { FORMATS, type PdDoc } from '../photo-design/engine/model'
import { loadLibrary } from '../photo-design/engine/templates'
import { libraryEntries } from './catalog'
import { luma, themeFromTemplate } from './derive-theme'
import { buildPage, buildPageFull, layoutById, LAYOUTS } from './layouts'
import { cleanTheme } from './model'
import { applyTheme } from './remap'

/**
 * Malens fargepreg skal følge med til de genererte layoutene. Grovt mål: andelen av flaten som er dekket av mettede
 * farger (bakgrunnen og fylte former med HSL-metning ≥ 0,25 og dekkevne ≥ 0,5; øverste form vinner, bilder teller
 * ikke). Formene måles med omsluttende boks (også frie former/stier, så malenes illustrasjoner overvurderes).
 * Før endringen mistet 30 av 165 maler mer enn 2/3 av fargeflaten sin i layoutene, lyse maler med mørk kant (002, 052,
 * 091) fikk mørk bakgrunn, og 37 maler fikk en støttefarge som ikke
 * finnes i malen (fast gullfarge som reserve).
 */
const HEX = /^#[0-9a-f]{6}$/i
const SQ = FORMATS.find((f) => f.k === 'sq')!

function sat(h: string): number {
  const n = parseInt(h.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number]
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  return d === 0 ? 0 : d / (1 - Math.abs(mx + mn - 1))
}

/** Fargen øverst i hvert punkt i et 24 × 24-rutenett (null = bilde eller ingen fylt farge). */
function surface(d: PdDoc, exact = false): (string | null)[] {
  const N = 24
  const out: (string | null)[] = []
  for (let yi = 0; yi < N; yi++) for (let xi = 0; xi < N; xi++) {
    const x = ((xi + 0.5) / N) * d.w
    const y = ((yi + 0.5) / N) * d.h
    let col: string | null = HEX.test(d.bg ?? '') ? (d.bg as string) : null
    for (const L of d.layers) {
      if (L.hidden || (L.type !== 'shape' && L.type !== 'image')) continue
      // exact: bare former der boksen er formen (ikke frie former, klippede eller roterte former)
      if (exact && L.type === 'shape' && (L.kind === 'path' || L.poly || (L.rot ?? 0) % 180)) continue
      if (Math.abs(x - L.x) > L.w / 2 || Math.abs(y - L.y) > L.h / 2) continue
      if (L.type === 'image') col = null
      else if ((L.op ?? 1) >= 0.5 && HEX.test(L.fill)) col = L.fill
    }
    out.push(col)
  }
  return out
}
const colourful = (d: PdDoc): number => {
  const s = surface(d)
  return s.filter((c) => !!c && sat(c) >= 0.25).length / s.length
}
/** Malens synlige bakgrunn: fargen som dekker mest av flaten (målt med firkanter der boksen er formen). */
function visibleBg(d: PdDoc): string | null {
  const n = new Map<string, number>()
  for (const c of surface(d, true)) if (c) n.set(c.toLowerCase(), (n.get(c.toLowerCase()) ?? 0) + 1)
  // (bilder over hele flaten: ingen egen bakgrunn)
  const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0]
  return top && top[1] >= 0.3 * 24 * 24 ? top[0] : null
}

describe('Campaign Studio: layoutene beholder malens fargepreg', () => {
  it('færre maler mister fargeflaten sin, og lyse maler får aldri mørk bakgrunn', async () => {
    const entries = libraryEntries(await loadLibrary())
    let sumT = 0
    let sumL = 0
    const lost: string[] = []
    const darkened: string[] = []
    const invented: string[] = []
    for (const t of entries) {
      const th = themeFromTemplate(t.doc, { kind: 'library', id: t.id, name: t.name })
      const pages = LAYOUTS.map((l) => buildPage(th, l, SQ))
      const tc = colourful(t.doc)
      const lc = pages.reduce((a, p) => a + colourful(p), 0) / pages.length
      sumT += tc
      sumL += lc
      if (tc > 0 && lc < tc / 3) lost.push(`${t.id} ${tc.toFixed(2)}→${lc.toFixed(2)}`)
      const own = visibleBg(t.doc)
      if (own && luma(own) > 170) for (const p of pages) if (HEX.test(p.bg ?? '') && luma(p.bg as string) < 90) darkened.push(`${t.id} ${own}→${p.bg}`)
      const all = [t.doc.bg, ...t.doc.layers.flatMap((L) => (L.type === 'shape' ? [L.fill, L.fill2, L.strokeW > 0 ? L.strokeC : null] : L.type === 'text' ? [L.color, L.barColor, L.hl?.c] : L.type === 'glow' ? [L.color] : []))]
      // støttefargen og flatefargen finnes i malen (ikke en oppfunnet farge) når malen har mettede farger
      const has = new Set(all.filter((c): c is string => !!c && HEX.test(c)).map((c) => c.toLowerCase()))
      if ([...has].some((c) => sat(c) >= 0.2) && (!has.has(th.colors[2]) || (th.panel && !has.has(th.panel)))) invented.push(t.id)
    }
    const n = entries.length
    console.info(`fargeflate: maler ${(sumT / n).toFixed(3)}, layouter ${(sumL / n).toFixed(3)}; mister > 2/3: ${lost.length}/${n}; oppfunnet støttefarge: ${invented.length}`)
    console.info(`mister fortsatt farge: ${lost.join(', ')}`)
    expect([...new Set(darkened)]).toEqual([])
    expect(invented).toEqual([])
    // før: 30 maler mistet mer enn 2/3 av fargeflaten
    expect(lost.length).toBeLessThanOrEqual(15)
    // før: layoutene hadde i snitt 0,375 fargeflate (malene 0,457)
    expect(sumL / n).toBeGreaterThan(0.39)
  }, 180_000)
  it('flatefargen følger temaet: lagres i øyeblikksbildet, og temabytte farger panelene på nytt (ikke egne farger)', async () => {
    const lib = await loadLibrary()
    const th = (id: string) => {
      const t = lib.find((x) => x.id === id)!
      return themeFromTemplate(t.doc, { kind: 'library', id, name: t.name })
    }
    const a = th('011')
    const b = th('P2-01')
    expect(a.panel).toBe('#a9431b')
    expect(cleanTheme(JSON.parse(JSON.stringify(a)))?.panel).toBe(a.panel)
    const delt = layoutById('delt')!
    const built = buildPageFull(a, delt, SQ)
    const panelId = Object.entries(built.info.slots).find(([, k]) => k === 'panel:0')![0]
    const fill = (d: PdDoc, id: string) => (d.layers.find((L) => L.id === id) as { fill: string }).fill
    expect(fill(built.doc, panelId)).toBe(a.panel)
    const next = applyTheme(built.doc, built.info, b, a)
    expect(fill(next.doc, panelId)).toBe(b.panel)
    // tekst på flaten er lesbar
    for (const L of next.doc.layers) if (L.type === 'text' && next.layout.slots[L.id]?.startsWith('heading')) expect(Math.abs(luma(L.color) - luma(b.panel!))).toBeGreaterThanOrEqual(70)
    // en flate brukeren har farget selv, beholdes
    const own = { ...built.doc, layers: built.doc.layers.map((L) => (L.id === panelId ? { ...L, fill: '#123456' } : L)) }
    expect(fill(applyTheme(own, built.info, b, a).doc, panelId)).toBe('#123456')
  })
})
