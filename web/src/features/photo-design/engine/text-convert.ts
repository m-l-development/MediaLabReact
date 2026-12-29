/**
 * T3 (Del A): ville konverteringen av et eldre tekstlag til fontpopupens stil miste eller flytte noe? `textStyleOf`
 * tar bare med én effekt (første forløp med første/siste farge, slitt → SVG-effekten «Slitt», kontur eller første
 * skygge som glød), og den nye tegnemotoren kjenner ikke grunnlinjen `bl`, bakgrunnsboks, blokkjustering eller buen
 * eksakt. Da spør editoren før konverteringen (Avbryt = ingen endring).
 */
import type { TextLayer } from './model'

export function pdLossy(L: TextLayer): boolean {
  if (L.textStyle) return false
  if (L.bl != null) return true // plasseringen endres ved konvertering (T2 ikke gjort)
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
