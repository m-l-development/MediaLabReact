import { mergeDoc, merge3 } from '../../shared/lib/merge3'
import type { PdStored } from './repo'

/**
 * Tre-veis sammenslåing av et Photo-prosjekt (S-P-03, samme regler som kampanjene og church_settings):
 * - Lagene slås sammen lag for lag på `id`: et lag lagt til, endret eller slettet bare på én side tas med.
 * - Andre felt i dokumentet (bakgrunn, format, baksiden …) er enkeltverdier: endret bare på én side tas med.
 * - Maskene slås sammen på nøkkel (en endret maske får ny nøkkel, så begge sider beholder sine).
 * - Samme lag eller felt endret ulikt begge steder: konflikt (`conflicts`). Da brukes ikke resultatet; brukeren velger.
 * `updated` og hvilken side som vises, er ikke innhold. Skissen lages på nytt ved neste lagring.
 */
export function mergePd(base: PdStored, mine: PdStored, theirs: PdStored): { stored: PdStored; conflicts: string[] } {
  const d = mergeDoc(base.doc, mine.doc, theirs.doc, ['updated', 'side'])
  const m = merge3(base.masks, mine.masks, theirs.masks)
  const conflicts = [...d.conflicts, ...m.conflicts.map((k) => `mask:${k}`)]
  const doc = { ...d.data, updated: Math.max(mine.doc.updated ?? 0, theirs.doc.updated ?? 0) || mine.doc.updated }
  return { stored: { doc, masks: m.data as Record<string, string>, thumb: mine.thumb, tpl: mine.tpl ?? null }, conflicts }
}
