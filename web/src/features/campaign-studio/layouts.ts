import { applyScheme } from '../photo-design/engine/palette'
import { glowLayer, imageLayer, shapeLayer, textBox, textLayer, uid, type Format, type PdDoc, type PdLayer, type ShapeLayer, type TextLayer } from '../photo-design/engine/model'
import type { EventKey, PageLayout, SlotBase } from './model'
import { contrast, spotFor, worstContrast, type Spot } from './free-area'
import type { RoleStyles, ShapeRoleStyle, Underlay } from './identity'
import { schemeOf, type Theme } from './themes'

/**
 * Layoutvarianter: komposisjon, ikke utseende. En layout er en liste med plasser (slots) i andeler av det sikre området
 * (eller hele flaten for `bleed`), med egne andeler for liggende formater (`l`). `buildPage` lager vanlige, redigerbare
 * Photo-lag (tekst, bildefelt, former) for hvilket som helst format, i temaets fonter og farger. Hvert lag fra layouten
 * har en stabil plassnøkkel (`rolle:nummer`) i sidens `layout.slots`, så innholdet kan flyttes til en annen layout.
 * En ny layout er bare en ny rad i LAYOUTS.
 */
export type Role = 'heading' | 'sub' | 'body' | 'meta' | 'quote' | 'label' | 'image' | 'panel' | 'rule' | 'scrim' | 'glyph' | 'deco'
export const TEXT_ROLES: readonly Role[] = ['heading', 'sub', 'body', 'meta', 'quote', 'label']
/** Innhold (flyttes ved layoutbytte); resten er layoutens egen pynt og lages på nytt. */
export const CONTENT_ROLES: readonly Role[] = ['heading', 'sub', 'body', 'meta', 'quote', 'label', 'image']

export type LayoutKind = 'hovedside' | 'bilde-tekst' | 'tekstside' | 'program' | 'info' | 'galleri' | 'sitat' | 'avslutning'
export const LAYOUT_KINDS: readonly LayoutKind[] = ['hovedside', 'bilde-tekst', 'tekstside', 'program', 'info', 'galleri', 'sitat', 'avslutning']

export interface Box { x: number; y: number; w: number; h: number }
type Tone = 'text' | 'mid' | 'accent' | 'inv' | 'onimg'
type Fill = 'tint' | 'accent' | 'dark' | 'scrim'

export interface SlotDef {
  role: Role
  /** Stående og kvadratiske formater. */
  p: Box
  /** Liggende formater (bredere enn 1,15 : 1); null = plassen brukes ikke liggende. Mangler = som p. */
  l?: Box | null
  bleed?: boolean
  align?: 'left' | 'center' | 'right'
  /** Justering i liggende formater (mangler = som align). */
  lAlign?: 'left' | 'center' | 'right'
  /** 0 = øverst, 0,5 = midt, 1 = nederst i boksen. */
  valign?: number
  text?: string
  bind?: EventKey
  /** Ganges med rollens standardstørrelse. */
  size?: number
  tone?: Tone
  fill?: Fill
  radius?: number
  name?: string
  /** Bildeplass med like sider (f.eks. rundt bilde). */
  square?: boolean
  /** Beskjæringsform for bildeplassen (CROP_SHAPES). */
  crop?: string
  /** Teksten plasseres i andeler av hele flaten (som bleed), men holdes innenfor margene i bredden. */
  bleedBox?: boolean
}

/** Hva siden er til (brukes til standardvalg per side og som filter i velgeren). */
export type Fn = 'forside' | 'program' | 'info' | 'praktisk' | 'pamelding' | 'innhold' | 'galleri' | 'sitat' | 'avslutning'
export const FNS: readonly Fn[] = ['forside', 'program', 'info', 'praktisk', 'pamelding', 'innhold', 'galleri', 'sitat', 'avslutning']

export interface LayoutVariant { id: string; name: string; desc: string; kind: LayoutKind; fn: Fn[]; slots: SlotDef[] }

const R = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h })

export const LAYOUTS: readonly LayoutVariant[] = [
  {
    id: 'forside-bilde', name: 'Forside med bilde', desc: 'Stort bilde over hele flaten med tittel nederst.', kind: 'hovedside', fn: ['forside'],
    slots: [
      { role: 'image', p: R(0, 0, 1, 1), bleed: true, name: 'Hovedbilde' },
      { role: 'scrim', p: R(0, 0.4, 1, 0.6), bleed: true, name: 'Toning' },
      { role: 'heading', p: R(0, 0.6, 1, 0.22), l: R(0, 0.5, 0.72, 0.26), align: 'center', valign: 1, text: 'Tittel på arrangementet', bind: 'title', tone: 'onimg' },
      { role: 'sub', p: R(0, 0.84, 1, 0.07), l: R(0, 0.78, 0.72, 0.09), align: 'center', text: 'Søndag 12. april · kl. 19:00', bind: 'when', tone: 'onimg' },
      { role: 'meta', p: R(0, 0.92, 1, 0.06), l: R(0, 0.88, 0.72, 0.08), align: 'center', text: 'Kirken', bind: 'place', tone: 'onimg' },
    ],
  },
  {
    id: 'forside-typo', name: 'Typografisk forside', desc: 'Stor tittel uten bilde, med dato og sted under.', kind: 'hovedside', fn: ['forside'],
    slots: [
      { role: 'label', p: R(0, 0.06, 1, 0.05), align: 'center', text: 'Velkommen til', tone: 'accent' },
      { role: 'heading', p: R(0.04, 0.16, 0.92, 0.38), align: 'center', text: 'Tittel på\narrangementet', bind: 'title', size: 1.25 },
      { role: 'rule', p: R(0.42, 0.6, 0.16, 0.012), align: 'center' },
      { role: 'sub', p: R(0, 0.66, 1, 0.08), align: 'center', text: 'Søndag 12. april · kl. 19:00', bind: 'when' },
      { role: 'meta', p: R(0, 0.76, 1, 0.06), align: 'center', text: 'Kirken', bind: 'place' },
      { role: 'body', p: R(0.1, 0.86, 0.8, 0.1), align: 'center', text: 'Alle er hjertelig velkommen', bind: 'desc', tone: 'mid' },
    ],
  },
  {
    id: 'dato', name: 'Stor dato', desc: 'Datoen som blikkfang, tittel og tid under.', kind: 'hovedside', fn: ['forside', 'info'],
    slots: [
      { role: 'sub', p: R(0, 0.06, 1, 0.3), l: R(0, 0.1, 0.44, 0.8), align: 'center', text: '12. april', bind: 'date', size: 2.8, tone: 'accent', name: 'Dato' },
      { role: 'rule', p: R(0.42, 0.42, 0.16, 0.012), l: R(0.5, 0.48, 0.08, 0.016), align: 'center' },
      { role: 'heading', p: R(0, 0.48, 1, 0.24), l: R(0.5, 0.12, 0.5, 0.32), align: 'center', text: 'Tittel på arrangementet', bind: 'title' },
      { role: 'meta', p: R(0, 0.76, 1, 0.07), l: R(0.5, 0.58, 0.5, 0.1), align: 'center', text: 'kl. 19:00', bind: 'time' },
      { role: 'body', p: R(0, 0.86, 1, 0.08), l: R(0.5, 0.72, 0.5, 0.12), align: 'center', text: 'Kirken', bind: 'place', tone: 'mid' },
    ],
  },
  {
    id: 'bilde-over', name: 'Bilde og tekst', desc: 'Bilde øverst (til venstre liggende) og tekst under.', kind: 'bilde-tekst', fn: ['innhold'],
    slots: [
      { role: 'image', p: R(0, 0, 1, 0.54), l: R(0, 0, 0.5, 1), bleed: true, name: 'Bilde' },
      { role: 'heading', p: R(0, 0.6, 1, 0.14), l: R(0.56, 0.08, 0.44, 0.3), align: 'left', valign: 0, text: 'Overskrift her' },
      { role: 'rule', p: R(0, 0.76, 0.14, 0.01), l: R(0.56, 0.42, 0.08, 0.014), align: 'left' },
      { role: 'body', p: R(0, 0.8, 1, 0.18), l: R(0.56, 0.48, 0.44, 0.44), align: 'left', valign: 0, text: 'Skriv noen linjer om\narrangementet her.', bind: 'desc' },
    ],
  },
  {
    id: 'delt', name: 'Delt flate', desc: 'Bilde på den ene halvdelen, farget flate med tekst på den andre.', kind: 'bilde-tekst', fn: ['innhold', 'forside'],
    slots: [
      { role: 'image', p: R(0, 0, 1, 0.5), l: R(0, 0, 0.5, 1), bleed: true, name: 'Bilde' },
      { role: 'panel', p: R(0, 0.5, 1, 0.5), l: R(0.5, 0, 0.5, 1), bleed: true, fill: 'dark', name: 'Fargeflate' },
      { role: 'heading', p: R(0.02, 0.58, 0.96, 0.18), l: R(0.56, 0.18, 0.42, 0.34), align: 'center', text: 'Overskrift her', bind: 'title', tone: 'inv' },
      { role: 'sub', p: R(0, 0.78, 1, 0.07), l: R(0.56, 0.58, 0.42, 0.1), align: 'center', text: 'Søndag 12. april · kl. 19:00', bind: 'when', tone: 'inv' },
      { role: 'meta', p: R(0, 0.87, 1, 0.06), l: R(0.56, 0.7, 0.42, 0.08), align: 'center', text: 'Kirken', bind: 'place', tone: 'inv' },
    ],
  },
  {
    id: 'ramme', name: 'Innrammet bilde', desc: 'Bilde med luft rundt, tittel over og bildetekst under.', kind: 'bilde-tekst', fn: ['innhold', 'galleri'],
    slots: [
      { role: 'heading', p: R(0, 0, 1, 0.13), l: R(0.6, 0.12, 0.4, 0.32), align: 'center', text: 'Overskrift her', lAlign: 'left' },
      { role: 'image', p: R(0.06, 0.17, 0.88, 0.6), l: R(0, 0, 0.55, 1), name: 'Bilde' },
      { role: 'body', p: R(0, 0.81, 1, 0.08), l: R(0.6, 0.5, 0.4, 0.24), align: 'center', text: 'Bildetekst eller kort beskrivelse' },
      { role: 'meta', p: R(0, 0.91, 1, 0.07), l: R(0.6, 0.8, 0.4, 0.1), align: 'center', text: 'Søndag 12. april', bind: 'when', tone: 'mid' },
    ],
  },
  {
    id: 'tekstside', name: 'Tekstside', desc: 'Overskrift og lengre tekst, uten bilde.', kind: 'tekstside', fn: ['info', 'innhold'],
    slots: [
      { role: 'label', p: R(0, 0.02, 1, 0.04), l: R(0, 0.04, 0.42, 0.06), align: 'left', text: 'Informasjon', tone: 'accent' },
      { role: 'heading', p: R(0, 0.08, 1, 0.17), l: R(0, 0.13, 0.42, 0.42), align: 'left', valign: 0, text: 'Overskrift her' },
      { role: 'rule', p: R(0, 0.28, 0.12, 0.01), l: R(0, 0.6, 0.08, 0.014), align: 'left' },
      { role: 'body', p: R(0, 0.33, 1, 0.6), l: R(0.5, 0.04, 0.5, 0.9), align: 'left', valign: 0, text: 'Her er plass til en lengre tekst.\nSkriv om innholdet, hvem det passer for\nog hva som skjer.\n\nAlle er hjertelig velkommen!', bind: 'desc' },
    ],
  },
  {
    id: 'program', name: 'Program', desc: 'Tittel og en programliste med klokkeslett.', kind: 'program', fn: ['program'],
    slots: [
      { role: 'heading', p: R(0, 0, 1, 0.13), l: R(0, 0.06, 0.4, 0.3), align: 'center', text: 'Program', lAlign: 'left' },
      { role: 'sub', p: R(0, 0.14, 1, 0.07), l: R(0, 0.4, 0.4, 0.1), align: 'center', text: 'Søndag 12. april', bind: 'date', tone: 'accent' },
      { role: 'panel', p: R(0, 0.25, 1, 0.73), l: R(0.45, 0, 0.55, 1), fill: 'tint', radius: 0.03, name: 'Programflate' },
      { role: 'body', p: R(0.07, 0.3, 0.86, 0.63), l: R(0.5, 0.08, 0.45, 0.84), align: 'left', text: '18:00   Dørene åpner\n18:30   Velkommen\n19:00   Konsert\n20:15   Kirkekaffe\n21:00   Avslutning', size: 1.5 },
    ],
  },
  {
    id: 'info', name: 'Praktisk info', desc: 'Når, hvor og kontakt i tre tydelige felt.', kind: 'info', fn: ['info', 'praktisk'],
    slots: [
      { role: 'heading', p: R(0, 0, 1, 0.15), l: R(0, 0, 1, 0.2), align: 'center', text: 'Praktisk info', bind: 'title' },
      { role: 'label', p: R(0, 0.22, 1, 0.05), l: R(0, 0.34, 0.31, 0.08), align: 'center', text: 'Når', tone: 'accent' },
      { role: 'body', p: R(0, 0.28, 1, 0.13), l: R(0, 0.44, 0.31, 0.3), align: 'center', text: 'Søndag 12. april\nkl. 19:00', bind: 'when', size: 1.3 },
      { role: 'label', p: R(0, 0.47, 1, 0.05), l: R(0.345, 0.34, 0.31, 0.08), align: 'center', text: 'Hvor', tone: 'accent' },
      { role: 'body', p: R(0, 0.53, 1, 0.13), l: R(0.345, 0.44, 0.31, 0.3), align: 'center', text: 'Kirken', bind: 'place', size: 1.3 },
      { role: 'label', p: R(0, 0.72, 1, 0.05), l: R(0.69, 0.34, 0.31, 0.08), align: 'center', text: 'Kontakt', tone: 'accent' },
      { role: 'body', p: R(0, 0.78, 1, 0.13), l: R(0.69, 0.44, 0.31, 0.3), align: 'center', text: 'post@menigheten.no', bind: 'contact', size: 1.3 },
    ],
  },
  {
    id: 'galleri', name: 'Galleri', desc: 'Tre bilder med tittel – fra forrige gang eller fra stedet.', kind: 'galleri', fn: ['galleri'],
    slots: [
      { role: 'heading', p: R(0, 0, 1, 0.11), l: R(0, 0, 1, 0.14), align: 'center', text: 'Glimt fra fellesskapet' },
      { role: 'image', p: R(0, 0.14, 1, 0.46), l: R(0, 0.19, 0.5, 0.81), name: 'Bilde 1' },
      { role: 'image', p: R(0, 0.62, 0.49, 0.3), l: R(0.52, 0.19, 0.48, 0.395), name: 'Bilde 2' },
      { role: 'image', p: R(0.51, 0.62, 0.49, 0.3), l: R(0.52, 0.605, 0.48, 0.395), name: 'Bilde 3' },
      { role: 'meta', p: R(0, 0.94, 1, 0.06), l: null, align: 'center', text: 'Velkommen til oss', tone: 'mid' },
    ],
  },
  {
    id: 'sitat', name: 'Sitat eller bibelvers', desc: 'Stort sitat med kilde under.', kind: 'sitat', fn: ['sitat'],
    slots: [
      { role: 'glyph', p: R(0, 0.04, 1, 0.2), l: R(0, 0, 1, 0.22), align: 'center', text: '“', tone: 'accent' },
      { role: 'quote', p: R(0.04, 0.26, 0.92, 0.44), l: R(0.08, 0.24, 0.84, 0.48), align: 'center', text: 'Herren er min hyrde,\nmeg skal intet fattes.' },
      { role: 'rule', p: R(0.44, 0.74, 0.12, 0.01), l: R(0.46, 0.76, 0.08, 0.014), align: 'center' },
      { role: 'meta', p: R(0, 0.79, 1, 0.07), l: R(0, 0.82, 1, 0.1), align: 'center', text: 'Salme 23,1', tone: 'mid' },
    ],
  },
  {
    id: 'avslutning', name: 'Velkommen og oppfordring', desc: 'Avslutningsside med oppfordring og kontaktinfo.', kind: 'avslutning', fn: ['avslutning', 'pamelding'],
    slots: [
      { role: 'heading', p: R(0, 0.14, 1, 0.26), l: R(0, 0.06, 1, 0.3), align: 'center', text: 'Velkommen!' },
      { role: 'body', p: R(0.06, 0.44, 0.88, 0.16), l: R(0.15, 0.38, 0.7, 0.16), align: 'center', text: 'Ta med familie og venner.\nDet er plass til alle.' },
      { role: 'panel', p: R(0.2, 0.65, 0.6, 0.1), l: R(0.33, 0.6, 0.34, 0.14), fill: 'accent', radius: 0.5, name: 'Knapp' },
      { role: 'sub', p: R(0.23, 0.66, 0.54, 0.08), l: R(0.35, 0.61, 0.3, 0.12), align: 'center', text: 'Meld deg på', tone: 'inv' },
      { role: 'meta', p: R(0, 0.82, 1, 0.07), l: R(0, 0.82, 1, 0.1), align: 'center', text: 'www.menigheten.no', bind: 'contact', tone: 'mid' },
    ],
  },
  {
    id: 'tittel-lite-bilde', name: 'Stor tittel, lite bilde', desc: 'Tittelen dominerer; et lite bilde og detaljer ved siden av.', kind: 'hovedside', fn: ['forside'],
    slots: [
      { role: 'label', p: R(0, 0.02, 1, 0.05), l: R(0, 0.04, 0.5, 0.07), align: 'left', text: 'Velkommen til', tone: 'accent' },
      { role: 'heading', p: R(0, 0.09, 1, 0.4), l: R(0, 0.14, 0.52, 0.48), align: 'left', valign: 0, text: 'Tittel på\narrangementet', bind: 'title', size: 1.4 },
      { role: 'rule', p: R(0, 0.53, 0.14, 0.01), l: R(0, 0.68, 0.08, 0.014), align: 'left' },
      { role: 'sub', p: R(0, 0.58, 0.4, 0.14), l: R(0, 0.73, 0.52, 0.1), align: 'left', valign: 0, text: 'Søndag 12. april\nkl. 19:00', bind: 'when' },
      { role: 'meta', p: R(0, 0.75, 0.4, 0.08), l: R(0, 0.86, 0.52, 0.08), align: 'left', valign: 0, text: 'Kirken', bind: 'place' },
      { role: 'image', p: R(0.46, 0.58, 0.54, 0.42), l: R(0.6, 0.08, 0.4, 0.84), name: 'Bilde', radius: 0.04 },
    ],
  },
  {
    id: 'asymmetrisk', name: 'Asymmetrisk', desc: 'Bilde i hjørnet, tittel forskjøvet mot venstre med en farget stolpe.', kind: 'hovedside', fn: ['forside', 'innhold'],
    slots: [
      { role: 'image', p: R(0.36, 0, 0.64, 0.6), l: R(0.46, 0, 0.54, 1), bleed: true, name: 'Bilde' },
      { role: 'panel', p: R(0, 0.02, 0.025, 0.5), l: R(0, 0.12, 0.012, 0.5), fill: 'accent', name: 'Stolpe' },
      { role: 'label', p: R(0.05, 0.02, 0.24, 0.05), l: R(0.03, 0.12, 0.4, 0.07), align: 'left', text: 'Velkommen', tone: 'accent' },
      { role: 'heading', p: R(0, 0.66, 0.96, 0.2), l: R(0.03, 0.22, 0.4, 0.42), align: 'left', valign: 0, text: 'Tittel på arrangementet', bind: 'title' },
      { role: 'sub', p: R(0, 0.88, 0.8, 0.06), l: R(0.03, 0.68, 0.4, 0.1), align: 'left', text: 'Søndag 12. april · kl. 19:00', bind: 'when' },
      { role: 'meta', p: R(0, 0.95, 0.8, 0.05), l: R(0.03, 0.8, 0.4, 0.08), align: 'left', text: 'Kirken', bind: 'place' },
    ],
  },
  {
    id: 'minimal', name: 'Minimal med luft', desc: 'Lite tekst midt på flaten og mye luft rundt.', kind: 'hovedside', fn: ['forside', 'sitat'],
    slots: [
      { role: 'label', p: R(0, 0.04, 1, 0.04), align: 'center', text: 'Velkommen', tone: 'mid' },
      { role: 'heading', p: R(0.14, 0.34, 0.72, 0.22), align: 'center', text: 'Tittel på\narrangementet', bind: 'title', size: 0.9 },
      { role: 'rule', p: R(0.46, 0.58, 0.08, 0.008), align: 'center' },
      { role: 'meta', p: R(0, 0.9, 1, 0.05), align: 'center', text: 'Søndag 12. april · kl. 19:00', bind: 'when' },
    ],
  },
  {
    id: 'stor-tekst', name: 'Stor typografi', desc: 'Kort budskap i svært stor skrift, venstrejustert.', kind: 'hovedside', fn: ['forside', 'sitat'],
    slots: [
      { role: 'heading', p: R(0, 0.06, 1, 0.66), l: R(0, 0.05, 0.64, 0.88), align: 'left', text: 'Kom\nsom du er', size: 2.4 },
      { role: 'rule', p: R(0, 0.78, 0.2, 0.012), l: R(0.7, 0.52, 0.08, 0.014), align: 'left' },
      { role: 'sub', p: R(0, 0.82, 1, 0.07), l: R(0.7, 0.58, 0.3, 0.12), align: 'left', valign: 0, text: 'Søndag 12. april · kl. 19:00', bind: 'when' },
      { role: 'meta', p: R(0, 0.91, 1, 0.06), l: R(0.7, 0.74, 0.3, 0.1), align: 'left', valign: 0, text: 'Kirken', bind: 'place' },
    ],
  },
  {
    id: 'sentrert', name: 'Sentrert med rundt bilde', desc: 'Balansert og rolig: rundt bilde i midten, tittel over og tid under.', kind: 'hovedside', fn: ['forside', 'innhold'],
    slots: [
      { role: 'heading', p: R(0, 0.01, 1, 0.15), l: R(0.5, 0.12, 0.5, 0.36), align: 'center', lAlign: 'left', text: 'Tittel på arrangementet', bind: 'title' },
      { role: 'image', p: R(0.18, 0.2, 0.64, 0.54), l: R(0.04, 0.04, 0.4, 0.92), square: true, crop: 'ellipse', name: 'Rundt bilde' },
      { role: 'sub', p: R(0, 0.78, 1, 0.07), l: R(0.5, 0.54, 0.5, 0.1), align: 'center', lAlign: 'left', text: 'Søndag 12. april · kl. 19:00', bind: 'when' },
      { role: 'meta', p: R(0, 0.87, 1, 0.06), l: R(0.5, 0.67, 0.5, 0.08), align: 'center', lAlign: 'left', text: 'Kirken', bind: 'place' },
    ],
  },
  {
    id: 'side-ved-side', name: 'Tekst og bilde side om side', desc: 'Smal bildespalte i full høyde og tekst ved siden av.', kind: 'bilde-tekst', fn: ['innhold'],
    slots: [
      { role: 'image', p: R(0, 0, 0.46, 1), l: R(0.56, 0, 0.44, 1), bleed: true, name: 'Bilde' },
      { role: 'heading', p: R(0.55, 0.04, 0.45, 0.3), l: R(0, 0.08, 0.52, 0.3), align: 'left', valign: 0, text: 'Overskrift\nher' },
      { role: 'rule', p: R(0.55, 0.38, 0.1, 0.01), l: R(0, 0.42, 0.08, 0.014), align: 'left' },
      { role: 'body', p: R(0.55, 0.43, 0.45, 0.5), l: R(0, 0.48, 0.52, 0.44), align: 'left', valign: 0, text: 'Skriv noen linjer\nom innholdet her.', bind: 'desc' },
    ],
  },
  {
    id: 'redaksjonell', name: 'Redaksjonell', desc: 'Som en avisside: ingress, to tekstspalter og et bilde.', kind: 'tekstside', fn: ['innhold', 'info'],
    slots: [
      { role: 'label', p: R(0, 0, 0.6, 0.04), l: R(0, 0, 0.4, 0.06), align: 'left', text: 'Aktuelt', tone: 'accent' },
      { role: 'heading', p: R(0, 0.06, 0.6, 0.27), l: R(0, 0.08, 0.4, 0.5), align: 'left', valign: 0, text: 'Overskrift i\nflere linjer' },
      { role: 'image', p: R(0.65, 0, 0.35, 0.33), l: R(0, 0.62, 0.4, 0.38), name: 'Bilde' },
      { role: 'panel', p: R(0, 0.36, 1, 0.005), l: R(0.45, 0.15, 0.55, 0.006), fill: 'accent', name: 'Linje' },
      { role: 'sub', p: R(0, 0.39, 1, 0.08), l: R(0.45, 0, 0.55, 0.13), align: 'left', valign: 0, text: 'En kort ingress som forteller hva det handler om.' },
      { role: 'body', p: R(0, 0.51, 0.48, 0.46), l: R(0.45, 0.2, 0.26, 0.78), align: 'left', valign: 0, text: 'Første spalte.\nSkriv mer om\ninnholdet her.' },
      { role: 'body', p: R(0.52, 0.51, 0.48, 0.46), l: R(0.74, 0.2, 0.26, 0.78), align: 'left', valign: 0, text: 'Andre spalte.\nPraktiske detaljer\neller et sitat.' },
    ],
  },
  {
    id: 'tidslinje', name: 'Tidslinje', desc: 'Programmet som en tidslinje med klokkeslett og punkter.', kind: 'program', fn: ['program'],
    slots: [
      { role: 'heading', p: R(0, 0, 1, 0.12), l: R(0, 0, 0.3, 0.26), align: 'left', valign: 0, text: 'Program' },
      { role: 'sub', p: R(0, 0.13, 1, 0.06), l: R(0, 0.3, 0.3, 0.1), align: 'left', text: 'Søndag 12. april', bind: 'date', tone: 'accent' },
      { role: 'panel', p: R(0.2, 0.24, 0.006, 0.72), l: R(0.355, 0.04, 0.004, 0.92), fill: 'accent', name: 'Tidslinje' },
      { role: 'meta', p: R(0, 0.24, 0.17, 0.07), l: R(0.38, 0.04, 0.12, 0.1), align: 'right', lAlign: 'left', text: '18:00', tone: 'accent' },
      { role: 'body', p: R(0.25, 0.24, 0.75, 0.13), l: R(0.52, 0.04, 0.48, 0.18), align: 'left', valign: 0, text: 'Dørene åpner' },
      { role: 'meta', p: R(0, 0.42, 0.17, 0.07), l: R(0.38, 0.28, 0.12, 0.1), align: 'right', lAlign: 'left', text: '18:30', tone: 'accent' },
      { role: 'body', p: R(0.25, 0.42, 0.75, 0.13), l: R(0.52, 0.28, 0.48, 0.18), align: 'left', valign: 0, text: 'Velkommen og sang' },
      { role: 'meta', p: R(0, 0.6, 0.17, 0.07), l: R(0.38, 0.52, 0.12, 0.1), align: 'right', lAlign: 'left', text: '19:00', tone: 'accent' },
      { role: 'body', p: R(0.25, 0.6, 0.75, 0.13), l: R(0.52, 0.52, 0.48, 0.18), align: 'left', valign: 0, text: 'Konsert' },
      { role: 'meta', p: R(0, 0.78, 0.17, 0.07), l: R(0.38, 0.76, 0.12, 0.1), align: 'right', lAlign: 'left', text: '20:15', tone: 'accent' },
      { role: 'body', p: R(0.25, 0.78, 0.75, 0.13), l: R(0.52, 0.76, 0.48, 0.18), align: 'left', valign: 0, text: 'Kirkekaffe' },
    ],
  },
  {
    id: 'dato-program', name: 'Dato og program', desc: 'Datoen i en farget boks, tittel ved siden av og programmet under.', kind: 'program', fn: ['program', 'info'],
    slots: [
      { role: 'panel', p: R(0, 0, 0.36, 0.3), l: R(0, 0, 0.3, 0.45), fill: 'accent', radius: 0.06, name: 'Datoboks' },
      { role: 'sub', p: R(0.02, 0.02, 0.32, 0.26), l: R(0.02, 0.03, 0.26, 0.39), align: 'center', text: '12.\napril', bind: 'date', size: 2, tone: 'inv', name: 'Dato' },
      { role: 'heading', p: R(0.42, 0, 0.58, 0.3), l: R(0, 0.5, 0.3, 0.45), align: 'left', text: 'Tittel på arrangementet', bind: 'title' },
      { role: 'rule', p: R(0, 0.36, 0.12, 0.01), l: R(0.36, 0.04, 0.08, 0.014), align: 'left' },
      { role: 'body', p: R(0, 0.41, 1, 0.55), l: R(0.36, 0.1, 0.64, 0.86), align: 'left', valign: 0, text: '18:00   Dørene åpner\n18:30   Velkommen\n19:00   Konsert\n20:15   Kirkekaffe', size: 1.5 },
    ],
  },
  {
    id: 'kontakt', name: 'Praktisk og kontakt', desc: 'Adresse, kontakt, tid og pris i fire felt, med bilde.', kind: 'info', fn: ['praktisk', 'info'],
    slots: [
      { role: 'heading', p: R(0, 0, 1, 0.14), l: R(0, 0, 0.55, 0.18), align: 'left', valign: 0, text: 'Praktisk informasjon' },
      { role: 'label', p: R(0, 0.19, 0.47, 0.04), l: R(0, 0.26, 0.26, 0.06), align: 'left', text: 'Adresse', tone: 'accent' },
      { role: 'body', p: R(0, 0.24, 0.47, 0.15), l: R(0, 0.33, 0.26, 0.2), align: 'left', valign: 0, text: 'Kirken\nKirkeveien 1', bind: 'place' },
      { role: 'label', p: R(0.53, 0.19, 0.47, 0.04), l: R(0.29, 0.26, 0.26, 0.06), align: 'left', text: 'Kontakt', tone: 'accent' },
      { role: 'body', p: R(0.53, 0.24, 0.47, 0.15), l: R(0.29, 0.33, 0.26, 0.2), align: 'left', valign: 0, text: 'post@menigheten.no', bind: 'contact' },
      { role: 'label', p: R(0, 0.43, 0.47, 0.04), l: R(0, 0.6, 0.26, 0.06), align: 'left', text: 'Tid', tone: 'accent' },
      { role: 'body', p: R(0, 0.48, 0.47, 0.12), l: R(0, 0.67, 0.26, 0.2), align: 'left', valign: 0, text: 'Søndag 12. april\nkl. 19:00', bind: 'when' },
      { role: 'label', p: R(0.53, 0.43, 0.47, 0.04), l: R(0.29, 0.6, 0.26, 0.06), align: 'left', text: 'Pris', tone: 'accent' },
      { role: 'body', p: R(0.53, 0.48, 0.47, 0.12), l: R(0.29, 0.67, 0.26, 0.2), align: 'left', valign: 0, text: 'Gratis' },
      { role: 'image', p: R(0, 0.7, 1, 0.3), l: R(0.62, 0, 0.38, 1), bleed: true, name: 'Bilde' },
    ],
  },
  {
    id: 'pamelding', name: 'Påmelding', desc: 'Tydelig påmeldingsfelt med lenke eller kontakt og frist.', kind: 'avslutning', fn: ['pamelding', 'avslutning'],
    slots: [
      { role: 'heading', p: R(0, 0.03, 1, 0.2), l: R(0, 0.06, 0.5, 0.32), align: 'center', lAlign: 'left', text: 'Meld deg på!' },
      { role: 'body', p: R(0.06, 0.26, 0.88, 0.16), l: R(0, 0.42, 0.5, 0.26), align: 'center', lAlign: 'left', text: 'Begrenset antall plasser.\nAlle er velkomne.', bind: 'desc' },
      { role: 'panel', p: R(0.04, 0.47, 0.92, 0.32), l: R(0.56, 0.12, 0.44, 0.76), fill: 'accent', radius: 0.08, name: 'Påmeldingsfelt' },
      { role: 'sub', p: R(0.1, 0.52, 0.8, 0.1), l: R(0.6, 0.24, 0.36, 0.18), align: 'center', text: 'Påmelding', tone: 'inv' },
      { role: 'meta', p: R(0.1, 0.64, 0.8, 0.1), l: R(0.6, 0.5, 0.36, 0.14), align: 'center', text: 'menigheten.no/pamelding', bind: 'contact', tone: 'inv' },
      { role: 'label', p: R(0, 0.86, 1, 0.05), l: R(0, 0.78, 0.5, 0.08), align: 'center', lAlign: 'left', text: 'Frist 1. april', tone: 'accent' },
    ],
  },
  {
    id: 'mosaikk', name: 'Bildemosaikk', desc: 'Fire bilder i rutenett med tittelen på et bånd over midten.', kind: 'galleri', fn: ['galleri'],
    slots: [
      { role: 'image', p: R(0, 0, 0.5, 0.5), bleed: true, name: 'Bilde 1' },
      { role: 'image', p: R(0.5, 0, 0.5, 0.5), bleed: true, name: 'Bilde 2' },
      { role: 'image', p: R(0, 0.5, 0.5, 0.5), bleed: true, name: 'Bilde 3' },
      { role: 'image', p: R(0.5, 0.5, 0.5, 0.5), bleed: true, name: 'Bilde 4' },
      { role: 'panel', p: R(0, 0.4, 1, 0.2), bleed: true, fill: 'dark', name: 'Bånd' },
      { role: 'heading', p: R(0.03, 0.4, 0.94, 0.17), align: 'center', text: 'Glimt fra fellesskapet', tone: 'inv', bleedBox: true },
    ],
  },
]

export const layoutById = (id: string | null | undefined): LayoutVariant | null => LAYOUTS.find((l) => l.id === id) ?? null

/** Layouter med en bestemt funksjon. */
export const layoutsFor = (fn: Fn | null): LayoutVariant[] => LAYOUTS.filter((l) => !fn || l.fn.includes(fn))

/** Malens egen komposisjon (valg A i velgeren). */
export const TPL_LAYOUT = '@mal'

/**
 * Standardvalg per side: forside → program → info → praktisk/kontakt → påmelding/avslutning, og innholdssider imellom
 * når det er flere sider. Aldri samme komposisjon to ganger før alle er brukt. «tpl» = malen har en egen komposisjon
 * (forsiden blir malens egen).
 */
const MIDDLE = ['bilde-over', 'galleri', 'sitat', 'redaksjonell', 'side-ved-side', 'mosaikk', 'tekstside', 'asymmetrisk', 'delt', 'ramme', 'stor-tekst', 'sentrert', 'tittel-lite-bilde', 'dato', 'forside-typo', 'minimal', 'tidslinje', 'info', 'avslutning']
export function defaultSequence(n: number, tpl = false): string[] {
  if (n <= 0) return []
  const cover = tpl ? TPL_LAYOUT : 'forside-bilde'
  const fixed: Record<number, string[]> = {
    1: [cover], 2: [cover, 'pamelding'], 3: [cover, 'dato-program', 'kontakt'], 4: [cover, 'dato-program', 'info', 'pamelding'],
    5: [cover, 'dato-program', 'info', 'kontakt', 'pamelding'],
  }
  if (fixed[n]) return fixed[n] as string[]
  const out = [cover, 'dato-program', 'info', 'kontakt']
  for (let i = 0; out.length < n - 1; i++) out.push(MIDDLE[i % MIDDLE.length] as string)
  out.push('pamelding')
  return out
}
export const variedSequence = (n: number): string[] => defaultSequence(n)

// ---------- bygging ----------

/** Nøytrale grunnfarger: Photos fargevalg (applyScheme) gjør dem om til temaets farger og husker dem i `tc`. */
const C = { bg: '#ffffff', text: '#111111', mid: '#7a7a7a', acc: '#e0a020', inv: '#ffffff' }
const BASE: Record<string, number> = { heading: 0.1, sub: 0.048, body: 0.042, meta: 0.036, quote: 0.066, label: 0.03, glyph: 0.3 }

export const isLandscape = (f: Pick<Format, 'w' | 'h'>): boolean => f.w > f.h * 1.15
export const marginOf = (f: Pick<Format, 'w' | 'h'>, t: Theme | null): number => Math.round(Math.min(f.w, f.h) * 0.06 * (t?.rhythm ?? 1))

export interface TextBoxSpec { x0: number; y0: number; x1: number; y1: number; align: 'left' | 'center' | 'right'; valign: number; /** størrelsen før tilpasning */ size0: number }
export interface Built { doc: PdDoc; info: PageLayout; boxes: Record<string, TextBoxSpec>; binds: Record<string, EventKey>; theme: Theme | null }

/** Plasserer teksten i boksen: krympes til den får plass (bredde og høyde), justeres etter align/valign. */
export function fitText(L: TextLayer, b: Omit<TextBoxSpec, 'size0'>): TextLayer {
  const o = { ...L }
  const bw = Math.max(10, b.x1 - b.x0)
  const bh = Math.max(10, b.y1 - b.y0)
  let tb = textBox(o)
  if (tb.w > bw || tb.h > bh) {
    const k = Math.min(bw / tb.w, bh / tb.h)
    // bokstavavstanden følger størrelsen (ellers blir en sperret tittel bredere enn feltet når den krympes)
    const ls0 = o.size ? (o.ls ?? 0) / o.size : 0
    o.size = Math.max(8, Math.floor(o.size * k * 0.98))
    o.ls = o.size * ls0
    tb = textBox(o)
    for (let i = 0; i < 8 && (tb.w > bw || tb.h > bh) && o.size > 8; i++) {
      o.size = Math.max(8, Math.floor(o.size * 0.92))
      o.ls = o.size * ls0
      tb = textBox(o)
    }
  }
  o.align = b.align
  o.x = b.align === 'left' ? b.x0 + tb.w / 2 : b.align === 'right' ? b.x1 - tb.w / 2 : (b.x0 + b.x1) / 2
  o.y = b.y0 + tb.h / 2 + (bh - tb.h) * b.valign
  return o
}

function textOf(role: Role, def: SlotDef, t: Theme | null, minSide: number, canonOnImg: string): TextLayer {
  const heading = role === 'heading' || role === 'quote' || role === 'glyph'
  const font = t ? (heading ? t.fonts.heading : t.fonts.body) : 'Archivo'
  const weight = t ? (heading ? t.fonts.headW : role === 'sub' ? Math.max(600, t.fonts.bodyW) : role === 'label' ? 700 : role === 'meta' ? 500 : t.fonts.bodyW) : role === 'heading' ? 800 : 400
  const size = Math.round(minSide * (BASE[role] ?? 0.04) * (def.size ?? 1))
  const tone = def.tone ?? (role === 'meta' ? 'mid' : 'text')
  const color = tone === 'onimg' ? canonOnImg : tone === 'mid' ? C.mid : tone === 'accent' ? C.acc : tone === 'inv' ? C.inv : C.text
  const upper = role === 'label' || (role === 'heading' && !!t?.fonts.upper)
  const ls = role === 'label' ? size * 0.18 : role === 'heading' ? size * (t?.fonts.ls ?? 0) : 0
  return textLayer({
    id: uid('t'), name: def.name ?? NAMES[role] ?? 'Tekst', text: def.text ?? 'Tekst', font, weight, size, color, upper, ls,
    lh: role === 'body' ? 1.35 : role === 'heading' || role === 'quote' ? 1.08 : 1.2, strokeC: C.text, strokeW: 0,
    op: role === 'glyph' ? 0.9 : 1,
  })
}

const NAMES: Partial<Record<Role, string>> = { heading: 'Overskrift', sub: 'Undertittel', body: 'Brødtekst', meta: 'Detaljer', quote: 'Sitat', label: 'Etikett', glyph: 'Sitattegn', rule: 'Strek', scrim: 'Toning', panel: 'Flate', image: 'Bilde' }

/** Temaets pynt (uavhengig av layouten): ramme, hjørner, bånd, sirkel og lys. Ligger nederst, bak innholdet. */
export function themeDeco(t: Theme | null, f: Pick<Format, 'w' | 'h'>): { key: string; layer: PdLayer; top: boolean }[] {
  if (!t) return []
  const { w, h } = f
  const mn = Math.min(w, h)
  const m = marginOf(f, t)
  const out: { key: string; layer: PdLayer; top: boolean }[] = []
  for (const d of t.deco) {
    if (d === 'frame') {
      const ins = m * 0.45
      out.push({ key: 'deco:frame', top: true, layer: shapeLayer({ id: uid('s'), name: 'Ramme', x: w / 2, y: h / 2, w: w - 2 * ins, h: h - 2 * ins, fill: 'rgba(0,0,0,0)', strokeC: C.acc, strokeW: Math.max(2, Math.round(mn * 0.004)) }) })
    } else if (d === 'corners') {
      const s = Math.max(10, m * 0.28)
      const ins = m * 0.45
      ;[[ins, ins], [w - ins, ins], [ins, h - ins], [w - ins, h - ins]].forEach(([x, y], i) => {
        out.push({ key: `deco:corner${i}`, top: true, layer: shapeLayer({ id: uid('s'), name: 'Hjørne', kind: 'diamond', x: x as number, y: y as number, w: s, h: s, fill: C.acc }) })
      })
    } else if (d === 'band') {
      const bh = Math.max(6, Math.round(m * 0.22))
      out.push({ key: 'deco:band', top: true, layer: shapeLayer({ id: uid('s'), name: 'Bånd', x: w / 2, y: bh / 2, w, h: bh, fill: C.acc }) })
    } else if (d === 'circle') {
      const r = mn * 0.36
      out.push({ key: 'deco:circle', top: false, layer: shapeLayer({ id: uid('s'), name: 'Sirkel', kind: 'ellipse', x: w - r * 0.55, y: h - r * 0.55, w: r * 2, h: r * 2, fill: C.acc, op: 0.14 }) })
    } else if (d === 'glow') {
      out.push({ key: 'deco:glow', top: false, layer: glowLayer({ id: uid('g'), name: 'Lys', x: w / 2, y: h * 0.18, w: mn * 1.1, h: mn * 1.1, color: C.acc, op: 0.32 }) })
    }
  }
  ;(t.tplDeco ?? []).forEach((d, i) => {
    const [rx, ry, rw, rh] = d.box
    const L0 = d.layer
    // bånd fra kant til kant strekkes; annen pynt skaleres likt (beholder formen) etter korteste side
    const sw = d.span ? rw * w : rw * mn * (L0.type === 'shape' && L0.strokeW > 0 && rw > 0.7 ? w / mn : 1)
    const sh = d.span ? Math.max(2, rh * h) : rh >= 0.6 ? rh * h : rh * mn * (L0.type === 'shape' && L0.strokeW > 0 && rh > 0.7 ? h / mn : 1)
    const layer = { ...L0, id: uid(L0.type[0]), x: rx * w, y: ry * h, w: sw, h: sh } as PdLayer
    out.push({ key: 'deco:tpl' + i, top: d.top, layer })
  })
  return out
}

/** Bakgrunnen etter temaets stil (gradient og vignett) i nøytrale grunnfarger. */
function themeBackground(d: PdDoc, t: Theme | null): void {
  d.bg = C.bg
  if (t?.bg === 'gradient') {
    d.bg2 = '#bfbfbf'
    d.bgAng = t.bgAng ?? 160
  }
  if (t?.bg === 'vignette') d.vig = t.vig ? { ...t.vig, on: true } : { on: true, amt: 0.55, size: 0.5, color: '#000000', top: false }
  if (t?.fill) d.fill = structuredClone(t.fill)
}

const textRoles = new Set<Role>(TEXT_ROLES)

/** Verdiene temaet satte på et lag (grunnlag for å se hva brukeren har endret selv). */
/** Kort avtrykk (FNV-1a) av en verdi, for sammenligning. */
function print(v: unknown): string {
  let h = 0x811c9dc5
  for (const c of JSON.stringify(v)) h = Math.imul(h ^ (c.codePointAt(0) as number), 0x01000193)
  return (h >>> 0).toString(36)
}

/** Formateringen av en eksempeltekst utenom det grunnlaget ellers husker: er den endret, er teksten brukerens. */
export const textFmt = (L: TextLayer): string => JSON.stringify([
  !!L.italic, !!L.upper, L.align, Math.round((L.rot || 0) * 10), Math.round((L.op ?? 1) * 100), !!L.locked, !!L.hidden, L.hl ? 1 : 0, L.shadow || 0, Math.round(((L.ls || 0) / (L.size || 1)) * 100), Math.round((L.lh || 0) * 100), Math.round(((L.strokeW || 0) / (L.size || 1)) * 100), L.blend ?? '',
  L.strokeW ? L.strokeC : '', L.stretch ?? 100, L.arc || 0, !!L.bar, !!L.justify, L.grunge || 0, L.blur || 0,
  // stilen fra fontpopupen, maling, bilde i bokstavene og skygger kan være store: bare et kort avtrykk lagres
  print([L.textStyle ?? null, L.paint?.length ? L.paint : null, L.fillSrc ?? null, L.shadows?.length ? L.shadows : null]),
])

/**
 * Avtrykk av malens grafikk og kortet, i fire deler: form, fyll, utseende og tekst. Viser senere hva brukeren har endret
 * utenom det grunnlaget ellers husker (farge og plass).
 */
export function decoFmt(L: PdLayer): string {
  const S = L as unknown as Partial<Omit<ShapeLayer, 'type'> & Omit<TextLayer, 'type'>>
  const r = (v: number | null | undefined, k = 1) => Math.round((v || 0) * k)
  const list = <T,>(v: T[] | null | undefined): T[] | null => (v?.length ? v : null)
  return [
    [r(S.w), r(S.h), r(S.size, 2), r(S.rot, 10)],
    [S.fill2 ?? null, r(S.gAng), list(S.paint), S.pat ?? null, S.fillSrc ?? null, S.textStyle ?? null],
    [r(S.op ?? 1, 100), S.blend ?? 'source-over', !!S.hidden, r(S.strokeW, 2), S.strokeW ? (S.strokeC ?? '') : '', r(S.radius), list(S.radii)?.map((v) => r(v)) ?? null, S.kind ?? '', S.path?.d ?? '',
      list(S.dash), list(S.shadows), r(S.shadow), r(S.blur, 10), list(S.poly), S.font ?? '', S.weight ?? 0, !!S.italic, !!S.upper, S.align ?? '', r((S.ls || 0) / (S.size || 1), 100), r(S.lh, 100), S.stretch ?? 100, S.arc || 0, S.grunge || 0, S.hl ?? null, !!S.bar],
    S.text ?? null,
  ].map(print).join('.')
}
export const DECO_PART = { form: 0, fill: 1, look: 2, text: 3 } as const
/** Er denne delen av avtrykket endret siden laget kom fra malen? */
export const decoPart = (L: PdLayer, b: SlotBase | undefined, part: keyof typeof DECO_PART): boolean =>
  b?.fmt != null && b.fmt.split('.')[DECO_PART[part]] !== decoFmt(L).split('.')[DECO_PART[part]]

/** Er laget endret av brukeren (farge eller plassering)? */
export function decorChanged(L: PdLayer, b: SlotBase | undefined): boolean {
  if (!b) return false
  const now = baseOf(L)
  return (b.color != null && now.color !== b.color) || (b.x != null && Math.abs((now.x ?? 0) - b.x) > 1) || (b.y != null && Math.abs((now.y ?? 0) - b.y) > 1)
}
/** Er malens grafikk eller kortet endret på noen måte (også skjult, gjennomsiktighet, rotasjon, størrelse, strek og tekst)? */
export const decoChanged = (L: PdLayer, b: SlotBase | undefined): boolean => decorChanged(L, b) || (b?.fmt != null && b.fmt !== decoFmt(L))

/** Nøkkelen i `base` for sidens egen bakgrunn (farge, gradient, fyll og vignett) på sider med malens underlag. */
export const DOC_BASE = '@doc'
const bgPrint = (d: PdDoc): string => print([d.bg2 ?? null, d.bg2 ? Math.round(d.bgAng ?? 0) : 0, d.fill ?? null])
const vigPrint = (d: PdDoc): string => print(d.vig?.on ? d.vig : null)
export const docBase = (d: PdDoc): SlotBase => ({ font: null, color: d.bg ?? null, size: 0, weight: 0, fmt: `${bgPrint(d)}.${vigPrint(d)}` })
/** Bakgrunnen brukeren har satt selv på siden (feltene som skal beholdes), eller null når den er malens. */
export function ownBackground(d: PdDoc, info: PageLayout): Partial<PdDoc> | null {
  const b = info.base[DOC_BASE]
  if (!b?.fmt) return null
  const [bg, vig] = b.fmt.split('.')
  const ownBg = (d.bg ?? null) !== b.color || bg !== bgPrint(d)
  const ownVig = vig !== vigPrint(d)
  if (!ownBg && !ownVig) return null
  return {
    ...(ownBg ? { bg: d.bg, bg0: d.bg, bg2: d.bg2 ?? null, bg20: d.bg2 ?? null, bgAng: d.bgAng ?? 160, fill: d.fill ?? null } : {}),
    ...(ownVig ? { vig: d.vig ?? { on: false, amt: 0.55, size: 0.5, color: '#000000', top: false } } : {}),
  }
}

export function baseOf(L: PdLayer, text?: boolean): SlotBase {
  if (L.type === 'text') return { font: L.font, color: L.color, size: L.size, weight: L.weight, x: L.x, y: L.y, ...(text ? { text: L.text, fmt: textFmt(L) } : {}) }
  if (L.type === 'shape') return { font: null, color: L.fill, size: L.w, weight: 0, x: L.x, y: L.y }
  if (L.type === 'glow') return { font: null, color: L.color, size: L.w, weight: 0, x: L.x, y: L.y }
  return { font: null, color: null, size: 'w' in L ? L.w : 0, weight: 0, x: L.x, y: L.y }
}

/**
 * Bygger en side fra tema + layout i formatet `f`. `content.texts` (plassnøkkel → tekst) erstatter plassholdertekstene.
 * Rent: samme inndata gir samme oppsett (bare ID-ene er nye).
 */
/**
 * Malidentitet (F-04 – se identity.ts `underlayEnabled`): `under` = malens egen grafikk (underlaget) i formatet,
 * `roles` = malens rollestiler (overskrift, flater, streker). Mangler begge = siden bygges som før.
 */
export interface BuildOpts { under?: Underlay | null; roles?: RoleStyles | null; /** fast plass for innholdet (kortet på en side som alt er laget) */ spot?: Spot | null; /** innholdet skal stå på et kort (brukeren har endret kortet på siden) */ card?: boolean; /** (internt) layouten bygges som del av en større side: ingen pynt, og tekststørrelsene regnes fra hele siden */ inner?: { basis: number } }

export function buildPageFull(t: Theme | null, layout: LayoutVariant, f: Pick<Format, 'w' | 'h'>, content?: { texts?: Record<string, string> }, opts?: BuildOpts): Built {
  if (opts?.under) {
    const b = buildOnTemplate(t, layout, f, content, opts.under, rolesFor(t, opts.roles), opts.spot, opts.card)
    const roles = slimRoles(opts.roles)
    return roles ? { ...b, info: { ...b.info, roles } } : b
  }
  const { w, h } = f
  const now = Date.now()
  const land = isLandscape(f)
  const m = marginOf(f, t)
  const mn = Math.min(w, h)
  // tekststørrelsen følger flaten litt også i høye/brede formater (ellers blir teksten liten på Story og plakat)
  const basis = opts?.inner?.basis ?? Math.max(mn, Math.sqrt(w * h) * 0.9)
  const S = { x0: m, y0: m, w: w - 2 * m, h: h - 2 * m }
  const doc: PdDoc = { id: uid('p'), name: layout.name, w, h, bg: C.bg, layers: [], created: now, updated: now }
  themeBackground(doc, t)
  const slots: Record<string, string> = {}
  const boxes: Built['boxes'] = {}
  const binds: Record<string, EventKey> = {}
  const count: Record<string, number> = {}
  const deco = opts?.inner ? [] : themeDeco(t, f)
  for (const d of deco.filter((x) => !x.top)) {
    doc.layers.push(d.layer)
    slots[d.layer.id] = d.key
  }
  const onImg = t?.tone === 'mørk' ? C.text : C.inv
  // flater (mørke/tonede paneler) som får temaets flatefarge (`panel`) etter fargevalget
  const surfaces = new Set<string>()
  for (const def of layout.slots) {
    const box = land && def.l !== undefined ? def.l : def.p
    if (!box) continue
    const align = (land && def.lAlign) || def.align || 'center'
    const n = count[def.role] ?? 0
    count[def.role] = n + 1
    const key = `${def.role}:${n}`
    const bx = def.bleedBox
      ? { x0: Math.max(m, box.x * w), y0: box.y * h, x1: Math.min(w - m, (box.x + box.w) * w), y1: (box.y + box.h) * h }
      : def.bleed
      ? { x0: box.x * w, y0: box.y * h, x1: (box.x + box.w) * w, y1: (box.y + box.h) * h }
      : { x0: S.x0 + box.x * S.w, y0: S.y0 + box.y * S.h, x1: S.x0 + (box.x + box.w) * S.w, y1: S.y0 + (box.y + box.h) * S.h }
    const cx = (bx.x0 + bx.x1) / 2
    const cy = (bx.y0 + bx.y1) / 2
    const bw = bx.x1 - bx.x0
    const bh = bx.y1 - bx.y0
    let L: PdLayer
    if (def.role === 'image') {
      const sq = def.square ? Math.min(bw, bh) : 0
      L = imageLayer({ id: uid('i'), name: def.name ?? 'Bilde', x: cx, y: cy, w: sq || bw, h: sq || bh, ...(def.crop ? { cshape: def.crop } : def.radius ? { cshape: 'rounded' } : {}) })
    } else if (def.role === 'scrim') {
      L = shapeLayer({ id: uid('s'), name: def.name ?? 'Toning', x: cx, y: cy, w: bw, h: bh, fill: 'rgba(0,0,0,0)', fill2: '#000000', gAng: 180, op: 0.8 })
    } else if (def.role === 'panel') {
      const fill = def.fill === 'accent' ? C.acc : C.text
      L = shapeLayer({ id: uid('s'), name: def.name ?? 'Flate', x: cx, y: cy, w: bw, h: bh, fill, op: def.fill === 'tint' ? 0.06 : 1, radius: Math.round(Math.min(bw, bh) * (def.radius ?? 0)) })
      if (def.fill !== 'accent') surfaces.add(L.id)
    } else if (def.role === 'rule') {
      const rw = Math.min(bw, mn * 0.14)
      const rh = Math.max(3, Math.round(mn * 0.006))
      const rx = align === 'left' ? bx.x0 + rw / 2 : align === 'right' ? bx.x1 - rw / 2 : cx
      L = shapeLayer({ id: uid('s'), name: 'Strek', x: rx, y: cy, w: rw, h: rh, fill: C.acc })
    } else {
      const T0 = textOf(def.role, def, t, basis, onImg)
      const txt = content?.texts?.[key]
      const T1 = txt != null && txt.trim() ? { ...T0, text: txt } : T0
      const b: TextBoxSpec = { ...bx, align, valign: def.valign ?? 0.5, size0: T0.size }
      L = fitText(T1, b)
      boxes[L.id] = b
      if (def.bind) binds[L.id] = def.bind
    }
    doc.layers.push(L)
    slots[L.id] = key
  }
  for (const d of deco.filter((x) => x.top)) {
    doc.layers.push(d.layer)
    slots[d.layer.id] = d.key
  }
  const out = t ? paintPanels(applyScheme(doc, schemeOf(t)), surfaces, t) : doc
  // malens egen gradient (samme farger som i malen)
  if (t?.bg2 && t.bg === 'gradient') out.bg2 = t.bg2
  if (opts?.roles) applyRoles(out, slots, boxes, opts.roles)
  const base: Record<string, SlotBase> = {}
  for (const L of out.layers) {
    const k = slots[L.id]
    // layoutens egne tekster (etiketter, tegn og eksempeltekster) huskes, så de ikke forveksles med brukerens innhold
    if (k) base[L.id] = baseOf(L, k.startsWith('label:') || k.startsWith('glyph:') || content?.texts?.[k] == null)
  }
  return { doc: out, info: { themeId: t?.id ?? null, layoutId: layout.id, source: 'theme', slots, base }, boxes, binds, theme: t }
}

/** Bare det layoutene bruker av rollestilene (applyRoles i layouts.ts), så de kan lagres på siden uten å ta plass. */
export function slimRoles(r: RoleStyles | null | undefined): RoleStyles | null {
  if (!r) return null
  const shape = (s: ShapeRoleStyle | null): ShapeRoleStyle | null => (s ? { ...s, layer: { ...s.layer, name: '', path: null, paint: null, pat: null, qr: null, poly: null, shadows: null } } : null)
  const { heading: H } = r
  return {
    heading: H ? { ...H, layer: { ...H.layer, name: '', text: '', paint: null, fillSrc: null, textStyle: null, poly: null } } : null,
    display: [], panel: shape(r.panel), rule: shape(r.rule), frame: null,
  }
}

/** Rollestilene når den røde tråden har byttet skrift: trådens overskriftsfont, ellers malens stil. */
function rolesFor(t: Theme | null, r: RoleStyles | null | undefined): RoleStyles | null {
  if (!r?.heading || !t?.of || (t.fonts.heading === t.of.fonts.heading && t.fonts.headW === t.of.fonts.headW)) return r ?? null
  const { layer } = r.heading
  return { ...r, heading: { ...r.heading, layer: { ...layer, font: t.fonts.heading, weight: t.fonts.headW, upper: t.fonts.upper, ls: layer.size * t.fonts.ls } } }
}

/**
 * Layouten på malens egen grafikk: bygges i det rolige området (eller på et kort) som en egen liten side og flyttes på
 * plass, så boksene, størrelsene og liggende/stående variant følger området – ikke hele flaten. Tekstfargene velges mot
 * det som faktisk ligger bak.
 */
function buildOnTemplate(t: Theme | null, layout: LayoutVariant, f: Pick<Format, 'w' | 'h'>, content: { texts?: Record<string, string> } | undefined, under: Underlay, roles?: RoleStyles | null, at?: Spot | null, onCard?: boolean): Built {
  const spot = at ?? spotFor(layout, under, f, onCard)
  const { rect } = spot
  const size = { w: Math.round(rect.w), h: Math.round(rect.h) }
  const basis = Math.max(Math.min(f.w, f.h), Math.sqrt(f.w * f.h) * 0.9) * (spot.mode === 'card' ? 0.9 : 1)
  const b = buildPageFull(t, layout, size, content, { roles: roles ?? null, inner: { basis } })
  const { slots } = b.info
  const page: PdDoc = { ...b.doc, w: f.w, h: f.h }
  page.layers = b.doc.layers.map((L) => ({ ...L, x: L.x + rect.x, y: L.y + rect.y }))
  for (const k of Object.keys(b.boxes)) {
    const x = b.boxes[k] as TextBoxSpec
    b.boxes[k] = { ...x, x0: x.x0 + rect.x, x1: x.x1 + rect.x, y0: x.y0 + rect.y, y1: x.y1 + rect.y }
  }
  if (spot.mode === 'card') {
    const bleed = layout.slots.some((s) => s.bleed)
    const card = shapeLayer({ id: uid('s'), name: 'Kort', x: rect.x + size.w / 2, y: rect.y + size.h / 2, w: size.w, h: size.h, fill: b.doc.bg ?? '#ffffff', ...(b.doc.bg2 ? { fill2: b.doc.bg2, gAng: b.doc.bgAng ?? 180 } : {}), radius: bleed ? 0 : Math.round(Math.min(size.w, size.h) * 0.03) })
    slots[card.id] = 'deco:kort'
    page.layers = [card, ...page.layers]
    // malens egne farger beholdes på kortet så lenge de kan leses (3:1)
    const hex = /^#[0-9a-f]{6}$/i
    if (hex.test(card.fill)) readableOn(page, slots, t, roles, [card.fill, card.fill2 && hex.test(card.fill2) ? card.fill2 : card.fill], 3.1)
  } else if (spot.range) readableOn(page, slots, t, roles, spot.range)
  applyUnderlay(page, slots, under, spot)
  const base: Record<string, SlotBase> = {}
  for (const L of page.layers) {
    const k = slots[L.id]
    if (!k) continue
    base[L.id] = baseOf(L, L.type === 'text' && b.info.base[L.id]?.text != null)
    // overskriftens stil kommer fra malen: avtrykket viser senere om brukeren har endret den
    if (L.type === 'text' && roleOf(k) === 'heading') base[L.id] = { ...(base[L.id] as SlotBase), fmt: textFmt(L) }
    if (k === 'deco:kort' || k.startsWith('deco:mal:')) base[L.id] = { ...(base[L.id] as SlotBase), fmt: decoFmt(L) }
  }
  base[DOC_BASE] = under.docBase ?? docBase(page)
  return { ...b, doc: page, info: { ...b.info, slots, base, under: 'own' } }
}

/** Omtrent fargen toningen gir nederst på et bilde. */
const ON_SCRIM = '#404040'

/** Lesbare farger for tekst og streker som står rett på malens grafikk (tekst på ugjennomsiktige flater er alt valgt mot flaten). */
function readableOn(d: PdDoc, slots: Record<string, string>, t: Theme | null, r: RoleStyles | null | undefined, range: [string, string], most = 4.5): void {
  const hex = /^#[0-9a-f]{6}$/i
  const pool = [r?.heading?.layer.color, ...(t?.colors ?? []), '#ffffff', '#111111'].filter((c): c is string => !!c && hex.test(c))
  const best = (min: number) => pool.find((c) => worstContrast(c, range) >= min) ?? (worstContrast('#ffffff', range) > worstContrast('#111111', range) ? '#ffffff' : '#111111')
  const solid = d.layers.filter((L) => L.type === 'shape' && roleOf(slots[L.id]) === 'panel' && (L.op ?? 1) > 0.5)
  const onPanel = (L: PdLayer) => solid.some((P) => P.type === 'shape' && Math.abs(L.x - P.x) < P.w / 2 && Math.abs(L.y - P.y) < P.h / 2)
  // tekst på layoutens bilde står på den mørke toningen, ikke på malens bakgrunn: den skal være lys
  const onImage = (L: PdLayer) => d.layers.slice(0, d.layers.indexOf(L)).some((P) => roleOf(slots[P.id]) === 'scrim' && 'w' in P && Math.abs(L.x - P.x) < P.w / 2 && Math.abs(L.y - P.y) < P.h / 2)
  const light = [...pool].sort((x, y) => Number(contrast(y, ON_SCRIM) >= 7) - Number(contrast(x, ON_SCRIM) >= 7))[0] ?? '#ffffff'
  // malens tonede flate beholdes når området har omtrent temaets bakgrunn; ellers en svak tone av tekstfargen
  const sameBg = !!t && hex.test(t.colors[0]) && Math.max(contrast(t.colors[0], range[0]), contrast(t.colors[0], range[1])) < 1.35
  d.layers = d.layers.map((L) => {
    if (onPanel(L)) return L
    if (L.type === 'text' && hex.test(L.color) && onImage(L)) return contrast(L.color, ON_SCRIM) >= 4.5 ? L : { ...L, color: light, op: 1 }
    if (L.type === 'text' && hex.test(L.color)) {
      const min = Math.min(most, L.size >= Math.min(d.w, d.h) * 0.06 ? 3.5 : 4.5)
      return worstContrast(L.color, range) >= min ? L : { ...L, color: best(Math.max(min, 3.5)), op: 1 }
    }
    if (L.type === 'shape' && roleOf(slots[L.id]) === 'rule' && hex.test(L.fill) && worstContrast(L.fill, range) < 2) return { ...L, fill: best(4.5) }
    if (L.type === 'shape' && roleOf(slots[L.id]) === 'panel' && (L.op ?? 1) <= 0.5 && !sameBg) return { ...L, fill: best(4.5) }
    return L
  })
}

/**
 * Malunderlaget på siden (etter fargevalget, så lagene beholder malens egne farger): malens bakgrunn (farge, gradient,
 * fyll, vignett) og malens grafikklag 1:1 med plassnøklene `deco:mal:<n>` – under layoutens lag, og over dem for lag som lå
 * over innholdet i malen (korn, kantbånd). Nye lag-ID-er, så samme underlag kan brukes på mange sider.
 */
function applyUnderlay(d: PdDoc, slots: Record<string, string>, u: Underlay, spot: Spot): void {
  const src = u.doc
  d.bg = src.bg
  d.bg0 = src.bg
  for (const k of ['bg2', 'bgAng', 'fill', 'vig'] as const) {
    if (src[k] != null) (d as unknown as Record<string, unknown>)[k] = structuredClone(src[k])
    else delete d[k]
  }
  if (d.bg2 != null) d.bg20 = d.bg2
  else delete d.bg20
  const below: PdLayer[] = []
  const above: PdLayer[] = []
  u.layers.forEach((x, n) => {
    if (spot.drop.includes(n)) return
    const L = { ...structuredClone(x.layer), id: uid(x.layer.type[0]) } as PdLayer
    if (x.keepId) L.id = x.keepId
    else slots[L.id] = `deco:mal:${x.n ?? n}`
    // bare korn og lignende over hele flaten blir liggende øverst; annen pynt skal aldri dekke innholdet
    ;(x.top && x.cls === 'bg' && x.sub === 'korn' ? above : below).push(L)
  })
  d.layers = [...below, ...d.layers, ...above]
}

/**
 * Malens rollestiler på layoutens lag (steg C): overskriften får malens font, vekt, versaler, sperring, kontur, skygger og
 * slitt kant, i malens størrelsesforhold (begrenset av feltet med `fitText`), og malens tekstfarge når den er lesbar på
 * bakgrunnen. Flater og streker får malens hjørner, kant og strekfarge. Maling i tekst (gradienttekst) venter på at
 * maling kan skaleres (steg 2) og tas ikke med ennå.
 */
function applyRoles(d: PdDoc, slots: Record<string, string>, boxes: Record<string, TextBoxSpec>, r: RoleStyles): void {
  const mn = Math.min(d.w, d.h)
  const H = r.heading?.layer
  // det overskriften faktisk står på: en ugjennomsiktig flate, et bilde (null = behold layoutens farge) eller bakgrunnen
  const behind = (L: PdLayer): string | null => {
    for (const P of [...d.layers.slice(0, d.layers.indexOf(L))].reverse()) {
      if (P.type !== 'image' && P.type !== 'shape') continue
      if ((P.op ?? 1) <= 0.5 || Math.abs(L.x - P.x) >= P.w / 2 || Math.abs(L.y - P.y) >= P.h / 2) continue
      return P.type === 'shape' && !P.fill2 && /^#[0-9a-f]{6}$/i.test(P.fill) ? P.fill : null
    }
    return d.bg ?? '#ffffff'
  }
  d.layers = d.layers.map((L) => {
    const role = roleOf(slots[L.id])
    if (H && L.type === 'text' && role === 'heading') {
      const b = boxes[L.id]
      if (!b) return L
      const k = (size: number) => (H.size ? size / H.size : 1)
      const size = Math.max(b.size0, Math.round((r.heading?.size ?? 0) * mn))
      const on = behind(L)
      const col = on && /^#[0-9a-f]{6}$/i.test(on) && /^#[0-9a-f]{6}$/i.test(H.color) && contrast(H.color, on) >= 4.5 ? H.color : L.color
      const T: TextLayer = {
        ...L, font: H.font, weight: H.weight, upper: H.upper, size, ls: size * (H.ls || 0) / (H.size || 1), color: col,
        strokeC: H.strokeC, strokeW: (H.strokeW || 0) * k(size),
        ...(H.italic ? { italic: true } : {}), ...(H.stretch ? { stretch: H.stretch } : {}), ...(H.grunge ? { grunge: H.grunge } : {}),
        ...(H.shadows?.length ? { shadows: H.shadows.map((s) => ({ ...s, x: s.x * k(size), y: s.y * k(size), b: s.b * k(size), ...(s.s != null ? { s: s.s * k(size) } : {}) })) } : {}),
      }
      const out = fitText(T, b)
      boxes[L.id] = { ...b, size0: size }
      return out
    }
    if (L.type === 'shape' && role === 'panel' && r.panel) {
      const P = r.panel.layer
      const pm = Math.max(1, Math.min(P.w, P.h))
      const rad = Math.min(pm * 0.1, P.radii?.length ? Math.min(...P.radii) : P.radius) // en pille blir en avrundet flate, ikke en ellipse
      return { ...L, radius: Math.round((rad / pm) * Math.min(L.w, L.h)), ...(P.strokeW > 0 ? { strokeW: Math.max(1, (P.strokeW / pm) * Math.min(L.w, L.h)), strokeC: P.strokeC } : {}) }
    }
    if (L.type === 'shape' && role === 'rule' && r.rule) {
      const R = r.rule.layer
      return /^#[0-9a-f]{6}$/i.test(R.fill) ? { ...L, fill: R.fill } : L
    }
    return L
  })
}

/**
 * Temaets flatefarge (`panel`: malens store fargefelt) på layoutens mørke/tonede paneler, og lesbar tekst på dem.
 * Photos fargevalg har bare tre farger, så dette gjøres etterpå. Uten `panel` er siden uendret (tekstfargen, som før).
 * `keep` = tekstlag som ikke skal få ny farge (brukeren har endret fargen selv).
 */
export function paintPanels(d: PdDoc, surfaces: ReadonlySet<string>, t: Theme, keep?: (id: string) => boolean): PdDoc {
  const panel = t.panel
  if (!panel || !surfaces.size) return d
  const layers = d.layers.map((L) => (L.type === 'shape' && surfaces.has(L.id) ? { ...L, fill: panel, op: (L.op ?? 1) < 0.5 ? 0.12 : L.op } : L))
  const cand = [t.colors[0], t.colors[1], t.colors[2], '#ffffff', '#111111']
  layers.forEach((L, i) => {
    if (L.type !== 'text' || keep?.(L.id)) return
    // øverste malte flate (dekkende) under tekstens midtpunkt
    for (let j = i - 1; j >= 0; j--) {
      const P = layers[j] as PdLayer
      if (P.type === 'text' || P.type === 'glow' || P.type === 'fx' || P.hidden) continue
      if (Math.abs(L.x - P.x) > P.w / 2 || Math.abs(L.y - P.y) > P.h / 2) continue
      if (P.type === 'shape' && surfaces.has(P.id) && (P.op ?? 1) >= 0.5 && Math.abs(lumaOf(L.color) - lumaOf(panel)) < 70) {
        const best = cand.reduce((a, b) => (Math.abs(lumaOf(b) - lumaOf(panel)) > Math.abs(lumaOf(a) - lumaOf(panel)) ? b : a))
        layers[i] = { ...L, color: best }
      }
      break
    }
  })
  return { ...d, layers }
}
const lumaOf = (h: string): number => {
  if (!/^#[0-9a-f]{6}$/i.test(h)) return 0
  const n = parseInt(h.slice(1), 16)
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
}

export const buildPage = (t: Theme | null, layout: LayoutVariant, f: Pick<Format, 'w' | 'h'>, content?: { texts?: Record<string, string> }): PdDoc => buildPageFull(t, layout, f, content).doc

export const roleOf = (slotKey: string | undefined): Role | null => (slotKey ? (slotKey.split(':')[0] as Role) : null)
export const isTextRole = (r: Role | null): boolean => !!r && textRoles.has(r)

/** Hva layouten har plass til (vises som «innhold» i velgeren). */
export function capacity(l: LayoutVariant, f: Pick<Format, 'w' | 'h'>): { texts: number; images: number } {
  const land = isLandscape(f)
  const on = l.slots.filter((s) => (land && s.l !== undefined ? s.l : s.p))
  return { texts: on.filter((s) => s.role !== 'label' && textRoles.has(s.role)).length, images: on.filter((s) => s.role === 'image').length }
}

/** Fontene et tema bruker (lastes før bygging, så tekstene måles med riktig font). */
export function themeFonts(t: Theme): { font: string; weight: number }[] {
  return [
    { font: t.fonts.heading, weight: t.fonts.headW },
    { font: t.fonts.body, weight: t.fonts.bodyW },
    { font: t.fonts.body, weight: Math.max(600, t.fonts.bodyW) },
    { font: t.fonts.body, weight: 700 },
    { font: t.fonts.body, weight: 500 },
  ]
}

/**
 * Komposisjonens «fingeravtrykk»: flaten delt i 16 × 16 ruter, hver merket med det som ligger øverst (tekst, bilde eller
 * fylt flate). Brukes til å avvise layouter som er nesten like (se layouts.test.ts).
 */
export function structureOf(l: LayoutVariant, f: Pick<Format, 'w' | 'h'>, t: Theme | null = null): Uint8Array {
  const b = buildPageFull(t, l, f)
  const N = 16
  const g = new Uint8Array(N * N)
  for (const L of b.doc.layers) {
    const r = roleOf(b.info.slots[L.id])
    const v = L.type === 'text' ? (r === 'heading' || r === 'quote' ? 1 : 4) : L.type === 'image' ? 2 : L.type === 'shape' && r === 'panel' && (L.op ?? 1) >= 0.5 ? 3 : 0
    if (!v) continue
    const bb = textOrBox(L)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const cx = ((x + 0.5) / N) * f.w
      const cy = ((y + 0.5) / N) * f.h
      if (cx >= bb.x0 && cx <= bb.x1 && cy >= bb.y0 && cy <= bb.y1) g[y * N + x] = v
    }
  }
  return g
}

function textOrBox(L: PdLayer): { x0: number; y0: number; x1: number; y1: number } {
  if (L.type === 'text') {
    const tb = textBox(L)
    return { x0: L.x - tb.w / 2, y0: L.y - tb.h / 2, x1: L.x + tb.w / 2, y1: L.y + tb.h / 2 }
  }
  const o = L as PdLayer & { w: number; h: number }
  return { x0: L.x - o.w / 2, y0: L.y - o.h / 2, x1: L.x + o.w / 2, y1: L.y + o.h / 2 }
}

/** Andelen ruter som er ulike i to fingeravtrykk (0 = like, 1 = helt forskjellige). */
export function structureDiff(a: Uint8Array, b: Uint8Array): number {
  let d = 0
  let n = 0
  for (let i = 0; i < a.length; i++) {
    if (!a[i] && !b[i]) continue
    n++
    if (a[i] !== b[i]) d++
  }
  return n ? d / n : 0
}
