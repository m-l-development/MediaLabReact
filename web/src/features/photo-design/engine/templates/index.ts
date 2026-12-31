import { isBundled } from '../bundled'
import type { PdDoc } from '../model'

/**
 * Fotomalene (F-001 …): ett ekte bilde av ting eller natur over hele flaten, med tittelen bak motivet der det er plass.
 * Laget av web/tools/maler/foto (ikke rediger foto.json for hånd). Alt er vanlige lag. Eksempelbildene følger med appen
 * (`t:…`, engine/bundled.ts); bytter brukeren bildet, klippes motivet ut på nytt, og fargene tilpasses (engine/readable.ts).
 * De 165 eldre malene ligger i src/test/gamle-maler: prosjekter laget med dem skal alltid kunne åpnes.
 */
export interface LibPhoto {
  /** Malens nummer (F-001 …). */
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

/** Ferdig tegnet miniatyr (liten fil), så galleriene slipper å hente bildene til alle malene. */
export const thumbUrl = (id: string): string => `${import.meta.env.BASE_URL}maler/mini/${id}.webp`

/** En fotomal (eksempelbildet følger med appen). */
export const isPhotoTpl = (d: Pick<PdDoc, 'layers'>): boolean => d.layers.some((L) => L.type === 'image' && isBundled(L.src))

/**
 * Photos egne, tegnede maler som fortsatt kan velges, under «Start fra» ved siden av «Tomt». De andre vises ikke lenger, men
 * lagrede prosjekter kan bruke dem.
 */
export const START_TPLS: readonly string[] = ['photo']

let lib: Promise<LibPhoto[]> | null = null
/** Malene lastes først når de trengs (egen fil). */
export function loadLibrary(): Promise<LibPhoto[]> {
  lib ??= import('./foto.json').then((m) => m.default as unknown as LibPhoto[])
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
