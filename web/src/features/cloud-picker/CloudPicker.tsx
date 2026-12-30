import { useEffect, useRef, useState } from 'react'
import { useServices } from '../../app/services'
import type { CloudFile, CloudFolder, FilesService } from '../../services/files'
import { activeChurch } from '../../services/shared-setup'
import { ServiceError } from '../../services/errors'
import { useT } from '../../shared/i18n/i18n'
import type { MessageKey } from '../../shared/i18n/messages'
import { useStore } from '../../shared/lib/store'
import { Button } from '../../shared/ui/Button'
import { peekThumb, thumbUrl } from '../admin/thumbs'
import { useDropboxStatus } from '../dropbox/useDropbox'
import { DropboxSource } from './DropboxSource'
import styles from './CloudPicker.module.css'

export type CloudArea = 'faste' | 'ressurser' | 'felles'

const AREAS: readonly [CloudArea, MessageKey, CloudFolder[], MessageKey][] = [
  ['faste', 'cloud.area.faste', ['faste'], 'cloud.empty.faste'],
  ['ressurser', 'cloud.area.ressurser', ['logoer', 'bakgrunner'], 'cloud.empty.ressurser'],
  ['felles', 'cloud.area.felles', ['bilder'], 'cloud.empty.felles'],
]

const UPLOAD_ERRORS: Record<string, MessageKey> = {
  video_not_allowed: 'cloud.error.video', type_not_allowed: 'cloud.error.type', too_large: 'cloud.error.tooLarge',
  quota_exceeded: 'cloud.error.quota', storage_full: 'cloud.error.full', forbidden: 'cloud.error.forbidden',
}

export interface CloudPick { ref: string; id: string; name: string; blob: Blob; uploaded?: boolean }

interface Props {
  title: MessageKey
  start?: CloudArea
  onPick: (pick: CloudPick) => void
  onClose: () => void
  /**
   * Vis også kilden «Dropbox» (L9) når serveren er satt opp: brukerens egen app-mappe, referanse `dbx:<sti>`.
   * Bare der mottakeren bruker Blob-en eller tåler `dbx:`-referanser (ellers velger den bare fra menighetens filer).
   */
  dropbox?: boolean
}

/** Miniatyr som hentes først når den nærmer seg skjermen (samme hurtigbuffer som filvisningene i Admin). */
function Thumb({ files, id }: { files: FilesService; id: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState(() => peekThumb(id))
  useEffect(() => {
    if (url) return
    let live = true
    const load = () => void thumbUrl(files, id).then((u) => { if (live && u) setUrl(u) })
    if (typeof IntersectionObserver !== 'function' || !ref.current) {
      load()
      return () => { live = false }
    }
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return
      io.disconnect()
      load()
    }, { rootMargin: '300px' })
    io.observe(ref.current)
    return () => { live = false; io.disconnect() }
  }, [files, id, url])
  return <span ref={ref} className={styles.thumb} style={url ? { backgroundImage: `url("${url}")` } : undefined} />
}

/**
 * Bildevelgeren «Fellesmappe» (samme som media-lab/src/shared/ch-picker.js): Faste bilder, Felles ressurser og
 * Fellesmappe i brukerens aktive menighet. Valg gir en referanse `ch:<fil-id>` til originalen (ingen kopi).
 * «Last opp» legger nye bilder i Fellesmappe. Tilgangen avgjøres av serveren og databasen.
 */
export function CloudPicker({ title, start = 'faste', onPick, onClose, dropbox = false }: Props) {
  const t = useT()
  const { files, auth } = useServices()
  const state = useStore(auth.state)
  const me = state.status === 'ready' ? state.me : null
  const church = activeChurch(me)
  const dialog = useRef<HTMLDialogElement>(null)
  /** Avbrutt mens bildet ble hentet: da skal ingenting settes inn. */
  const closed = useRef(false)
  const [area, setArea] = useState<CloudArea | 'dropbox'>(start)
  const dbx = useDropboxStatus().status
  const showDbx = dropbox && !!dbx?.configured && dbx.allowed
  const [list, setList] = useState<CloudFile[] | null>(null)
  const [msg, setMsg] = useState<MessageKey | null>('app.loading')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    closed.current = false
    dialog.current?.showModal?.()
    return () => { closed.current = true }
  }, [])

  const churchId = church?.id ?? null
  useEffect(() => {
    if (area === 'dropbox' || !churchId || !files.available()) return
    let live = true
    const folders = AREAS.find((a) => a[0] === area)?.[2] ?? []
    void (async () => {
      try {
        const lists = await Promise.all(folders.map((f) => files.list(f, churchId)))
        const rows = lists.flat().filter((f) => f.visibility === 'church' && f.church_id === churchId).slice(0, 200)
        if (!live) return
        setList(rows)
        setMsg(rows.length ? null : (AREAS.find((a) => a[0] === area)?.[3] ?? null))
      } catch {
        if (live) setMsg('cloud.error.load')
      }
    })()
    return () => {
      live = false
    }
  }, [area, churchId, files])

  /** Originalen hentes først når bildet er valgt; rutenettet viser miniatyrer. */
  async function choose(f: CloudFile) {
    if (busy) return
    setBusy(true)
    setMsg('app.loading')
    try {
      const blob = await files.blob(f.id)
      if (closed.current) return
      if (!blob) throw new Error('not_found')
      onPick({ ref: `ch:${f.id}`, id: f.id, name: f.file_name, blob })
      dialog.current?.close()
    } catch {
      setMsg('cloud.error.fetch')
    } finally {
      setBusy(false)
    }
  }

  async function upload(file: File) {
    if (!churchId) return
    setBusy(true)
    setMsg('cloud.uploading')
    try {
      const f = await files.upload(file, { churchId, folder: 'bilder' })
      if (closed.current) return // bildet ligger i Fellesmappe, men brukeren har avbrutt valget
      onPick({ ref: `ch:${f.id}`, id: f.id, name: f.file_name || file.name, blob: file, uploaded: true })
      dialog.current?.close()
    } catch (e) {
      setMsg(UPLOAD_ERRORS[e instanceof ServiceError ? e.code : ''] ?? 'cloud.error.upload')
    } finally {
      setBusy(false)
    }
  }

  const noChurch = !church || !files.available()
  return (
    <dialog ref={dialog} className={styles.dialog} onClose={() => { closed.current = true; onClose() }} aria-labelledby="cloud-title" data-ch-picker="1">
      <header className={styles.head}>
        <h2 id="cloud-title">{t(title)}</h2>
        <Button size="small" onClick={() => dialog.current?.close()}>{t('picker.cancel')}</Button>
      </header>
      {noChurch && !showDbx ? (
        <p className={styles.msg} role="status">{t(files.available() ? 'cloud.noChurch' : 'cloud.offline')}</p>
      ) : (
        <>
          <div className={styles.tabs} role="tablist">
            {AREAS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={area === k} className={styles.tab} onClick={() => {
                if (area === k) return
                setList(null)
                setMsg('app.loading')
                setArea(k)
              }}>{t(label)}</button>
            ))}
            {showDbx && (
              <button type="button" role="tab" aria-selected={area === 'dropbox'} className={styles.tab} data-dbx-tab="" onClick={() => setArea('dropbox')}>{t('dbx.name')}</button>
            )}
          </div>
          {area === 'dropbox' && showDbx ? (
            <DropboxSource connected={!!dbx?.connected} onPick={(p) => {
              onPick(p)
              dialog.current?.close()
            }} />
          ) : noChurch ? (
            <p className={styles.msg} role="status">{t(files.available() ? 'cloud.noChurch' : 'cloud.offline')}</p>
          ) : (<>
          <div className={styles.bar}>
            <p className={styles.msg} role="status" data-ch-picker-msg="1">
              {msg ? t(msg) : t('cloud.count', { n: list?.length ?? 0 })}
            </p>
            <label className={styles.upload} data-ch-picker-upload="1" aria-disabled={busy}>
              {t('cloud.upload')}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void upload(f)
              }} />
            </label>
          </div>
          <ul className={styles.grid}>
            {list?.map((file) => (
              <li key={file.id}>
                <button type="button" className={styles.item} title={file.file_name} data-ch-picker-file={file.file_name} onClick={() => void choose(file)}>
                  <Thumb files={files} id={file.id} />
                  <span className={styles.name}>{file.file_name}</span>
                </button>
              </li>
            ))}
          </ul>
          </>)}
        </>
      )}
    </dialog>
  )
}
