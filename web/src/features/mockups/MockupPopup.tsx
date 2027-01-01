import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { ToolLifecycle } from '../../app/tools'
import { POPUP_ATTR } from '../../shared/lib/popup'
import { useT } from '../../shared/i18n/i18n'
import styles from './MockupPopup.module.css'
import Mockups from './Mockups'

export interface MockupPopupProps {
  /** Designet fra editoren, som bilde. */
  blob: Blob
  name: string
  /** Setter bildet av mockupen inn i designet. Mangler = bare nedlasting, kopiering og Dine medier. */
  onInsert?: ((img: Blob, name: string) => void) | undefined
  onClose: () => void
}

const NO_QUERY: Readonly<Record<string, string>> = {}

/**
 * «Vis i mockup» (F-11): hele Mockups i en popup over editoren, med designet på plass. Editoren under er `inert` og
 * reagerer ikke på taster mens popupen er åpen (shared/lib/popup). Lukk endrer ingenting.
 */
export default function MockupPopup({ blob, name, onInsert, onClose }: MockupPopupProps) {
  const t = useT()
  const root = useRef<HTMLDivElement>(null)
  const life = useRef<ToolLifecycle | null>(null)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    const app = document.getElementById('root')
    const prev = document.activeElement as HTMLElement | null
    app?.setAttribute('inert', '')
    root.current?.focus({ preventScroll: true })
    const body = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      app?.removeAttribute('inert')
      document.body.style.overflow = body
      // bildene slippes først når popupen faktisk er lukket (React kan kjøre oppryddingen og
      // oppsettet på nytt rett etter hverandre, f.eks. i utviklingsmodus)
      mounted.current = false
      setTimeout(() => { if (!mounted.current) life.current?.dispose?.() }, 0)
      if (prev && typeof prev.focus === 'function') prev.focus({ preventScroll: true })
    }
  }, [])

  return createPortal(
    <div
      ref={root}
      className={styles.popup}
      role="dialog"
      aria-modal="true"
      aria-label={t('mockups.embed.title')}
      tabIndex={-1}
      {...{ [POPUP_ATTR]: '' }}
      onPointerDownCapture={() => {
        // tastetrykk skal gå til popupen (ikke til siden bak), også etter trykk på lerretet
        const r = root.current
        if (r && !r.contains(document.activeElement)) r.focus({ preventScroll: true })
      }}
    >
      <Mockups query={NO_QUERY} registerLifecycle={(l) => { life.current = l }} embed={{ blob, name, onInsert, onClose }} />
    </div>,
    document.body,
  )
}
