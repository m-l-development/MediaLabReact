import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { useServices } from '../../app/services'
import { TOOLS } from '../../app/tools'
import { useWorkspace } from '../../app/workspace-factory'
import { allFolders, folderName, FOLDERS_KEY, inView, sameFolder } from './folders'
import { usePlace } from './location'
import { describe, formatBytes, librarySummary, type LibrarySummary } from './format'
import type { Asset, AssetKind } from '../../domain/asset'
import { ServiceError } from '../../services/errors'
import type { ImportResult } from '../../services/legacy-import/share-import'
import { useT } from '../../shared/i18n/i18n'
import { toolTitleKey, type MessageKey } from '../../shared/i18n/messages'
import type { ToolId } from '../../domain/tool'
import { pastedImage } from '../../shared/lib/paste'
import { zipParts } from '../../shared/lib/zip'
import { subscribeSettled } from '../../shared/lib/store'
import { useAssetUrl } from '../../shared/media/useAssetUrl'
import { SendToChurch, type SendFile } from '../parish/SendToChurch'
import { dropboxErrorKey, useDropboxStatus } from '../dropbox/useDropbox'
import { DropboxPanel } from '../dropbox/DropboxPanel'
import { withExtension } from '../../services/dropbox'
import { Button } from '../../shared/ui/Button'
import { FloatingArea, MoveBar, NameDialog, Notice, PreviewDialog, SelectionBar, type Note } from '../../shared/ui/FileTools'
import { Icon } from '../../shared/ui/Icon'
import { ContextMenu, type MenuItem } from '../../shared/ui/ContextMenu'
import { MoreButton } from '../../shared/ui/MoreButton'
import { StartHead } from '../../shared/ui/StartHead'
import st from '../../shared/ui/Start.module.css'
import styles from './MediaLibrary.module.css'

type Filter = 'all' | AssetKind
const MAX_ZIP_BYTES = 500 * 1048576
/** Filer som dras fra et kort til en mappe (ikke filer utenfra). */
const DRAG = 'application/x-medialab-assets'
const EXT = /\.[A-Za-z0-9]{1,5}$/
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
  const [place, go] = usePlace()
  const inDbx = hasDbx && place.at === 'dropbox'
  const { assets, shareImport, settings } = useWorkspace()
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  const [items, setItems] = useState<Asset[]>([])
  const [note, setNote] = useState<Note | null>(null)
  const say = useCallback((msg: string, err = false) => setNote({ text: msg, err }), [])
  const [all, setAll] = useState<Asset[]>([])
  const [stored, setStored] = useState<string[] | null>(null)
  const [naming, setNaming] = useState<'new' | 'rename' | Asset | null>(null)
  const [moving, setMoving] = useState<Asset[]>([])
  /** Valgte filer; null = ikke i utvalgsmodus. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null)
  const [preview, setPreview] = useState<Asset | null>(null)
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

  const folders = allFolders(stored ?? [], all)
  const wanted = place.at === 'local' ? place.folder : null
  // en mappe som er fjernet eller har fått nytt navn (gammel adresse, tilbakeknappen): vis filene utenfor mapper
  const folder = wanted !== null && (stored === null || summary === null || folders.includes(wanted)) ? wanted : null
  const searching = text.trim() !== ''
  const shown = inView(items, folder, searching)
  const chosen = picked ? shown.filter((a) => picked.has(a.id)) : []

  function openFolder(f: string | null) {
    setText('')
    setNote(null)
    setPicked((p) => p && new Set())
    go({ at: 'local', folder: f })
  }

  /** Ny mappe, nytt navn på mappen eller nytt navn på en fil. Gir en feiltekst til dialogen, eller null. */
  async function saveName(target: 'new' | 'rename' | Asset, input: string): Promise<string | null> {
    const name = folderName(input)
    if (!name) return t('media.error.change')
    try {
      if (typeof target === 'object') {
        // filendelsen beholdes, så nedlastede filer fortsatt kan åpnes
        const ext = EXT.exec(target.name)?.[0] ?? ''
        const full = ext && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name
        await assets.rename(target.id, full)
        say(t('media.renamed', { name: full }))
        return null
      }
      const old = target === 'rename' ? folder : null
      if (folders.some((f) => f !== old && sameFolder(f, name))) return t('folder.exists')
      // navnet først: skulle flyttingen av filene stoppe midtveis, finnes begge mappene, og ingen fil blir borte
      await settings.update<string[]>(FOLDERS_KEY, (list) => [...new Set([...(list ?? []), name])])
      if (old && old !== name) {
        for (const a of await assets.query()) if (a.folder === old) await assets.setFolder(a.id, name)
        await settings.update<string[]>(FOLDERS_KEY, (list) => (list ?? []).filter((f) => f !== old))
      }
      await loadFolders()
      if (old) go({ at: 'local', folder: name }, true)
      say(t(old ? 'media.renamed' : 'folder.created', { name }))
      return null
    } catch {
      await loadFolders()
      return t('media.error.change')
    }
  }

  /** Fjerner bare mappen. Filene legges utenfor den og slettes aldri. */
  async function removeFolder(name: string) {
    if (!confirm(t('folder.confirmDelete', { name }))) return
    setBusy(true)
    try {
      for (const a of await assets.query()) if (a.folder === name) await assets.setFolder(a.id, null)
      await settings.update<string[]>(FOLDERS_KEY, (list) => (list ?? []).filter((f) => f !== name))
      go({ at: 'local', folder: null }, true)
      say(t('folder.deleted', { name }))
    } catch {
      say(t('media.error.change'), true)
    }
    await loadFolders()
    setBusy(false)
  }

  const label = (list: readonly Asset[]) => (list.length === 1 ? list[0]?.name ?? '' : t('select.files', { count: list.length }))
  async function moveTo(list: readonly Asset[], target: string | null) {
    if (!list.length) return
    try {
      for (const a of list) await assets.setFolder(a.id, target)
      say(t('dbx.moved', { name: label(list) }))
      setMoving([])
      setPicked(null)
    } catch {
      say(t('media.error.change'), true)
    }
  }

  const upload = useCallback(async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    setNote({ text: t('app.loading'), busy: true })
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
    say([added || !same ? t('media.uploaded', { count: added }) : '', same ? t('media.alreadyThere', { count: same }) : '', failed.join(' · ')].filter(Boolean).join(' '), failed.length > 0)
  }, [assets, folder, say, t])

  /** Innlimte bilder heter «image.png» i nettleseren; de får et navn som kan kjennes igjen. */
  const paste = useCallback((blob: Blob) => {
    const d = new Date(), two = (n: number) => String(n).padStart(2, '0')
    const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`
    const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type.replace('image/', '')
    void upload([new File([blob], blob instanceof File && !/^image\.\w+$/i.test(blob.name) ? blob.name : `${t('media.pasteName')} ${stamp}.${ext}`, { type: blob.type })])
  }, [upload, t])
  useEffect(() => {
    if (inDbx) return
    const onPaste = (e: ClipboardEvent) => {
      const file = pastedImage(e)
      if (!file) return
      e.preventDefault()
      paste(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [inDbx, paste])
  /** «Lim inn bilde» for mobil, der Ctrl+V ikke finnes. Nettleseren spør brukeren selv. */
  async function pasteButton() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((x) => x.startsWith('image/'))
        if (type) return paste(await item.getType(type))
      }
    } catch {
      // avslått, eller ingenting å lese
    }
    say(t('media.pasteEmpty'), true)
  }

  async function runImport() {
    setBusy(true)
    const r: ImportResult = await shareImport.run()
    setBusy(false)
    say(t('media.import.done', { imported: r.imported, failed: r.failed.length }), r.failed.length > 0)
  }

  /** Lagrer kopier i brukerens Dropbox (app-mappen /Eksport). Originalene i «Dine medier» røres ikke. */
  async function saveToDropbox(list: readonly Asset[]) {
    if (!dropbox || !list.length) return
    setBusy(true)
    setNote({ text: t('dbx.saving'), busy: true })
    const failed: string[] = []
    let last = ''
    for (const a of list) {
      try {
        const blob = await assets.open(a.id)
        last = (await dropbox.upload(blob, withExtension(a.name, blob.type), '/Eksport')).path
      } catch (e) {
        const k = dropboxErrorKey(e)
        failed.push(`${a.name}: ${k.key === 'dbx.error.load' ? t('dbx.error.save') : t(k.key, k.vars)}`)
      }
    }
    setBusy(false)
    say([last && t('dbx.saved', { path: list.length === 1 ? last : '/Eksport' }), ...failed].filter(Boolean).join(' · '), failed.length > 0)
  }

  async function remove(list: readonly Asset[]) {
    const [one] = list
    if (!one || !confirm(list.length === 1 ? t('media.confirmDelete', { name: one.name }) : t('media.confirmDeleteMany', { count: list.length }))) return
    let deleted = 0, inUse = 0
    try {
      for (const a of list) {
        if ((await assets.release(a.id)) === 'in-use') inUse++
        else deleted++
      }
    } catch {
      return say(t('media.error.change'), true)
    }
    setPicked((p) => p && new Set())
    setMoving((m) => m.filter((a) => !list.includes(a)))
    say(list.length === 1 ? t(inUse ? 'media.inUse' : 'media.deleted', { name: one.name })
      : [deleted ? t('media.deletedMany', { count: deleted }) : '', inUse ? t('media.inUseMany', { count: inUse }) : ''].filter(Boolean).join(' '), inUse > 0)
  }

  /** Én fil lastes ned som den er, flere som én ZIP. */
  async function download(list: readonly Asset[]) {
    const [one] = list
    if (!one) return
    if (list.length > 1 && list.reduce((n, a) => n + a.content.size, 0) > MAX_ZIP_BYTES) return say(t('media.zipLarge'), true)
    setNote({ text: t('app.loading'), busy: true })
    try {
      let blob: Blob
      if (list.length === 1) blob = await assets.open(one.id)
      else {
        const files: { name: string; data: Uint8Array }[] = []
        for (const a of list) files.push({ name: a.name, data: new Uint8Array(await (await assets.open(a.id)).arrayBuffer()) })
        blob = new Blob(zipParts(files) as BlobPart[], { type: 'application/zip' })
      }
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = list.length === 1 ? one.name : `${folder ?? t('media.title')}.zip`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      setNote(null)
    } catch (e) {
      say(e instanceof ServiceError && e.message ? e.message : t('media.error.read'), true)
    }
  }

  const toggle = (a: Asset) => setPicked((p) => {
    const next = new Set(p ?? [])
    if (!next.delete(a.id)) next.add(a.id)
    return next
  })

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    if (inDbx || !e.dataTransfer.types.includes('Files')) return
    void upload(Array.from(e.dataTransfer.files))
  }

  const targets = (a: Asset) => TOOLS.filter((tool) => tool.load && tool.accepts.includes(a.kind))

  return (
    <div className={st.page}>
    <StartHead title={t('media.title')} lead={t('media.lead')}>
      {!inDbx && <button type="button" className={st.primary} onClick={() => fileInput.current?.click()} disabled={busy}>{t('media.upload')}</button>}
    </StartHead>
    <section
      className={styles.library}
      aria-label={t('media.title')}
      data-dragging={dragging}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(!inDbx)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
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

      {hasDbx && (
        <div className={st.filter} role="group" aria-label={t('media.place')}>
          <button type="button" aria-pressed={!inDbx} onClick={() => { setNote(null); go({ at: 'local', folder: null }) }}>{t('media.place.local')}</button>
          <button type="button" aria-pressed={inDbx} data-media-dropbox="" onClick={() => { setNote(null); setMoving([]); setPicked(null); go({ at: 'dropbox', path: '' }) }}>{t('dbx.name')}</button>
        </div>
      )}

      {inDbx && dbx && place.at === 'dropbox' && <DropboxPanel status={dbx} refresh={refreshDbx} path={place.path} onPath={(path) => go({ at: 'dropbox', path })} classes={{ button: styles.link ?? '', note: styles.usage ?? '', error: styles.folderTitle ?? '' }} />}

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
        <div className={st.filter} role="group" aria-label={t('media.filter')}>
          {FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {t(KIND_KEY[f])}
            </button>
          ))}
        </div>
        <input className={styles.search} type="search" value={text} placeholder={t('media.search')} aria-label={t('media.search')} onChange={(e) => setText(e.target.value)} />
      </div>

      <div className={styles.folderBar}>
        {folder !== null && !searching && <Button size="small" onClick={() => openFolder(null)}><Icon name="back" size={16} /> {t('folder.root')}</Button>}
        {folder !== null && !searching && <strong className={styles.folderTitle} data-media-folder="">{folder}</strong>}
        {folder !== null && !searching && <Button size="small" disabled={busy} onClick={() => setNaming('rename')}>{t('folder.rename')}</Button>}
        {folder !== null && !searching && <Button size="small" disabled={busy} onClick={() => void removeFolder(folder)}>{t('folder.delete')}</Button>}
        {folder === null && !searching && <Button size="small" disabled={busy} onClick={() => setNaming('new')}>{t('folder.new')}</Button>}
        {shown.length > 0 && <Button size="small" aria-pressed={picked !== null} onClick={() => setPicked((p) => (p ? null : new Set()))}>{t('select.start')}</Button>}
        {typeof navigator.clipboard?.read === 'function' && <Button size="small" disabled={busy} onClick={() => void pasteButton()}>{t('media.paste')}</Button>}
      </div>
      {folder === null && !searching && folders.length > 0 && (
        <ul className={styles.folders}>
          {folders.map((f) => (
            <li key={f}>
              <button type="button" className={styles.folder} data-media-folder-open={f} onClick={() => openFolder(f)}
                onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG)) e.preventDefault() }}
                onDrop={(e) => {
                  const ids = e.dataTransfer.getData(DRAG).split(',')
                  if (!e.dataTransfer.types.includes(DRAG)) return
                  e.preventDefault()
                  e.stopPropagation()
                  void moveTo(all.filter((a) => ids.includes(a.id)), f)
                }}>
                <Icon name="folder" size={24} />
                <span className={styles.name}>{f}</span>
                <span className={styles.meta}>{t('folder.files', { count: all.filter((a) => a.folder === f).length })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {shown.length === 0 ? (
        (folder !== null || searching || filter !== 'all' || !folders.length) && <div className={st.empty}><Icon name="library" size={48} /><p>{t(searching || (filter !== 'all' && all.length > 0) ? 'media.noHits' : folder !== null ? 'folder.empty' : 'media.empty')}</p>{folder !== null && !searching && filter === 'all' && <button type="button" className={st.button} onClick={() => fileInput.current?.click()} disabled={busy} data-media-upload-here="">{t('folder.uploadHere')}</button>}</div>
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
              selected={picked ? picked.has(a.id) : null}
              onToggle={() => toggle(a)}
              onPreview={() => setPreview(a)}
              onRename={() => setNaming(a)}
              onDownload={() => void download([a])}
              dragIds={() => (picked?.has(a.id) ? chosen.map((x) => x.id) : [a.id]).join(',')}
              onRemove={() => void remove([a])}
              onSend={() => setSendIt(a)}
              onMove={() => { setNote(null); setMoving([a]) }}
              {...(dropbox && dbx?.connected && a.kind === 'image' ? { onDropbox: () => void saveToDropbox([a]) } : {})}
            />
          ))}
        </ul>
      )}
      </>}
    </section>
    {!inDbx && (
      <FloatingArea>
        {note && <Notice note={note} onClose={() => setNote(null)} />}
        {moving.length > 0 ? <MoveBar name={label(moving)} canDrop={!searching && moving.some((a) => (a.folder ?? null) !== folder)} busy={busy} onDrop={() => void moveTo(moving, folder)} onCancel={() => setMoving([])} />
          : picked && (
            <SelectionBar count={chosen.length} onAll={() => setPicked(new Set(shown.map((a) => a.id)))} onCancel={() => setPicked(null)}>
              <Button size="small" disabled={!chosen.length || busy} onClick={() => { setNote(null); setMoving(chosen) }}>{t('folder.move')}</Button>
              <Button size="small" disabled={!chosen.length || busy} onClick={() => void download(chosen)}>{t('media.download')}</Button>
              {dropbox && dbx?.connected && <Button size="small" disabled={busy || !chosen.some((a) => a.kind === 'image')} onClick={() => void saveToDropbox(chosen.filter((a) => a.kind === 'image'))}>{t('dbx.save')}</Button>}
              <Button size="small" disabled={!chosen.length || busy} onClick={() => void remove(chosen)}>{t('media.delete')}</Button>
            </SelectionBar>
          )}
      </FloatingArea>
    )}
    {naming && (
      <NameDialog title={t(naming === 'new' ? 'folder.new' : 'folder.rename')} label={t(typeof naming === 'object' ? 'folder.newName' : 'folder.name')}
        initial={naming === 'new' ? '' : naming === 'rename' ? folder ?? '' : naming.name.replace(EXT, '')} submitLabel={t(naming === 'new' ? 'folder.create' : 'folder.save')}
        onSubmit={(name) => saveName(naming, name)} onClose={() => setNaming(null)} />
    )}
    {preview && (() => {
      const i = shown.findIndex((a) => a.id === preview.id), prev = i > 0 ? shown[i - 1] : undefined, next = i >= 0 ? shown[i + 1] : undefined
      return (
        <PreviewDialog key={preview.id} name={preview.name} meta={describe(preview)} kind={preview.kind} load={() => assets.open(preview.id)} onPrev={prev ? () => setPreview(prev) : undefined} onNext={next ? () => setPreview(next) : undefined} onClose={() => setPreview(null)}>
          <Button size="small" onClick={() => void download([preview])}>{t('media.download')}</Button>
        </PreviewDialog>
      )
    })()}
    {sendIt && <SendToChurch files={async () => [Object.assign(await assets.open(sendIt.id), { name: sendIt.name }) as SendFile]} onClose={() => setSendIt(null)} />}
    </div>
  )
}

function AssetCard({ asset, targets, onOpenIn, onRemove, onSend, onDropbox, onMove, selected, onToggle, onPreview, onRename, onDownload, dragIds }: {
  asset: Asset
  targets: readonly ToolId[]
  onOpenIn: (tool: ToolId) => void
  onRemove: () => void
  onSend?: () => void
  onMove: () => void
  /** null = ikke i utvalgsmodus. */
  selected: boolean | null
  onToggle: () => void
  onPreview: () => void
  onRename: () => void
  onDownload: () => void
  /** ID-ene som følger med når kortet dras til en mappe. */
  dragIds: () => string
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
    { label: t('preview.open'), keys: 'Enter', separator: targets.length > 0, onSelect: onPreview },
    { label: t('folder.rename'), keys: 'F2', onSelect: onRename },
    { label: t('select.one'), checked: selected === true, onSelect: onToggle },
    { label: t('media.download'), onSelect: onDownload },
    ...(onSend ? [{ label: t('send.menu'), onSelect: onSend }] : []),
    { label: t('folder.move'), onSelect: onMove },
    ...(onDropbox ? [{ label: t('dbx.save'), onSelect: onDropbox }] : []),
    { label: t('media.delete') + ' …', keys: 'Delete', separator: true, onSelect: onRemove },
  ]
  return (
    <li className={styles.card} tabIndex={0} aria-label={asset.name} data-media-card="" data-selected={selected === true || undefined} draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, dragIds())
        e.dataTransfer.effectAllowed = 'move'
      }}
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
        } else if (e.key === 'F2') {
          e.preventDefault()
          onRename()
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (selected !== null || e.key === ' ') onToggle()
          else onPreview()
        }
      }}>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} label={asset.name} onClose={() => setMenu(null)} />}
      <MoreButton className={styles.cardMore} of={asset.name} />
      <button type="button" className={styles.preview} aria-pressed={selected ?? undefined} aria-label={`${t(selected === null ? 'preview.open' : 'select.one')}: ${asset.name}`} data-media-open=""
        onClick={(e) => (selected !== null || e.ctrlKey || e.metaKey ? onToggle() : onPreview())}>
        {url && asset.thumb ? <img src={url} alt="" loading="lazy" draggable={false} /> : <span className={styles.kind}>{t(KIND_KEY[asset.kind])}</span>}
        {asset.origin.type === 'derived' && <span className={styles.badge}>{t('media.derived')}</span>}
        {selected !== null && <span className={styles.check} data-on={selected}>{selected && <Icon name="check" size={16} />}</span>}
      </button>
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
          <button type="button" className={styles.action} onClick={onRename} title={t('folder.rename')}>
            <Icon name="edit" size={16} />
            <span className="visually-hidden">{t('folder.rename')}</span>
          </button>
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
