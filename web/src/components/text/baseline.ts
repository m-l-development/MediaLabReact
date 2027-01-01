/**
 * T2: et eldre tekstlag plasserer den første grunnlinjen selv (`bl` i Photo, versalhøyden i Thumbnail), mens fontpopupens
 * stil legger teksten i vanlige CSS-linjebokser. Når laget får en stil, flyttes det like mye som grunnlinjen ellers ville
 * hoppet, så teksten blir stående der brukeren så den.
 */

/** Første grunnlinje i CSS: `n` linjer med høyden `lh` i en boks med høyden `h`. */
export function cssBaseline(o: { ascent: number; descent: number; lh: number; lines: number; h: number; valign: 'top' | 'middle' | 'bottom' }): number {
  const block = o.lines * o.lh
  const top = o.valign === 'top' ? 0 : o.valign === 'bottom' ? o.h - block : (o.h - block) / 2
  return top + (o.lh - (o.ascent + o.descent)) / 2 + o.ascent
}

/** Forskyvningen i lagets eget rom, som flytting av laget (speiling og rotasjon tatt med). */
export function layerShift(dx: number, dy: number, rot: number, flipX = false, flipY = false): { x: number; y: number } {
  const a = ((rot || 0) * Math.PI) / 180
  const u = flipX ? -dx : dx
  const v = flipY ? -dy : dy
  return { x: u * Math.cos(a) - v * Math.sin(a), y: u * Math.sin(a) + v * Math.cos(a) }
}

/** Opp- og nedstrekket CSS regner linjeboksen med (hele piksler, som i nettleseren). Null uten lerret. */
export function fontBox(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, font: string): { ascent: number; descent: number } | null {
  g.font = font
  const m = g.measureText('H')
  const a = m.fontBoundingBoxAscent
  const d = m.fontBoundingBoxDescent
  return Number.isFinite(a) && Number.isFinite(d) ? { ascent: Math.round(a), descent: Math.round(d) } : null
}
