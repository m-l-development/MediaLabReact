import { mergeDoc } from '../../shared/lib/merge3'
import type { Template } from './engine/backup'

/**
 * Tre-veis sammenslåing av en Thumbnail-mal (S-P-03 / S-T-01): navn, kategori og opprinnelse som enkeltverdier, og
 * dokumentet lag for lag på `id` (bakgrunn og vignett som hele verdier). Rekkefølgen og skissen er ikke innhold (min
 * verdi brukes). Samme lag eller felt endret ulikt begge steder: konflikt.
 */
type Part = Pick<Template, 'name' | 'catId' | 'doc' | 'thumb'> & { from?: Template['from'] }

export function mergeThumb(base: Part, mine: Part, theirs: Part): { tpl: Part; conflicts: string[] } {
  const top = mergeDoc({ name: base.name, catId: base.catId, from: base.from ?? null, thumb: base.thumb }, { name: mine.name, catId: mine.catId, from: mine.from ?? null, thumb: mine.thumb }, { name: theirs.name, catId: theirs.catId, from: theirs.from ?? null, thumb: theirs.thumb }, ['thumb'])
  const doc = mergeDoc(base.doc, mine.doc, theirs.doc)
  return { tpl: { ...top.data, doc: doc.data, from: top.data.from ?? null }, conflicts: [...top.conflicts, ...doc.conflicts.map((k) => `doc.${k}`)] }
}
