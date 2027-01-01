import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import st from '../../shared/ui/Start.module.css'
import s from './FileBrowser.module.css'

export function FileDialog({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return createPortal(
    <div className={s.backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={s.dialog} role="dialog" aria-modal="true" aria-label={label} data-ml-popup=""><h2>{label}</h2>{children}</div>
    </div>, document.body)
}

/** Et spørsmål med ett tekstfelt. `optional`: tomt svar er også et svar. */
export interface Ask { title: string; label: string; value: string; optional?: boolean; hints?: readonly string[]; save: (v: string) => void }

export function AskName({ ask, px, ok, cancel, onClose }: { ask: Ask; px: string; ok: string; cancel: string; onClose: () => void }) {
  const [v, setV] = useState(ask.value)
  const can = ask.optional || !!v.trim()
  const at = (k: string) => ({ [`data-${px}-${k}`]: '' })
  return (
    <FileDialog label={ask.title} onClose={onClose}>
      <form style={{ display: 'contents' }} onSubmit={(e) => {
        e.preventDefault()
        if (!can) return
        onClose()
        ask.save(v.trim())
      }}>
        <label><span>{ask.label}</span><input autoFocus value={v} maxLength={120} list={ask.hints?.length ? 'fb-ask-hints' : undefined} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} {...at('ask-input')} /></label>
        {!!ask.hints?.length && <datalist id="fb-ask-hints">{ask.hints.map((h) => <option key={h} value={h} />)}</datalist>}
        <div className={s.dialogFoot}>
          <button type="button" className={st.quiet} onClick={onClose}>{cancel}</button>
          <button type="submit" className={st.primary} disabled={!can} {...at('ask-ok')}>{ok}</button>
        </div>
      </form>
    </FileDialog>
  )
}
