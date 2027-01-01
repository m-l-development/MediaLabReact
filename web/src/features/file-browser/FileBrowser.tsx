import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent as ReactKey, type PointerEvent as ReactPointer, type ReactNode } from 'react'
import { popupOpen } from '../../shared/lib/popup'
import { useLang } from '../../shared/i18n/i18n'
import { ContextMenu, type MenuItem } from '../../shared/ui/ContextMenu'
import { Icon } from '../../shared/ui/Icon'
import { formatKeys } from '../../shared/ui/shortcuts'
import st from '../../shared/ui/Start.module.css'
import { folderName, sameFolder } from '../media-library/folders'
import { AskName, FileDialog, type Ask } from './Dialogs'
import { dragBadge } from './drag-badge'
import { countIn, fileClip, rangeKeys, setFileClip, visibleRows, type BrowserRow, type Sort, type SortKey } from './rows'
import { useTx } from './texts'
import type { FileDrop } from './use-files'
import s from './FileBrowser.module.css'

interface Prefs { view: 'grid' | 'list'; sort: Sort }
const START: Prefs = { view: 'grid', sort: { key: 'updated', desc: true } }
function readPrefs(key: string, keys: readonly string[]): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Prefs>
    return { view: p.view === 'list' ? 'list' : 'grid', sort: p.sort && keys.includes(p.sort.key) ? { key: p.sort.key, desc: !!p.sort.desc } : START.sort }
  } catch {
    return START
  }
}

/** Tekstene som gjelder verktøyets egne prosjekter (ferdig oversatt). */
export interface BrowserWords {
  /** «Søk i kampanjene» */
  search: string
  /** «Kampanjer» (skjermleser og høyreklikkmenyen). */
  title: string
  /** «3 kampanjer» */
  many: (n: number) => string
  /** «Antall sider», «Varighet»; uten = ikke et valg i sorteringen. */
  size?: string
  /** «Flytt til mappe» / «Flytt til kategori». */
  move?: string
  /** «Utenfor mapper» / «Uten kategori»; null = alt må ligge et sted. */
  outside?: string | null
}

/** `label`: vist navn når `name` er en ID (kategoriene i Thumbnail). `full`: har ikke plass til flere. */
export interface Group { name: string; label?: string; full?: boolean }

export interface FileBrowserProps<R extends BrowserRow> {
  /** Hvor utvalg, visning og utklipp hører til: «campaign», «photo» … */
  id: string
  /** Forstavelsen i data-attributtene (data-<px>-…), så testene finner fram. */
  px: string
  rows: readonly R[]
  /** Radene utklippet kan peke på, når `rows` er et utvalg (et sted i Campaign). */
  all?: readonly R[]
  /** Mapper eller kategorier. */
  groups: readonly Group[]
  /** undefined = alt samlet, null = utenfor mapper. */
  folder?: string | null | undefined
  words: BrowserWords
  ready: boolean
  loading?: boolean
  busy: boolean
  /** En av verktøyets egne dialoger er åpen: tastene gjelder ikke oversikten. */
  blocked?: boolean
  drop: FileDrop<R>
  flash: (text: string) => void
  attrs: (r: R) => object
  open: (r: R) => void
  status: (r: R) => string
  preview?: (r: R, view: 'grid' | 'list') => ReactNode
  /** Ekstra under kortet (f.eks. «Ny versjon finnes»). */
  below?: (r: R) => ReactNode
  move?: (list: R[], group: string | null) => void
  /** `group` undefined = samme sted som originalen. */
  duplicate?: (list: R[], group?: string | null) => void
  rename?: (r: R, name: string) => void
  save?: (list: R[]) => void
  remove: (list: R[]) => void
  /** Egne valg i menyen (før «Slett») og i linjen for utvalget. */
  extraMenu?: (list: R[], ask: (a: Ask) => void) => MenuItem[]
  extraBar?: (list: R[]) => ReactNode
  /** Papirkurven: et trykk velger i stedet for å åpne, og bare disse handlingene finnes. */
  trash?: { bar: (list: R[]) => ReactNode; menu: (list: R[]) => MenuItem[]; idle: (all: R[]) => ReactNode } | undefined
  /** Mapper som kan åpnes, lages og fjernes her. Uten: verktøyet viser gruppene selv (kategoriene i Photo og Thumbnail). */
  folders?: { shown: boolean; go: (f: string | null) => void; create: (name: string, list: R[]) => void; rename: (from: string, to: string) => void; remove: (f: string) => void } | undefined
  newItem?: { label: string; onSelect: () => void }
  onFiles?: (files: File[]) => void
  tools?: ReactNode
  notice?: ReactNode
  empty: (searching: boolean) => ReactNode
  foot?: ReactNode
  /** Overskriften og resten av siden, når hele siden tar imot prosjektfiler. */
  children?: ReactNode
}

/** Filoversikten: søk, sortering, rutenett/liste, utvalg, høyreklikk, taster, mapper, og dra og slipp. Lik i alle verktøyene. */
export function FileBrowser<R extends BrowserRow>(p: FileBrowserProps<R>) {
  const { px, rows, folder, words: w, busy, drop: dnd, trash, folders } = p
  const tx = useTx()
  const lang = useLang()
  const sorts: [SortKey, string][] = [['updated', tx('Sist endret')], ['name', tx('Navn')], ...(w.size ? [['size', w.size] as [SortKey, string]] : [])]
  const PREFS = `medialab.${p.id}.files.v1`
  const at = (k: string, v: string | number = '') => ({ [`data-${px}-${k}`]: v })
  const [prefs, setPrefsState] = useState(() => readPrefs(PREFS, sorts.map(([k]) => k)))
  const [text, setText] = useState('')
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [moving, setMoving] = useState<R[] | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: () => MenuItem[]; label: string } | null>(null)
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  // nytt sted eller ny mappe, eller en handling er ferdig: utvalget og søket hører ikke til lenger
  const where = `${trash ? 'trash' : ''}|${folder ?? (folder === null ? '-' : '*')}`
  const [was, setWas] = useState({ where, busy })
  if (was.where !== where || was.busy !== busy) {
    setWas({ where, busy })
    if (was.where !== where) setText('')
    if (was.where !== where || was.busy) setSel(new Set())
  }

  const shown = visibleRows(rows, { ...(folder === undefined ? {} : { folder }), text, sort: prefs.sort })
  const searching = !!text.trim()
  const picked = shown.filter((r) => sel.has(r.key))
  const pickMode = !!trash
  const showFolders = !!folders?.shown && folder === null && !searching

  const setPrefs = (x: Partial<Prefs>) => {
    const next = { ...prefs, ...x }
    setPrefsState(next)
    try {
      localStorage.setItem(PREFS, JSON.stringify(next))
    } catch {
      // bare en innstilling
    }
  }
  const clear = () => setSel(new Set())
  const remove = (l: R[]) => { if (l.length && !busy) p.remove(l) }
  const rename = (r: R) => setAsk({ title: tx('Gi nytt navn'), label: tx('Nytt navn'), value: r.name, save: (v) => p.rename?.(r, v) })
  /** Ny mappe; `list` flyttes rett inn i den. */
  const newFolder = (list: R[] = []) => setAsk({
    title: tx('Ny mappe'), label: tx('Navn på mappen'), value: '', save: (v) => {
      const n = folderName(v)?.slice(0, 60).trim()
      if (!n) return
      const same = p.groups.find((f) => sameFolder(f.name, n))
      if (same && !list.length) return p.flash(tx('Mappen «{name}» finnes allerede.', { name: same.name }))
      if (same) p.move?.(list, same.name)
      else folders?.create(n, list)
    },
  })
  const renameFolder = (f: string) => setAsk({
    title: tx('Gi nytt navn'), label: tx('Navn på mappen'), value: f, save: (v) => {
      const n = folderName(v)?.slice(0, 60).trim()
      if (!n || n === f) return
      if (p.groups.some((x) => x.name !== f && sameFolder(x.name, n))) return p.flash(tx('Mappen «{name}» finnes allerede.', { name: n }))
      folders?.rename(f, n)
    },
  })

  const copy = (list: readonly R[], cut: boolean) => {
    if (!list.length) return
    setFileClip({ id: p.id, keys: list.map((r) => r.key), cut })
    p.flash(tx(cut ? '{n} klippet ut. Åpne en mappe og lim inn med {k}.' : '{n} kopiert. Lim inn med {k}.', { n: list.length, k: formatKeys('Mod+V') }))
  }
  const clipped = () => (p.all ?? rows).filter((r) => fileClip(p.id)?.keys.includes(r.key))
  const canPaste = () => !trash && (!folders || folders.shown) && clipped().length > 0
  function paste() {
    if (!canPaste()) return
    const list = clipped()
    if (fileClip(p.id)?.cut) {
      setFileClip(null)
      p.move?.(list, folder ?? null)
    } else p.duplicate?.(list, folder)
  }

  // ---------- utvalg ----------

  const toggle = (k: string) => {
    anchor.current = k
    setSel((q) => {
      const n = new Set(q)
      if (!n.delete(k)) n.add(k)
      return n
    })
  }
  const range = (k: string) => setSel(new Set(rangeKeys(shown, anchor.current, k)))
  function click(e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, r: R) {
    if (e.shiftKey) range(r.key)
    else if (e.ctrlKey || e.metaKey || picked.length || pickMode) toggle(r.key)
    else p.open(r)
  }
  /** Det handlingen gjelder: utvalget når prosjektet er med i det, ellers bare det. */
  const scope = (r: R) => (sel.has(r.key) ? picked : [r])
  const cuts = !!p.move && folder !== undefined

  const rowMenu = (r: R) => (): MenuItem[] => {
    const list = scope(r)
    const one = list.length === 1
    if (trash) return trash.menu(list)
    return [
      ...(one ? [{ label: tx('Åpne'), keys: 'Enter', onSelect: () => p.open(r) }] : []),
      ...(one && p.rename ? [{ label: tx('Gi nytt navn'), keys: 'F2', disabled: !!r.readOnly, onSelect: () => rename(r) }] : []),
      ...(p.move && w.move ? [{ label: `${w.move} …`, disabled: list.every((x) => x.fixed), onSelect: () => setMoving(list) }] : []),
      ...(p.duplicate ? [
        { label: tx('Kopier'), keys: formatKeys('Mod+C'), separator: true, onSelect: () => copy(list, false) },
        ...(cuts ? [{ label: tx('Klipp ut'), keys: formatKeys('Mod+X'), disabled: list.every((x) => x.fixed), onSelect: () => copy(list, true) }] : []),
        { label: tx('Dupliser'), keys: formatKeys('Mod+D'), onSelect: () => p.duplicate?.(list) },
      ] : []),
      ...(p.save ? [{ label: tx('Last ned prosjektfil'), separator: true, onSelect: () => p.save?.(list) }] : []),
      ...(p.extraMenu?.(list, setAsk) ?? []),
      { label: tx('Slett') + ' …', keys: 'Delete', separator: true, onSelect: () => remove(list) },
    ]
  }
  const folderMenu = (f: string) => (): MenuItem[] => [
    { label: tx('Åpne'), keys: 'Enter', onSelect: () => folders?.go(f) },
    { label: tx('Gi nytt navn'), keys: 'F2', onSelect: () => renameFolder(f) },
    { label: tx('Fjern mappen') + ' …', separator: true, onSelect: () => folders?.remove(f) },
  ]
  const areaMenu = (): MenuItem[] => [
    ...(p.newItem ? [p.newItem] : []),
    ...(folders ? [{ label: tx('Ny mappe'), onSelect: () => newFolder() }] : []),
    ...(p.duplicate ? [{ label: tx('Lim inn'), keys: formatKeys('Mod+V'), disabled: !canPaste(), separator: true, onSelect: paste }] : []),
    { label: tx('Velg alle'), keys: formatKeys('Mod+A'), disabled: !shown.length, onSelect: () => setSel(new Set(shown.map((r) => r.key))) },
  ]

  // ---------- taster ----------

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  useEffect(() => {
    keys.current = (e) => {
      if (e.defaultPrevented || p.blocked || ask || moving || busy || e.altKey || popupOpen() || document.querySelector('[data-ctx-menu], dialog[open], [role="dialog"][aria-modal="true"]')) return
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
      if (mod && key === 'a' && shown.length) return act(() => setSel(new Set(shown.map((r) => r.key))))
      if (mod && key === 'v') return canPaste() ? act(paste) : undefined
      if (!mod && key === 'escape' && picked.length) return act(clear)
      if (!one) return
      if (key === 'delete' || (key === 'backspace' && mod)) return act(() => remove(list))
      if (trash) return
      if (mod && !e.shiftKey && p.duplicate && (key === 'c' || (key === 'x' && cuts)) && !String(getSelection())) return act(() => copy(key === 'x' ? list.filter((r) => !r.fixed) : list, key === 'x'))
      if (mod && key === 'd' && p.duplicate) return act(() => p.duplicate?.(list))
      if (key === 'f2' && list.length === 1 && p.rename && !one.readOnly) return act(() => rename(one))
      if (key === 'enter' && list.length === 1 && !t?.closest('button')) return act(() => p.open(one))
    }
  })
  useEffect(() => {
    const k = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  // en kopiert mal eller prosjekt skal ikke stå i veien for et bilde som kopieres i et annet program og limes inn her
  const flat = !folders
  useEffect(() => {
    if (!flat) return
    const off = () => setFileClip(null)
    window.addEventListener('blur', off)
    return () => window.removeEventListener('blur', off)
  }, [flat])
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
  const dragStart = (e: DragEvent, r: R) => {
    const list = scope(r)
    e.dataTransfer.setData(dnd.type, list.map((x) => x.key).join(','))
    e.dataTransfer.effectAllowed = 'move'
    if (list.length > 1) dragBadge(e, w.many(list.length))
  }
  const when = (n: number) => new Date(n).toLocaleString(lang === 'en' ? 'en-GB' : 'nb-NO', { dateStyle: 'short', timeStyle: 'short' })

  const files = p.onFiles
  const fileDrop = files ? {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      if (dnd.over !== 'files') dnd.setOver('files')
    },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dnd.setOver(null) },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      dnd.setOver(null)
      files([...e.dataTransfer.files])
    },
  } : {}

  return (
    <div className={p.children ? st.page : st.section} {...at('files', trash ? 'trash' : '')} {...fileDrop}>
      {p.children}
      {(rows.length > 0 || p.tools || p.groups.length > 0) && !(flat && picked.length) && <div className={s.tools}>
        {p.tools}
        <input className={s.search} type="search" value={text} placeholder={w.search} aria-label={w.search} onChange={(e) => setText(e.target.value)} {...at('search')} />
        <div className={s.right}>
          <label className={s.sort}><span className="visually-hidden">{tx('Sorter etter')}</span>
            <select value={prefs.sort.key} onChange={(e) => setPrefs({ sort: { key: e.target.value as SortKey, desc: e.target.value !== 'name' } })} {...at('sort')}>
              {sorts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <button type="button" className={st.iconBtn} title={tx(prefs.sort.desc ? 'Synkende' : 'Stigende')} aria-label={tx(prefs.sort.desc ? 'Synkende' : 'Stigende')} onClick={() => setPrefs({ sort: { ...prefs.sort, desc: !prefs.sort.desc } })} {...at('sort-dir')}><Icon name={prefs.sort.desc ? 'down' : 'up'} size={16} /></button>
          <div className={st.filter} role="group" aria-label={tx('Visning')}>
            <button type="button" aria-pressed={prefs.view === 'grid'} onClick={() => setPrefs({ view: 'grid' })} {...at('view-grid')}>{tx('Rutenett')}</button>
            <button type="button" aria-pressed={prefs.view === 'list'} onClick={() => setPrefs({ view: 'list' })} {...at('view-list')}>{tx('Liste')}</button>
          </div>
        </div>
      </div>}
      {p.notice}

      {/* uten mapper tar linjen for utvalget plassen til søket, så innholdet ikke flytter seg når noe velges */}
      {(!flat || picked.length > 0) && <div className={s.bar} data-flat={flat || undefined} {...at('filebar')}>
        {picked.length ? <>
          <b role="status" {...at('picked', picked.length)}>{tx('{n} valgt', { n: picked.length })}</b>
          <button type="button" className={st.button} onClick={() => setSel(new Set(shown.map((r) => r.key)))} {...at('pick-all')}>{tx('Velg alle')}</button>
          {trash ? trash.bar(picked) : <>
            {p.move && <button type="button" className={st.button} disabled={busy || picked.every((r) => r.fixed)} onClick={() => setMoving(picked)} {...at('pick-move')}><Icon name="move" size={16} /> {tx('Flytt')}</button>}
            {p.duplicate && <button type="button" className={st.button} disabled={busy} onClick={() => p.duplicate?.(picked)} {...at('pick-dup')}><Icon name="duplicate" size={16} /> {tx('Dupliser')}</button>}
            {p.extraBar?.(picked)}
            {p.save && <button type="button" className={st.button} disabled={busy} onClick={() => p.save?.(picked)} {...at('pick-save')}><Icon name="download" size={16} /> {tx('Last ned')}</button>}
            <button type="button" className={st.button} disabled={busy} onClick={() => remove(picked)} {...at('pick-del')}><Icon name="trash" size={16} /> {tx('Slett')}</button>
          </>}
          <button type="button" className={st.quiet} onClick={clear} {...at('pick-none')}>{tx('Avbryt')}</button>
        </> : <>
          {folders && typeof folder === 'string' && !searching && <>
            <button type="button" className={st.button} onClick={() => folders.go(null)} {...dnd.target('root', (l) => p.move?.(l, null))} {...at('folder-root')}><Icon name="back" size={16} /> {tx('Alle mapper')}</button>
            <strong {...at('folder-title')}>{folder}</strong>
            <button type="button" className={st.iconBtn} title={tx('Gi nytt navn')} aria-label={tx('Gi mappen nytt navn')} disabled={busy} onClick={() => renameFolder(folder)} {...at('folder-rename')}><Icon name="edit" size={16} /></button>
            <button type="button" className={st.iconBtn} title={tx('Fjern mappen')} aria-label={tx('Fjern mappen')} disabled={busy} onClick={() => folders.remove(folder)} {...at('folder-del')}><Icon name="trash" size={16} /></button>
          </>}
          {showFolders && <button type="button" className={st.button} disabled={busy} onClick={() => newFolder()} {...at('folder-new')}><Icon name="folder" size={16} /> {tx('Ny mappe')}</button>}
          {shown.length > 0 && trash?.idle(shown)}
          {searching && <span role="status" className={st.note}>{tx('{n} treff', { n: shown.length })}</span>}
        </>}
      </div>}

      <div className={s.area} data-plain={p.children ? undefined : ''} data-files-over={dnd.over === 'files' || undefined} onPointerDown={bandStart} onKeyDown={arrows}
        onContextMenu={(e) => {
          if (trash || e.defaultPrevented) return
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, items: areaMenu, label: w.title })
        }}>
        {showFolders && p.groups.length > 0 && <div className={s.folders}>
          {p.groups.map(({ name: f }) => (
            <button key={f} type="button" className={s.folder} onClick={() => folders?.go(f)} {...at('folder', f)} data-file-focus="" {...dnd.target(`f:${f}`, (l) => p.move?.(l, f))}
              onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); renameFolder(f) } }}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: folderMenu(f), label: f }) }}>
              <Icon name="folder" size={24} /><span className={s.folderName}>{f}</span><span className={st.meta}>{countIn(rows, f)}</span>
            </button>
          ))}
        </div>}
        {(!p.ready || p.loading) && <p className={st.note}>{tx('Laster …')}</p>}
        {p.ready && !p.loading && !shown.length && !(showFolders && p.groups.length) && p.empty(searching)}
        {shown.length > 0 && <div className={prefs.view === 'list' ? s.list : st.grid} data-size="l" {...at('list', prefs.view)}>
          {shown.map((r) => (
            <div key={r.key} className={`${st.tile} ${s.tile}`} {...p.attrs(r)} data-file-key={r.key} data-picked={sel.has(r.key) || undefined} draggable={!busy}
              onDragStart={(e) => dragStart(e, r)}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: rowMenu(r), label: r.name }) }}>
              <button type="button" className={st.pic} data-file-focus="" {...at('open-project')} aria-pressed={picked.length || pickMode ? sel.has(r.key) : undefined} onClick={(e) => click(e, r)}
                aria-label={tx(picked.length || pickMode ? 'Velg «{name}»' : 'Åpne «{name}»', { name: r.name })} style={{ backgroundImage: r.thumb ? `url("${r.thumb.replace(/["\\\n]/g, '')}")` : 'none' }}>
                {!r.thumb && p.preview?.(r, prefs.view)}
              </button>
              <label className={s.tick}><input type="checkbox" checked={sel.has(r.key)} onClick={(e) => { if (e.shiftKey) { e.preventDefault(); range(r.key) } }} onChange={() => toggle(r.key)} aria-label={tx('Velg «{name}»', { name: r.name })} {...at('pick')} /></label>
              <span className={s.text} onClick={(e) => click(e, r)}>
                <span className={st.name} title={r.name}>{r.name}</span>
                <span className={st.meta}>{p.status(r)}</span>
              </span>
              <span className={`${st.meta} ${s.date}`}>{when(r.updated)}</span>
              <button type="button" className={`${st.iconBtn} ${s.more}`} aria-label={tx('Handlinger for «{name}»', { name: r.name })} title={tx('Handlinger')} {...at('file-menu')} onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect()
                setMenu({ x: b.left, y: b.bottom + 4, items: rowMenu(r), label: r.name })
              }}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></button>
              {p.below?.(r)}
            </div>
          ))}
        </div>}
      </div>
      {p.foot}

      {band && <div className={s.band} style={{ left: band.x, top: band.y, width: band.w, height: band.h }} />}
      {dnd.over === 'files' && <div className={s.dropHint} aria-hidden="true">{tx('Slipp prosjektfilen her')}</div>}
      {busy && <div className={s.busy} role="status">{tx('Arbeider …')}</div>}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} label={menu.label} onClose={() => setMenu(null)} />}
      {ask && <AskName ask={ask} px={px} ok={tx('Lagre')} cancel={tx('Avbryt')} onClose={() => setAsk(null)} />}
      {moving && <FileDialog label={w.move ?? tx('Flytt')} onClose={() => setMoving(null)}>
        <div className={s.targets} {...at('move-list')}>
          {[...(w.outside === null ? [] : [{ name: null, label: w.outside ?? tx('Utenfor mapper'), full: false }]), ...p.groups].map(({ name: f, label, full }: { name: string | null; label?: string; full?: boolean }) => (
            <button key={f ?? ''} type="button" className={s.folder} disabled={full || moving.every((r) => (r.folder ?? null) === f)} onClick={() => { const l = moving; setMoving(null); p.move?.(l, f) }} {...at('move-to', f ?? '')}>
              <Icon name="folder" size={20} /><span className={s.folderName}>{label ?? f}</span>
            </button>
          ))}
        </div>
        <div className={s.dialogFoot}>
          <button type="button" className={st.quiet} onClick={() => setMoving(null)}>{tx('Avbryt')}</button>
          {folders && <button type="button" className={st.primary} onClick={() => { const l = moving; setMoving(null); newFolder(l) }} {...at('move-new')}>{tx('Ny mappe')} …</button>}
        </div>
      </FileDialog>}
    </div>
  )
}
