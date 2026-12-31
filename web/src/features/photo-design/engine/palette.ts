import { COMBOS, luma, type Combo } from '../../thumbnail-studio/engine/colors'
import type { ThemeValue } from '../../../shared/templates/theme'
import { newDoc, type PdDoc, type PdLayer, type Scheme, type TplColors } from './model'

/**
 * Farger i malene: tre farger (`c`) og hvilken av dem som er bakgrunn, tekst og støttefarge (`r`). null = malens egne
 * farger («Standard»). Ferdige kombinasjoner er de samme som «Velg farge» i Thumbnail Studio (bakgrunn, tekst, aksent).
 *
 * Hvert lag husker malens opprinnelige farger (`tc`), og dokumentet bakgrunnen (`bg0`). Fargene regnes alltid ut fra
 * dem, så du kan bytte farger og rekkefølge så ofte du vil uten at noe forskyves – og en farge du har endret selv på
 * et lag, røres ikke.
 */
export const PALETTES: readonly Combo[] = COMBOS
export const ROLES = ['bg', 'text', 'off'] as const
export type Role = (typeof ROLES)[number]

const HEX = /^#[0-9a-f]{6}$/i
/** Minste forskjell i lyshet (0–255) mellom tekst og det den står på; under dette byttes tekstfargen. */
export const MIN_CONTRAST = 70

export const paletteOf = (k: string | null | undefined): Combo => PALETTES.find((p) => p.k === k) ?? (PALETTES[0] as Combo)

/** Ferdig kombinasjon → tre farger (bakgrunn, tekst, støtte). «Standard» → null (malens egne farger). */
export function schemeOfPreset(k: string): Scheme | null {
  const p = paletteOf(k).p
  return p ? { k: paletteOf(k).k, c: [p.bg, p.fg, p.acc], r: [0, 1, 2] } : null
}

/** Startfargene når du lager egne farger fra «Standard»: rød, hvit og rosa. */
export const STARTER: Scheme = { k: 'custom', c: ['#d7191f', '#ffffff', '#f6c1c7'], r: [0, 1, 2] }

export function validScheme(v: unknown): v is Scheme {
  const s = v as Scheme
  return !!s && Array.isArray(s.c) && s.c.length === 3 && s.c.every((x) => typeof x === 'string' && HEX.test(x))
    && Array.isArray(s.r) && s.r.length === 3 && s.r.every((i) => i === 0 || i === 1 || i === 2)
}

export function rolesOf(s: Scheme): Record<Role, string> {
  return { bg: s.c[s.r[0]] as string, text: s.c[s.r[1]] as string, off: s.c[s.r[2]] as string }
}

/** Alle seks rekkefølgene av de tre fargene (hurtigvalg). */
export const ORDERS: readonly [number, number, number][] = [[0, 1, 2], [1, 0, 2], [2, 0, 1], [0, 2, 1], [1, 2, 0], [2, 1, 0]]

/** Ny rolle: fargen `ci` til rollen `role`. Brukes fargen allerede i en annen rolle, bytter de to plass (ingen dobbel). */
export function assignRole(s: Scheme, role: Role, ci: number): Scheme {
  const ri = ROLES.indexOf(role)
  const r = [...s.r] as Scheme['r']
  const other = r.indexOf(ci)
  if (other >= 0 && other !== ri) r[other] = r[ri] as number
  r[ri] = ci
  return { ...s, k: 'custom', r }
}

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mix(a: string, b: string, t: number): string {
  const A = hexRgb(a), B = hexRgb(b)
  return '#' + A.map((v, i) => Math.round(v + ((B[i] as number) - v) * t).toString(16).padStart(2, '0')).join('')
}
function sat(h: string): number {
  const [r, g, b] = hexRgb(h).map((v) => v / 255) as [number, number, number]
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
  return d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
}

/** Alle fargene på laget som følger fargevalget (også markering, toning og skygger – ikke bare tekst og flate). */
const stopsOf = (L: PdLayer): { pst?: string[] } => {
  const p = L.type === 'shape' || L.type === 'text' ? L.paint : null
  const st = p?.flatMap((x) => ('st' in x ? x.st.map((s) => s[1]) : [])) ?? []
  return st.length ? { pst: st } : {}
}
const colorsOf = (L: PdLayer): TplColors => {
  const sh = L.shadows?.length ? { sh: L.shadows.map((x) => x.c) } : {}
  if (L.type === 'text') return { color: L.color, strokeC: L.strokeC, ...(L.barColor ? { barColor: L.barColor } : {}), ...sh, ...stopsOf(L) }
  if (L.type === 'shape') return { fill: L.fill, fill2: L.fill2, strokeC: L.strokeC, ...sh, ...stopsOf(L) }
  if (L.type === 'glow') return { color: L.color }
  if (L.type === 'image') return { ...(L.tint ? { tint: L.tint } : {}), ...sh }
  return { ...sh }
}

/** Toning over et bilde (delvis gjennomsiktig eller som går over til gjennomsiktig): beholder malens farge. */
function isToning(layers: PdLayer[], i: number): boolean {
  const L = layers[i] as PdLayer
  if (L.type !== 'shape') return false
  const onImage = layers.slice(0, i).some((q) => q.type === 'image' && Math.abs(L.x - q.x) <= q.w / 2 && Math.abs(L.y - q.y) <= q.h / 2)
  return onImage && ((L.op ?? 1) < 0.9 || !HEX.test(L.fill))
}

/** Fargen under punktet (x, y): øverste fylte form under laget `below`, ellers bakgrunnen. null = et bilde. */
function under(layers: PdLayer[], cols: Map<string, TplColors>, below: number, bg: string | null, x: number, y: number): string | null {
  for (let i = below - 1; i >= 0; i--) {
    const L = layers[i] as PdLayer
    if (L.hidden || L.type === 'text' || L.type === 'glow' || L.type === 'fx') continue
    if (Math.abs(x - L.x) > L.w / 2 || Math.abs(y - L.y) > L.h / 2) continue
    if (L.type === 'image') return null
    if (L.type === 'shape') {
      const c = cols.get(L.id) ?? {}
      const fill = c.fill ?? L.fill, fill2 = c.fill2 === undefined ? L.fill2 : c.fill2
      const f = HEX.test(fill) ? fill : fill2 && HEX.test(fill2) ? fill2 : null
      if (f && ((L.op ?? 1) >= 0.5 || !HEX.test(fill))) return f
    }
  }
  return bg && HEX.test(bg) ? bg : null
}

/**
 * «Menighetens profil» (malprofilen) – skånsom: malens bakgrunn og nøytrale farger (hvit, svart, grå, beige) beholdes,
 * så en lys mal forblir lys og en mørk mal mørk. Bare malens mettede farger (aksenter, fargede flater og tekster) byttes
 * mot profilens tre farger (hovedfarge, sekundærfarge, aksent) etter hvor mye de brukes – den mest brukte blir
 * hovedfargen osv. Malens fargevariasjon (opptil tre farger) og kontraster beholdes; teksten sikres lesbar til slutt.
 */
export const BRAND_K = 'brand'
/** Som BRAND_K, men malens bakgrunn og flater over hele siden beholdes (Campaign Studios røde tråd, felles aksent). */
export const BRAND_BG_K = 'brand-bg'

/** Kroma (0–1): forskjellen mellom sterkeste og svakeste kanal. Krem, beige, grå, svart og hvitt er nøytrale (< 0,2). */
function chroma(h: string): number {
  const [r, g, b] = hexRgb(h)
  return (Math.max(r, g, b) - Math.min(r, g, b)) / 255
}

function toHsl(h: string): [number, number, number] {
  const [r, g, b] = hexRgb(h).map((v) => v / 255) as [number, number, number]
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const hh = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [hh * 60, s, l]
}
function fromHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return '#' + [r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16).padStart(2, '0')).join('')
}

/**
 * Profilfargen `b` med omtrent samme lyshet som malens farge `o`: fargetonen og metningen følger profilen, lys/mørk
 * følger malen (lyset justeres i HSL, så fargen ikke blir grå slik en blanding med hvitt/svart gir).
 */
function toneLike(b: string, o: string): string {
  const want = luma(o)
  if (Math.abs(luma(b) - want) <= 35) return b
  const [h, s] = toHsl(b)
  let lo = 0, hi = 1
  for (let i = 0; i < 16; i++) {
    const l = (lo + hi) / 2
    const y = luma(fromHsl(h, s, l))
    if (Math.abs(y - want) <= 12) return fromHsl(h, s, l)
    if (y < want) lo = l
    else hi = l
  }
  return fromHsl(h, s, (lo + hi) / 2)
}

function brandColors(layers: PdLayer[], bg0: string | null, s: Scheme, cols: Map<string, TplColors>, dims?: { w: number; h: number }): { bg: string | null; cols: Map<string, TplColors> } {
  // BRAND_BG_K: malens bakgrunn og flater over hele siden beholdes (kampanjens røde tråd: bare aksentene blir felles)
  const keepBg = s.k === BRAND_BG_K
  const full = (L: PdLayer) => keepBg && L.type === 'shape' && !!dims && L.w >= dims.w * 0.95 && L.h >= dims.h * 0.95
  const keep = new Set<string>()
  if (keepBg) {
    if (bg0 && HEX.test(bg0)) keep.add(bg0.toLowerCase())
    for (const L of layers) if (full(L)) for (const c of [(cols.get(L.id) as TplColors).fill, (cols.get(L.id) as TplColors).fill2]) if (typeof c === 'string' && HEX.test(c)) keep.add(c.toLowerCase())
  }
  const weight = new Map<string, number>()
  const add = (h: string | null | undefined, n: number) => {
    if (typeof h !== 'string' || !HEX.test(h) || chroma(h) < 0.2 || keep.has(h.toLowerCase())) return
    const k = h.toLowerCase()
    weight.set(k, (weight.get(k) ?? 0) + n)
  }
  layers.forEach((L, i) => {
    if (L.hidden || isToning(layers, i)) return
    const o = cols.get(L.id) as TplColors
    if (L.type === 'text') {
      add(o.color, L.size * L.size * Math.max(1, String(L.text).length) * 0.5)
      add(o.barColor, L.size * L.size * 4)
    } else if (L.type === 'shape') {
      add(o.fill, L.w * L.h)
      add(o.fill2, (L.w * L.h) / 2)
      if (L.strokeW > 0) add(o.strokeC, (L.w + L.h) * L.strokeW * 2)
    } else if (L.type === 'glow') add(o.color, L.w * L.h * 0.3)
  })
  if (bg0 && !keepBg) add(bg0, Number.MAX_SAFE_INTEGER / 4)
  const rank = [...weight.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)
  const orig = new Map([...cols.entries()].map(([k, v]) => [k, { ...v }]))
  const to = new Map(rank.map((k, i) => [k, toneLike(s.c[i % 3] as string, k)]))
  const m = (h: string | null | undefined): string | null | undefined => (typeof h === 'string' && HEX.test(h) ? (to.get(h.toLowerCase()) ?? h) : h)
  // toninger over bilder får samme bytte som flaten de går over i (ellers en synlig skjøt); de teller ikke i rangeringen
  layers.forEach((L) => {
    const o = cols.get(L.id) as TplColors
    if (o.sh) o.sh = o.sh.map((c) => m(c) as string)
    if (o.pst) o.pst = o.pst.map((c) => m(c) as string)
    if (L.type === 'text') {
      o.color = m(o.color) as string
      o.strokeC = m(o.strokeC) as string
      if (o.barColor) o.barColor = m(o.barColor) as string
    } else if (L.type === 'image') {
      if (o.tint) o.tint = m(o.tint) ?? null
    } else if (L.type === 'shape') {
      o.fill = m(o.fill) as string
      o.fill2 = m(o.fill2) ?? null
      o.strokeC = m(o.strokeC) as string
    } else if (L.type === 'glow') o.color = m(o.color) as string
  })
  const bg = (m(bg0) as string | null | undefined) ?? bg0
  // lesbar tekst: står teksten på en flate i nesten samme lyshet, brukes den av fargene som skiller seg mest
  const cand = [...s.c, '#ffffff', '#111111']
  const pick = (base: string) => cand.reduce((a, b) => (Math.abs(luma(b) - luma(base)) > Math.abs(luma(a) - luma(base)) ? b : a))
  layers.forEach((L, i) => {
    const o = cols.get(L.id) as TplColors
    if (L.type !== 'text' || !o.color || !HEX.test(o.color)) return
    // bare tekst som var lesbar i malen (en bevisst svak kontrast i malen beholdes)
    const c0 = (orig.get(L.id) as TplColors).color
    const b0 = under(layers, orig, i, bg0, L.x, L.y)
    if (!c0 || !HEX.test(c0) || !b0 || Math.abs(luma(c0) - luma(b0)) < MIN_CONTRAST) return
    const b = under(layers, cols, i, bg, L.x, L.y)
    if (b && Math.abs(luma(o.color) - luma(b)) < MIN_CONTRAST) o.color = pick(b)
  })
  return { bg, cols }
}

/** Profilens fargevalg (skånsomt, se brandColors): hovedfarge, sekundærfarge og aksent. */
export const brandScheme = (c: { primary: string; secondary: string; accent: string }, keepBackground = false): Scheme => ({ k: keepBackground ? BRAND_BG_K : BRAND_K, c: [c.primary, c.secondary, c.accent], r: [0, 1, 2] })

/**
 * Fargene en side får med fargevalget `s` (regnet ut fra malens opprinnelige farger): bakgrunnen → bakgrunnsfarge,
 * aksenter (mettede farger, strek, lys) → støttefarge, nøytrale flater og tekst som skiller seg fra bakgrunnen → tekstfarge,
 * dempet tekst → en blanding av tekst og bakgrunn. Til slutt sikres lesbar tekst mot flaten den står på.
 */
function sideColors(layers: PdLayer[], bg0: string | null, s: Scheme | null, dims?: { w: number; h: number }): { bg: string | null; cols: Map<string, TplColors> } {
  const cols = new Map<string, TplColors>()
  for (const L of layers) cols.set(L.id, { ...(L.tc ?? colorsOf(L)) })
  if (!s) return { bg: bg0, cols }
  if (s.k === BRAND_K || s.k === BRAND_BG_K) return brandColors(layers, bg0, s, cols, dims)
  const R = rolesOf(s)
  const mid = mix(R.text, R.bg, 0.35)
  const tB = bg0 && HEX.test(bg0) ? bg0 : '#ffffff'
  const map = (h: string | null | undefined, kind: 'text' | 'fill' | 'accent'): string | null | undefined => {
    if (typeof h !== 'string' || !HEX.test(h)) return h
    const dl = Math.abs(luma(h) - luma(tB))
    if (kind === 'accent') return sat(h) >= 0.25 ? R.off : dl < 40 ? R.bg : R.text
    if (sat(h) >= 0.25) return R.off
    if (dl < 40) return R.bg
    // dempet (grå mellomtone) tekst, f.eks. undertekster: en blanding av tekst- og bakgrunnsfargen
    if (kind === 'text' && luma(h) > 55 && luma(h) < 205) return mid
    return R.text
  }
  layers.forEach((L, i) => {
    const o = cols.get(L.id) as TplColors
    // fargede skygger og glød følger støttefargen; nøytrale (svarte/grå) skygger beholdes
    if (o.sh) o.sh = o.sh.map((c) => (HEX.test(c) && sat(c) >= 0.15 ? R.off : c))
    if (isToning(layers, i)) return
    if (L.type === 'text') {
      o.color = map(o.color, 'text') as string
      o.strokeC = map(o.strokeC, 'accent') as string
      if (o.barColor) o.barColor = map(o.barColor, 'fill') as string
    } else if (L.type === 'image') {
      if (o.tint) o.tint = map(o.tint, 'accent') ?? null
    } else if (L.type === 'shape') {
      o.fill = map(o.fill, 'fill') as string
      o.fill2 = map(o.fill2, 'fill') ?? null
      o.strokeC = map(o.strokeC, 'accent') as string
    } else if (L.type === 'glow') o.color = map(o.color, 'accent') as string
  })
  const bg = HEX.test(bg0 ?? '') ? R.bg : bg0
  // lesbar tekst: står teksten på en flate i nesten samme lyshet, brukes den av fargene som skiller seg mest
  const cand = [R.bg, R.text, R.off, mid, '#ffffff', '#111111']
  const pick = (base: string) => cand.reduce((a, b) => (Math.abs(luma(b) - luma(base)) > Math.abs(luma(a) - luma(base)) ? b : a))
  layers.forEach((L, i) => {
    const o = cols.get(L.id) as TplColors
    if (L.type === 'text' && o.color && HEX.test(o.color)) {
      const b = under(layers, cols, i, bg, L.x, L.y)
      if (b && Math.abs(luma(o.color) - luma(b)) < MIN_CONTRAST) o.color = pick(b)
    } else if (L.type === 'shape' && L.strokeW > 0 && o.strokeC && HEX.test(o.strokeC) && !HEX.test(o.fill ?? '')) {
      const b = under(layers, cols, i, bg, L.x, L.y)
      if (b && Math.abs(luma(o.strokeC) - luma(b)) < MIN_CONTRAST) o.strokeC = pick(b)
    }
  })
  return { bg, cols }
}

function applySide(layers: PdLayer[], bgNow: string | null, bg0: string | null, prev: Scheme | null, next: Scheme | null, dims?: { w: number; h: number }): { layers: PdLayer[]; bg: string | null } {
  // malens opprinnelige farger tas vare på første gang (også for prosjekter som ble laget før fargevalget fantes)
  // eldre prosjekter: tc mangler markering/toning/skygger – de ble aldri endret av fargevalget før, så dagens verdier er malens
  const base = layers.map((L) => ({ ...L, tc: L.tc ? { ...colorsOf(L), ...L.tc } : colorsOf(L) } as PdLayer))
  const was = sideColors(base, bg0, prev, dims)
  const now = sideColors(base, bg0, next, dims)
  const out = base.map((L) => {
    const a = was.cols.get(L.id) ?? {}, b = now.cols.get(L.id) ?? {}
    const o: Record<string, unknown> = { ...L }
    for (const k of ['color', 'fill', 'fill2', 'strokeC', 'barColor', 'tint'] as const) {
      if (!(k in b)) continue
      // bare felt som fortsatt har fargen det forrige valget ga (ellers har du endret det selv)
      if ((L as unknown as Record<string, unknown>)[k] === (a as Record<string, unknown>)[k]) o[k] = (b as Record<string, unknown>)[k]
    }
    if (L.shadows?.length && b.sh) o.shadows = L.shadows.map((x, j) => (a.sh?.[j] === x.c && b.sh?.[j] ? { ...x, c: b.sh[j] as string } : x))
    // gradientenes fargestopp (bare de som fortsatt har fargen det forrige valget ga)
    const paint = (L.type === 'shape' || L.type === 'text') ? L.paint : null
    if (paint?.length && b.pst) {
      let j = 0
      o.paint = paint.map((p) => ('st' in p ? { ...p, st: p.st.map((s) => { const k = j++; return a.pst?.[k] === s[1] && b.pst?.[k] ? [s[0], b.pst[k]] as [number, string] : s }) } : p))
    }
    return o as unknown as PdLayer
  })
  return { layers: out, bg: bgNow === was.bg ? now.bg : bgNow }
}

/** Bruker fargevalget `s` (null = malens egne farger) på dokumentet (begge sider). Returnerer et nytt dokument. */
/** Den andre bakgrunnsfargen (gradient) i fargevalget: bakgrunnsfargen gjort mørkere/lysere som i malen. */
function bg2Of(bg20: string | null | undefined, bg0: string | null | undefined, s: Scheme | null): string | null | undefined {
  if (!s || !bg20 || !HEX.test(bg20)) return bg20
  const R = rolesOf(s)
  if (bg0 && HEX.test(bg0) && Math.abs(luma(bg20) - luma(bg0)) >= 40 && sat(bg20) >= 0.25) return R.off
  return mix(R.bg, bg0 && HEX.test(bg0) && luma(bg20) > luma(bg0) ? '#ffffff' : '#000000', 0.3)
}

export function applyScheme(d: PdDoc, s: Scheme | null): PdDoc {
  const prev = d.scheme ?? null
  const bg0 = d.bg0 === undefined ? d.bg : d.bg0
  const front = applySide(d.layers, d.bg, bg0, prev, s, d)
  // fotomaler: teksten med malens egen farge (`autoC`) følger valget og er fortsatt malens, så den kan måles mot bildet på nytt
  const col = (L: PdLayer) => (L.type === 'text' ? L.color : L.type === 'shape' ? L.fill : null)
  const layers = front.layers.map((L, i) => {
    const o = d.layers[i]
    return o && (o.type === 'text' || o.type === 'shape') && (L.type === 'text' || L.type === 'shape') && o.autoC && o.autoC === col(o) && L.autoC !== col(L) ? ({ ...L, autoC: col(L) } as PdLayer) : L
  })
  const out: PdDoc = { ...d, bg: front.bg, bg0, layers, scheme: s }
  if (d.bg2 != null || d.bg20 != null) {
    const bg20 = d.bg20 === undefined ? d.bg2 : d.bg20
    out.bg20 = bg20 ?? null
    // bare hvis du ikke har endret den selv
    if (d.bg2 === bg2Of(bg20, bg0, prev)) out.bg2 = bg2Of(bg20, bg0, s) ?? null
  }
  if (d.back) {
    const b0 = d.back.bg0 === undefined ? d.back.bg : d.back.bg0
    const back = applySide(d.back.layers, d.back.bg, b0, prev, s, d)
    out.back = { ...d.back, bg: back.bg, bg0: b0, layers: back.layers }
  }
  return out
}

/** Nytt dokument fra malen `tpl` med fargevalget `s` (forhåndsvisning og «Ny fra mal»). «Tomt» får ingen farger. */
export function tplDoc(w: number, h: number, tpl: string, s: Scheme | null, now?: number): PdDoc {
  const d = { ...newDoc(w, h, tpl, now), tplK: tpl }
  return tpl === 'blank' || !s ? d : applyScheme(d, s)
}

/**
 * Fargene mens du drar i fargevelgeren: sendes rett til lerretene (miniatyrene på startsiden, editorens lerret), uten
 * React-oppdatering, tilstand eller lagring. `undefined` = dragningen er slutt (lerretene bruker det lagrede valget igjen).
 * Profilen viste at hver dragbevegelse ellers rendret hele startsiden/editoren og alle miniatyrene på nytt.
 */
type LiveFn = (scope: 'home' | 'doc', s: Scheme | null | undefined) => void
const liveSubs = new Set<LiveFn>()
export const liveScheme = {
  set(scope: 'home' | 'doc', s: Scheme | null | undefined): void {
    for (const f of liveSubs) f(scope, s)
  },
  sub(f: LiveFn): () => void {
    liveSubs.add(f)
    return () => {
      liveSubs.delete(f)
    }
  },
}

/** Lav kontrast mellom tekst og bakgrunn i valget (vises som et varsel; teksten justeres automatisk der det trengs). */
export const lowContrast = (s: Scheme): boolean => Math.abs(luma(rolesOf(s).text) - luma(rolesOf(s).bg)) < MIN_CONTRAST

/** Photos fargevalg (tre farger + roller) som felles tema-verdi: egne farger = [bakgrunn, tekst, støtte]. */
export function themeOf(sc: Scheme | null): ThemeValue {
  if (!sc) return null
  // profilen vises i den felles velgeren som egne farger (profilknappen ved siden av er markert)
  if (sc.k === BRAND_K || sc.k === BRAND_BG_K) return { k: 'custom', c: [sc.c[0], sc.c[1], sc.c[2]] }
  if (sc.k !== 'custom') return { k: sc.k }
  const R = rolesOf(sc)
  return { k: 'custom', c: [R.bg, R.text, R.off] }
}

/** Felles tema-verdi → Photos fargevalg. Egne farger beholder rekkefølgen (rollene) du har valgt i Photo. */
export function schemeOfTheme(v: ThemeValue, prev: Scheme | null): Scheme | null {
  if (!v) return null
  if (v.k !== 'custom') return schemeOfPreset(v.k)
  const c = v.c ?? [STARTER.c[0], STARTER.c[1], STARTER.c[2]]
  if (prev?.k === 'custom') {
    // samme roller som før: fargen i rolle i havner på plassen rollen peker på
    const cc = [...prev.c] as Scheme['c']
    prev.r.forEach((ci, ri) => { cc[ci] = c[ri] as string })
    return { k: 'custom', c: cc, r: prev.r }
  }
  return { k: 'custom', c: [c[0], c[1], c[2]], r: [0, 1, 2] }
}

