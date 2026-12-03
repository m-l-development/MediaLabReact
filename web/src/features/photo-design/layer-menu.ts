import { layerFileName, runLayerAction, type LayerAction, type LayerMsg } from '../../shared/export/layer-export'
import type { PhotoController } from './controller'
import { photoExportIds, photoLayerSpec } from './engine/layer-export'
import type { Phrase } from './texts'

/**
 * Lagmenyens «Kopier som bilde», «Last ned som PNG» og «Last ned som WebP» (Photo Studio og Campaign Studio).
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

/** Lagene valget gjelder (gruppe/markering/laget); tom = ingenting å eksportere (f.eks. skjult lag). */
export function layerExportIds(c: PhotoController, id: string): string[] {
  const d = c.s.doc
  return d && !d.batch ? photoExportIds(d, id, c.selIds()) : []
}

export function layerAction(c: PhotoController, kind: LayerAction, id: string): Promise<LayerMsg> {
  const d = c.s.doc
  const ids = layerExportIds(c, id)
  const L = d?.layers.find((q) => q.id === id)
  const group = ids.length > 1
  const spec = d && ids.length ? photoLayerSpec(d, ids, c.M) : null
  const name = group && L?.grp ? 'gruppe' : group ? 'lag' : L?.name || 'lag'
  return runLayerAction(kind, spec, (ext) => layerFileName(d?.name, name, ext), (m, v) => {
    if (m === 'copied') c.flash(group ? 'Gruppen er kopiert som bilde (PNG, {w} × {h} px). Lim inn med Ctrl+V.' : 'Laget er kopiert som bilde (PNG, {w} × {h} px). Lim inn med Ctrl+V.', v)
    else c.flash(MSG[m], v)
  })
}
