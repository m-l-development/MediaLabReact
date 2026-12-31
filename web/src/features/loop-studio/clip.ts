import type { FQr, FText, Pip, Slide } from './engine/types'

/**
 * Det som sist ble kopiert i Loop Studio: en slide, eller et element på en slide. Ligger i minnet, så det kan limes inn i en
 * annen loop uten å lukke fanen. Bilder og video er referanser til Dine medier. Gjelder bare brukeren som kopierte.
 */
export type LoopItem = { kind: 'slide'; slide: Slide } | { kind: 'pip'; el: Pip } | { kind: 'ftext'; el: FText } | { kind: 'fqr'; el: FQr }
export type LoopClip = LoopItem & { owner: string; stamp: string }

let clip: LoopClip | null = null

export const setLoopClip = (c: LoopClip | null): void => {
  clip = c
}
export const loopClip = (owner: string): LoopClip | null => (clip?.owner === owner ? clip : null)

/** Et innlimt element legges litt ned til høyre når det samme stedet er opptatt (ellers skjuler kopien originalen). */
export function freeSpot<T extends { x?: number; y?: number }>(el: T, taken: readonly { x?: number; y?: number }[]): T {
  let x = el.x ?? 0.5
  let y = el.y ?? 0.5
  const busy = () => taken.some((t) => Math.abs((t.x ?? 0.5) - x) < 0.005 && Math.abs((t.y ?? 0.5) - y) < 0.005)
  if (!busy()) return structuredClone(el)
  while (busy() && x < 0.95 && y < 0.95) {
    x += 0.03
    y += 0.03
  }
  return { ...structuredClone(el), x, y }
}
