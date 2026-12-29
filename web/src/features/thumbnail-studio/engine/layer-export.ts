import { rotatedRect, shadowReach, unionRect, type LayerExportSpec } from '../../../shared/export/layer-export'
import type { ImageCache } from './images'
import { clone, type Doc, type Layer } from './model'
import { ensureFonts, type Renderer } from './render'

/**
 * Thumbnail Studio: ett lag (med lagene som er koblet til det) eller en markering som bilde, tegnet med Thumbnail-motoren
 * (`Renderer.render`) – samme tegning som lerretet og eksporten, bare uten bakgrunn, vignett og de andre lagene.
 */

/**
 * Lagene som eksporteres for laget `id`: markeringen når flere er valgt og laget er med, ellers laget og lagene som er
 * koblet til det (de står innrykket under det i lagpanelet og flytter seg sammen med det).
 */
export function thumbExportIds(doc: Pick<Doc, 'layers'>, id: string, multi: readonly string[]): string[] {
  const l = doc.layers.find((q) => q.id === id)
  if (!l) return []
  const ids = multi.length > 1 && multi.includes(id) ? new Set(multi) : new Set([id, ...doc.layers.filter((q) => q.link === id).map((q) => q.id)])
  return doc.layers.filter((q) => ids.has(q.id) && !q.hidden && q.w >= 1 && q.h >= 1).map((q) => q.id)
}

function reach(l: Layer): number {
  let r = shadowReach(l.shadows) + Math.max(0, l.blur ?? 0) * 3
  if (l.shadow > 0) r += Math.hypot(0, 24 * l.shadow) + 90 * l.shadow * 1.6
  if (l.type === 'text') r += Math.max(0, l.stroke ?? 0) * 2 + l.size * 0.5
  else if (l.type === 'image') r += Math.max(0, l.border ?? 0)
  else if (l.type === 'shape') r += Math.max(0, l.stroke ?? 0)
  return r
}

/** Kildebildets oppløsning i laget (bildepunkter per dokumentpiksel), for bildelag. */
function nativeScale(l: Layer, images: ImageCache): number {
  if (l.type !== 'image') return 0
  const e = images.get(l.src)
  const nw = e?.img.naturalWidth ?? 0
  const nh = e?.img.naturalHeight ?? 0
  if (!nw || !nh || l.w < 1 || l.h < 1) return 0
  // cover: bildet fyller boksen (zoom forstørrer utsnittet); contain: hele bildet i boksen
  const k = l.fit === 'contain' ? Math.min(l.w / nw, l.h / nh) : Math.max(l.w / nw, l.h / nh) * (l.zoom || 1)
  return k > 0 ? 1 / k : 0
}

export function thumbLayerSpec(doc: Doc, ids: readonly string[], renderer: Renderer, images: ImageCache): LayerExportSpec | null {
  const set = new Set(ids)
  // dyp kopi: tegningen kan aldri endre dokumentet i editoren
  const layers = clone(doc.layers.filter((q) => set.has(q.id) && !q.hidden))
  if (!layers.length) return null
  const rect = unionRect(layers.map((l) => rotatedRect(l.x + l.w / 2, l.y + l.h / 2, l.w, l.h, l.rot || 0)))
  if (!rect) return null
  // minst 2× (samme som 4K-eksporten), bildelag opptil kildebildets oppløsning (høyst 4×)
  const scale = Math.min(4, Math.max(2, ...layers.map((l) => nativeScale(l, images))))
  const base: Doc = { ...doc, layers, vig: { ...doc.vig, on: false } }
  return {
    rect,
    pad: Math.max(...layers.map(reach)),
    scale,
    draw: async (g, s, ox, oy) => {
      await ensureFonts(base)
      await images.loadAll(base)
      await renderer.styledReady(base, s)
      // motoren tegner fra (0, 0): lagene flyttes i kopien så utsnittet starter der (dokumentet er urørt)
      const dx = ox / s
      const dy = oy / s
      const moved: Doc = { ...base, layers: base.layers.map((l) => ({ ...l, x: l.x - dx, y: l.y - dy })) }
      renderer.render(g, moved, { s, edit: false, transparent: true })
    },
  }
}
