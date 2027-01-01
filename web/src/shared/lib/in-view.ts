/** Ligger punktet (skjermkoordinater) i den delen av feltet som vises? Uten felt regnes det som synlig. */
export function inView(box: Element | null, x: number, y: number): boolean {
  if (!box) return true
  const r = box.getBoundingClientRect()
  return x >= Math.max(0, r.left) && x <= Math.min(innerWidth, r.right) && y >= Math.max(0, r.top) && y <= Math.min(innerHeight, r.bottom)
}
