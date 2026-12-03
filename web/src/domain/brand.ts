import { fontByName } from '../shared/fonts/catalog'

/**
 * Merkevareprofil (L3, docs/plan-videreutvikling-2026-12.md §4): én profil per menighet i `church_settings`
 * (scope `brand:profile`). Logoen er en referanse til menighetens bibliotek (`ch:<fil-id>`), fontene er navn fra det
 * felles fontbiblioteket (shared/fonts/catalog.json). Profilen er bare et forslag: verktøyene bruker den når brukeren
 * velger den eller starter nytt, og endrer aldri eksisterende design.
 */
export const BRAND_SCOPE = 'brand:profile'
export const BRAND_GUIDE_MAX = 2000

export const BRAND_COLOR_KEYS = ['primary', 'secondary', 'accent', 'dark', 'light'] as const
export type BrandColorKey = (typeof BRAND_COLOR_KEYS)[number]

export interface BrandProfile {
  v: 1
  logo: string | null
  colors: Record<BrandColorKey, string>
  fonts: { heading: string | null; body: string | null }
  guide: string
  /**
   * Malprofil (sentral, for hele menigheten): om profilen skal brukes på malene (fargevalget «Menighetens profil»,
   * designforslag, font på nye tekster). false = av: malene beholder sitt originale design (standard). Bare Admin og
   * Designer kan endre den (samme lagring som resten av profilen). Mangler i eldre profiler = av.
   */
  templates: boolean
}

const HEX = /^#[0-9a-f]{6}$/i
const LOGO = /^ch:[0-9a-f-]{36}$/i

export const DEFAULT_BRAND: BrandProfile = {
  v: 1,
  logo: null,
  colors: { primary: '#1d4ed8', secondary: '#0f766e', accent: '#f59e0b', dark: '#111827', light: '#f9fafb' },
  fonts: { heading: null, body: null },
  guide: '',
  templates: false,
}

export const defaultBrand = (): BrandProfile => ({ ...DEFAULT_BRAND, colors: { ...DEFAULT_BRAND.colors }, fonts: { ...DEFAULT_BRAND.fonts } })

/** Feil i profilen (tom liste = gyldig). Kodene er stabile og kan vises som tekst. */
export function brandErrors(v: unknown): string[] {
  const out: string[] = []
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ['object']
  const p = v as Record<string, unknown>
  if (p.v !== 1) out.push('v')
  if (p.logo !== null && !(typeof p.logo === 'string' && LOGO.test(p.logo))) out.push('logo')
  const c = p.colors as Record<string, unknown> | undefined
  if (!c || typeof c !== 'object') out.push('colors')
  else for (const k of BRAND_COLOR_KEYS) if (typeof c[k] !== 'string' || !HEX.test(c[k])) out.push('colors.' + k)
  const f = p.fonts as Record<string, unknown> | undefined
  if (!f || typeof f !== 'object') out.push('fonts')
  else for (const k of ['heading', 'body'] as const) if (f[k] !== null && !(typeof f[k] === 'string' && fontByName(f[k]))) out.push('fonts.' + k)
  if (typeof p.guide !== 'string' || p.guide.length > BRAND_GUIDE_MAX) out.push('guide')
  if ('templates' in p && typeof p.templates !== 'boolean') out.push('templates')
  return out
}

export const isBrandProfile = (v: unknown): v is BrandProfile => brandErrors(v).length === 0

/**
 * Leser en lagret profil tolerant: ugyldige eller manglende felt får standardverdien (en eldre eller skadet profil
 * skal aldri stoppe verktøyene). null = ingen profil (eller ikke en profil i det hele tatt).
 */
export function parseBrand(v: unknown): BrandProfile | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const p = v as Record<string, unknown>
  if (p.v !== 1) return null
  const d = defaultBrand()
  const c = (p.colors && typeof p.colors === 'object' ? p.colors : {}) as Record<string, unknown>
  const f = (p.fonts && typeof p.fonts === 'object' ? p.fonts : {}) as Record<string, unknown>
  const font = (x: unknown) => (typeof x === 'string' ? (fontByName(x)?.name ?? null) : null)
  return {
    v: 1,
    logo: typeof p.logo === 'string' && LOGO.test(p.logo) ? p.logo.toLowerCase() : null,
    colors: Object.fromEntries(BRAND_COLOR_KEYS.map((k) => [k, typeof c[k] === 'string' && HEX.test(c[k]) ? c[k].toLowerCase() : d.colors[k]])) as BrandProfile['colors'],
    fonts: { heading: font(f.heading), body: font(f.body) },
    guide: typeof p.guide === 'string' ? p.guide.slice(0, BRAND_GUIDE_MAX) : '',
    templates: p.templates === true,
  }
}

/** Fil-id-en til logoen (uten «ch:»), eller null. */
export const brandLogoId = (p: BrandProfile | null | undefined): string | null => (p?.logo ? p.logo.slice(3) : null)

function luma(h: string): number {
  const n = parseInt(h.slice(1), 16)
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
}

/**
 * Tre farger (bakgrunn, tekst, støtte) fra profilen til verktøyenes fargevalg: hovedfargen som bakgrunn, den av
 * mørk/lys som skiller seg mest fra den som tekst, og aksentfargen som støttefarge.
 */
export function brandTrio(p: BrandProfile): [string, string, string] {
  const { primary, accent, dark, light } = p.colors
  const text = Math.abs(luma(light) - luma(primary)) >= Math.abs(luma(dark) - luma(primary)) ? light : dark
  return [primary, text, accent]
}

/** Fonten nye tekstlag får fra profilen (overskrift, ellers brødtekst), eller null. */
export const brandTextFont = (p: BrandProfile | null | undefined): string | null => p?.fonts.heading ?? p?.fonts.body ?? null
