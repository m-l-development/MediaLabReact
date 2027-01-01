import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKey, type PointerEvent as ReactPointer } from 'react'
import { useWorkspace } from '../../app/workspace-factory'
import { packageErrorText } from '../../services/projects/package'
import { useLang } from '../../shared/i18n/i18n'
import { popupOpen } from '../../shared/lib/popup'
import { ContextMenu, type MenuItem } from '../../shared/ui/ContextMenu'
import { Icon, type IconName } from '../../shared/ui/Icon'
import { formatKeys } from '../../shared/ui/shortcuts'
import { StartHead } from '../../shared/ui/StartHead'
import st from '../../shared/ui/Start.module.css'
import { folderName, sameFolder } from '../media-library/folders'
import { ProjectPackageButtons } from '../project-package/ProjectPackageButtons'
import type { CampaignCloud, CloudState } from './cloud'
import { mb, useChurch, when } from './CloudUi'
import type { CampaignController, CState } from './controller'
import { dragBadge } from './drag-badge'
import { CampaignFileOps, opError, type OpResult } from './file-ops'
import { CAMPAIGN_FOLDERS_KEY, countIn, deletePlan, fileClip, fileRows, folderList, inPlace, rangeKeys, setFileClip, trashRows, visibleRows, type FileRow, type Place, type Sort, type SortKey } from './files'
import { CAMPAIGN_SCHEMA } from './model'
import type { Phrase, Tx } from './texts'
import { AskDialog, DocPreview, Modal, useMediaCache, type Ask } from './ui'
import base from './CampaignStudio.module.css'
import s from './CampaignFiles.module.css'

const DRAG = 'application/x-medialab-campaigns'
const PREFS = 'medialab.campaign.files.v1'
const PLACES: [Place, Phrase, IconName][] = [['all', 'Alle', 'hub'], ['device', 'På denne enheten', 'folder'], ['cloud', 'I skyen', 'cloud'], ['shared', 'Delt med meg', 'collab'], ['trash', 'Papirkurv', 'trash']]
const SORTS: [SortKey, Phrase][] = [['updated', 'Sist endret'], ['name', 'Navn'], ['pages', 'Antall sider']]
const EMPTY: Record<Place, Phrase> = {
  all: 'Ingen kampanjer her. Dra en kampanje hit, eller trykk «Ny kampanje».', device: 'Ingen kampanjer er lagret på denne enheten.',
  cloud: 'Ingen kampanjer i skyen ennå. Velg en kampanje og trykk «Lagre i skyen», eller dra den hit.', shared: 'Ingen har delt en kampanje med deg ennå.', trash: 'Papirkurven er tom.',
}
interface Prefs { view: 'grid' | 'list'; sort: Sort }
function readPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<Prefs>
    return { view: p.view === 'list' ? 'list' : 'grid', sort: p.sort && SORTS.some(([k]) => k === p.sort?.key) ? { key: p.sort.key, desc: !!p.sort.desc } : { key: 'updated', desc: true } }
  } catch {
    return { view: 'grid', sort: { key: 'updated', desc: true } }
  }
}

function download(b: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(b)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

/** Filoversikten: kampanjene på enheten og i skyen samlet, med mapper, søk, utvalg, høyreklikk, taster og dra og slipp. */
export function CampaignFiles({ c, cloud, C, tx, S, place: wanted, setPlace }: { c: CampaignController; cloud: CampaignCloud | null; C: CloudState | null; tx: Tx; S: CState; place: Place; setPlace: (p: Place) => void }) {
  const lang = useLang()
  const church = useChurch()
  const churchId = church?.id ?? null
  const { projects, assets, settings } = useWorkspace()
  const media = useMediaCache(assets, 'files')
  const [ops] = useState(() => new CampaignFileOps(c, cloud))
  const [prefs, setPrefsState] = useState(readPrefs)
  const [text, setText] = useState('')
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const [stored, setStored] = useState<string[]>([])
  const [ask, setAsk] = useState<Ask | null>(null)
  const [moving, setMoving] = useState<FileRow[] | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: () => MenuItem[]; label: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState<string | null>(null)
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const area = useRef<HTMLDivElement>(null)

  const on = !!C?.on
  const place: Place = on || wanted === 'all' ? wanted : 'all'
  const folder = place === 'trash' || place === 'shared' ? null : S.folder
  const all = useMemo(() => fileRows(S.list, on ? (C?.list ?? null) : null), [S.list, C?.list, on])
  const rows = useMemo(() => (place === 'trash' ? trashRows(C?.trash ?? null) : inPlace(all, place)), [all, place, C?.trash])
  const folders = useMemo(() => folderList(stored, all), [stored, all])
  const shown = useMemo(() => visibleRows(rows, { folder, text, sort: prefs.sort }), [rows, folder, text, prefs.sort])
  const searching = !!text.trim()
  const picked = shown.filter((r) => sel.has(r.key))
  const showFolders = folder === null && !searching && place !== 'trash' && place !== 'shared'

  const setPrefs = (p: Partial<Prefs>) => {
    const next = { ...prefs, ...p }
    setPrefsState(next)
    try {
      localStorage.setItem(PREFS, JSON.stringify(next))
    } catch {
      // bare en innstilling
    }
  }
  const loadFolders = useCallback(() => settings.get<string[]>(CAMPAIGN_FOLDERS_KEY).then((f) => setStored(Array.isArray(f) ? f : []), () => undefined), [settings])
  useEffect(() => void loadFolders(), [loadFolders])
  const reload = useCallback(async () => {
    if (on) await cloud?.refresh(churchId)
  }, [on, cloud, churchId])
  useEffect(() => {
    void reload()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])

  const clear = () => setSel(new Set())
  const go = (p: Place, f: string | null = null) => {
    clear()
    setText('')
    setPlace(p)
    c.set({ folder: f })
  }

  // ---------- handlinger ----------

  /** Kjører en handling for flere kampanjer og sier hva som skjedde, også når noen ble stående. */
  async function run(fn: () => Promise<OpResult>, done: Phrase, kept: Phrase = 'Disse ble ikke endret: {names}.', vars: Record<string, string | number> = {}) {
    if (busy) return
    setBusy(true)
    try {
      const r = await fn()
      const names = r.kept.slice(0, 3).join(', ') + (r.kept.length > 3 ? ' …' : '')
      const why = r.error ? ` ${tx(opError(r.error) as Phrase)}` : ''
      if (r.kept.length) c.flash((`${r.ok ? `${tx(done, { n: r.ok, ...vars })} ` : ''}${tx(kept, { names })}${why}`) as Phrase)
      else if (r.ok) c.flash(done, { n: r.ok, ...vars })
    } catch (e) {
      c.flash(opError(e) as Phrase)
    } finally {
      setBusy(false)
      clear()
      await c.refresh()
      await reload()
    }
  }
  function open(r: FileRow) {
    if (place === 'trash') return
    if (r.local) void c.open(r.local.id)
    else if (r.cloud) void cloud?.open(r.cloud.id)
  }
  const move = (list: readonly FileRow[], f: string | null) => void run(() => ops.organize(list.filter((r) => (r.folder ?? null) !== f || r.shared), { folder: f }),
    f === null ? '{n} flyttet ut av mappen.' : '{n} flyttet til «{folder}».', 'Ikke flyttet: {names}. Delte kampanjer kan bare eieren flytte.', { folder: f ?? '' })
  const duplicate = (list: readonly FileRow[], f?: string | null) => void run(() => ops.duplicate(list, f), '{n} kopiert.')
  const upload = (list: readonly FileRow[]) => void run(() => ops.upload(list, churchId), '{n} lagret i skyen.', 'Ikke lagret i skyen: {names}.')
  const restore = (list: readonly FileRow[]) => void run(() => ops.restore(list), '{n} hentet tilbake.')
  function purge(list: readonly FileRow[]) {
    const [one] = list
    if (!one || !window.confirm(list.length === 1 ? tx('Slette «{name}» for godt fra skyen? Dette kan ikke angres.', { name: one.name }) : tx('Slette {n} kampanjer for godt fra skyen? Dette kan ikke angres.', { n: list.length }))) return
    void run(() => ops.purge(list), '{n} slettet for godt.')
  }
  function remove(list: readonly FileRow[]) {
    if (!list.length || busy) return
    if (place === 'trash') return purge(list)
    const p = deletePlan(list, on)
    const doing = [...p.trash, ...p.gone, ...p.here]
    const [one] = doing
    if (!one) return c.flash('Delte kampanjer kan bare eieren slette.')
    const linked = p.gone.some((r) => r.local?.cloud)
    const lines = [
      doing.length === 1 ? tx('Slette «{name}»?', { name: one.name }) : tx('Slette {n} kampanjer?', { n: doing.length }),
      p.trash.length ? tx('{n} flyttes til papirkurven i skyen og kan hentes tilbake i 30 dager. Den som en kampanje er delt med, mister den også.', { n: p.trash.length }) : '',
      p.gone.length ? tx(linked ? '{n} slettes for godt fra denne enheten. Vi vet ikke om alt er lagret i skyen. Dette kan ikke angres.' : '{n} finnes bare på denne enheten og slettes for godt. Dette kan ikke angres.', { n: p.gone.length }) : '',
      p.here.length ? tx('{n} er delt med deg og fjernes bare fra denne enheten.', { n: p.here.length }) : '',
      p.skip.length ? tx('{n} kan bare eieren slette, og blir stående.', { n: p.skip.length }) : '',
    ]
    if (!window.confirm(lines.filter(Boolean).join('\n\n'))) return
    void run(() => ops.remove(doing), '{n} slettet.', 'Ikke slettet: {names}. Skyen har ikke bekreftet at alt er lastet opp.')
  }
  /** Frigjør plass her; kampanjen blir liggende i skyen. */
  function dropHere(list: readonly FileRow[]) {
    const mine = list.filter((r) => r.local && r.cloud)
    if (!mine.length || !window.confirm(tx('Fjerne {n} fra denne enheten? De ligger fortsatt i skyen.', { n: mine.length }))) return
    void run(() => ops.dropLocal(mine), '{n} fjernet fra denne enheten.', 'Ikke fjernet: {names}. Skyen har ikke bekreftet at alt er lastet opp.')
  }
  const save = (list: readonly FileRow[]) => void run(async () => {
    const p = await ops.pack(list, { projects, assets })
    if (p.r.ok) download(p.blob, p.name)
    return p.r
  }, '{n} lastet ned som prosjektfil.', 'Ikke lastet ned: {names}.')
  async function take(files: File[]) {
    if (!files.length || busy) return
    setBusy(true)
    const r = await ops.importFiles(files, folder, { projects, assets }).finally(() => setBusy(false))
    const bad = r.kept.length ? `${r.kept.join(', ')}: ${packageErrorText(r.error, lang === 'en' ? 'en' : 'no')}` : ''
    const other = r.other ? tx('Her kan du slippe prosjektfiler (.mlproj). Bilder legger du inn når kampanjen er åpen.') : ''
    c.flash([r.ok ? tx('{n} hentet inn.', { n: r.ok }) : '', bad, other].filter(Boolean).join(' ') as Phrase)
  }

  const rename = (r: FileRow) => setAsk({ title: tx('Gi nytt navn'), label: tx('Nytt navn'), value: r.name, save: (v) => void run(() => ops.organize([r], { name: v }), 'Navnet er endret.') })
  const category = (list: readonly FileRow[]) => setAsk({ title: tx('Kategori'), label: tx('Kategori (tomt = ingen)'), value: list.length === 1 ? list[0]?.cat ?? '' : '', optional: true, hints: c.cats(), save: (v) => void run(() => ops.organize(list, { cat: v }), 'Kategorien er endret.') })

  async function saveFolders(fn: (list: string[]) => string[]) {
    await settings.update<string[]>(CAMPAIGN_FOLDERS_KEY, (l) => fn(Array.isArray(l) ? l : []))
    await loadFolders()
  }
  /** Ny mappe; `list` flyttes rett inn i den. */
  const newFolder = (list: readonly FileRow[] = []) => setAsk({
    title: tx('Ny mappe'), label: tx('Navn på mappen'), value: '', save: (v) => {
      const n = folderName(v)?.slice(0, 60).trim()
      if (!n) return
      const same = folders.find((f) => sameFolder(f, n))
      if (same && !list.length) return c.flash('Mappen «{name}» finnes allerede.', { name: same })
      void (same ? Promise.resolve() : saveFolders((l) => [...l, n])).then(() => { if (list.length) move(list, same ?? n) }, () => c.flash('Kunne ikke lagre. Prøv igjen.'))
    },
  })
  const renameFolder = (f: string) => setAsk({
    title: tx('Gi nytt navn'), label: tx('Navn på mappen'), value: f, save: (v) => {
      const n = folderName(v)?.slice(0, 60).trim()
      if (!n || n === f) return
      if (folders.some((x) => x !== f && sameFolder(x, n))) return c.flash('Mappen «{name}» finnes allerede.', { name: n })
      // det nye navnet først: stopper flyttingen midtveis, finnes begge mappene
      void run(async () => {
        await saveFolders((l) => [...l, n])
        const r = await ops.organize(all.filter((x) => x.folder !== null && sameFolder(x.folder, f)), { folder: n })
        await saveFolders((l) => l.filter((x) => !sameFolder(x, f) || x === n))
        if (S.folder !== null && !r.kept.length) c.set({ folder: n })
        return r.kept.length ? r : { ...r, ok: 1 }
      }, 'Mappen har fått nytt navn.')
    },
  })
  function removeFolder(f: string) {
    const inside = all.filter((x) => x.folder !== null && sameFolder(x.folder, f))
    if (!window.confirm(tx('Fjerne mappen «{name}»? Kampanjene i den slettes ikke, men legges utenfor mappen.', { name: f }))) return
    void run(async () => {
      const r = await ops.organize(inside, { folder: null })
      if (!r.kept.length) await saveFolders((l) => l.filter((x) => !sameFolder(x, f)))
      if (S.folder !== null) c.set({ folder: null })
      return r.kept.length ? r : { ...r, ok: 1 }
    }, 'Mappen er fjernet.')
  }

  const copy = (list: readonly FileRow[], cut: boolean) => {
    if (!list.length) return
    setFileClip({ keys: list.map((r) => r.key), cut })
    c.flash(cut ? '{n} klippet ut. Åpne en mappe og lim inn med {k}.' : '{n} kopiert. Lim inn med {k}.', { n: list.length, k: formatKeys('Mod+V') })
  }
  const clipped = () => all.filter((r) => fileClip()?.keys.includes(r.key))
  const canPaste = () => place !== 'trash' && place !== 'shared' && clipped().length > 0
  function paste() {
    if (!canPaste()) return
    const list = clipped()
    if (fileClip()?.cut) {
      setFileClip(null)
      move(list, folder)
    } else duplicate(list, folder)
  }

  // ---------- utvalg ----------

  const toggle = (k: string) => {
    anchor.current = k
    setSel((p) => {
      const n = new Set(p)
      if (!n.delete(k)) n.add(k)
      return n
    })
  }
  const range = (k: string) => setSel(new Set(rangeKeys(shown, anchor.current, k)))
  function click(e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, r: FileRow) {
    if (e.shiftKey) range(r.key)
    else if (e.ctrlKey || e.metaKey || picked.length || place === 'trash') toggle(r.key)
    else open(r)
  }
  /** Det handlingen gjelder: utvalget når kampanjen er med i det, ellers bare den. */
  const scope = (r: FileRow) => (sel.has(r.key) ? picked : [r])

  const rowMenu = (r: FileRow) => (): MenuItem[] => {
    const list = scope(r)
    const one = list.length === 1
    if (place === 'trash') return [{ label: tx('Hent tilbake'), onSelect: () => restore(list) }, { label: tx('Slett for godt') + ' …', keys: 'Delete', separator: true, onSelect: () => purge(list) }]
    const view = (r.cloud?.role ?? r.local?.role) === 'viewer'
    return [
      ...(one ? [{ label: tx('Åpne'), keys: 'Enter', onSelect: () => open(r) }] : []),
      ...(one ? [{ label: tx('Gi nytt navn'), keys: 'F2', disabled: view, onSelect: () => rename(r) }] : []),
      { label: tx('Flytt til mappe …'), disabled: list.every((x) => x.shared), onSelect: () => setMoving(list) },
      { label: tx('Kategori') + ' …', disabled: one && view, onSelect: () => category(list) },
      { label: tx('Kopier'), keys: formatKeys('Mod+C'), separator: true, onSelect: () => copy(list, false) },
      { label: tx('Klipp ut'), keys: formatKeys('Mod+X'), disabled: list.every((x) => x.shared), onSelect: () => copy(list, true) },
      { label: tx('Dupliser'), keys: formatKeys('Mod+D'), onSelect: () => duplicate(list) },
      { label: tx('Last ned prosjektfil'), separator: true, onSelect: () => save(list) },
      ...(on && list.some((x) => !x.cloud && !x.local?.cloud) ? [{ label: tx('Lagre i skyen'), onSelect: () => upload(list.filter((x) => !x.cloud && !x.local?.cloud)) }] : []),
      ...(on && one && r.cloud ? [{ label: tx('Del …'), onSelect: () => void share(r) }] : []),
      ...(on && list.some((x) => x.local && x.cloud) ? [{ label: tx('Fjern fra denne enheten …'), onSelect: () => dropHere(list) }] : []),
      { label: tx('Slett') + ' …', keys: 'Delete', separator: true, onSelect: () => remove(list) },
    ]
  }
  /** Delingen ligger i kampanjen: åpne den og vis «Kampanjen i skyen». */
  async function share(r: FileRow) {
    if (r.local) await c.open(r.local.id)
    else if (r.cloud) await cloud?.open(r.cloud.id)
    if (c.s.view === 'campaign') c.set({ dialog: { kind: 'cloud' } })
  }
  const folderMenu = (f: string) => (): MenuItem[] => [
    { label: tx('Åpne'), keys: 'Enter', onSelect: () => go(place, f) },
    { label: tx('Gi nytt navn'), keys: 'F2', onSelect: () => renameFolder(f) },
    { label: tx('Fjern mappen') + ' …', separator: true, onSelect: () => removeFolder(f) },
  ]
  const areaMenu = (): MenuItem[] => [
    { label: tx('Ny kampanje'), onSelect: () => c.set({ dialog: { kind: 'new' } }) },
    { label: tx('Ny mappe'), onSelect: () => newFolder() },
    { label: tx('Lim inn'), keys: formatKeys('Mod+V'), disabled: !canPaste(), separator: true, onSelect: paste },
    { label: tx('Velg alle'), keys: formatKeys('Mod+A'), disabled: !shown.length, onSelect: () => setSel(new Set(shown.map((r) => r.key))) },
  ]

  // ---------- taster ----------

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  useEffect(() => {
    keys.current = (e) => {
      if (c.s.dialog || ask || moving || busy || e.altKey || popupOpen() || document.querySelector('[data-ctx-menu], dialog[open]')) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox'))) return
      const focus = t?.closest<HTMLElement>('[data-file-key]')?.dataset.fileKey
      const list = picked.length ? picked : shown.filter((r) => r.key === focus)
      const [one] = list
      const key = e.key.toLowerCase()
      const mod = e.ctrlKey || e.metaKey
      const act = (fn: () => void) => {
        e.preventDefault()
        fn()
      }
      if (mod && key === 'a') return act(() => setSel(new Set(shown.map((r) => r.key))))
      if (mod && key === 'v') return canPaste() ? act(paste) : undefined
      if (!mod && key === 'escape' && picked.length) return act(clear)
      if (!one) return
      if (key === 'delete' || (key === 'backspace' && mod)) return act(() => remove(list))
      if (place === 'trash') return
      if (mod && !e.shiftKey && (key === 'c' || key === 'x') && !String(getSelection())) return act(() => copy(key === 'x' ? list.filter((r) => !r.shared) : list, key === 'x'))
      if (mod && key === 'd') return act(() => duplicate(list))
      if (key === 'f2' && list.length === 1) return act(() => rename(one))
      if (key === 'enter' && list.length === 1 && !t?.closest('button')) return act(() => open(one))
    }
  })
  useEffect(() => {
    const k = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  /** Piltaster mellom kampanjene og mappene; mellomrom velger. */
  function arrows(e: ReactKey<HTMLDivElement>) {
    const now = (e.target as HTMLElement).closest<HTMLElement>('[data-file-focus]')
    if (!now || e.ctrlKey || e.metaKey || e.altKey) return
    const k = now.closest<HTMLElement>('[data-file-key]')?.dataset.fileKey
    if (e.key === ' ' && k) {
      e.preventDefault()
      toggle(k)
      return
    }
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-file-focus]')]
    const a = now.getBoundingClientRect()
    const i = list.indexOf(now)
    let to: HTMLElement | undefined
    if (e.key === 'ArrowRight') to = list[i + 1]
    else if (e.key === 'ArrowLeft') to = list[i - 1]
    else if (e.key === 'Home') to = list[0]
    else if (e.key === 'End') to = list.at(-1)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown'
      let best = Infinity
      for (const x of list) {
        const b = x.getBoundingClientRect()
        const dy = down ? b.top - a.top : a.top - b.top
        const d = dy * 4 + Math.abs(b.left - a.left)
        if (dy > 4 && d < best) {
          best = d
          to = x
        }
      }
    } else return
    e.preventDefault()
    to?.focus()
    const tk = to?.closest<HTMLElement>('[data-file-key]')?.dataset.fileKey
    if (e.shiftKey && tk) {
      if (!anchor.current) anchor.current = k ?? null
      range(tk)
    }
  }

  // ---------- ramme (marquee) og dra og slipp ----------

  /** Dra en ramme fra tomt område for å velge flere (mus). Ctrl/Shift legger til utvalget. */
  function bandStart(e: ReactPointer<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as HTMLElement).closest('[data-file-key], button, a, input, select, label')) return
    e.preventDefault()
    const el = e.currentTarget
    const x0 = e.clientX, y0 = e.clientY + scrollY
    const keep = e.ctrlKey || e.metaKey || e.shiftKey ? [...sel] : []
    let moved = false
    const mv = (ev: PointerEvent) => {
      const y1 = ev.clientY + scrollY
      if (!moved && Math.hypot(ev.clientX - x0, y1 - y0) < 5) return
      moved = true
      const r = { x: Math.min(x0, ev.clientX), y: Math.min(y0, y1) - scrollY, w: Math.abs(ev.clientX - x0), h: Math.abs(y1 - y0) }
      setBand(r)
      const hit = [...el.querySelectorAll<HTMLElement>('[data-file-key]')].filter((t) => {
        const b = t.getBoundingClientRect()
        return b.left < r.x + r.w && b.right > r.x && b.top < r.y + r.h && b.bottom > r.y
      }).map((t) => t.dataset.fileKey ?? '')
      setSel(new Set([...keep, ...hit]))
    }
    const end = () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      setBand(null)
      if (!moved && !keep.length) clear()
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  const dragStart = (e: DragEvent, r: FileRow) => {
    const list = scope(r)
    e.dataTransfer.setData(DRAG, list.map((x) => x.key).join(','))
    e.dataTransfer.effectAllowed = 'move'
    if (list.length > 1) dragBadge(e, tx('{n} kampanjer', { n: list.length }))
  }
  /** Et sted kampanjer kan slippes: en mappe, skyen eller papirkurven. */
  const target = (id: string, drop: (list: FileRow[]) => void) => ({
    'data-over': over === id || undefined,
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG) || busy) return
      e.preventDefault()
      e.stopPropagation()
      if (over !== id) setOver(id)
    },
    onDragLeave: () => setOver((o) => (o === id ? null : o)),
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return
      e.preventDefault()
      e.stopPropagation()
      setOver(null)
      const ids = e.dataTransfer.getData(DRAG).split(',')
      drop(rows.filter((r) => ids.includes(r.key)))
    },
  })
  const placeDrop: Partial<Record<Place, (l: FileRow[]) => void>> = place === 'trash'
    ? { all: restore, cloud: restore }
    : { cloud: (l) => upload(l.filter((r) => !r.cloud && !r.local?.cloud)), trash: remove }

  const status = (r: FileRow): string => [
    r.pages === null ? '' : tx(r.pages === 1 ? '{n} side' : '{n} sider', { n: r.pages }),
    searching && r.folder ? r.folder : '', r.cat ?? '',
    r.shared ? tx('Delt av {name}', { name: r.cloud?.owner_name ?? tx('en annen') }) : on && (r.cloud || r.local?.cloud) ? tx(r.local ? 'I skyen' : 'Bare i skyen') : '',
    r.cloud?.mine && (r.cloud.shared || r.cloud.member_count > 0) ? tx('Delt') : '',
    place === 'trash' && r.cloud?.purge_at ? tx('Slettes {date}', { date: new Date(r.cloud.purge_at).toLocaleDateString(lang === 'en' ? 'en-GB' : 'nb-NO') }) : '',
  ].filter(Boolean).join(' · ')

  return (
    <div className={st.page} data-cs-files={place}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        if (over !== 'files') setOver('files')
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(null)
        void take([...e.dataTransfer.files])
      }}>
      <StartHead title={tx('Campaign Studio')} lead={tx('Hele kampanjen samlet: flere sider og formater med felles arrangementsinformasjon.')}>
        <ProjectPackageButtons schema={CAMPAIGN_SCHEMA} projects={[]} buttonClassName={st.button} adjust={(d) => ({ ...d, folder })} onImported={() => void c.refresh()} />
        <button type="button" className={st.primary} onClick={() => c.set({ dialog: { kind: 'new' } })} data-cs-new="">{tx('+ Ny kampanje')}</button>
      </StartHead>

      {(on || S.list.length > 0 || folders.length > 0) && <div className={s.tools}>
        {on && <div className={st.filter} role="group" aria-label={tx('Sted')}>
          {PLACES.map(([k, l, icon]) => <button key={k} type="button" aria-pressed={place === k} onClick={() => go(k)} data-cs-place={k} {...(placeDrop[k] ? target(`place:${k}`, placeDrop[k]) : {})}><Icon name={icon} size={16} /> {tx(l)}</button>)}
        </div>}
        <input className={s.search} type="search" value={text} placeholder={tx('Søk i kampanjene')} aria-label={tx('Søk i kampanjene')} onChange={(e) => setText(e.target.value)} data-cs-search="" />
        <div className={s.right}>
          <label className={s.sort}><span className="visually-hidden">{tx('Sorter etter')}</span>
            <select value={prefs.sort.key} onChange={(e) => setPrefs({ sort: { key: e.target.value as SortKey, desc: e.target.value !== 'name' } })} data-cs-sort="">
              {SORTS.map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}
            </select>
          </label>
          <button type="button" className={st.iconBtn} title={tx(prefs.sort.desc ? 'Synkende' : 'Stigende')} aria-label={tx(prefs.sort.desc ? 'Synkende' : 'Stigende')} onClick={() => setPrefs({ sort: { ...prefs.sort, desc: !prefs.sort.desc } })} data-cs-sort-dir=""><Icon name={prefs.sort.desc ? 'down' : 'up'} size={16} /></button>
          <div className={st.filter} role="group" aria-label={tx('Visning')}>
            <button type="button" aria-pressed={prefs.view === 'grid'} onClick={() => setPrefs({ view: 'grid' })} data-cs-view-grid="">{tx('Rutenett')}</button>
            <button type="button" aria-pressed={prefs.view === 'list'} onClick={() => setPrefs({ view: 'list' })} data-cs-view-list="">{tx('Liste')}</button>
          </div>
        </div>
      </div>}

      {C?.listError && <div className={base.bulk} role="alert" data-cs-cloud-msg=""><span className={base.fill}>{tx(C.listError as Phrase)}</span><button type="button" className={base.ghost} onClick={() => void reload()}>{tx('Prøv igjen')}</button></div>}

      <div className={s.bar} data-cs-filebar="">
        {picked.length ? <>
          <b role="status" data-cs-picked={picked.length}>{tx('{n} valgt', { n: picked.length })}</b>
          <button type="button" className={st.button} onClick={() => setSel(new Set(shown.map((r) => r.key)))} data-cs-pick-all="">{tx('Velg alle')}</button>
          {place === 'trash' ? <>
            <button type="button" className={st.button} disabled={busy} onClick={() => restore(picked)} data-cs-restore=""><Icon name="undo" size={16} /> {tx('Hent tilbake')}</button>
            <button type="button" className={st.button} disabled={busy} onClick={() => purge(picked)} data-cs-purge=""><Icon name="trash" size={16} /> {tx('Slett for godt')}</button>
          </> : <>
            <button type="button" className={st.button} disabled={busy || picked.every((r) => r.shared)} onClick={() => setMoving(picked)} data-cs-pick-move=""><Icon name="move" size={16} /> {tx('Flytt')}</button>
            <button type="button" className={st.button} disabled={busy} onClick={() => duplicate(picked)} data-cs-pick-dup=""><Icon name="duplicate" size={16} /> {tx('Dupliser')}</button>
            {on && picked.some((r) => !r.cloud && !r.local?.cloud) && <button type="button" className={st.button} disabled={busy} onClick={() => upload(picked.filter((r) => !r.cloud && !r.local?.cloud))} data-cs-pick-upload=""><Icon name="cloud" size={16} /> {tx('Lagre i skyen')}</button>}
            <button type="button" className={st.button} disabled={busy} onClick={() => save(picked)} data-cs-pick-save=""><Icon name="download" size={16} /> {tx('Last ned')}</button>
            <button type="button" className={st.button} disabled={busy} onClick={() => remove(picked)} data-cs-pick-del=""><Icon name="trash" size={16} /> {tx('Slett')}</button>
          </>}
          <button type="button" className={st.quiet} onClick={clear} data-cs-pick-none="">{tx('Avbryt')}</button>
        </> : <>
          {folder !== null && !searching && <>
            <button type="button" className={st.button} onClick={() => go(place)} {...target('root', (l) => move(l, null))} data-cs-folder-root=""><Icon name="back" size={16} /> {tx('Alle mapper')}</button>
            <strong data-cs-folder-title="">{folder}</strong>
            <button type="button" className={st.iconBtn} title={tx('Gi nytt navn')} aria-label={tx('Gi mappen nytt navn')} disabled={busy} onClick={() => renameFolder(folder)} data-cs-folder-rename=""><Icon name="edit" size={16} /></button>
            <button type="button" className={st.iconBtn} title={tx('Fjern mappen')} aria-label={tx('Fjern mappen')} disabled={busy} onClick={() => removeFolder(folder)} data-cs-folder-del=""><Icon name="trash" size={16} /></button>
          </>}
          {showFolders && <button type="button" className={st.button} disabled={busy} onClick={() => newFolder()} data-cs-folder-new=""><Icon name="folder" size={16} /> {tx('Ny mappe')}</button>}
          {place === 'trash' && shown.length > 0 && <button type="button" className={st.button} disabled={busy} onClick={() => purge(shown)} data-cs-empty-trash="">{tx('Tøm papirkurven')}</button>}
          {searching && <span role="status" className={st.note}>{tx('{n} treff', { n: shown.length })}</span>}
        </>}
      </div>

      <div ref={area} className={s.area} data-files-over={over === 'files' || undefined} onPointerDown={bandStart} onKeyDown={arrows}
        onContextMenu={(e) => {
          if (place === 'trash' || e.defaultPrevented) return
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, items: areaMenu, label: tx('Kampanjer') })
        }}>
        {showFolders && folders.length > 0 && <div className={s.folders}>
          {folders.map((f) => (
            <button key={f} type="button" className={s.folder} onClick={() => go(place, f)} data-cs-folder={f} data-file-focus="" {...target(`f:${f}`, (l) => move(l, f))}
              onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); renameFolder(f) } }}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: folderMenu(f), label: f }) }}>
              <Icon name="folder" size={24} /><span className={s.folderName}>{f}</span><span className={st.meta}>{countIn(rows, f)}</span>
            </button>
          ))}
        </div>}
        {(!S.ready || (place !== 'all' && place !== 'device' && !C?.list && !C?.listError)) && <p className={base.note}>{tx('Laster …')}</p>}
        {S.ready && !shown.length && !(showFolders && folders.length) && (place === 'all' && folder === null && !searching
          ? <div className={st.empty}>
            <svg width="200" height="112" viewBox="0 0 200 112" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="2" width="108" height="62" rx="4" /><path d="M14 38h52M14 50h30" /><rect x="122" y="2" width="34" height="62" rx="4" /><path d="M130 44h18M130 52h10" /><rect x="168" y="22" width="30" height="42" rx="4" /><path d="M175 48h16M175 55h9M56 64v14h127V64M139 64v14M120 78v10" /><path d="M96 88h48v22H96zM106 99h28" /></svg>
            <h2 className={st.h2}>{tx('Lag ett budskap i alle formater')}</h2>
            <p>{tx('Ingen kampanjer ennå. Trykk «Ny kampanje» for å starte fra en mal, et tomt prosjekt eller et arrangement.')}</p>
          </div>
          : (place === 'all' || place === 'device' || C?.list) && <div className={st.empty}><Icon name={place === 'trash' ? 'trash' : place === 'shared' ? 'collab' : place === 'cloud' ? 'cloud' : 'folder'} size={48} /><p>{tx(searching ? 'Ingen treff.' : EMPTY[place])}</p></div>)}
        {shown.length > 0 && <div className={prefs.view === 'list' ? s.list : st.grid} data-size="l" data-cs-list={prefs.view}>
          {shown.map((r) => (
            <div key={r.key} className={`${st.tile} ${s.tile}`} data-cs-campaign={r.name} data-file-key={r.key} data-picked={sel.has(r.key) || undefined} draggable={!busy}
              onDragStart={(e) => dragStart(e, r)}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: rowMenu(r), label: r.name }) }}>
              <button type="button" className={st.pic} data-file-focus="" aria-pressed={picked.length || place === 'trash' ? sel.has(r.key) : undefined} onClick={(e) => click(e, r)}
                aria-label={tx(picked.length || place === 'trash' ? 'Velg «{name}»' : 'Åpne «{name}»', { name: r.name })} style={{ backgroundImage: r.thumb ? `url("${r.thumb}")` : 'none' }}>
                {!r.thumb && (r.local?.doc ? <DocPreview doc={r.local.doc} max={300} label={tx('Bilde')} media={media} lazy /> : <Icon name={r.cloud ? 'cloud' : 'campaign-studio'} size={prefs.view === 'list' ? 20 : 40} />)}
              </button>
              <label className={s.tick}><input type="checkbox" checked={sel.has(r.key)} onClick={(e) => { if (e.shiftKey) { e.preventDefault(); range(r.key) } }} onChange={() => toggle(r.key)} aria-label={tx('Velg «{name}»', { name: r.name })} data-cs-pick="" /></label>
              <span className={s.text} onClick={(e) => click(e, r)}>
                <span className={st.name} title={r.name}>{r.name}</span>
                <span className={st.meta}>{status(r)}</span>
              </span>
              <span className={`${st.meta} ${s.date}`}>{when(new Date(r.updated).toISOString())}</span>
              <button type="button" className={`${st.iconBtn} ${s.more}`} aria-label={tx('Handlinger for «{name}»', { name: r.name })} title={tx('Handlinger')} data-cs-file-menu="" onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect()
                setMenu({ x: b.left, y: b.bottom + 4, items: rowMenu(r), label: r.name })
              }}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></button>
            </div>
          ))}
        </div>}
      </div>
      {on && C?.usage && place !== 'all' && place !== 'device' && <p className={st.note} data-cs-cloud-usage="">
        {tx('Du bruker {a} av {b} MB i skyen.', { a: mb(C.usage.user_bytes), b: mb(C.usage.user_limit) })}
        {C.usage.church_bytes != null && C.usage.church_limit != null && ` ${tx('Menighetens delte kampanjer bruker {a} av {b} MB.', { a: mb(C.usage.church_bytes), b: mb(C.usage.church_limit) })}`}
      </p>}

      {band && <div className={s.band} style={{ left: band.x, top: band.y, width: band.w, height: band.h }} />}
      {over === 'files' && <div className={s.dropHint} aria-hidden="true">{tx('Slipp prosjektfilen her')}</div>}
      {busy && <div className={base.busy} role="status">{tx('Arbeider …')}</div>}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} label={menu.label} onClose={() => setMenu(null)} />}
      {ask && <AskDialog ask={ask} ok={tx('Lagre')} cancel={tx('Avbryt')} onClose={() => setAsk(null)} />}
      {moving && <Modal label={tx('Flytt til mappe')} onClose={() => setMoving(null)}>
        <div className={s.targets} data-cs-move-list="">
          {[null, ...folders].map((f) => (
            <button key={f ?? ''} type="button" className={s.folder} disabled={moving.every((r) => (r.folder ?? null) === f)} onClick={() => { const l = moving; setMoving(null); move(l, f) }} data-cs-move-to={f ?? ''}>
              <Icon name="folder" size={20} /><span className={s.folderName}>{f ?? tx('Utenfor mapper')}</span>
            </button>
          ))}
        </div>
        <div className={base.modalFoot}>
          <button type="button" className={base.ghost} onClick={() => setMoving(null)}>{tx('Avbryt')}</button>
          <button type="button" className={base.primary} onClick={() => { const l = moving; setMoving(null); newFolder(l) }} data-cs-move-new="">{tx('Ny mappe')} …</button>
        </div>
      </Modal>}
    </div>
  )
}
