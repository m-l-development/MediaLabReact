import { use, useCallback, useEffect, useRef, useState } from 'react'
import { useServices } from '../../app/services'
import { WorkspaceContext } from '../../app/workspace-factory'
import type { Asset, AssetKind } from '../../domain/asset'
import { DROPBOX_IMAGE, DROPBOX_UPLOAD_EXT, imageBlob, withExtension, type DropboxEntry } from '../../services/dropbox'
import { ServiceError } from '../../services/errors'
import { useT } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { FolderNameForm, MoveBar } from '../../shared/ui/FolderTools'
import { Icon, type IconName } from '../../shared/ui/Icon'
import { AssetPicker } from '../media-library/AssetPicker'
import { formatBytes } from '../media-library/format'
import styles from './DropboxFiles.module.css'
import { dropboxErrorKey } from './useDropbox'

interface View { path: string; rows: DropboxEntry[]; cursor: string | null }
const IMAGES: readonly AssetKind[] = ['image']
const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'))
const isImage = (e: DropboxEntry) => e.tag === 'file' && DROPBOX_IMAGE.test(e.name)

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/**
 * Filbehandling i brukerens egen Dropbox (app-mappen): åpne og opprette mapper, laste opp og ned, flytte, slette og
 * kopiere til og fra «Dine medier». Felles for Filer og Dine medier. Ingenting overskrives, og sletting spør først.
 */
export function DropboxFiles({ refresh, onSave = saveBlob }: { refresh: () => void; onSave?: (blob: Blob, name: string) => void }) {
  const t = useT()
  const { dropbox } = useServices()
  const assets = use(WorkspaceContext)?.assets
  const [path, setPath] = useState('')
  const [version, setVersion] = useState(0)
  const [view, setView] = useState<View | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null)
  const [naming, setNaming] = useState(false)
  const [moving, setMoving] = useState<DropboxEntry | null>(null)
  const [picking, setPicking] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const errorText = useCallback((e: unknown, fallback: 'dbx.error.load' | 'dbx.error.save' | 'dbx.error.change') => {
    const k = dropboxErrorKey(e)
    return k.key === 'dbx.error.load' ? t(fallback) : t(k.key, k.vars)
  }, [t])
  const fail = useCallback((e: unknown, fallback: Parameters<typeof errorText>[1]) => {
    setMsg({ text: errorText(e, fallback), err: true })
    if (e instanceof ServiceError && (e.code === 'dropbox_reauth' || e.code === 'dropbox_not_connected')) refresh()
  }, [errorText, refresh])
  const loadThumbs = useCallback((rows: DropboxEntry[]) => {
    const imgs = rows.filter(isImage).map((e) => e.path)
    if (dropbox && imgs.length) void dropbox.thumbs(imgs).then((th) => setThumbs((o) => ({ ...o, ...th })), () => undefined)
  }, [dropbox])

  useEffect(() => {
    if (!dropbox) return
    let live = true
    dropbox.list(path, null).then((page) => {
      if (!live) return
      setView({ path, rows: page.entries, cursor: page.hasMore ? page.cursor : null })
      loadThumbs(page.entries)
    }, (e: unknown) => {
      if (!live) return
      setView({ path, rows: [], cursor: null })
      fail(e, 'dbx.error.load')
    })
    return () => {
      live = false
    }
  }, [dropbox, path, version, loadThumbs, fail])

  if (!dropbox) return null

  /** Kjører én handling om gangen, viser resultatet og leser mappen på nytt etter endringer. */
  async function run(fallback: Parameters<typeof errorText>[1], fn: () => Promise<string>, reload = true): Promise<boolean> {
    setBusy(true)
    setMsg({ text: t('app.loading') })
    try {
      setMsg({ text: await fn() })
      return true
    } catch (e) {
      fail(e, fallback)
      return false
    } finally {
      if (reload) setVersion((v) => v + 1)
      setBusy(false)
    }
  }
  const open = (p: string) => {
    setMsg(null)
    setNaming(false)
    setPath(p)
  }

  async function upload(list: { name: string; open: () => Promise<Blob> }[]) {
    if (!dropbox || !list.length) return
    setBusy(true)
    setMsg({ text: t('dbx.saving') })
    const bad: string[] = []
    let last = ''
    for (const f of list) {
      try {
        const blob = await f.open()
        last = (await dropbox.upload(blob, withExtension(f.name, blob.type), path)).path
      } catch (e) {
        bad.push(`${f.name}: ${errorText(e, 'dbx.error.save')}`)
      }
    }
    const saved = last ? t('dbx.saved', { path: last }) : ''
    setMsg(bad.length ? { text: [saved, ...bad].filter(Boolean).join(' · '), err: true } : { text: saved })
    setVersion((v) => v + 1)
    setBusy(false)
  }
  const download = (e: DropboxEntry) => run('dbx.error.load', async () => {
    onSave(imageBlob(await dropbox.download(e.path), e.name), e.name)
    return e.name
  }, false)
  const copyIn = (e: DropboxEntry) => run('dbx.error.load', async () => {
    await assets?.register(imageBlob(await dropbox.download(e.path), e.name), { name: e.name })
    return t('dbx.copiedIn', { name: e.name })
  }, false)
  const remove = (e: DropboxEntry) => {
    if (!window.confirm(t(e.tag === 'folder' ? 'dbx.confirmDeleteFolder' : 'dbx.confirmDelete', { name: e.name }))) return
    void run('dbx.error.change', async () => {
      await dropbox.remove(e.path)
      setMoving((m) => (m && (m.path === e.path || m.path.startsWith(`${e.path}/`)) ? null : m))
      return t('dbx.deleted', { name: e.name })
    })
  }
  const drop = (e: DropboxEntry) => void run('dbx.error.change', async () => {
    await dropbox.move(e.path, path)
    return t('dbx.moved', { name: e.name })
  }).then((ok) => ok && setMoving(null))
  const create = (name: string) => void run('dbx.error.change', async () => {
    await dropbox.createFolder(name, path)
    return t('folder.created', { name })
  }).then((ok) => ok && setNaming(false))
  async function more(v: View) {
    if (!dropbox || !v.cursor) return
    setBusy(true)
    try {
      const page = await dropbox.list(v.path, v.cursor)
      setView((now) => (now === v ? { path: v.path, rows: [...v.rows, ...page.entries], cursor: page.hasMore ? page.cursor : null } : now))
      loadThumbs(page.entries)
    } catch (e) {
      fail(e, 'dbx.error.load')
    }
    setBusy(false)
  }

  const rows = view?.path === path ? view.rows : null
  const sorted = rows && [...rows.filter((e) => e.tag === 'folder'), ...rows.filter((e) => e.tag === 'file')]
  // ikke til mappen den allerede ligger i, og aldri en mappe inn i seg selv
  const canDrop = !!moving && parentOf(moving.path) !== path && !(path + '/').toLowerCase().startsWith(moving.path.toLowerCase() + '/')
  const action = (icon: IconName, label: string, e: DropboxEntry, onClick: () => void) => (
    <button type="button" className={styles.action} disabled={busy} title={label} aria-label={`${label}: ${e.name}`} onClick={onClick}><Icon name={icon} size={16} /></button>
  )

  return (
    <div className={styles.files} data-dbx-files="">
      <div className={styles.bar}>
        <Button size="small" variant="primary" disabled={busy} onClick={() => input.current?.click()}>{t('dbx.upload')}</Button>
        <input ref={input} type="file" multiple hidden data-dbx-upload="" accept={DROPBOX_UPLOAD_EXT.map((x) => `.${x}`).join(',')} onChange={(e) => {
          const list = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          void upload(list.map((f) => ({ name: f.name, open: async () => f })))
        }} />
        {assets && <Button size="small" disabled={busy} onClick={() => setPicking(true)}>{t('dbx.fromLibrary')}</Button>}
        <Button size="small" disabled={busy} onClick={() => setNaming(true)}>{t('folder.new')}</Button>
      </div>
      {naming && <FolderNameForm submitLabel={t('folder.create')} busy={busy} onSubmit={create} onCancel={() => setNaming(false)} />}
      {moving && <MoveBar name={moving.name} canDrop={canDrop} busy={busy} onDrop={() => drop(moving)} onCancel={() => setMoving(null)} />}
      <div className={styles.bar}>
        {path && <Button size="small" disabled={busy} onClick={() => open(parentOf(path))}>{t('dbx.up')}</Button>}
        <span className={styles.path} data-dbx-path="">{t('dbx.root')}{path}</span>
      </div>
      {msg && <p className={styles.msg} role={msg.err ? 'alert' : 'status'}>{msg.text}</p>}
      {!sorted && !msg && <p className={styles.note} role="status">{t('app.loading')}</p>}
      {sorted?.length === 0 && !msg?.err && <p className={styles.note}>{t('dbx.emptyAll')}</p>}
      <ul className={styles.grid}>
        {sorted?.map((e) => (
          <li key={e.path} className={styles.card} data-dbx-row={e.tag}>
            {e.tag === 'folder' ? (
              <button type="button" className={styles.open} disabled={busy} onClick={() => open(e.path)}>
                <span className={styles.thumb}><Icon name="folder" size={40} /></span>
                <span className={styles.name}>{e.name}</span>
              </button>
            ) : (
              <div className={styles.open}>
                <span className={styles.thumb} style={thumbs[e.path] ? { backgroundImage: `url("${thumbs[e.path]}")` } : undefined}>
                  {thumbs[e.path] ? null : (/\.([^.]+)$/.exec(e.name)?.[1] ?? '').slice(0, 6)}
                </span>
                <span className={styles.name} title={e.name}>{e.name}</span>
              </div>
            )}
            <span className={styles.meta}>{e.size === null ? '\u00a0' : formatBytes(e.size)}</span>
            <div className={styles.actions}>
              {assets && isImage(e) && action('library', t('dbx.copyIn'), e, () => void copyIn(e))}
              {e.tag === 'file' && action('download', t('media.download'), e, () => void download(e))}
              {action('move', t('folder.move'), e, () => { setMsg(null); setMoving(e) })}
              {action('trash', t('dbx.delete'), e, () => remove(e))}
            </div>
          </li>
        ))}
      </ul>
      {view?.path === path && view.cursor && <Button size="small" disabled={busy} onClick={() => void more(view)}>{t('dbx.more')}</Button>}
      <p className={styles.note}>{t('dbx.where')}</p>
      {picking && assets && <AssetPicker kinds={IMAGES} onPick={(a: Asset) => void upload([{ name: a.name, open: () => assets.open(a.id) }])} onClose={() => setPicking(false)} />}
    </div>
  )
}
