import { churchYear, type Season } from './church-year'
import { HOLIDAYS, RELATED, toneOf, type Kind, type Occasion, type Style, type TemplateTags } from './tags'

/**
 * Rangering av designforslag (L8): 3–5 maler ut fra innholdstype, anledning, format, stil og dato. Poengene er åpne
 * (hver mal får en liste over grunnene), og like poeng avgjøres av malens plass i katalogen – samme valg gir alltid de
 * samme forslagene. Variasjon: høyst ett forslag per malfamilie og høyst to med samme hovedstil eller kategori.
 */
export interface SuggestInput {
  kind?: Kind | null
  occasion?: Occasion | null
  /** Ønsket format (bredde × høyde); null = alle formater. */
  format?: { w: number; h: number } | null
  style?: Style | null
  date: Date
  /** Profilens bakgrunnsfarge (hovedfargen): maler med samme lyshet tar profilens farger best. */
  brandBg?: string | null
}

export type ReasonKey = 'occasion' | 'occasion-related' | 'occasion-other' | 'kind' | 'format' | 'format-adapt' | 'format-orient' | 'style' | 'season' | 'season-soon' | 'out-of-season' | 'brand-tone'
export interface Reason { k: ReasonKey; pts: number }
export interface Scored { id: string; score: number; reasons: Reason[] }

/** Poengene (samlet her, så reglene er lette å lese og justere). */
export const POINTS: Readonly<Record<ReasonKey, number>> = {
  'occasion': 50,
  'occasion-related': 20,
  'occasion-other': -40,
  'kind': 20,
  'format': 15,
  'format-adapt': 10,
  'format-orient': 4,
  'style': 15,
  'season': 10,
  'season-soon': 5,
  'out-of-season': -15,
  'brand-tone': 2,
}

/** Samme sideforhold (±3 %): malen kan tilpasses formatet uten at oppsettet endres mye. */
export const sameAspect = (a: { w: number; h: number }, b: { w: number; h: number }): boolean => Math.abs(a.w / a.h / (b.w / b.h) - 1) <= 0.03
const orient = (x: { w: number; h: number }) => (x.w > x.h * 1.05 ? 1 : x.h > x.w * 1.05 ? -1 : 0)

export function score(t: TemplateTags, input: SuggestInput, seasons: { now: readonly Season[]; soon: readonly Season[] }): Scored {
  const reasons: Reason[] = []
  const add = (k: ReasonKey) => reasons.push({ k, pts: POINTS[k] })
  const occ = input.occasion ?? null
  if (occ) {
    if (t.occasions.includes(occ)) add('occasion')
    else if ((RELATED[occ] ?? []).some((o) => t.occasions.includes(o))) add('occasion-related')
    // en mal for en annen høytid (og ikke for den valgte)
    if (!t.occasions.includes(occ) && t.occasions.some((o) => HOLIDAYS.has(o) && o !== occ && !(RELATED[occ] ?? []).includes(o))) add('occasion-other')
  } else {
    // ingen anledning valgt: høytidsmaler for det som er nå/snart løftes, de andre senkes
    const hol = t.occasions.filter((o) => HOLIDAYS.has(o))
    if (hol.some((o) => (seasons.now as readonly string[]).includes(o))) add('season')
    else if (hol.some((o) => (seasons.soon as readonly string[]).includes(o))) add('season-soon')
    else if (hol.length) add('out-of-season')
  }
  if (input.kind && t.kind === input.kind) add('kind')
  const f = input.format
  if (f) {
    if (f.w === t.w && f.h === t.h) add('format')
    else if (sameAspect(f, t)) add('format-adapt')
    else if (orient(f) === orient(t)) add('format-orient')
  }
  if (input.style && t.styles.includes(input.style)) add('style')
  if (input.brandBg && /^#[0-9a-f]{6}$/i.test(input.brandBg) && toneOf(input.brandBg) === t.tone) add('brand-tone')
  return { id: t.id, score: reasons.reduce((a, r) => a + r.pts, 0), reasons }
}

export const MIN_SUGGESTIONS = 3
export const MAX_SUGGESTIONS = 5

/**
 * De beste malene for valget: rangert etter poeng (så katalogrekkefølgen), med variasjon. Gir alltid 3–5 forslag når
 * det finnes minst 3 maler; variasjonsreglene løsnes bare når det ellers blir for få.
 */
export function suggest(tags: readonly TemplateTags[], input: SuggestInput, n = MAX_SUGGESTIONS): Scored[] {
  const cy = churchYear(input.date)
  const seasons = { now: cy.current, soon: cy.upcoming.map((u) => u.season) }
  const order = new Map(tags.map((t, i) => [t.id, i]))
  const byId = new Map(tags.map((t) => [t.id, t]))
  const ranked = tags.map((t) => score(t, input, seasons)).sort((a, b) => b.score - a.score || (order.get(a.id) as number) - (order.get(b.id) as number))
  const want = Math.max(MIN_SUGGESTIONS, Math.min(MAX_SUGGESTIONS, n))
  const out: Scored[] = []
  // nivå 2: alle regler; 1: bare én per malfamilie; 0: ingen (så det alltid blir nok forslag)
  const pick = (level: number) => {
    for (const s of ranked) {
      if (out.length >= want) return
      if (out.includes(s)) continue
      const t = byId.get(s.id) as TemplateTags
      const chosen = out.map((o) => byId.get(o.id) as TemplateTags)
      if (level >= 1 && chosen.some((c) => c.family === t.family)) continue
      if (level >= 2 && chosen.filter((c) => c.styles[0] === t.styles[0]).length >= 2) continue
      if (level >= 2 && !input.kind && chosen.filter((c) => c.kind === t.kind).length >= 2) continue
      out.push(s)
    }
  }
  for (const level of [2, 1, 0]) if (out.length < want) pick(level)
  // variasjonen kan ha hoppet over en mal med høyere poeng: forslagene vises likevel i poengrekkefølge
  return out.sort((a, b) => b.score - a.score || (order.get(a.id) as number) - (order.get(b.id) as number))
}
