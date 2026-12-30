import type { Doc } from '../model'

/**
 * Ferdige maler fra designsamlingen «Thumbnail-maler for videoer» (del 1–3, 151 maler; docs/maler-og-fonter.md, fase 3)
 * de 20 julemalene (kategori «Jul», tools/maler/jul-maler.mjs → convert-thumbs.mjs --src=jul --merge) og malbølge 1
 * (B1-01–10, tools/maler/bolge1-maler.mjs → convert-thumbs.mjs --src=b1 --merge) og malbølge 2 (B2-01–30, høytider,
 * kirkeåret og menighetsliv: tools/maler/bolge2-maler.mjs → convert-thumbs.mjs --src=b2 --merge).
 * Generert av web/tools/maler/convert-thumbs.mjs fra originalene (tools/maler/thumbnail-originaler.html) – ikke rediger
 * thumbs.json for hånd. Alt er vanlige lag (tekst, bilde, form), så malene kan endres som andre maler.
 */
export interface LibTemplate {
  id: string
  code: string
  part: number
  /** Kategori i materialet: Generell video, Bibelvideo, Direktesending, Promo, Trailer, Teaser. */
  cat: string
  name: string
  desc: string
  doc: Doc
}

/**
 * Kategoriene i materialets rekkefølge, så julemalene og kategoriene malbølge 1 (B1) bruker i tillegg (fra READY_CATS), og
 * anledningskategoriene fra malbølge 2 (høytidene og de kirkelige handlingene; advent, nyttår og helligtrekongersdag står i «Jul»).
 */
export const LIB_CATS = ['Generell video', 'Bibelvideo', 'Direktesending', 'Promo', 'Trailer', 'Teaser', 'Jul', 'Tale og gudstjeneste', 'Arrangement', 'Musikk', 'Faste og påske', 'Kirkeårets merkedager', 'Kirkelige handlinger'] as const

/** Alle kategoriene i det samlede malbiblioteket (designsamlingen + de ferdige oppsettene), uten duplikater. */
export const READY_CATS = ['Jul', 'Faste og påske', 'Kirkeårets merkedager', 'Kirkelige handlinger', 'Generell video', 'Tale og gudstjeneste', 'Bibelvideo', 'Direktesending', 'Intervju og panel', 'Podkast', 'Arrangement', 'Promo', 'Musikk', 'Korte videoer', 'Trailer', 'Teaser'] as const

let lib: Promise<LibTemplate[]> | null = null
/** Malene lastes først når de trengs (egen fil, ca. 100 kB komprimert). */
export function loadLibrary(): Promise<LibTemplate[]> {
  lib ??= import('./thumbs.json').then((m) => m.default as unknown as LibTemplate[])
  // et nettbrudd skal ikke huskes: neste åpning henter malene på nytt
  lib.catch(() => { lib = null })
  return lib
}
