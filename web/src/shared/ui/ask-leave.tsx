import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { Lang } from '../i18n/i18n'
import s from './ask-leave.module.css'

/** Svaret når brukeren går ut av noe som ikke er lagret. «Avbryt», Esc og klikk utenfor betyr alltid «bli her». */
export type LeaveAnswer = 'save' | 'discard' | 'stay'

const TEXT = {
  no: { title: 'Vil du lagre før du går ut?', body: 'Du har endringer som ikke er lagret.', save: 'Lagre', discard: 'Ikke lagre', stay: 'Bli her' },
  en: { title: 'Save before you leave?', body: 'You have unsaved changes.', save: 'Save', discard: 'Don’t save', stay: 'Stay here' },
}

function LeaveDialog({ l, onPick }: { l: (typeof TEXT)[Lang]; onPick: (a: LeaveAnswer) => void }) {
  const box = useRef<HTMLDivElement>(null)
  // to raske klikk på «tilbake»: det andre treffer bakgrunnen og skal ikke lukke spørsmålet
  const since = useRef(0)
  useEffect(() => {
    since.current = performance.now()
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        // fokus blir i dialogen, så Enter aldri treffer knapper bak den
        const b = [...(box.current?.querySelectorAll('button') ?? [])], i = b.indexOf(document.activeElement as HTMLButtonElement)
        e.preventDefault()
        b[(i < 0 ? 0 : i + (e.shiftKey ? b.length - 1 : 1)) % b.length]?.focus()
        return
      }
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onPick('stay')
    }
    // nettleserens tilbake/fram: verktøyet lagres og lukkes av ruteren, så spørsmålet gjelder ikke lenger
    const gone = () => onPick('stay')
    window.addEventListener('keydown', k, true)
    window.addEventListener('popstate', gone)
    return () => {
      window.removeEventListener('keydown', k, true)
      window.removeEventListener('popstate', gone)
    }
  }, [onPick])
  return (
    <div className={s.backdrop} onPointerDown={(e) => { if (e.target === e.currentTarget && performance.now() - since.current > 400) onPick('stay') }}>
      <div ref={box} className={s.modal} role="dialog" aria-modal="true" aria-label={l.title} data-ml-popup="" data-ml-leave="">
        <h2>{l.title}</h2>
        <p>{l.body}</p>
        <div className={s.foot}>
          <button type="button" className={s.ghost} onClick={() => onPick('stay')} data-ml-leave-pick="stay">{l.stay}</button>
          <button type="button" className={s.danger} onClick={() => onPick('discard')} data-ml-leave-pick="discard">{l.discard}</button>
          <button type="button" className={s.primary} autoFocus onClick={() => onPick('save')} data-ml-leave-pick="save">{l.save}</button>
        </div>
      </div>
    </div>
  )
}

let open: Promise<LeaveAnswer> | null = null

/** Spør om ulagrede endringer. Er spørsmålet alt oppe, gis samme svar (to raske klikk åpner ikke to dialoger). */
export function askLeave(lang: Lang): Promise<LeaveAnswer> {
  open ??= new Promise<LeaveAnswer>((res) => {
    const host = document.createElement('div')
    document.body.append(host)
    const back = document.activeElement
    const root = createRoot(host)
    const pick = (a: LeaveAnswer) => {
      if (!open) return
      open = null
      root.unmount()
      host.remove()
      if (a === 'stay' && back instanceof HTMLElement && back.isConnected) back.focus()
      res(a)
    }
    root.render(<LeaveDialog l={TEXT[lang]} onPick={pick} />)
  })
  return open
}
