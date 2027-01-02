import { AWAY } from './update'

/**
 * Er siden ubrukt? Sant fra oppstart til første trykk, tast eller slipp, og igjen når vinduet tas fram etter minst AWAY.
 * Lyttes på i fangstfasen, før vakten i UpdateNotice, så svaret er riktig når den sjekker.
 */
export function createIdle(win: Window, now: () => number): { get(): boolean } {
  let unused = true
  let leftAt: number | null = null
  const used = () => { unused = false }
  for (const e of ['pointerdown', 'keydown', 'input', 'drop', 'paste']) win.addEventListener(e, used, { capture: true, passive: true })
  const leave = () => { leftAt ??= now() }
  const back = () => {
    if (leftAt !== null && now() - leftAt >= AWAY) unused = true
    leftAt = null
  }
  win.addEventListener('blur', leave)
  win.addEventListener('focus', back)
  win.document.addEventListener('visibilitychange', () => (win.document.hidden ? leave() : back()), true)
  return { get: () => unused }
}

/** Ingen dialog åpen og ingen tekst under arbeid (kortet om ny versjon er selv en alertdialog og teller ikke). */
export function nothingOpen(doc: Document): boolean {
  if (doc.querySelector('dialog[open],[role="dialog"],[aria-modal="true"]')) return false
  return [...doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]),textarea')].every((e) => e.value === e.defaultValue)
}
