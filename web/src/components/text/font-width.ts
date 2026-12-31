/**
 * F1: fontbredden ved fontbytte. `fontPatch` ser bare tallet, så 125 % satt med «Fontbredde» ble tatt for bredden fra en
 * «Expanded»-oppføring og nullstilt. Laget husker derfor når brukeren selv satte bredden (`stretchSrc: 'user'`).
 */
export type StretchSrc = 'user' | null

export interface WidthLayer { font: string; stretch?: number | undefined; stretchSrc?: StretchSrc | undefined }

/** Lagets endring når fonten `p` er valgt i fontpopupen: brukerens egen bredde følger med til en annen font. */
export function resolveFontPatch(l: WidthLayer, p: { font: string; stretch?: number }): { font: string; stretch?: number; stretchSrc?: StretchSrc } {
  if (l.stretchSrc !== 'user' || !l.stretch) return p
  const plain = p.stretch == null || p.stretch === 100
  if (plain && p.font !== l.font) return { ...p, stretch: l.stretch }
  // samme font uten bredde, eller en oppføring med egen bredde: bredden er ikke lenger brukerens
  return p.stretch === l.stretch ? p : { ...p, stretchSrc: null }
}

/** Endringen «Fontbredde»-kontrollen gjør. */
export const widthPatch = (v: number): { stretch: number; stretchSrc: StretchSrc } => ({ stretch: v, stretchSrc: v === 100 ? null : 'user' })
