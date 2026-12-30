import { useEffect, useRef, type RefObject } from 'react'
import styles from './WorkspaceBackdrop.module.css'

/**
 * Bakgrunnen bak panelene i en arbeidsflate (PC): en uskarp kopi av bildet det arbeides med, i langsom bevegelse. Kopien er
 * bitte liten og tas høyst to ganger i sekundet. Kilden røres aldri, og et tomt eller låst lerret gir bare jevn bakgrunn.
 */
export function WorkspaceBackdrop({ source }: { source: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const copy = () => {
      const b = ref.current
      const c = source.current?.querySelector<HTMLCanvasElement>('[data-ml-artboard]')
      if (!b?.offsetParent || document.hidden || !c || c.width < 16) return
      try {
        b.getContext('2d')?.drawImage(c, 0, 0, b.width, b.height)
      } catch {
        // et lerret som ikke kan leses, gir jevn bakgrunn
      }
    }
    const first = window.setTimeout(copy, 150)
    const id = window.setInterval(copy, 500)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(id)
    }
  }, [source])
  return <canvas ref={ref} className={styles.backdrop} width={64} height={36} aria-hidden="true" />
}
