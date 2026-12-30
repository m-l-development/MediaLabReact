import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../i18n/i18n'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './FileTools.module.css'

/** Åpner en <dialog> modalt (jsdom mangler showModal). */
function useModal() {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d || d.open) return
    if (typeof d.showModal === 'function') d.showModal()
    else d.setAttribute('open', '')
  }, [])
  return ref
}

/** Navn på en mappe eller fil. `onSubmit` gir en feiltekst som vises i dialogen, eller null når det gikk bra. */
export function NameDialog({ title, label, initial = '', submitLabel, onSubmit, onClose }: { title: string; label: string; initial?: string; submitLabel: string; onSubmit: (name: string) => Promise<string | null>; onClose: () => void }) {
  const t = useT()
  const ref = useModal()
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const clean = name.trim()
  return (
    <dialog ref={ref} className={styles.dialog} aria-label={title} data-name-dialog="" onClose={onClose}>
      <form className={styles.form} onSubmit={(e) => {
        e.preventDefault()
        if (!clean || busy) return
        setBusy(true)
        void onSubmit(clean).then((err) => {
          if (err === null) return onClose()
          setError(err)
          setBusy(false)
        })
      }}>
        <h2 className={styles.title}>{title}</h2>
        <input className={styles.input} autoFocus maxLength={100} value={name} aria-label={label} placeholder={label} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} />
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.row}>
          <Button size="small" onClick={onClose}>{t('folder.cancel')}</Button>
          <Button size="small" type="submit" variant="primary" disabled={!clean || busy}>{submitLabel}</Button>
        </div>
      </form>
    </dialog>
  )
}

/** Stor forhåndsvisning av bilde, video eller lyd. Piltaster eller knappene går til forrige og neste. */
export function PreviewDialog({ name, meta, kind, load, onPrev, onNext, onClose, children }: { name: string; meta?: string; kind: 'image' | 'video' | 'audio'; load: () => Promise<Blob>; onPrev?: (() => void) | undefined; onNext?: (() => void) | undefined; onClose: () => void; children?: ReactNode }) {
  const t = useT()
  const ref = useModal()
  return (
    <dialog ref={ref} className={`${styles.dialog} ${styles.preview}`} aria-label={name} data-preview="" onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest('video, audio')) return
        const go = e.key === 'ArrowLeft' ? onPrev : e.key === 'ArrowRight' ? onNext : null
        if (!go) return
        e.preventDefault()
        go()
      }}>
      <header className={styles.previewHead}>
        <div className={styles.previewName}><strong>{name}</strong>{meta && <span>{meta}</span>}</div>
        <button type="button" className={styles.round} aria-label={t('preview.close')} onClick={onClose}><Icon name="close" /></button>
      </header>
      <PreviewMedia key={name + (meta ?? '')} kind={kind} name={name} load={load} />
      <div className={styles.row}>
        {(onPrev || onNext) && <>
          <Button size="small" disabled={!onPrev} onClick={onPrev}>{t('preview.prev')}</Button>
          <Button size="small" disabled={!onNext} onClick={onNext}>{t('preview.next')}</Button>
        </>}
        {children}
      </div>
    </dialog>
  )
}

function PreviewMedia({ kind, name, load }: { kind: 'image' | 'video' | 'audio'; name: string; load: () => Promise<Blob> }) {
  const t = useT()
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const first = useRef(load)
  useEffect(() => {
    let live = true
    let made: string | null = null
    first.current().then((blob) => {
      if (!live) return
      made = URL.createObjectURL(blob)
      setUrl(made)
    }, () => live && setFailed(true))
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [])
  const bad = () => setFailed(true)
  return (
    <div className={styles.media}>
      {failed ? <p role="alert">{t('preview.failed')}</p>
        : !url ? <p role="status">{t('app.loading')}</p>
          : kind === 'image' ? <img src={url} alt={name} onError={bad} />
            : kind === 'video' ? <video src={url} controls playsInline onError={bad} />
              : <audio src={url} controls onError={bad} />}
    </div>
  )
}

/** Det som må synes uansett hvor langt ned siden er rullet: flytting, utvalg og meldinger. Over knappene nederst på mobil. */
export function FloatingArea({ children }: { children: ReactNode }) {
  return createPortal(<div className={styles.floating} data-floating="">{children}</div>, document.body)
}

export interface Note { text: string; err?: boolean; busy?: boolean }
/** Melding som forsvinner av seg selv. Feil og pågående arbeid blir stående. */
export function Notice({ note, onClose }: { note: Note; onClose: () => void }) {
  const t = useT()
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (note.err || note.busy) return
    const timer = setTimeout(() => close.current(), 7000)
    return () => clearTimeout(timer)
  }, [note])
  return (
    <div className={styles.bar} role={note.err ? 'alert' : 'status'} data-note={note.err ? 'error' : note.busy ? 'busy' : 'ok'}>
      <span className={styles.text}>{note.text}</span>
      {!note.busy && <button type="button" className={styles.round} aria-label={t('note.close')} onClick={onClose}><Icon name="close" size={16} /></button>}
    </div>
  )
}

/** Flytting i to steg, likt på PC og mobil: velg «Flytt til mappe», åpne målmappen og trykk «Flytt hit». */
export function MoveBar({ name, canDrop, busy, onDrop, onCancel }: { name: string; canDrop: boolean; busy?: boolean; onDrop: () => void; onCancel: () => void }) {
  const t = useT()
  return (
    <div className={styles.bar} data-folder-move="">
      <span className={styles.text}>{t('folder.moving', { name })}</span>
      <Button size="small" variant="primary" disabled={!canDrop || !!busy} onClick={onDrop}>{t('folder.moveHere')}</Button>
      <Button size="small" onClick={onCancel}>{t('folder.cancel')}</Button>
    </div>
  )
}

/** Handlinger for flere valgte filer. */
export function SelectionBar({ count, onAll, onCancel, children }: { count: number; onAll: () => void; onCancel: () => void; children: ReactNode }) {
  const t = useT()
  return (
    <div className={styles.bar} data-selection="">
      <strong className={styles.text} role="status">{t('select.count', { count })}</strong>
      <Button size="small" onClick={onAll}>{t('select.all')}</Button>
      {children}
      <Button size="small" onClick={onCancel}>{t('select.done')}</Button>
    </div>
  )
}
