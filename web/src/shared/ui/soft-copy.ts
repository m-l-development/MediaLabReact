let tiny: HTMLCanvasElement | null = null

/**
 * Tegner en uskarp kopi av `src` i det bitte lille lerretet `to`. Uskarpheten legges i selve bildet (flere forskjøvne
 * lag), så nettleseren slipper å regne den ut på nytt for hvert bilde når bakgrunnen beveger seg.
 */
export function softCopy(to: HTMLCanvasElement, src: CanvasImageSource): void {
  const g = to.getContext('2d')
  tiny ??= document.createElement('canvas')
  const w = (tiny.width = 32)
  const h = (tiny.height = 18)
  const t = tiny.getContext('2d')
  if (!g || !t) return
  t.drawImage(src, 0, 0, w, h)
  const W = to.width
  const H = to.height
  g.imageSmoothingEnabled = true
  // gjennomsiktige bilder skal ikke vise rester av forrige bilde
  g.clearRect(0, 0, W, H)
  let n = 0
  for (let y = -2; y <= 2; y++)
    for (let x = -2; x <= 2; x++) {
      // like mye av hvert lag; bildet tegnes litt for stort, så kantene ikke blir mørke
      g.globalAlpha = 1 / ++n
      g.drawImage(tiny, x * 1.7 - 5, y * 1.7 - 5, W + 10, H + 10)
    }
  g.globalAlpha = 1
}
