import { useEffect, useRef, useState, type PointerEvent } from 'react'

/** Pekeren må hvile litt på knappen, så menyen ikke spretter opp når den bare passerer. */
const OPEN_MS = 120
/** Tid pekeren kan være utenfor menyen (f.eks. mellom knappen og listen) før den lukkes. */
const CLOSE_MS = 300

/**
 * Meny som åpnes når musepekeren kommer over knappen, så ett trykk på et valg er nok. Med berøring og tastatur åpnes og
 * lukkes den med trykk på knappen. Escape, trykk utenfor og fokus ut av menyen lukker den.
 */
export function useHoverMenu() {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const timer = useRef(0)
  // Åpnet av pekeren alene: da lukker den seg når pekeren går ut, og trykket som følger rett etter, lukker den ikke igjen.
  const byHover = useRef(false)

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Escape gjelder bare menyen: den skal ikke også oppheve valget i editoren bak
      e.preventDefault()
      e.stopPropagation()
      if (root.current?.contains(document.activeElement)) button.current?.focus()
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open])

  return {
    open,
    close: () => setOpen(false),
    root,
    button,
    hover: {
      onPointerEnter: (e: PointerEvent) => {
        clearTimeout(timer.current)
        // ikke når noe dras forbi (f.eks. et lag eller et klipp)
        if (e.pointerType !== 'mouse' || e.buttons || open) return
        timer.current = window.setTimeout(() => { byHover.current = true; setOpen(true) }, OPEN_MS)
      },
      onPointerLeave: (e: PointerEvent) => {
        clearTimeout(timer.current)
        if (e.pointerType !== 'mouse' || !byHover.current) return
        // brukeren er på vei gjennom valgene med tastaturet
        if (document.activeElement !== button.current && root.current?.contains(document.activeElement)) return
        timer.current = window.setTimeout(() => setOpen(false), CLOSE_MS)
      },
    },
    toggle: () => {
      clearTimeout(timer.current)
      setOpen(!open || byHover.current)
      byHover.current = false
    },
  }
}
