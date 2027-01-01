import { useEffect, useRef, type RefObject } from 'react'

/** Fokus inn i dialogen, Tab holdes inne, Escape lukker, og fokus tilbake dit det var ved lukking. */
export function useDialogKeys(ref: RefObject<HTMLElement | null>, onEsc: () => void): void {
  const esc = useRef(onEsc)
  useEffect(() => {
    esc.current = onEsc
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // et navnefelt merket data-dialog-focus får fokus med teksten merket (skriv og trykk Enter), ellers dialogen selv
    const field = el.querySelector<HTMLInputElement>('input[data-dialog-focus]')
    if (field) {
      field.focus()
      field.select()
    } else el.focus()
    const list = () => [...el.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')]
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        esc.current()
      } else if (e.key === 'Tab') {
        const f = list()
        if (!f.length) return
        const a = f[0] as HTMLElement
        const b = f[f.length - 1] as HTMLElement
        const at = document.activeElement
        if (e.shiftKey && (at === a || at === el)) {
          e.preventDefault()
          b.focus()
        } else if (!e.shiftKey && (at === b || !el.contains(at))) {
          e.preventDefault()
          a.focus()
        }
      }
    }
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      if (prev?.isConnected) prev.focus()
    }
  }, [ref])
}
