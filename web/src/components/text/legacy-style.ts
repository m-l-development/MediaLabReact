/**
 * Eldre tekstlag (uten textStyle) og fontpopupen/tekstverktøylinjen (Del A, T1 og T3 i SP-planen «editor.md»):
 *
 * - T1: endres bare verdier som finnes på det eldre laget (størrelse, justering, linjeavstand, bokstavavstand,
 *   fet/tykkelse, kursiv – og i Thumbnail loddrett plassering), skrives de rett til lagets egne felt. Laget forblir
 *   eldre, og malens øvrige egenskaper (grunnlinje, slitt tekst, forløp, skygger, bakgrunnsboks, bue …) står urørt.
 * - Alt annet (effekter, former, understrek, gjennomstreking, retning, speilvending …) krever den nye tekstmodellen:
 *   da konverteres laget som før. T3: når konverteringen ville miste noe laget har, spør editoren først.
 *
 * Rene funksjoner, brukt av Photo Design og Thumbnail Studio (ikke av Motion eller Loop).
 */
import { normalizeStyle, type TextStyle } from '../fontpicker/TextStyle.jsx'

/** Nøkler som kan skrives til et eldre lag. `alignV` bare der laget har loddrett plassering (Thumbnail). */
const T1_KEYS = new Set(['size', 'alignH', 'lineHeight', 'tracking', 'bold', 'weight', 'italic'])

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Nøklene (i normalisert stil) som er ulike. */
export function styleDiff(prev: Partial<TextStyle> | null | undefined, next: Partial<TextStyle> | null | undefined): string[] {
  const a = normalizeStyle(prev ?? {}) as unknown as Record<string, unknown>
  const b = normalizeStyle(next ?? {}) as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].filter((k) => !same(a[k], b[k]))
}

export interface LegacyFields {
  size: number
  align: 'left' | 'center' | 'right'
  lh: number
  /** Bokstavavstand: Thumbnail i em (andel av størrelsen), Photo i px. */
  ls: number
  weight: number
  italic?: boolean | undefined
  /** Thumbnail */
  valign?: 'top' | 'middle' | 'bottom' | undefined
}

export interface LegacyOpts {
  /** Bokstavavstand lagres i px (Photo) i stedet for em (Thumbnail). */
  lsPx: boolean
  /** Laget har loddrett plassering (Thumbnail `valign`). */
  valign: boolean
}

/**
 * Feltene et eldre lag får når stilen endres fra `prev` (det popupen viste, `textStyleOf`) til `next`.
 * `null` = endringen kan ikke uttrykkes på et eldre lag (laget må konverteres).
 */
export function legacyPatch(L: LegacyFields, prev: Partial<TextStyle> | null | undefined, next: Partial<TextStyle> | null | undefined, o: LegacyOpts): Partial<LegacyFields> | null {
  const diff = styleDiff(prev, next)
  if (!diff.length) return {}
  for (const k of diff) if (!T1_KEYS.has(k) && !(o.valign && k === 'alignV')) return null
  const n = normalizeStyle(next ?? {})
  const out: Partial<LegacyFields> = {}
  const d = new Set(diff)
  let size = L.size
  if (d.has('size')) {
    if (n.size == null) return null // «Tilpass til boksen» (stilens størrelse fjernes) finnes ikke på eldre lag
    size = Math.max(1, Math.round(n.size))
    // bare størrelsen: grunnlinjen (Photo `bl`) og bokstavavstanden i px står urørt, så «+» og så «−» gir laget
    // tilbake nøyaktig (editor.md AK2). Plasseringen ved store endringer hører til T2.
    if (size !== L.size) out.size = size
  }
  if (d.has('alignH')) out.align = n.alignH === 'left' || n.alignH === 'right' ? n.alignH : 'center'
  if (d.has('alignV') && o.valign) out.valign = n.alignV === 'top' || n.alignV === 'bottom' ? n.alignV : 'middle'
  if (d.has('lineHeight')) out.lh = Math.round(n.lineHeight * 100) / 100
  if (d.has('tracking')) {
    const em = n.tracking / 1000
    out.ls = o.lsPx ? Math.round(em * size * 100) / 100 : em
  }
  if (d.has('bold') || d.has('weight')) out.weight = n.weight || (n.bold ? 700 : 400)
  if (d.has('italic')) out.italic = !!n.italic
  return out
}

/** Ingen tykkelse/kursiv fra et eldre lag blir stående i strid med stilen (N-03): verdiene laget får sammen med textStyle. */
export function styleWeight(ts: Partial<TextStyle> | null | undefined): { weight: number; italic: boolean } {
  const s = normalizeStyle(ts ?? {})
  return { weight: s.weight || (s.bold ? 700 : 400), italic: !!s.italic }
}

/**
 * Snittet et eldre tekstlag faktisk tegnes med (Q2T-03): nærmeste tykkelse fonten har (samme fet-status) og kursiv bare
 * når fonten har ekte kursiv – nettleseren skal aldri lage falsk fet eller kursiv. Ukjente fonter: som lagret.
 */
export function realFace(weight: number, italic: boolean, have: number[] | null, hasItalic: boolean): { weight: number; italic: boolean } {
  return { weight: have ? nearestWeight(weight, have) : weight, italic: italic && hasItalic }
}

/** Nærmeste tykkelse fonten har, helst med samme «fet»-status (F-17). Lista tom = beholdes. */
export function nearestWeight(want: number, have: number[]): number {
  if (!have.length || have.includes(want)) return want
  const bold = want >= 600
  const pool = have.filter((w) => (w >= 600) === bold)
  const list = pool.length ? pool : have
  return list.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a))
}

/** Snittene et tekstlag trenger til lasting: lagets egne, og for lag med stil også stilens (N-03). */
export function fontLoads(l: { font: string; weight: number; italic?: boolean | undefined; textStyle?: Partial<TextStyle> | null | undefined }): { font: string; weight: number; italic: boolean }[] {
  const own = { font: l.font, weight: l.weight, italic: !!l.italic }
  if (!l.textStyle) return [own]
  const s = styleWeight(l.textStyle)
  return s.weight === own.weight && s.italic === own.italic ? [own] : [own, { font: l.font, ...s }]
}
