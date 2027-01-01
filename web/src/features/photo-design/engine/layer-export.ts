import { rotatedRect, shadowReach, unionRect, type LayerExportSpec } from '../../../shared/export/layer-export'
import { withFronts } from './front'
import { dims, type PdDoc, type PdLayer } from './model'
import { cover, docFonts, pdStyledReady, releaseLarge, render, type Media } from './render'

/**
 * Photo Studio (og Campaign Studio, som bruker samme editor): ett lag eller en gruppe som bilde, tegnet med Photo-motoren
 * (`render`) – samme tegning som lerretet og eksporten, bare uten bakgrunn, fyll, vignett og de andre lagene.
 */

/** Lagene som eksporteres når `id` er høyreklikket: hele gruppen, ellers markeringen som inneholder laget, ellers laget. */
export function photoExportIds(doc: Pick<PdDoc, 'layers'>, id: string, selected: readonly string[]): string[] {
  const L = doc.layers.find((q) => q.id === id)
  if (!L) return []
  if (L.grp) return doc.layers.filter((q) => q.grp === L.grp && !q.hidden).map((q) => q.id)
  if (selected.length > 1 && selected.includes(id)) return doc.layers.filter((q) => selected.includes(q.id) && !q.hidden).map((q) => q.id)
  return L.hidden ? [] : [id]
}

/** Hvor langt laget kan tegne utenfor boksen sin (skygger, strek, uskarphet, glyfer). Anslag; resten måles. */
function reach(L: PdLayer): number {
  let r = shadowReach(L.shadows) + Math.max(0, L.blur ?? 0) * 3
  if (L.type === 'text') {
    const sh = L.shadow > 0 ? (L.shadow / 100) * L.size * (0.6 * 1.6 + 0.08) : 0
    r += Math.max(sh, 0) + Math.max(0, L.strokeW || 0) + L.size * 0.5 + Math.abs(L.arc ?? 0) * 0.1
  } else if (L.type === 'shape') r += Math.max(0, L.strokeW || 0)
  return r
}

/** Kildebildets oppløsning i det synlige utsnittet (bildepunkter per dokumentpiksel), for bildelag. */
function nativeScale(L: PdLayer, M: Media): number {
  if (L.type !== 'image' || !L.src) return 0
  const E = M.media.get(L.src)
  if (!E?.w || !E.h || !L.w || !L.h) return 0
  const r = cover(E.w, E.h, Math.abs(L.w), Math.abs(L.h), L.cz, L.cx, L.cy)
  return r.sw / Math.abs(L.w)
}

/** Oppskriften for lagbildet, eller null når ingen av lagene finnes/er synlige. */
export function photoLayerSpec(doc: PdDoc, ids: readonly string[], M: Media): LayerExportSpec | null {
  const set = new Set(ids)
  // dyp kopi: tegningen kan aldri endre dokumentet i editoren
  const layers = structuredClone(withFronts(doc, set).filter((q) => !q.hidden))
  if (!layers.length) return null
  const rect = unionRect(layers.map((L) => {
    const d = dims(L)
    return rotatedRect(L.x, L.y, d.w, d.h, L.rot || 0)
  }))
  if (!rect) return null
  // minst dobbel dokumentoppløsning (skarpt ved liming), bildelag opptil kildebildets oppløsning (høyst 4×)
  const scale = Math.min(4, Math.max(2, ...layers.map((L) => nativeScale(L, M))))
  const sub: PdDoc = { ...doc, layers, back: null, fill: null, bg: null, bg2: null, ...(doc.vig ? { vig: { ...doc.vig, on: false } } : {}) }
  // før/etter-visningen skal ikke påvirke eksporten
  const media: Media = { media: M.media, masks: M.masks, before: null }
  return {
    rect,
    pad: Math.max(...layers.map(reach)),
    scale,
    draw: async (g, s, ox, oy) => {
      await docFonts(sub)
      await pdStyledReady(sub, s, media)
      render(g, sub, s, media, { full: true, noPh: true, transparent: true, ox, oy })
    },
    // mellomlagrene i full oppløsning trengs ikke lenger (som etter vanlig eksport)
    after: () => releaseLarge(M.media),
  }
}
