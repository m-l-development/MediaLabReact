import { useEffect, useRef } from 'react'
import { softCopy } from './soft-copy'
import styles from './WorkspaceBackdrop.module.css'

const EVERY = 300
/** Bildet får litt tid til å laste før kopien tas. */
const SHORTEST = 900
/** Så lenge ventes det på et bilde som ikke lenger endrer seg (et animert lerret faller aldri til ro). */
const LONGEST = 2400

/**
 * Bakgrunnen bak panelene i en arbeidsflate (PC): en uskarp kopi av bildet det arbeides med, som står HELT stille. Kopien tas
 * én gang, når bildet er ferdig lastet, og følger verken avspilling, endringer eller musen. Den tas på nytt bare når `of`
 * (prosjektet) byttes. Kilden er lerretet i samme beholder; det røres aldri, og et tomt eller låst lerret gir bare jevn bakgrunn.
 */
export function WorkspaceBackdrop({ of = '' }: { of?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const b = ref.current
    if (!b) return
    b.removeAttribute('data-ready')
    let before: Uint8ClampedArray | null = null
    let since = 0
    const id = window.setInterval(() => {
      const c = b.parentElement?.querySelector<HTMLCanvasElement>('[data-ml-artboard]')
      if (!b.offsetParent || document.hidden || !c || c.width < 16) return
      try {
        softCopy(b, c)
        const now = b.getContext('2d')?.getImageData(0, 0, b.width, b.height).data
        // ingenting tegnet ennå
        if (!now?.some((v, i) => i % 4 === 3 && v > 8)) return
        since += EVERY
        const calm = before?.every((v, i) => Math.abs(v - (now[i] ?? 0)) <= 3)
        before = now
        if (since < (calm ? SHORTEST : LONGEST)) return
        b.setAttribute('data-ready', '')
      } catch {
        // et lerret som ikke kan leses, gir jevn bakgrunn
      }
      window.clearInterval(id)
    }, EVERY)
    return () => window.clearInterval(id)
  }, [of])
  return <canvas ref={ref} className={styles.backdrop} width={64} height={36} aria-hidden="true" data-ml-still="" />
}
