import { uid, type ImageLayer, type PdDoc, type PdLayer } from './model'

/**
 * «Tekst bak motivet»: et ekstra bildelag over teksten med bare motivet (utklippet) fra bildet under. Utklippet er et vanlig
 * bilde (`src`), så det vises likt i editoren, i Campaign, i miniatyrer og i eksporten. `cutOf` er bildelaget det hører til,
 * og `cutSrc` er bildet det ble klippet fra.
 */
export const isFront = (L: PdLayer): L is ImageLayer & { cutOf: string } => L.type === 'image' && !!L.cutOf

export const frontOf = (d: Pick<PdDoc, 'layers'>, id: string): (ImageLayer & { cutOf: string }) | undefined => d.layers.filter(isFront).find((L) => L.cutOf === id)

/** Det utklippet alltid har felles med bildet under. */
const SAME = ['x', 'y', 'w', 'h', 'rot', 'flipX', 'flipY', 'cz', 'cx', 'cy', 'adj', 'look', 'dev', 'cshape', 'radii', 'tint'] as const

/**
 * Holder utklippene på plass over bildene sine: samme utsnitt, størrelse og farger. Er bildet under byttet, tømmes utklippet
 * (`src: null`, tegnes ikke) til et nytt er klart; er bildet slettet eller skjult, følger utklippet med. Uten utklipp, eller
 * når alt stemmer, returneres dokumentet uendret.
 */
export function syncFront(d: PdDoc): PdDoc {
  if (!d.layers.some(isFront)) return d
  const byId = new Map(d.layers.map((L) => [L.id, L]))
  let hit = false
  const layers: PdLayer[] = []
  for (const L of d.layers) {
    if (!isFront(L)) {
      layers.push(L)
      continue
    }
    const B = byId.get(L.cutOf)
    if (!B || B.type !== 'image') {
      hit = true
      continue
    }
    const p: Record<string, unknown> = {}
    const a = L as unknown as Record<string, unknown>
    const b = B as unknown as Record<string, unknown>
    for (const k of SAME) if (a[k] !== b[k] && (typeof a[k] !== 'object' || typeof b[k] !== 'object' || JSON.stringify(a[k]) !== JSON.stringify(b[k]))) p[k] = b[k]
    if (L.hidden !== B.hidden) p.hidden = B.hidden
    if (L.src && L.cutSrc !== B.src) p.src = null
    if (Object.keys(p).length) {
      hit = true
      layers.push({ ...L, ...p } as PdLayer)
    } else layers.push(L)
  }
  return hit ? { ...d, layers } : d
}

/** Nye ID-er på lagene, med koblingen mellom bilde og utklipp i behold. */
export function reid<T extends PdLayer>(layers: readonly T[]): T[] {
  const m = new Map(layers.map((L) => [L.id, uid(L.type[0])]))
  return layers.map((L) => ({ ...L, id: m.get(L.id) as string, ...(L.type === 'image' && L.cutOf ? { cutOf: m.get(L.cutOf) ?? L.cutOf } : {}) }))
}

/** Rydder masken før motivet legges foran teksten: det AI-en er usikker på, ville blitt et gjennomsiktig slør over bokstavene. */
export function solidAlpha(v: number): number {
  const t = Math.max(0, Math.min(1, (v / 255 - 0.4) / 0.35))
  return Math.round(255 * t * t * (3 - 2 * t))
}
export function solid(m: HTMLCanvasElement): HTMLCanvasElement {
  const g = m.getContext('2d', { willReadFrequently: true })
  if (!g) return m
  const id = g.getImageData(0, 0, m.width, m.height)
  for (let i = 3; i < id.data.length; i += 4) id.data[i] = solidAlpha(id.data[i] as number)
  g.putImageData(id, 0, 0)
  return m
}
