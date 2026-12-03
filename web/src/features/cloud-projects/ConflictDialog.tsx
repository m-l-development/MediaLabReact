import { useEffect, type ReactNode } from 'react'
import s from './ConflictDialog.module.css'

/**
 * Felles konfliktdialog (F-07 / S-P-03): det samme er endret både her og i en annen fane (senere: en annen enhet eller
 * skyen). Brukes av Campaign, Photo og Thumbnail. Dialogen kan bare lukkes med et valg (ingen lukkeknapp; Esc og klikk
 * utenfor gjør ingenting), og «Behold begge» er standard (fokus). `attr` gir verktøyets testattributter
 * (`data-<attr>-conflicts`, `data-<attr>-conflict`, `data-<attr>-conflict-pick`).
 */
export type ConflictChoice = 'both' | 'mine' | 'theirs'

export interface ConflictItem {
  key: string
  label: ReactNode
  /** Forhåndsvisning av min og deres versjon (valgfritt). */
  mine?: ReactNode
  theirs?: ReactNode
  /** Verdien i `data-<attr>-conflict`. */
  tag?: string
}

export interface ConflictDialogProps {
  title: string
  intro: ReactNode
  note?: ReactNode
  items: readonly ConflictItem[]
  labels: { both: string; mine: string; theirs: string; here: string; there: string }
  attr: string
  onPick(choice: ConflictChoice): void
}

export function ConflictDialog({ title, intro, note, items, labels, attr, onPick }: ConflictDialogProps) {
  // Esc gjør ingenting her (og når ikke andre lyttere): valget må tas i dialogen
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault()
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [])
  const data = (suffix: string, v = '') => ({ [`data-${attr}-${suffix}`]: v })
  return (
    <div className={s.backdrop}>
      <div className={s.modal} role="dialog" aria-modal="true" aria-label={title} data-ml-popup="">
        <h2>{title}</h2>
        <p className={s.note}>{intro}</p>
        {items.length > 0 && (
          <ul className={s.list} {...data('conflicts')}>
            {items.map((x) => (
              <li key={x.key} {...data('conflict', x.tag ?? x.key)}>
                <b>{x.label}</b>
                {(x.mine || x.theirs) && (
                  <div className={s.pair}>
                    {x.mine && <figure>{x.mine}<figcaption>{labels.here}</figcaption></figure>}
                    {x.theirs && <figure>{x.theirs}<figcaption>{labels.there}</figcaption></figure>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {note && <p className={s.note}>{note}</p>}
        <div className={s.foot}>
          <button type="button" className={s.ghost} onClick={() => onPick('theirs')} {...data('conflict-pick', 'theirs')}>{labels.theirs}</button>
          <button type="button" className={s.ghost} onClick={() => onPick('mine')} {...data('conflict-pick', 'mine')}>{labels.mine}</button>
          <button type="button" className={s.primary} autoFocus onClick={() => onPick('both')} {...data('conflict-pick', 'both')}>{labels.both}</button>
        </div>
      </div>
    </div>
  )
}
