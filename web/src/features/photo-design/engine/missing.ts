import { imageRefOf } from '../../../components/fontpicker/images'
import { fontLoads } from '../../../components/text/legacy-style'
import type { FontUse, Missing } from '../../../shared/export/missing'
import { bounds } from './layout'
import type { PdDoc, PdLayer, TextLayer } from './model'

/** Lagene som kommer med i filen: siden som vises (bilde), eller begge sidene (PDF til trykk). */
const layersOf = (d: PdDoc, both: boolean): PdLayer[] => (both ? [...d.layers, ...(d.back?.layers ?? [])] : d.layers)

const shown = (d: PdDoc, L: PdLayer): boolean => {
  if (L.hidden || !(L.op > 0)) return false
  if (L.type === 'text') return !!String(L.text || '').trim()
  const b = bounds([L])
  return b.x1 > 0 && b.y1 > 0 && b.x0 < d.w && b.y0 < d.h
}

/** Bildene laget viser (bildelag, bilde i bokstavene). */
const srcsOf = (L: PdLayer): string[] =>
  (L.type === 'image' ? [L.src] : L.type === 'text' ? [L.textStyle ? null : L.fillSrc, imageRefOf(L.textStyle)] : []).filter((x): x is string => !!x)

export const pdSrcs = (d: PdDoc, both: boolean): string[] => [...new Set(layersOf(d, both).filter((L) => shown(d, L)).flatMap(srcsOf))]

/** Tomme bildeplasser og bilder som mangler (F-10). `has` = om bildet kan tegnes. */
export function pdMissing(d: PdDoc, both: boolean, has: (src: string) => boolean, word: string): Missing {
  const empty: string[] = []
  const lost: string[] = []
  for (const L of layersOf(d, both)) {
    if (!shown(d, L)) continue
    const name = L.name || word
    if (L.type === 'image' && !L.src) empty.push(name)
    else if (srcsOf(L).some((x) => !has(x))) lost.push(name)
  }
  return { empty, lost }
}

export const pdFonts = (d: PdDoc, both: boolean): FontUse[] =>
  layersOf(d, both).filter((L): L is TextLayer => L.type === 'text' && shown(d, L)).flatMap((L) => fontLoads(L))
