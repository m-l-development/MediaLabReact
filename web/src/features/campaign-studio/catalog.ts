import type { PdDoc } from '../photo-design/engine/model'
import type { LibPhoto } from '../photo-design/engine/templates'
import { deriveTags, type CatalogEntry } from '../../shared/suggest'

/**
 * Photo-biblioteket som kampanjegrunnlag. Campaign Studio har ingen egen liste over maler: galleriet leser Photo Designs
 * bibliotek (`loadLibrary`) og katalogen (`docs/maler-katalog.json` → `shared/suggest/photo-catalog.json`) hver gang, så en
 * ny Photo-mal blir et kampanjegrunnlag uten egen registrering – hvis den er kompatibel. Identiteten utledes fra malen
 * (derive-theme.ts) og layoutene (layouts.ts) virker for alle temaer. Ingen maler kopieres.
 */

export type Compat = { ok: true } | { ok: false; reason: 'serie' | 'ingen-tekst' | 'for-liten' | 'tom' }

/**
 * Kan malen være grunnlag for en kampanje? Krav: et vanlig enkeltdokument (ikke en bildeserie), minst ett synlig tekstlag
 * (identitetens typografi hentes derfra) og en flate på minst 300 × 300 piksler.
 */
export function campaignCompat(doc: PdDoc | null | undefined): Compat {
  if (!doc || !Array.isArray(doc.layers) || !doc.layers.length) return { ok: false, reason: 'tom' }
  if (doc.batch) return { ok: false, reason: 'serie' }
  if (doc.w < 300 || doc.h < 300) return { ok: false, reason: 'for-liten' }
  if (!doc.layers.some((l) => l.type === 'text' && !l.hidden && String(l.text ?? '').trim())) return { ok: false, reason: 'ingen-tekst' }
  return { ok: true }
}

export interface LibEntry { id: string; name: string; cat: string; format: string; doc: PdDoc; search: string; w: number; h: number }

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')

/** De kompatible malene i biblioteket, med søketekst fra katalogen (navn, kategori, format, stil, bruk og anledninger). */
export function libraryEntries(lib: readonly LibPhoto[], catalog: readonly CatalogEntry[] = []): LibEntry[] {
  const byId = new Map(catalog.map((c) => [c.id, c]))
  const out: LibEntry[] = []
  for (const t of lib) {
    if (!campaignCompat(t.doc).ok) continue
    const c = byId.get(t.id)
    const occ = c ? deriveTags(c).occasions.join(' ') : ''
    const text = [t.id, t.name, t.cat, t.format, c?.stil, c?.bruk, c?.ref, c?.innhold, occ].filter(Boolean).join(' | ')
    out.push({ id: t.id, name: t.name, cat: t.cat, format: t.format, doc: t.doc, search: norm(text), w: t.doc.w, h: t.doc.h })
  }
  return out
}

/** Malene som ikke kan brukes (for rapport og tester). */
export function incompatible(lib: readonly LibPhoto[]): { id: string; name: string; reason: string }[] {
  return lib.flatMap((t) => {
    const r = campaignCompat(t.doc)
    return r.ok ? [] : [{ id: t.id, name: t.name, reason: r.reason }]
  })
}

/** Orientering for formatfilteret. */
export type Shape = 'alle' | 'kvadrat' | 'staende' | 'liggende'
export const shapeOf = (w: number, h: number): Exclude<Shape, 'alle'> => (Math.abs(w / h - 1) < 0.06 ? 'kvadrat' : h > w ? 'staende' : 'liggende')

/** Filtrering i galleriet: kategori ('*' = alle), søk (alle ordene må finnes) og orientering. */
export function filterEntries(list: readonly LibEntry[], o: { cat: string; q: string; shape: Shape }): LibEntry[] {
  const words = norm(o.q).split(/\s+/).filter(Boolean)
  return list.filter((e) => (o.cat === '*' || e.cat === o.cat) && (o.shape === 'alle' || shapeOf(e.w, e.h) === o.shape) && words.every((w) => e.search.includes(w)))
}
