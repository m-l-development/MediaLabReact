import type { Fill } from '../../shared/fill/fill'
import type { PdLayer, Scheme, Vig } from '../photo-design/engine/model'

/** Merket på ID-en til en mal i menighetens farger og fonter (brand-pick.ts); fire tegn for selve fargene og fontene følger. */
export const BRAND_MARK = ':merke'

/**
 * Temaer i Campaign Studio: visuell identitet (farger, fonter, bakgrunn, dekor og luft), ikke komposisjon. Ett tema har
 * mange layouter (layouts.ts), og samme layout kan brukes på mange sider i ulike temaer.
 *
 * Fargene er et vanlig Photo-fargevalg (`Scheme`: bakgrunn, tekst, støtte). Sidene bygges i nøytrale grunnfarger og
 * farges med Photos egen `applyScheme`, så lagene får `tc` (malens farger) – fargevelgeren i editoren virker da på
 * kampanjesidene akkurat som på Photo-malene, og et nytt tema er bare en ny rad i listen under.
 * Fontene er navn fra det felles fontbiblioteket (shared/fonts/catalog.json).
 */
export type Deco = 'frame' | 'corners' | 'band' | 'circle' | 'glow'
export type BgStyle = 'solid' | 'gradient' | 'vignette'

/** Pynt hentet fra en mal: laget i malens grunnfarger og plassen i andeler av malens flate (x, y, b, h). */
export interface TplDeco { layer: PdLayer; box: [number, number, number, number]; top: boolean; /** strekkes i bredden (bånd fra kant til kant) */ span: boolean }

/** Malen en identitet kommer fra (Photo-biblioteket, egne maler, menighetens delte maler eller en innebygd kampanjemal). */
export interface TplRef { kind: 'library' | 'own' | 'shared' | 'builtin'; id: string; name: string }

export interface Theme {
  id: string
  name: string
  desc: string
  /** [bakgrunn, tekst, støtte] – samme rekkefølge som Photos fargevalg. */
  colors: [string, string, string]
  fonts: { heading: string; body: string; headW: number; bodyW: number; upper: boolean; /** bokstavavstand i overskrifter (andel av størrelsen) */ ls: number }
  bg: BgStyle
  deco: Deco[]
  /** Luft: ganges med margene (1 = normal). */
  rhythm: number
  tone: 'lys' | 'mørk'
  /** Malens egen andre bakgrunnsfarge (gradient) og vinkel; mangler = utledet av bakgrunnen. */
  bg2?: string | null
  bgAng?: number
  vig?: Vig | null
  /** Malens fyll (mønster/gradient), brukt som bakgrunn. */
  fill?: Fill | null
  /** Malens egen pynt (bånd, rammer, små former), plassert relativt i hvert format. */
  tplDeco?: TplDeco[]
  /**
   * Fargen på store flater i layoutene (paneler, bånd, felt): malens største fargefelt eller en mettet støttefarge.
   * Mangler = tekstfargen (som før). Ligger utenfor Photos tre farger, så den settes etter fargevalget.
   */
  panel?: string | null
  /** Kampanjens røde tråd (thread.ts): sidens egen identitet (malens) før tråden ble lagt over. */
  of?: Theme | null
}

export const THEMES: readonly Theme[] = [
  {
    id: 'klassisk', name: 'Klassisk kirke', desc: 'Lys, rolig og tidløs med serifskrift og tynn ramme.',
    colors: ['#f6f1e7', '#2b2118', '#9a6a2f'], fonts: { heading: 'Cormorant Garamond', body: 'Lora', headW: 700, bodyW: 400, upper: false, ls: 0 },
    bg: 'solid', deco: ['frame'], rhythm: 1.15, tone: 'lys',
  },
  {
    id: 'minimal', name: 'Moderne minimal', desc: 'Hvitt, svart og én klar farge. Mye luft og ren skrift.',
    colors: ['#ffffff', '#111111', '#2f6df6'], fonts: { heading: 'Inter', body: 'Inter', headW: 800, bodyW: 400, upper: false, ls: -0.01 },
    bg: 'solid', deco: [], rhythm: 1.2, tone: 'lys',
  },
  {
    id: 'hoytid', name: 'Varm høytid', desc: 'Dyp rødfarge, varm gull og klassisk overskrift – jul og påske.',
    colors: ['#6e1a1f', '#fbf3e4', '#e8b04b'], fonts: { heading: 'Playfair Display', body: 'Lato', headW: 700, bodyW: 400, upper: false, ls: 0 },
    bg: 'gradient', deco: ['corners', 'glow'], rhythm: 1.05, tone: 'mørk',
  },
  {
    id: 'sommer', name: 'Sommerkonsert', desc: 'Solgul bakgrunn, korall og kraftig rund skrift.',
    colors: ['#fff1cc', '#23324a', '#f2683c'], fonts: { heading: 'Poppins', body: 'Poppins', headW: 800, bodyW: 400, upper: false, ls: -0.01 },
    bg: 'solid', deco: ['circle', 'band'], rhythm: 1, tone: 'lys',
  },
  {
    id: 'natt', name: 'Natt og lys', desc: 'Nattblått med varmt lys – kveldsmøter, lysmesse og bønn.',
    colors: ['#0f1630', '#f4f1ea', '#f5c451'], fonts: { heading: 'DM Serif Display', body: 'Work Sans', headW: 400, bodyW: 400, upper: false, ls: 0 },
    bg: 'gradient', deco: ['glow', 'frame'], rhythm: 1.1, tone: 'mørk',
  },
  {
    id: 'natur', name: 'Natur', desc: 'Lys grønn, mørk skog og myk serif – friluft, takk og skaperverk.',
    colors: ['#eef2e6', '#1f3326', '#5f8f3e'], fonts: { heading: 'Fraunces', body: 'Source Sans 3', headW: 600, bodyW: 400, upper: false, ls: 0 },
    bg: 'solid', deco: ['circle'], rhythm: 1.1, tone: 'lys',
  },
  {
    id: 'ungdom', name: 'Ungdom', desc: 'Svart, neon og høy smal skrift i versaler.',
    colors: ['#141414', '#ffffff', '#c6f432'], fonts: { heading: 'Anton', body: 'Space Grotesk', headW: 400, bodyW: 500, upper: true, ls: 0.02 },
    bg: 'solid', deco: ['band'], rhythm: 0.9, tone: 'mørk',
  },
  {
    id: 'gull', name: 'Elegant gull', desc: 'Nesten svart med gull, versaler og dobbel ramme – fest og jubileum.',
    colors: ['#121212', '#f3ead8', '#c9a227'], fonts: { heading: 'Cinzel', body: 'Montserrat', headW: 600, bodyW: 400, upper: true, ls: 0.06 },
    bg: 'vignette', deco: ['frame', 'corners'], rhythm: 1.15, tone: 'mørk',
  },
  {
    id: 'hav', name: 'Rolig blå', desc: 'Lys blå og dyp marine med tydelig sans-serif – info og hverdag.',
    colors: ['#e8f0f7', '#12324f', '#2b7bb9'], fonts: { heading: 'Montserrat', body: 'Open Sans', headW: 800, bodyW: 400, upper: false, ls: 0 },
    bg: 'solid', deco: ['band'], rhythm: 1, tone: 'lys',
  },
  {
    id: 'paske', name: 'Påskemorgen', desc: 'Lyst og mildt med lilla og vennlig skrift – påske og vår.',
    colors: ['#fbf8ef', '#3b2f4a', '#9b6fc4'], fonts: { heading: 'Marcellus', body: 'Nunito', headW: 400, bodyW: 400, upper: false, ls: 0.01 },
    bg: 'solid', deco: ['corners', 'circle'], rhythm: 1.1, tone: 'lys',
  },
]

export const themeById = (id: string | null | undefined): Theme | null => THEMES.find((t) => t.id === id) ?? null

/** Temaets fargevalg i Photos format (egne farger, rollene i rekkefølge). */
export const schemeOf = (t: Theme): Scheme => ({ k: 'custom', c: [t.colors[0], t.colors[1], t.colors[2]], r: [0, 1, 2] })

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
/** Samme blanding som Photos fargevalg (engine/palette.ts), så Photo kjenner igjen gradienten ved senere fargebytte. */
export function mixHex(a: string, b: string, t: number): string {
  const A = hexRgb(a)
  const B = hexRgb(b)
  return '#' + A.map((v, i) => Math.round(v + ((B[i] as number) - v) * t).toString(16).padStart(2, '0')).join('')
}

/** Den andre bakgrunnsfargen for temaer med gradient (null = ensfarget). */
export const themeBg2 = (t: Theme | null): string | null => (t?.bg === 'gradient' ? (t.bg2 ?? mixHex(t.colors[0], '#000000', 0.3)) : null)
