import { format, useLang, type Lang } from '../i18n/i18n'

/** Tekstene i designforslagene (L8). Norsk er kilden; engelsk står i EN. */
export type Vars = Record<string, string | number>

export const EN = {
  'Forslag': 'Suggestions',
  'Forslag …': 'Suggestions …',
  'Designforslag': 'Design suggestions',
  'Velg hva du lager, så foreslås 3–5 maler. Forslagene er regelbaserte: de rangeres etter anledning, format, stil og kirkeåret.': 'Choose what you are making, and 3–5 templates are suggested. The suggestions are rule-based: ranked by occasion, format, style and the church year.',
  'Innholdstype': 'Content type',
  'Anledning': 'Occasion',
  'Format': 'Format',
  'Stil': 'Style',
  'Alle': 'All',
  'Ingen': 'None',
  'Flere …': 'More …',
  'Færre': 'Fewer',
  'Nåværende format': 'Current format',
  'Vis i menighetens farger': 'Show in the church colours',
  'Laster maler …': 'Loading templates …',
  'Bruk hele forslaget': 'Use the whole suggestion',
  'Bruk forslaget': 'Use the suggestion',
  'Bare farger': 'Colours only',
  'Bare fonter': 'Fonts only',
  'Lukk': 'Close',
  'Bilde': 'Image',
  'Alt kan angres (Ctrl+Z).': 'Everything can be undone (Ctrl+Z).',
  'Malens farger: {c}': 'Template colours: {c}',
  'Fonter: {h} / {b}': 'Fonts: {h} / {b}',
  'Hvorfor: {r}': 'Why: {r}',
  'nå i kirkeåret': 'now in the church year',
  'snart': 'soon',
  // grunner
  'anledning': 'occasion',
  'beslektet anledning': 'related occasion',
  'innholdstype': 'content type',
  'samme format': 'same format',
  'kan tilpasses formatet': 'can be adapted to the format',
  'samme retning': 'same orientation',
  'stil': 'style',
  'kirkeåret nå': 'church year now',
  'kirkeåret snart': 'church year soon',
  'profilens lyshet': 'profile brightness',
  'god allround': 'good all-rounder',
  // innholdstyper
  'Arrangement og plakat': 'Event and poster',
  'Program og kalender': 'Programme and calendar',
  'Konsert og festival': 'Concert and festival',
  'Bibelvers og sitat': 'Bible verse and quote',
  'Info og sosiale medier': 'Info and social media',
  // anledninger
  'Advent': 'Advent',
  'Jul': 'Christmas',
  'Nyttår': 'New Year',
  'Epifani': 'Epiphany',
  'Fastetid': 'Lent',
  'Påske': 'Easter',
  'Pinse': 'Pentecost',
  '17. mai': '17 May',
  'Konfirmasjon': 'Confirmation',
  'Sankthans': 'Midsummer',
  'Sommer': 'Summer',
  'Høsttakkefest': 'Harvest festival',
  'Allehelgen': 'All Saints',
  'Gudstjeneste': 'Service',
  'Dåp': 'Baptism',
  'Konsert': 'Concert',
  'Kor': 'Choir',
  'Barn': 'Children',
  'Ungdom': 'Youth',
  'Familie': 'Family',
  'Kurs': 'Course',
  'Bønn': 'Prayer',
  'Dugnad': 'Volunteer work day',
  'Innsamling': 'Fundraising',
  'Kafé': 'Café',
  'Nyhetsbrev': 'Newsletter',
  'Diplom': 'Diploma',
  'Jubileum': 'Anniversary',
  'Bryllup': 'Wedding',
  'Gravferd og minne': 'Funeral and memorial',
  'Misjon og diakoni': 'Mission and diaconal work',
  // stiler
  'Tradisjonell': 'Traditional',
  'Minimalistisk': 'Minimalist',
  'Moderne': 'Modern',
  'Elegant': 'Elegant',
  'Typografisk': 'Typographic',
  'Illustrativ': 'Illustrative',
  'Fotografisk': 'Photographic',
  'Leken': 'Playful',
} as const

export type Phrase = keyof typeof EN

export function tr(lang: Lang, p: Phrase, v?: Vars): string {
  return format(lang === 'en' ? EN[p] : p, v)
}

export type Tx = (p: Phrase, v?: Vars) => string

export function useTx(): Tx {
  const lang = useLang()
  return (p, v) => tr(lang, p, v)
}
