import type { PdDoc } from '../model'

/**
 * Ferdige maler fra «Designmalsamling for fotoverktøy – Alle maler 001–100» (docs/maler-og-fonter.md, fase 5).
 * Generert av web/tools/maler/convert-photos.mjs fra originalene (tools/maler/photo-originaler.html) – ikke rediger
 * photos.json for hånd. Alt er vanlige lag, og fargevalget virker på dem som på de andre malene.
 * Malbølge 1 (P1-01–20, de nye formatene): tools/maler/bolge1-maler.mjs → convert-photos.mjs --src=p1 --merge.
 * Malbølge 2 (P2-01–45, høytider, kirkeåret og menighetsliv): tools/maler/bolge2-maler.mjs → convert-photos.mjs --src=p2 --merge.
 */
export interface LibPhoto {
  /** Nummer i materialet (001–100), eller kode i en malbølge (P1-01 …). */
  id: string
  name: string
  cat: string
  format: string
  doc: PdDoc
}

/**
 * Kategoriene i materialets rekkefølge (innholdstyper, 20 maler hver i materialet), så anledningskategoriene fra malbølge 2:
 * høytidene og kirkeåret og de kirkelige handlingene. Menighetsaktivitetene står i innholdskategoriene. Innholdstypen til
 * malene i anledningskategoriene står i katalogens «Innhold» (designforslagene, shared/suggest).
 */
export const LIB_CATS = [
  'Arrangement og plakater', 'Program, ukeplan og kalender', 'Festival og konsert', 'Bibelvers, sitat og typografi', 'Hverdag, kafé, info og sosiale medier',
  'Advent og jul', 'Faste og påske', 'Kirkeårets merkedager', 'Kirkelige handlinger',
] as const

let lib: Promise<LibPhoto[]> | null = null
/** Malene lastes først når de trengs (egen fil). */
export function loadLibrary(): Promise<LibPhoto[]> {
  lib ??= import('./photos.json').then((m) => m.default as unknown as LibPhoto[])
  // et nettbrudd skal ikke huskes: neste åpning henter malene på nytt
  lib.catch(() => { lib = null })
  return lib
}

/**
 * Photos egne maler i samme kategorier som designsamlingen, så alle ferdige maler står samlet (shared/templates).
 * «Tomt» er ikke en ferdig mal; den står for seg som «Ny mal».
 */
export const TPL_CAT: Readonly<Record<string, string>> = {
  card2: 'Hverdag, kafé, info og sosiale medier', photo: 'Hverdag, kafé, info og sosiale medier', bold: 'Hverdag, kafé, info og sosiale medier',
  split: 'Hverdag, kafé, info og sosiale medier', news: 'Hverdag, kafé, info og sosiale medier', thanks: 'Hverdag, kafé, info og sosiale medier',
  facts: 'Hverdag, kafé, info og sosiale medier', staff: 'Hverdag, kafé, info og sosiale medier',
  quote: 'Bibelvers, sitat og typografi', verse: 'Bibelvers, sitat og typografi', minimal: 'Bibelvers, sitat og typografi',
  event: 'Arrangement og plakater', series: 'Arrangement og plakater', countdown: 'Arrangement og plakater',
  week: 'Program, ukeplan og kalender', day: 'Program, ukeplan og kalender', weekday: 'Program, ukeplan og kalender',
  poster: 'Festival og konsert',
}
