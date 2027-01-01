/**
 * T3 (Del A): ville konverteringen av et eldre tekstlag til fontpopupens stil miste eller flytte noe? `textStyleOf`
 * tar bare med én effekt (første forløp med første/siste farge, slitt → SVG-effekten «Slitt», kontur eller første
 * skygge som glød), og den nye tegnemotoren kjenner ikke bakgrunnsboks, blokkjustering eller buen
 * eksakt. Da spør editoren før konverteringen (Avbryt = ingen endring).
 */
import { cssBaseline, fontBox, layerShift } from '../../../components/text/baseline'
import type { TextStyle } from '../../../components/fontpicker/TextStyle.jsx'
import { pdFont, textBox, type TextLayer } from './model'

export function pdLossy(L: TextLayer): boolean {
  if (L.textStyle) return false
  if ((L.grunge ?? 0) > 0) return true
  if (L.shadows?.length) return true
  if (L.hl) return true
  if (L.justify) return true
  if (L.arc) return true
  const paints = L.paint ?? []
  if (paints.length > 1) return true
  const p = paints[0]
  if (p && (p.k !== 'lin' || (p.st?.length ?? 0) > 2 || p.rep || p.tile || L.fillSrc)) return true
  if ((L.strokeW ?? 0) > 0 && (paints.length || L.fillSrc)) return true
  return false
}

let mc: CanvasRenderingContext2D | null = null

/**
 * T2: flyttingen et eldre tekstlag trenger når det får fontpopupens stil `next`, så teksten blir stående: grunnlinjen
 * (malens `bl`) og kanten teksten er justert mot (boksen til tekst med stil har litt luft, og laget er midtstilt i den).
 */
export function convertShift(L: TextLayer, next: TextStyle): { x: number; y: number } {
  if (L.textStyle || typeof document === 'undefined') return { x: 0, y: 0 }
  mc ??= document.createElement('canvas').getContext('2d')
  const box = mc && fontBox(mc, pdFont(L))
  if (!box) return { x: 0, y: 0 }
  const tsy = L.tsy || 1
  const b = textBox(L)
  const wide = (textBox({ ...L, textStyle: next }).w - b.w) / 2
  const dy = L.bl == null ? 0 : L.bl - cssBaseline({ ...box, lh: L.size * (L.lh || 1.1), lines: b.lines.length, h: b.h / tsy, valign: 'middle' })
  return layerShift(L.align === 'left' ? wide : L.align === 'right' ? -wide : 0, dy * tsy, L.rot)
}
