import { useState } from 'react'
import { useT } from '../i18n/i18n'
import { Button } from './Button'
import styles from './FolderTools.module.css'

/** Navn på en ny mappe (eller nytt navn). Felles for «Dine medier» og Dropbox. */
export function FolderNameForm({ initial = '', submitLabel, busy, onSubmit, onCancel }: { initial?: string; submitLabel: string; busy?: boolean; onSubmit: (name: string) => void; onCancel: () => void }) {
  const t = useT()
  const [name, setName] = useState(initial)
  const clean = name.trim()
  return (
    <form className={styles.bar} data-folder-form="" onSubmit={(e) => {
      e.preventDefault()
      if (clean && !busy) onSubmit(clean)
    }}>
      <input className={styles.input} autoFocus maxLength={100} value={name} placeholder={t('folder.name')} aria-label={t('folder.name')}
        onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }} />
      <Button size="small" type="submit" variant="primary" disabled={!clean || !!busy}>{submitLabel}</Button>
      <Button size="small" onClick={onCancel}>{t('folder.cancel')}</Button>
    </form>
  )
}

/** Flytting i to steg, likt på PC og mobil: velg «Flytt til mappe», åpne målmappen og trykk «Flytt hit». */
export function MoveBar({ name, canDrop, busy, onDrop, onCancel }: { name: string; canDrop: boolean; busy?: boolean; onDrop: () => void; onCancel: () => void }) {
  const t = useT()
  return (
    <div className={styles.bar} data-folder-move="" role="status">
      <span className={styles.text}>{t('folder.moving', { name })}</span>
      <Button size="small" variant="primary" disabled={!canDrop || !!busy} onClick={onDrop}>{t('folder.moveHere')}</Button>
      <Button size="small" onClick={onCancel}>{t('folder.cancel')}</Button>
    </div>
  )
}
