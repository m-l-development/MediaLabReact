import type { PdLayer } from './engine/model'

/**
 * Kopierte lag (Ctrl/⌘+C, X, V). Felles for alle Photo-editorer i fanen, så et lag kan kopieres mellom prosjekter, mellom
 * sidene i en kampanje og videre når editoren lukkes og åpnes igjen. Gjelder bare brukeren som kopierte.
 */
export interface LayerClip {
  owner: string
  stamp: string
  items: { L: PdLayer; mask: HTMLCanvasElement | null }[]
  /** Dokumentet det sist ble limt inn i, og hvor mange ganger (hver ny kopi forskyves litt). */
  into: string | null
  n: number
}

let clip: LayerClip | null = null

export const setLayerClip = (c: LayerClip | null): void => {
  clip = c
}
export const layerClip = (owner: string): LayerClip | null => (clip?.owner === owner ? clip : null)

/** Forskyvningen for neste innliming: ingen når laget ikke finnes fra før (annen side, eller klippet ut), ellers 30 px per kopi. */
export function nextOffset(c: LayerClip, docId: string, present: ReadonlySet<string>): number {
  if (c.into !== docId) {
    c.into = docId
    c.n = c.items.some(({ L }) => present.has(L.id)) ? 1 : 0
  } else c.n++
  return 30 * c.n
}

/** Havner det limte helt utenfor flaten (andre mål på siden), flyttes det samlet til midten. */
export function intoView(pts: readonly { x: number; y: number }[], w: number, h: number): { dx: number; dy: number } {
  if (!pts.length || pts.some((p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h)) return { dx: 0, dy: 0 }
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  return { dx: w / 2 - (Math.min(...xs) + Math.max(...xs)) / 2, dy: h / 2 - (Math.min(...ys) + Math.max(...ys)) / 2 }
}
