import type { Season } from './church-year'

/**
 * Merker for designforslagene: anledning (høytid eller aktivitet), stil,
 * lys/mørk og innholdstype per mal. Merkene leses regelbasert ut av malkatalogen (navn, kategori, «Stil», «Referanse»,
 * «Bruk», «Fonter», «Farger»; utdraget i photo-catalog.json, se tools/maler/suggest-catalog.mjs) og malens bakgrunn.
 * Ingen KI, ingen tilfeldighet: samme katalog gir alltid de samme merkene.
 */

/** Utdrag av en mal i katalogen (docs/maler-katalog.json → photo-catalog.json). */
export interface CatalogEntry {
  id: string
  name: string
  cat: string
  format: string
  stil: string
  ref: string
  bruk: string
  fonter: string
  farger: string
  /**
   * Innholdstypen (en av KIND_CAT-kategoriene) for maler i en anledningskategori («Advent og jul», «Kirkelige handlinger» …,
   * malbølge 2), der kategorien ikke selv er en innholdstype. Tom ellers.
   */
  innhold?: string
}

/** Anledninger: høytidene/sesongene i kirkeåret (church-year.ts) og vanlige aktiviteter. */
export const OCCASIONS = [
  'advent', 'jul', 'nyttar', 'epifani', 'faste', 'paske', 'pinse', '17mai', 'konfirmasjon', 'sankthans', 'sommer', 'hosttakk', 'allehelgen',
  'gudstjeneste', 'dap', 'konsert', 'kor', 'barn', 'ungdom', 'familie', 'kurs', 'bonn', 'dugnad', 'innsamling', 'kafe', 'nyhetsbrev', 'diplom', 'jubileum',
  'bryllup', 'gravferd', 'misjon',
] as const satisfies readonly (Season | string)[]
export type Occasion = (typeof OCCASIONS)[number]

/** Høytider: en mal for én høytid passer ikke til en annen (julekonsert er ikke et påskeforslag). */
export const HOLIDAYS: ReadonlySet<Occasion> = new Set<Occasion>(['advent', 'jul', 'nyttar', 'epifani', 'faste', 'paske', 'pinse', '17mai', 'sankthans', 'hosttakk', 'allehelgen'])

/** Beslektede anledninger (gir halv uttelling). */
export const RELATED: Readonly<Partial<Record<Occasion, readonly Occasion[]>>> = {
  advent: ['jul'], jul: ['advent', 'nyttar'], nyttar: ['jul'], epifani: ['jul'], faste: ['paske', 'bonn'], paske: ['faste'],
  konsert: ['kor'], kor: ['konsert'], barn: ['familie'], familie: ['barn'], konfirmasjon: ['ungdom', 'gudstjeneste'], dap: ['familie', 'gudstjeneste'],
  allehelgen: ['bonn', 'gravferd'], gravferd: ['allehelgen', 'bonn'], bryllup: ['gudstjeneste'], misjon: ['innsamling', 'dugnad'], bonn: ['gudstjeneste'], dugnad: ['innsamling'], innsamling: ['dugnad'], sommer: ['familie'], sankthans: ['sommer', 'familie'],
}

export const STYLES = ['tradisjonell', 'minimalistisk', 'moderne', 'elegant', 'typografisk', 'illustrativ', 'fotografisk', 'leken'] as const
export type Style = (typeof STYLES)[number]
export type Tone = 'lys' | 'mork'

/** Innholdstyper = malkategoriene (LIB_CATS i Photo Design), i samme rekkefølge. */
export const KINDS = ['arrangement', 'program', 'konsert', 'vers', 'info'] as const
export type Kind = (typeof KINDS)[number]
export const KIND_CAT: Readonly<Record<Kind, string>> = {
  arrangement: 'Arrangement og plakater',
  program: 'Program, ukeplan og kalender',
  konsert: 'Festival og konsert',
  vers: 'Bibelvers, sitat og typografi',
  info: 'Hverdag, kafé, info og sosiale medier',
}

export interface TemplateTags {
  id: string
  kind: Kind | null
  occasions: Occasion[]
  styles: Style[]
  tone: Tone
  /** Formatet i katalogen (bredde × høyde i piksler). */
  w: number
  h: number
  /** Malfamilien (samme forbilde i flere formater, «Referanse» i anførselstegn); brukes for variasjon i forslagene. */
  family: string
}

/** Ordgrense som også kjenner æ, ø og å. */
const W = '(?<![a-zæøå0-9])'
const E = '(?![a-zæøå])'

/** Anledning → mønster (søkes i navn og «Bruk», små bokstaver). */
const OCC_RULES: readonly [Occasion, RegExp][] = [
  ['advent', /advent/],
  ['jul', new RegExp(`${W}jul|julekonsert`)],
  ['nyttar', /nyttår/],
  ['epifani', /epifani|hellige tre konger/],
  ['faste', new RegExp(`${W}faste(tid|n)?${E}(?! aktivitet)|askeonsdag`)],
  ['paske', /påske/],
  ['pinse', /pinse/],
  ['17mai', /17\.? ?mai|nasjonaldag/],
  ['konfirmasjon', /konfirm/],
  ['sankthans', /sankthans|st\.? ?hans|midtsommer/],
  ['sommer', /sommer/],
  ['hosttakk', /høsttakk|innhøsting|takkegudstjeneste/],
  ['allehelgen', /allehelgen|minnegudstjeneste|minnestund|vi minnes/],
  ['gudstjeneste', /gudstjeneste|høymesse|søndag|preken|liturgi/],
  ['dap', new RegExp(`${W}dåp`)],
  ['konsert', /konsert|gospel|lovsang|bandkveld|musikk|lineup|festival/],
  ['kor', new RegExp(`${W}kor(et|ene|konsert|øvelse)?${E}|korkonsert|korfoto`)],
  ['barn', /barn|søndagsskole|tårnagent|baby/],
  ['ungdom', /ungdom|tensing|leir|ungdomsklubb/],
  ['familie', /famili/],
  ['kurs', new RegExp(`${W}kurs|seminar|alpha|samtalegrupp|samtalekveld|foredrag`)],
  ['bonn', new RegExp(`bønn|${W}be${E}|andakt|vigilie|stillhet`)],
  ['dugnad', /dugnad|frivillig/],
  ['innsamling', /innsamling|givertjeneste|gave|vipps|aksjon/],
  ['kafe', /kafé|kafe|kirkekaff|meny|basar|kakesalg/],
  ['nyhetsbrev', /nyhetsbrev|nyhet|menighetsblad|kunngjøring/],
  ['diplom', /diplom/],
  ['jubileum', /jubileum|bursdag|årsfest/],
  ['bryllup', /bryllup|vielse|vigsel/],
  ['gravferd', /gravferd|begravelse|bisettelse|minnesamvær/],
  ['misjon', /misjon|diakoni|besøksvenn/],
]

/** Stil → mønster (søkes i «Stil», «Referanse», «Fonter» og navn). Uttrykkelig «Stil» i katalogen teller alltid. */
const STYLE_RULES: readonly [Style, RegExp][] = [
  ['tradisjonell', /tradisjon|klassisk|ornament|dobbel ramme|kors|segl|cinzel|garamond/],
  ['minimalistisk', /minimal|luftig|sveitsisk|enkel/],
  ['moderne', /moderne|grunge|korn|neon|kondensert|gradient|glød|duotone|anton|bebas|league gothic|oswald|archivo|unbounded|syne|bricolage|big shoulders|six caps/],
  ['elegant', /elegant|didone|serif|script|playfair|bodoni|cormorant|fraunces|dm serif|gloock|pinyon|great vibes|saint delafield|gull/],
  ['typografisk', new RegExp(`typograf|gigant|stort ord|${W}ord${E}|bokstav|stablet|blokksats|loddrett|tittel delt`)],
  ['illustrativ', /illustr|håndtegn|ikon|blader|blomster|flammer|kornaks|vimpler|flagg|kaffekopp|sol i stedet|noter i|levende lys|kors på en høyde/],
  ['fotografisk', /foto over hele|fotokolonne|tre bildefelt|bildebånd|bildekolonne/],
  ['leken', /leken|konfetti|neon|vimpler|håndskrift|caveat|permanent marker|festlig|energisk/],
]

const HEX = /#[0-9a-f]{6}/i

/** Lyshet 0–255 (samme vekter som fargevalget i Photo Design). */
export function luma(hex: string): number {
  const n = parseInt(hex.slice(1, 7), 16)
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
}
/** Lys eller mørk ut fra lysheten til bakgrunnen (grense 140, som tekst mot flate). */
export const toneOf = (hex: string): Tone => (luma(hex) >= 140 ? 'lys' : 'mork')

/** Malens tre farger fra katalogen («Bakgrunn #… · Tekst #… · Støttefarge #…»), eller null. */
export function catalogColors(farger: string): [string, string, string] | null {
  const pick = (k: string) => new RegExp(`${k}\\s*(#[0-9a-f]{6})`, 'i').exec(farger)?.[1]?.toLowerCase()
  const bg = pick('Bakgrunn'), tx = pick('Tekst'), off = pick('Støttefarge')
  return bg && tx && off ? [bg, tx, off] : null
}

/** Bredde × høyde fra katalogens format («Instagram 4:5 · 1080×1350»). */
export function formatSize(format: string): [number, number] {
  const m = /(\d+)\s*[×x]\s*(\d+)/.exec(format)
  return m ? [Number(m[1]), Number(m[2])] : [1080, 1080]
}

/** Det malen ser ut som (fra selve malen, ikke katalogen): bakgrunnen og hvor stor del av flaten som er bilde. */
export interface Look {
  /** Den synlige bakgrunnen (dokumentets bakgrunn, eller en form som dekker nesten hele flaten). */
  bg: string | null
  /** Andel av flaten (0–1) som dekkes av bildefelt. */
  photo: number
}

export function deriveTags(e: CatalogEntry, look?: Look): TemplateTags {
  const lc = (s: string) => s.toLowerCase()
  const occText = lc(`${e.name} | ${e.bruk}`)
  const occasions = OCC_RULES.filter(([, re]) => re.test(occText)).map(([o]) => o)
  const stil = lc(e.stil)
  const styleText = lc(`${e.stil} | ${e.ref} | ${e.fonter} | ${e.name}`)
  const styles = STYLE_RULES.filter(([st, re]) => stil.includes(st.slice(0, 6)) || re.test(styleText)).map(([st]) => st)
  if ((look?.photo ?? 0) >= 0.45 && !styles.includes('fotografisk')) styles.push('fotografisk')
  if (e.cat === KIND_CAT.vers && !styles.includes('typografisk')) styles.push('typografisk')
  if (!styles.length) styles.push('moderne')
  // hovedstilen først: katalogens uttrykkelige «Stil», så de andre i fast rekkefølge
  const own = (st: Style) => (stil.includes(st.slice(0, 6)) ? 0 : 1)
  styles.sort((a, b) => own(a) - own(b) || STYLES.indexOf(a) - STYLES.indexOf(b))
  // lys/mørk: katalogens uttrykkelige «Stil» (… / mørk), ellers malens synlige bakgrunn, ellers katalogens bakgrunnsfarge
  const bg = look?.bg && HEX.test(look.bg) ? look.bg : catalogColors(e.farger)?.[0] ?? null
  const tone: Tone = /mørk/.test(stil) ? 'mork' : /lys/.test(stil) ? 'lys' : bg ? toneOf(bg) : 'lys'
  const kindOf = (c: string | undefined) => (Object.keys(KIND_CAT) as Kind[]).find((k) => KIND_CAT[k] === c) ?? null
  // anledningskategoriene (malbølge 2) har innholdstypen i «Innhold»
  const kind = kindOf(e.cat) ?? kindOf(e.innhold)
  const [w, h] = formatSize(e.format)
  // malfamilien: forbildet i anførselstegn (eller de to uten), ellers malen selv
  const family = (/«([^»]+)»/.exec(e.ref)?.[1] ?? /^(Malibu|Postrock)/.exec(e.ref)?.[1] ?? e.id).toLowerCase()
  return { id: e.id, kind, occasions, styles, tone, w, h, family }
}

let cat: Promise<CatalogEntry[]> | null = null
/** Katalogutdraget lastes først når forslagene åpnes (egen fil). */
export function loadPhotoCatalog(): Promise<CatalogEntry[]> {
  cat ??= import('./photo-catalog.json').then((m) => m.default as CatalogEntry[])
  // et nettbrudd skal ikke huskes: neste åpning henter malene på nytt
  cat.catch(() => { cat = null })
  return cat
}
