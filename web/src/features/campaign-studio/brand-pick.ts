import type { BrandProfile } from '../../domain/brand'
import { brandTrio } from '../../domain/brand'
import { applyScheme, brandScheme } from '../photo-design/engine/palette'
import { applyFonts, brandFonts } from '../photo-design/engine/suggest'
import type { TplPick } from './compose'
import { themeFromTemplate } from './derive-theme'
import { BRAND_MARK } from './themes'

export const isBranded = (p: TplPick | null | undefined): boolean => !!p?.theme.id.includes(BRAND_MARK)

/** Samme mal med menighetens farger og fonter er en egen identitet, og en ny når profilen er endret: sidene som er laget, beholder sine. */
function brandId(id: string, b: BrandProfile): string {
  let h = 5381
  for (const ch of JSON.stringify([b.colors, b.fonts])) h = (Math.imul(h, 33) ^ ch.charCodeAt(0)) >>> 0
  return id + BRAND_MARK + (h % 36 ** 4).toString(36).padStart(4, '0')
}

/**
 * F-12: menighetens merkevareprofil på kampanjenivå. Malens identitet får profilens farger og fonter (samme skånsomme
 * fargebytte som i Photo: malens bakgrunn og nøytrale farger beholdes), og hele kampanjen bygges av den.
 */
export function brandPick(p: TplPick, b: BrandProfile): TplPick {
  if (isBranded(p)) return p
  const fonts = brandFonts(b.fonts)
  if (p.doc) {
    const colored = applyScheme(structuredClone(p.doc), brandScheme(b.colors))
    const doc = fonts ? applyFonts(colored, fonts) : colored
    const t = themeFromTemplate(doc, p.ref)
    return { ...p, doc, theme: { ...t, id: brandId(t.id, b) } }
  }
  // enkle grunnoppsett har ingen mal å fargelegge: profilens tre farger brukes direkte
  const { panel: _panel, bg2: _bg2, fill: _fill, ...rest } = p.theme
  const colors = brandTrio(b)
  return {
    ...p,
    theme: {
      ...rest, id: brandId(p.theme.id, b), colors, tone: dark(colors[0]) ? 'mørk' : 'lys',
      fonts: { ...rest.fonts, ...(fonts ? { heading: fonts.heading.font, body: fonts.body.font } : {}) },
    },
  }
}

function dark(h: string): boolean {
  const n = parseInt(h.slice(1), 16)
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 110
}
