import { layerFileName, runLayerAction, type LayerAction, type LayerMsg } from '../../shared/export/layer-export'
import type { ThumbController } from './controller'
import { thumbExportIds } from './engine/layer-export'
import type { Phrase } from './texts'

/**
 * Lagmenyens «Kopier som bilde», «Last ned som PNG» og «Last ned som WebP» (Thumbnail Studio).
 * Dokumentet og angrehistorikken røres ikke: bildet tegnes fra en kopi av lagene.
 */
const MSG: Record<Exclude<LayerMsg, 'copied'>, Phrase> = {
  downloaded: 'Lastet ned {name} ({w} × {h} px).',
  webpFallback: 'Nettleseren kan ikke lage WebP. {name} ble lagret som PNG.',
  unsupported: 'Denne nettleseren kan ikke kopiere bilder til utklippstavlen (f.eks. eldre Firefox, eller siden er ikke https). Bruk «Last ned som PNG».',
  denied: 'Nettleseren tillot ikke kopiering til utklippstavlen. Gi siden tilgang, eller bruk «Last ned som PNG».',
  empty: 'Laget har ingen synlige piksler å eksportere.',
  failed: 'Laget kunne ikke gjøres om til bilde. Det kan være for stort for denne enheten.',
}

/** Lagene valget gjelder (markering eller laget med koblede lag); tom = ingenting å eksportere. */
export function layerExportIds(c: ThumbController, id: string | null | undefined): string[] {
  const d = c.s.doc
  return d && id ? thumbExportIds(d, id, c.s.multi) : []
}

export function layerAction(c: ThumbController, kind: LayerAction, id: string): Promise<LayerMsg> {
  const ids = layerExportIds(c, id)
  const l = c.s.doc?.layers.find((q) => q.id === id)
  const group = ids.length > 1
  const spec = c.layerSpec(ids)
  return runLayerAction(kind, spec, (ext) => layerFileName(c.docName(), group ? 'gruppe' : l?.name || l?.type || 'lag', ext), (m, v) => {
    if (m === 'copied') c.flash(group ? 'Gruppen er kopiert som bilde (PNG, {w} × {h} px). Lim inn med Ctrl+V.' : 'Laget er kopiert som bilde (PNG, {w} × {h} px). Lim inn med Ctrl+V.', v)
    else c.flash(MSG[m], v)
  })
}
