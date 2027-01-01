import type { CatalogEntry, Look, TemplateTags } from '../../../shared/suggest/tags'
import { catalogColors, deriveTags } from '../../../shared/suggest/tags'
import { isFront, reid } from './front'
import { changeFormat } from './layout'
import { uid, type PdDoc, type PdLayer, type Scheme, type TextLayer } from './model'
import { applyScheme } from './palette'
import type { LibPhoto } from './templates'

/**
 * Designforslag i Photo Design (L8): merker for malbiblioteket, og de rene dokumentendringene bak «Bruk hele
 * forslaget», «Bare farger» og «Bare fonter». Alt her er rene funksjoner (nytt dokument inn → nytt dokument ut); editoren
 * legger dem inn med sin vanlige setDoc, så de kan angres som alle andre endringer.
 */

const HEX = /^#[0-9a-f]{6}$/i

/** Det malen ser ut som: synlig bakgrunn (bakgrunnen, eller en form som dekker nesten hele flaten) og bildeandel. */
export function lookOf(d: PdDoc): Look {
  const area = d.w * d.h
  const cover = (L: { x: number; y: number; w: number; h: number }) => {
    const w = Math.min(d.w, L.x + L.w / 2) - Math.max(0, L.x - L.w / 2)
    const h = Math.min(d.h, L.y + L.h / 2) - Math.max(0, L.y - L.h / 2)
    return w > 0 && h > 0 ? (w * h) / area : 0
  }
  let bg = d.bg && HEX.test(d.bg) ? d.bg : null
  let photo = 0
  for (const L of d.layers) {
    if (L.hidden) continue
    if (L.type === 'image') photo = Math.max(photo, cover(L))
    else if (L.type === 'shape' && HEX.test(L.fill) && (L.op ?? 1) >= 0.6 && cover(L) >= 0.85) bg = L.fill
  }
  return { bg, photo }
}

/** Merkene for alle malene i biblioteket (katalogens rekkefølge). Maler uten katalogoppføring får merker fra navnet. */
export function libTags(lib: readonly LibPhoto[], catalog: readonly CatalogEntry[]): TemplateTags[] {
  const byId = new Map(catalog.map((e) => [e.id, e]))
  return lib.map((t) => deriveTags(byId.get(t.id) ?? { id: t.id, name: t.name, cat: t.cat, format: t.format, stil: '', ref: '', bruk: '', fonter: '', farger: '' }, lookOf(t.doc)))
}

/** Malens tre farger som fargevalg (bakgrunn, tekst, støttefarge): fra katalogen, ellers fra malen selv. */
export function tplScheme(t: LibPhoto, e?: CatalogEntry | null): Scheme {
  const c = (e && catalogColors(e.farger)) ?? docColors(t.doc)
  return { k: 'custom', c, r: [0, 1, 2] }
}

/** Farger fra selve dokumentet: bakgrunn, den største teksten, og første mettede farge (ellers teksten). */
function docColors(d: PdDoc): [string, string, string] {
  const bg = lookOf(d).bg ?? '#ffffff'
  const texts = textsBySize(d.layers)
  const tx = texts.find((L) => HEX.test(L.color))?.color.toLowerCase() ?? '#111111'
  const sat = (h: string) => {
    const n = parseInt(h.slice(1), 16)
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
    return (Math.max(r, g, b) - Math.min(r, g, b)) / 255
  }
  const cand = d.layers.flatMap((L) => (L.type === 'shape' ? [L.fill] : L.type === 'text' ? [L.color] : [])).filter((h) => HEX.test(h) && sat(h) >= 0.3 && h.toLowerCase() !== bg.toLowerCase())
  return [bg.toLowerCase(), tx, (cand[0] ?? tx).toLowerCase()]
}

const textsBySize = (layers: readonly PdLayer[]): TextLayer[] =>
  layers.filter((L): L is TextLayer => L.type === 'text' && !L.hidden).map((L, i) => [L, i] as const).sort((a, b) => b[0].size * (b[0].tsy ?? 1) - a[0].size * (a[0].tsy ?? 1) || a[1] - b[1]).map(([L]) => L)

/** En font i forslaget: navn og (for malens fonter) vekten den brukes med. */
export interface FontPick { font: string; weight?: number }
export interface FontPair { heading: FontPick; body: FontPick }

/** Overskrifter: tekstlag minst 60 % av den største teksten (alltid minst det største). */
export const HEADING_SHARE = 0.6

/** Overskrifts- og brødtekstfonten i et dokument, etter størrelse. null = ingen tekst. */
export function fontsOf(d: PdDoc): FontPair | null {
  const texts = textsBySize(d.layers)
  const top = texts[0]
  if (!top) return null
  const max = top.size * (top.tsy ?? 1)
  const body = texts.filter((L) => L.size * (L.tsy ?? 1) < max * HEADING_SHARE)
  // brødteksten: fonten flest av de mindre tekstene bruker (likt: den største av dem)
  const count = new Map<string, number>()
  for (const L of body) count.set(L.font, (count.get(L.font) ?? 0) + 1)
  const bf = body.reduce<TextLayer | null>((a, L) => (!a || (count.get(L.font) ?? 0) > (count.get(a.font) ?? 0) ? L : a), null)
  return { heading: { font: top.font, weight: top.weight }, body: bf ? { font: bf.font, weight: bf.weight } : { font: top.font, weight: top.weight } }
}

/** Fontene i lagene etter størrelse: de største tekstene får overskriftsfonten, de andre brødtekstfonten. */
function fontLayers(layers: PdLayer[], max: number, f: FontPair): PdLayer[] {
  return layers.map((L) => {
    if (L.type !== 'text') return L
    const p = L.size * (L.tsy ?? 1) >= max * HEADING_SHARE ? f.heading : f.body
    return { ...L, font: p.font, ...(p.weight != null ? { weight: p.weight } : {}) }
  })
}

/** «Bare fonter»: bytter fontene i tekstlagene (begge sider), rangert etter tekststørrelse. Annet endres ikke. */
export function applyFonts(d: PdDoc, f: FontPair): PdDoc {
  const all = [...d.layers, ...(d.back?.layers ?? [])]
  const top = textsBySize(all)[0]
  if (!top) return d
  const max = top.size * (top.tsy ?? 1)
  return { ...d, layers: fontLayers(d.layers, max, f), ...(d.back ? { back: { ...d.back, layers: fontLayers(d.back.layers, max, f) } } : {}) }
}

/** Profilens fonter som et fontpar (vekten beholdes). null = profilen har ingen fonter. */
export function brandFonts(fonts: { heading: string | null; body: string | null } | null | undefined): FontPair | null {
  const h = fonts?.heading ?? fonts?.body ?? null
  const b = fonts?.body ?? fonts?.heading ?? null
  return h && b ? { heading: { font: h }, body: { font: b } } : null
}

export interface SuggestionOpts {
  /** Ønsket format; malen tilpasses (samme oppsett som «Format» i editoren) når den har et annet. */
  format?: { w: number; h: number } | null
  scheme?: Scheme | null
  fonts?: FontPair | null
}

/** Forslaget som dokument: en kopi av malen med egne ID-er, i ønsket format, farger og fonter. */
export function suggestionDoc(t: LibPhoto, o: SuggestionOpts = {}, now = Date.now()): PdDoc {
  const base = structuredClone(t.doc)
  let d: PdDoc = { ...base, id: uid('p'), name: t.name, created: now, updated: now, layers: reid(base.layers) }
  if (o.format && (o.format.w !== d.w || o.format.h !== d.h)) d = changeFormat(d, o.format, null, null).doc
  // fotomaler: motivet står et annet sted i et nytt format (utklippet tømmes, teksten står foran)
  if (d.w !== base.w || d.h !== base.h) d = { ...d, layers: d.layers.map((L) => (isFront(L) ? { ...L, src: null } : L)) }
  if (o.scheme) d = applyScheme(d, o.scheme)
  if (o.fonts) d = applyFonts(d, o.fonts)
  return d
}

/**
 * «Bruk hele forslaget» i et åpent prosjekt: innholdet byttes med forslaget, men prosjektet beholder ID, navn, kategori
 * og opprettelsestid (det er fortsatt det samme prosjektet, og endringen kan angres).
 */
export function replaceWith(cur: PdDoc, next: PdDoc): PdDoc {
  const out: PdDoc = { ...next, id: cur.id, name: cur.name, created: cur.created, updated: cur.updated }
  if (cur.cat !== undefined) out.cat = cur.cat
  else delete out.cat
  return out
}
