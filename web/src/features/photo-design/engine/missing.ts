import { imageRefOf } from '../../../components/fontpicker/images'
import { fontLoads } from '../../../components/text/legacy-style'
import type { FontUse, Missing } from '../../../shared/export/missing'
import { bounds } from './layout'
import { BLEED, type PdDoc, type PdLayer, type TextLayer } from './model'

/** Lagene som kommer med i filen: siden som vises (bilde), eller begge sidene (PDF til trykk). */
const layersOf = (d: PdDoc, both: boolean): PdLayer[] => (both ? [...d.layers, ...(d.back?.layers ?? [])] : d.layers)

/** `both` = PDF: den tegner også utfallet utenfor kanten når det er slått på. */
const shown = (d: PdDoc, L: PdLayer, both: boolean): boolean => {
  if (L.hidden || !(L.op > 0)) return false
  if (L.type === 'text' && !String(L.text || '').trim()) return false
  const m = both && d.bleed ? BLEED : 0
  const b = bounds([L])
  return b.x1 > -m && b.y1 > -m && b.x0 < d.w + m && b.y0 < d.h + m
}

/** Bildene laget viser (bildelag, bilde i bokstavene). */
const srcsOf = (L: PdLayer): string[] =>
  (L.type === 'image' ? [L.src] : L.type === 'text' ? [L.textStyle ? null : L.fillSrc, imageRefOf(L.textStyle)] : []).filter((x): x is string => !!x)

export const pdSrcs = (d: PdDoc, both: boolean): string[] => [...new Set(layersOf(d, both).filter((L) => shown(d, L, both)).flatMap(srcsOf))]

/** Alle bildene dokumentet viser, på begge sider, med navnet på laget (ST-03). */
export const pdUses = (d: PdDoc, word: string): { ref: string; where: string }[] =>
  layersOf(d, true).flatMap((L) => srcsOf(L).map((ref) => ({ ref, where: L.name || word })))

/** Tomme bildeplasser og bilder som mangler (F-10). `has` = om bildet kan tegnes. */
export function pdMissing(d: PdDoc, both: boolean, has: (src: string) => boolean, word: string): Missing {
  const empty: string[] = []
  const lost: string[] = []
  for (const L of layersOf(d, both)) {
    if (!shown(d, L, both)) continue
    const name = L.name || word
    if (L.type === 'image' && L.cutOf && !L.src) continue
    if (L.type === 'image' && !L.src) empty.push(name)
    else if (srcsOf(L).some((x) => !has(x))) lost.push(name)
  }
  return { empty, lost }
}

export const pdFonts = (d: PdDoc, both: boolean): FontUse[] =>
  layersOf(d, both).filter((L): L is TextLayer => L.type === 'text' && shown(d, L, both)).flatMap((L) => fontLoads(L))
