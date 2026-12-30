import { useEffect, useState } from 'react'
import { useServices } from '../../app/services'
import { DROPBOX_IMAGE, dropboxRef, imageBlob, type DropboxEntry, type DropboxPage, type DropboxService } from '../../services/dropbox'
import { useT } from '../../shared/i18n/i18n'
import type { MessageKey } from '../../shared/i18n/messages'
import { Button } from '../../shared/ui/Button'
import { Icon } from '../../shared/ui/Icon'
import { dropboxErrorKey } from '../dropbox/useDropbox'
import type { CloudPick } from './CloudPicker'
import styles from './CloudPicker.module.css'

interface View { path: string; rows: DropboxEntry[]; cursor: string | null }
const usable = (page: DropboxPage) => page.entries.filter((e) => e.tag === 'folder' || DROPBOX_IMAGE.test(e.name))
/** Miniatyrer for bildene på en side (feil gir bare ingen miniatyr). */
const thumbsFor = (svc: DropboxService, rows: DropboxEntry[]) => {
  const imgs = rows.filter((e) => e.tag === 'file').map((e) => e.path)
  return imgs.length ? svc.thumbs(imgs).catch(() => ({})) : Promise.resolve({})
}

/**
 * Kilden «Dropbox» i bildevelgeren (L9): brukerens egen app-mappe. Mapper og bilder hentes via serveren (miniatyrer som
 * data-URL-er); valgt bilde lastes ned direkte fra Dropbox og gis som Blob med referansen `dbx:<sti>`.
 * Ikke koblet til: knapp for å koble til (brukeren kommer tilbake hit etterpå).
 */
export function DropboxSource({ connected, onPick }: { connected: boolean; onPick: (pick: CloudPick) => void }) {
  const t = useT()
  const { dropbox } = useServices()
  const [path, setPath] = useState('')
  const [view, setView] = useState<View | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ key: MessageKey; vars?: Record<string, string | number> } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!connected || !dropbox) return
    let live = true
    dropbox.list(path, null).then(
      (page) => {
        if (!live) return
        const rows = usable(page)
        setView({ path, rows, cursor: page.hasMore ? page.cursor : null })
        setMsg(null)
        void thumbsFor(dropbox, rows).then((th) => live && setThumbs((o) => ({ ...o, ...th })))
      },
      (e: unknown) => {
        if (!live) return
        setMsg(dropboxErrorKey(e))
      },
    )
    return () => {
      live = false
    }
  }, [path, connected, dropbox])

  async function more(v: View) {
    if (!dropbox || !v.cursor) return
    setBusy(true)
    try {
      const page = await dropbox.list(v.path, v.cursor)
      const rows = usable(page)
      setView({ path: v.path, rows: [...v.rows, ...rows], cursor: page.hasMore ? page.cursor : null })
      void thumbsFor(dropbox, rows).then((th) => setThumbs((o) => ({ ...o, ...th })))
    } catch (e) {
      setMsg(dropboxErrorKey(e))
    } finally {
      setBusy(false)
    }
  }

  async function choose(e: DropboxEntry) {
    if (!dropbox) return
    setBusy(true)
    setMsg({ key: 'app.loading' })
    try {
      const blob = imageBlob(await dropbox.download(e.path), e.name)
      onPick({ ref: dropboxRef(e.path), id: e.path, name: e.name, blob })
    } catch (err) {
      setMsg(dropboxErrorKey(err))
    } finally {
      setBusy(false)
    }
  }

  if (!connected) {
    return (
      <div className={styles.bar} data-dbx-source="">
        <p className={styles.msg} role="status">{t(msg?.key ?? 'dbx.notConnected', msg?.vars)}</p>
        <Button size="small" onClick={() => void dropbox?.connect().catch(() => setMsg({ key: 'dbx.callback.failed' }))}>{t('dbx.connect')}</Button>
      </div>
    )
  }

  const rows = view?.path === path ? view.rows : null
  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  return (
    <div data-dbx-source="">
      <div className={styles.bar}>
        <p className={styles.msg} role="status">
          {msg ? t(msg.key, msg.vars) : (rows === null ? t('app.loading') : rows.length === 0 ? t('dbx.empty') : `${t('dbx.root')}${path}`)}
        </p>
        {path && <Button size="small" disabled={busy} onClick={() => setPath(parent)}>{t('dbx.up')}</Button>}
      </div>
      <ul className={styles.grid}>
        {rows?.map((e) => (
          <li key={e.path}>
            <button type="button" className={styles.item} title={e.name} disabled={busy} data-dbx-entry={e.tag}
              onClick={() => (e.tag === 'folder' ? setPath(e.path) : void choose(e))}>
              <span className={styles.thumb} style={thumbs[e.path] ? { backgroundImage: `url("${thumbs[e.path]}")` } : undefined}>
                {e.tag === 'folder' ? <Icon name="folder" size={40} /> : null}
              </span>
              <span className={styles.name}>{e.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {view?.path === path && view.cursor && <Button size="small" disabled={busy} onClick={() => void more(view)}>{t('dbx.more')}</Button>}
    </div>
  )
}
