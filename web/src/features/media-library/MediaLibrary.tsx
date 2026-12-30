import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { useServices } from '../../app/services'
import { TOOLS } from '../../app/tools'
import { useWorkspace } from '../../app/workspace-factory'
import { allFolders, folderName, FOLDERS_KEY, inView, sameFolder } from './folders'
import { describe, formatBytes, librarySummary, type LibrarySummary } from './format'
import type { Asset, AssetKind } from '../../domain/asset'
import { ServiceError } from '../../services/errors'
import type { ImportResult } from '../../services/legacy-import/share-import'
import { useT } from '../../shared/i18n/i18n'
import { toolTitleKey, type MessageKey } from '../../shared/i18n/messages'
import type { ToolId } from '../../domain/tool'
import { subscribeSettled } from '../../shared/lib/store'
import { useAssetUrl } from '../../shared/media/useAssetUrl'
import { SendToChurch, type SendFile } from '../parish/SendToChurch'
import { dropboxErrorKey, useDropboxStatus } from '../dropbox/useDropbox'
import { DropboxPanel } from '../dropbox/DropboxPanel'
import { withExtension } from '../../services/dropbox'
import { Button } from '../../shared/ui/Button'
import { FolderNameForm, MoveBar } from '../../shared/ui/FolderTools'
import { Icon } from '../../shared/ui/Icon'
import { ContextMenu, type MenuItem } from '../../shared/ui/ContextMenu'
import { MoreButton } from '../../shared/ui/MoreButton'
import styles from './MediaLibrary.module.css'

type Filter = 'all' | AssetKind
const DROPBOX_HASH = '#dropbox'
const FILTERS: readonly Filter[] = ['all', 'image', 'video', 'audio']
const KIND_KEY: Record<Filter, MessageKey> = { all: 'media.kind.all', image: 'media.kind.image', video: 'media.kind.video', audio: 'media.kind.audio' }

/**
 * «Dine medier» – det felles biblioteket alle verktøyene bruker (SHR-01, SHR-02). Opplasting, filtrering, sletting
 * (bare når ingen prosjekter bruker filen), mapper, «Åpne i …» og import fra dagens delte mappe. «Dropbox» viser
 * brukerens egen Dropbox på samme side (når den er satt opp).
 */
export function MediaLibrary() {
  const t = useT()
  const { router, dropbox } = useServices()
  const { status: dbx, refresh: refreshDbx } = useDropboxStatus()
  const hasDbx = !!dbx?.configured && dbx.allowed
  // #dropbox: samme visning etter innloggingen hos Dropbox og ved omlasting
  const [wantDbx, setWantDbx] = useState(() => window.location.hash === DROPBOX_HASH)
  const inDbx = hasDbx && wantDbx
  const { assets, shareImport, settings } = useWorkspace()
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  const [items, setItems] = useState<Asset[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [all, setAll] = useState<Asset[]>([])
  const [stored, setStored] = useState<string[]>([])
  const [folder, setFolder] = useState<string | null>(null)
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null)
  const [moving, setMoving] = useState<Asset | null>(null)
  // «Send til menighet» for ett kort (Menighetsbruker-innboksen)
  const [sendIt, setSendIt] = useState<Asset | null>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(0)
  const [summary, setSummary] = useState<LibrarySummary | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // Henter på nytt når filteret endres og når biblioteket endres (assets.revision).
  useEffect(() => {
    let live = true
    const load = () => {
      assets.query({ ...(filter === 'all' ? {} : { kinds: [filter] }), text }).then((rows) => live && setItems(rows))
    }
    load()
    const unsubscribe = subscribeSettled(assets.revision, load)
    return () => {
      live = false
      unsubscribe()
    }
  }, [assets, filter, text])

  // Lagringsbruk og varsel ved stor samling (SHR-01: ingenting slettes automatisk)
  useEffect(() => {
    let live = true
    const load = () => {
      const est = navigator.storage?.estimate ? navigator.storage.estimate().catch(() => undefined) : Promise.resolve(undefined)
      Promise.all([assets.query(), est]).then(([rows, e]) => {
        if (!live) return
        setAll(rows)
        setSummary(librarySummary(rows, e))
      }, () => undefined)
    }
    load()
    const unsubscribe = subscribeSettled(assets.revision, load)
    return () => {
      live = false
      unsubscribe()
    }
  }, [assets])

  useEffect(() => {
    let live = true
    const load = () => {
      shareImport.pending().then((n) => live && setPending(n), () => live && setPending(0))
    }
    load()
    const unsubscribe = subscribeSettled(assets.revision, load)
    return () => {
      live = false
      unsubscribe()
    }
  }, [assets, shareImport])

  const loadFolders = useCallback(() => settings.get<string[]>(FOLDERS_KEY).then((f) => setStored(f ?? []), () => undefined), [settings])
  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  const folders = allFolders(stored, all)
  const searching = text.trim() !== ''
  const shown = inView(items, folder, searching)

  function showDropbox(on: boolean) {
    setWantDbx(on)
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + (on ? DROPBOX_HASH : ''))
  }
  function openFolder(f: string | null) {
    setFolder(f)
    setText('')
    setNaming(null)
    setMessage(null)
  }

  async function saveFolder(input: string) {
    const name = folderName(input), old = naming === 'rename' ? folder : null
    if (!name) return
    if (folders.some((f) => f !== old && sameFolder(f, name))) return setMessage(t('folder.exists'))
    setBusy(true)
    try {
      // navnet først: skulle flyttingen av filene stoppe midtveis, finnes begge mappene, og ingen fil blir borte
      await settings.update<string[]>(FOLDERS_KEY, (list) => [...new Set([...(list ?? []), name])])
      if (old && old !== name) {
        for (const a of await assets.query()) if (a.folder === old) await assets.setFolder(a.id, name)
        await settings.update<string[]>(FOLDERS_KEY, (list) => (list ?? []).filter((f) => f !== old))
        setFolder(name)
      }
      setNaming(null)
      setMessage(old ? null : t('folder.created', { name }))
    } catch {
      setMessage(t('workspace.error.title'))
    }
    await loadFolders()
    setBusy(false)
  }

  /** Fjerner bare mappen. Filene legges utenfor den og slettes aldri. */
  async function removeFolder(name: string) {
    if (!confirm(t('folder.confirmDelete', { name }))) return
    setBusy(true)
    try {
      for (const a of await assets.query()) if (a.folder === name) await assets.setFolder(a.id, null)
      await settings.update<string[]>(FOLDERS_KEY, (list) => (list ?? []).filter((f) => f !== name))
      setFolder(null)
      setNaming(null)
      setMessage(t('folder.deleted', { name }))
    } catch {
      setMessage(t('workspace.error.title'))
    }
    await loadFolders()
    setBusy(false)
  }

  async function dropHere(a: Asset) {
    try {
      await assets.setFolder(a.id, folder)
      setMessage(t('dbx.moved', { name: a.name }))
    } catch {
      setMessage(t('workspace.error.title'))
    }
    setMoving(null)
  }

  async function upload(files: File[]) {
    if (!files.length) return
    setBusy(true)
    let added = 0, same = 0
    const failed: string[] = []
    // like filer lagres én gang (samme asset): de telles for seg, så tallet stemmer med det som vises
    const known = new Set((await assets.query().catch(() => [])).map((a) => a.id))
    for (const f of files) {
      try {
        // filen havner i mappen som er åpen (også om samme fil lå et annet sted fra før)
        const a = await assets.register(f)
        await assets.setFolder(a.id, folder)
        if (known.has(a.id)) same++
        else added++
        known.add(a.id)
      } catch (e) {
        failed.push(`${f.name}: ${e instanceof ServiceError ? e.message : t('media.error.read')}`)
      }
    }
    setBusy(false)
    setMessage([added || !same ? t('media.uploaded', { count: added }) : '', same ? t('media.alreadyThere', { count: same }) : '', failed.join(' · ')].filter(Boolean).join(' '))
  }

  async function runImport() {
    setBusy(true)
    const r: ImportResult = await shareImport.run()
    setBusy(false)
    setMessage(t('media.import.done', { imported: r.imported, failed: r.failed.length }))
  }

  /** Lagrer en kopi i brukerens Dropbox (app-mappen /Eksport). Originalen i «Dine medier» røres ikke. */
  async function saveToDropbox(a: Asset) {
    if (!dropbox) return
    setMessage(t('dbx.saving'))
    try {
      const blob = await assets.open(a.id)
      const r = await dropbox.upload(blob, withExtension(a.name, blob.type), '/Eksport')
      setMessage(t('dbx.saved', { path: r.path }))
    } catch (e) {
      const k = dropboxErrorKey(e)
      setMessage(k.key === 'dbx.error.load' ? t('dbx.error.save') : t(k.key, k.vars))
    }
  }

  async function remove(a: Asset) {
    if (!confirm(t('media.confirmDelete', { name: a.name }))) return
    const r = await assets.release(a.id)
    setMessage(r === 'in-use' ? t('media.inUse', { name: a.name }) : t('media.deleted', { name: a.name }))
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    if (inDbx) return
    void upload(Array.from(e.dataTransfer.files))
  }

  const targets = (a: Asset) => TOOLS.filter((tool) => tool.load && tool.accepts.includes(a.kind))

  return (
    <div className={styles.page}>
    <h1 className={styles.pageTitle}>{t('media.title')}</h1>
    <section
      className={styles.library}
      aria-labelledby="media-title"
      data-dragging={dragging}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <header className={styles.head}>
        <p id="media-title" className={styles.lead}>{t('media.lead')}</p>
        {!inDbx && <Button onClick={() => fileInput.current?.click()} disabled={busy}>{t('media.upload')}</Button>}
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept="image/*,video/*,audio/*"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? [])
            e.currentTarget.value = ''
            void upload(files)
          }}
        />
      </header>

      {hasDbx && (
        <div className={styles.filters} role="group" aria-label={t('media.place')}>
          <button type="button" className={styles.chip} aria-pressed={!inDbx} onClick={() => showDropbox(false)}>{t('media.place.local')}</button>
          <button type="button" className={styles.chip} aria-pressed={inDbx} data-media-dropbox="" onClick={() => showDropbox(true)}>{t('dbx.name')}</button>
        </div>
      )}

      {inDbx && dbx && <DropboxPanel status={dbx} refresh={refreshDbx} classes={{ button: styles.link ?? '', note: styles.usage ?? '', error: styles.message ?? '' }} />}

      {!inDbx && <>
      {pending > 0 && (
        <div className={styles.banner}>
          <span>{t('media.import.offer', { count: pending })}</span>
          <Button size="small" onClick={() => void runImport()} disabled={busy}>{t('media.import.run')}</Button>
        </div>
      )}

      {summary?.warn && (
        <div className={styles.banner} role="status" data-media-warn={summary.warn}>
          <span>
            {summary.warn === 'quota'
              ? t('media.quota', { pct: Math.round((summary.quotaShare ?? 0) * 100) })
              : t('media.large', { count: summary.count, size: formatBytes(summary.bytes) })}
          </span>
        </div>
      )}
      {summary && summary.count > 0 && <p className={styles.usage} data-media-usage="">{t('media.usage', { count: summary.count, size: formatBytes(summary.bytes) })}</p>}

      <div className={styles.toolbar}>
        <div className={styles.filters} role="group" aria-label={t('media.filter')}>
          {FILTERS.map((f) => (
            <button key={f} type="button" className={styles.chip} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {t(KIND_KEY[f])}
            </button>
          ))}
        </div>
        <input className={styles.search} type="search" value={text} placeholder={t('media.search')} aria-label={t('media.search')} onChange={(e) => setText(e.target.value)} />
      </div>

      <div className={styles.folderBar}>
        {folder !== null && !searching && <Button size="small" onClick={() => openFolder(null)}>{t('folder.root')}</Button>}
        {folder !== null && !searching && <strong className={styles.folderTitle} data-media-folder="">{folder}</strong>}
        {folder !== null && !searching && <Button size="small" disabled={busy} onClick={() => setNaming('rename')}>{t('folder.rename')}</Button>}
        {folder !== null && !searching && <Button size="small" disabled={busy} onClick={() => void removeFolder(folder)}>{t('folder.delete')}</Button>}
        {folder === null && !searching && <Button size="small" disabled={busy} onClick={() => setNaming('new')}>{t('folder.new')}</Button>}
      </div>
      {naming && <FolderNameForm key={naming} initial={naming === 'rename' ? folder ?? '' : ''} submitLabel={t(naming === 'rename' ? 'folder.save' : 'folder.create')} busy={busy} onSubmit={(n) => void saveFolder(n)} onCancel={() => setNaming(null)} />}
      {moving && <MoveBar name={moving.name} canDrop={!searching && (moving.folder ?? null) !== folder} onDrop={() => void dropHere(moving)} onCancel={() => setMoving(null)} />}

      {message && <p className={styles.message} role="status">{message}</p>}

      {folder === null && !searching && folders.length > 0 && (
        <ul className={styles.folders}>
          {folders.map((f) => (
            <li key={f}>
              <button type="button" className={styles.folder} data-media-folder-open={f} onClick={() => openFolder(f)}>
                <Icon name="folder" size={24} />
                <span className={styles.name}>{f}</span>
                <span className={styles.meta}>{t('folder.files', { count: all.filter((a) => a.folder === f).length })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {shown.length === 0 ? (
        (folder !== null || searching || !folders.length) && <p className={styles.empty}>{t(folder !== null && !searching ? 'folder.empty' : 'media.empty')}</p>
      ) : (
        <ul className={styles.grid}>
          {shown.map((a) => (
            <AssetCard
              key={a.id}
              asset={a}
              targets={targets(a).map((tool) => tool.id)}
              onOpenIn={(tool) => {
                void assets.touch(a.id)
                void router.navigate({ name: 'tool', tool, query: { asset: a.id } })
              }}
              onRemove={() => void remove(a)}
              onSend={() => setSendIt(a)}
              onMove={() => { setMessage(null); setMoving(a) }}
              {...(dropbox && dbx?.connected && a.kind === 'image' ? { onDropbox: () => void saveToDropbox(a) } : {})}
            />
          ))}
        </ul>
      )}
      </>}
    </section>
    {sendIt && <SendToChurch files={async () => [Object.assign(await assets.open(sendIt.id), { name: sendIt.name }) as SendFile]} onClose={() => setSendIt(null)} />}
    </div>
  )
}

function AssetCard({ asset, targets, onOpenIn, onRemove, onSend, onDropbox, onMove }: {
  asset: Asset
  targets: readonly ToolId[]
  onOpenIn: (tool: ToolId) => void
  onRemove: () => void
  onSend?: () => void
  onMove: () => void
  /** «Lagre i Dropbox» (L9): bare bilder, bare når brukeren er koblet til. */
  onDropbox?: () => void
}) {
  const t = useT()
  const { assets } = useWorkspace()
  const url = useAssetUrl(assets, asset)
  // høyreklikk, Shift+F10 eller menytasten på kortet: åpne i en app, last ned, slett (slett spør først)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const items = (): MenuItem[] => [
    ...targets.map((id) => ({ label: t('media.openIn', { tool: t(toolTitleKey(id)) }), onSelect: () => onOpenIn(id) })),
    { label: t('media.download'), separator: targets.length > 0, disabled: !url, onSelect: () => {
      if (!url) return
      const a = document.createElement('a')
      a.href = url
      a.download = asset.name
      a.click()
    } },
    ...(onSend ? [{ label: t('send.menu'), onSelect: onSend }] : []),
    { label: t('folder.move'), onSelect: onMove },
    ...(onDropbox ? [{ label: t('dbx.save'), onSelect: onDropbox }] : []),
    { label: t('media.delete') + ' …', keys: 'Delete', separator: true, onSelect: onRemove },
  ]
  return (
    <li className={styles.card} tabIndex={0} aria-label={asset.name} data-media-card=""
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') {
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.left + 24, y: r.top + 24 })
        } else if (e.key === 'Delete') {
          e.preventDefault()
          onRemove()
        }
      }}>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} label={asset.name} onClose={() => setMenu(null)} />}
      <MoreButton className={styles.cardMore} of={asset.name} />
      <div className={styles.preview}>
        {url && asset.thumb ? <img src={url} alt="" loading="lazy" /> : <span className={styles.kind}>{t(KIND_KEY[asset.kind])}</span>}
        {asset.origin.type === 'derived' && <span className={styles.badge}>{t('media.derived')}</span>}
      </div>
      <div className={styles.body}>
        <strong className={styles.name} title={asset.name}>{asset.name}</strong>
        <span className={styles.meta}>{describe(asset)}</span>
        <div className={styles.actions}>
          {targets.map((id) => {
            const label = t('media.openIn', { tool: t(toolTitleKey(id)) })
            return (
              <button key={id} type="button" className={styles.action} onClick={() => onOpenIn(id)} title={label}>
                <Icon name={id} size={16} />
                <span className="visually-hidden">{label}</span>
              </button>
            )
          })}
          <button type="button" className={styles.action} onClick={onMove} title={t('folder.move')}>
            <Icon name="move" size={16} />
            <span className="visually-hidden">{t('folder.move')}</span>
          </button>
          {onDropbox && (
            <button type="button" className={styles.action} onClick={onDropbox} title={t('dbx.save')}>
              <Icon name="upload" size={16} />
              <span className="visually-hidden">{t('dbx.save')}</span>
            </button>
          )}
          <button type="button" className={styles.action} onClick={onRemove} title={t('media.delete')}>
            <Icon name="close" size={16} />
            <span className="visually-hidden">{t('media.delete')}</span>
          </button>
        </div>
      </div>
    </li>
  )
}
