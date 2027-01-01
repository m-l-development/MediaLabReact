import { useEffect, type RefObject } from 'react'

/** Skjermtastaturet regnes som åpent når det synlige området er så mye lavere enn vinduet (adresselinjen er lavere). */
const MIN_KEYBOARD = 140

/** Området over skjermtastaturet, eller null når det ikke er åpent (eller siden er zoomet inn). */
export function keyboardArea(vv: { height: number; offsetTop: number; scale: number } | null | undefined, layoutHeight: number): { top: number; height: number } | null {
  if (!vv || Math.abs(vv.scale - 1) > 0.05 || layoutHeight - vv.height < MIN_KEYBOARD) return null
  return { top: Math.max(0, Math.round(vv.offsetTop)), height: Math.round(vv.height) }
}

/**
 * iPhone: tastaturet legger seg over siden, og Safari ruller skrivefeltet fram, så arbeidsflaten forsvant mens man skrev.
 * Mens en tekstboks i et panel (`[data-dock-sheet]`) har fokus og tastaturet er åpent, får editoren `data-keyboard` og
 * `--kb-top`/`--kb-height`, så den kan legge seg i det synlige området. Uten skjermtastatur skjer ingenting.
 */
export function useKeyboardArea(root: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const vv = window.visualViewport
    if (!on || !vv) return
    let marked: HTMLElement | null = null
    const clear = () => {
      if (!marked) return
      marked.removeAttribute('data-keyboard')
      marked.style.removeProperty('--kb-top')
      marked.style.removeProperty('--kb-height')
      marked = null
    }
    const update = () => {
      const el = root.current
      const f = document.activeElement
      const typing = !!el && f instanceof HTMLTextAreaElement && el.contains(f) && !!f.closest('[data-dock-sheet]')
      const a = typing ? keyboardArea(vv, document.documentElement.clientHeight) : null
      if (!el || !a) return clear()
      const first = !marked
      marked = el
      el.style.setProperty('--kb-top', `${a.top}px`)
      el.style.setProperty('--kb-height', `${a.height}px`)
      el.setAttribute('data-keyboard', '')
      if (first) f?.scrollIntoView({ block: 'nearest' })
    }
    // ved bytte av felt er fokus borte et øyeblikk: vent til det nye feltet har fått det
    const later = () => void setTimeout(update, 0)
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', later)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', later)
      clear()
    }
  }, [root, on])
}
