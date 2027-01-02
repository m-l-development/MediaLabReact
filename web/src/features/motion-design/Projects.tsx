'use no memo'
// Leser fra kontrolleren (c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { dialogs } from '../../shared/ui/dialogs'
import { useCallback, useEffect, useState } from 'react'
import { useWorkspace } from '../../app/workspace-factory'
import st from '../../shared/ui/Start.module.css'
import { FileBrowser } from '../file-browser/FileBrowser'
import { assign, cleanFolders, FOLDERS, type FolderMap } from '../file-browser/folder-map'
import { download, each, type OpResult } from '../file-browser/ops'
import { folderList, type BrowserRow } from '../file-browser/rows'
import { TrashButton, TrashView, useLocalTrash, type Trashed } from '../file-browser/trash'
import { useTx as useFileTx } from '../file-browser/texts'
import { useFileDrop, useRun } from '../file-browser/use-files'
import { sameFolder } from '../media-library/folders'
import { fileBase, type MotionController, type MState } from './controller'
import { fmtD, FORMATS, uid, type Project } from './engine/model'
import { pack } from './engine/packfile'
import { cardCanvas, lookOf, posterMade, queuePoster } from './poster'
import type { MdEntry, MdStored } from './repo'
import type { Phrase, Tx } from './texts'
import s from './MotionDesign.module.css'

const css = (u: string) => (u ? `url("${u.replace(/["\\\n]/g, '')}")` : 'none')

/** Er miniatyren (data-URL) nesten helt mørk/ensfarget? Eldre prosjekter kan ha en svart miniatyr (f.eks. lagret på iPhone). */
const darkMemo = new Map<string, boolean>()
function useDarkThumb(u: string): boolean | null {
  const [v, setV] = useState<{ u: string; dark: boolean } | null>(() => (darkMemo.has(u) ? { u, dark: darkMemo.get(u) as boolean } : null))
  useEffect(() => {
    if (!u || darkMemo.has(u)) return
    let live = true
    const im = new Image()
    im.onload = () => {
      const k = cardCanvas({ w: im.naturalWidth || 1, h: im.naturalHeight || 1 })
      let dark = false
      if (k) {
        k.g.drawImage(im, 0, 0, k.c.width, k.c.height)
        dark = !lookOf(k.g.getImageData(0, 0, k.c.width, k.c.height).data)
      }
      darkMemo.set(u, dark)
      if (live) setV({ u, dark })
    }
    im.onerror = () => { darkMemo.set(u, true); if (live) setV({ u, dark: true }) }
    im.src = u
    return () => { live = false }
  }, [u])
  if (!u) return true
  return v && v.u === u ? v.dark : (darkMemo.get(u) ?? null)
}

/** Prosjektkortets bilde: miniatyren, ellers et bilde tegnet fra det lagrede prosjektet. Bare et tomt prosjekt får reserven (format og varighet). */
function CardThumb({ c, e, ratio, small }: { c: MotionController; e: MdEntry; ratio: string; small: boolean }) {
  const key = `${e.id}:${e.updated}`
  const bad = useDarkThumb(e.thumb)
  const [got, setGot] = useState<{ key: string; u: string | null } | null>(null)
  const { repo, files } = c.store
  useEffect(() => {
    if (!bad || posterMade(key) !== undefined) return
    let live = true
    void queuePoster(key, () => repo.peek(e.id), (id) => files.open(id), () => live).then((u) => { if (live) setGot({ key, u }) })
    return () => { live = false }
  }, [bad, key, e.id, repo, files])
  const own = got?.key === key ? got.u : posterMade(key)
  const thumb = bad ? (own ?? '') : e.thumb
  const dark = bad ? !own : bad
  const dur = fmtD(e.dur)
  if (dark) {
    return (
      <span className={`${s.cardPic} ${s.cardFallback}`} data-thumb="fallback">
        <svg width={small ? 20 : 34} height={small ? 20 : 34} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="none" /></svg>
        {!small && <span>{ratio} · {dur}</span>}
      </span>
    )
  }
  return <span className={s.cardPic} data-thumb={dark === false ? 'image' : 'loading'} style={{ backgroundImage: css(thumb) }} />
}

interface Row extends BrowserRow { e: MdEntry }
const NONE: FolderMap = { names: [], of: {} }
const KEY = FOLDERS('motion')

/** «Dine prosjekter» i Motion: den felles filoversikten. Mappene ligger i innstillingene, så selve prosjektet røres ikke av en flytting. */
export function Projects({ c, S, tx }: { c: MotionController; S: MState; tx: Tx }) {
  const ft = useFileTx()
  const { projects, settings } = useWorkspace()
  const { repo, files } = c.store
  const [map, setMap] = useState<FolderMap>(NONE)
  const [folder, setFolder] = useState<string | null>(null)
  const load = useCallback(() => settings.get<unknown>(KEY).then((v) => setMap(cleanFolders(v)), () => undefined), [settings])
  useEffect(() => {
    void load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])
  const change = async (fn: (m: FolderMap) => FolderMap) => setMap(await settings.update<FolderMap>(KEY, (v) => fn(cleanFolders(v))))

  const rows: Row[] = S.entries.map((e) => ({ key: e.id, name: e.name, folder: map.of[e.id] ?? null, updated: e.updated, thumb: '', size: e.dur, e }))
  const folders = folderList(map.names, rows)
  const flash = (t: string) => c.flash(t as Phrase)
  const { busy, run } = useRun({ flash, after: () => c.refresh() })
  const drop = useFileDrop('motion', rows, busy)
  const docOf = (p: Trashed) => (p.doc as Partial<MdStored>).project
  const trash = useLocalTrash('motion-design', async (p) => {
    await change((m) => assign(m, [p.id], null))
    // filene i prosjektmappen blir liggende; koblingen slippes når ingen andre prosjekter bruker den
    const id = docOf(p)?.id
    const used = [...(await projects.list('motion-design')), ...(await projects.listTrash('motion-design'))].some((x) => docOf(x)?.id === id)
    if (id && !used) await files.forget({ id })
  })
  const ids = (l: readonly Row[]) => l.map((r) => r.key)
  const all = (n: number): OpResult => ({ ok: n, kept: [], error: null })

  const move = (list: readonly Row[], f: string | null) => void run(async () => {
    const l = list.filter((r) => r.folder !== f)
    await change((m) => assign(m, ids(l), f))
    return all(l.length)
  }, (n) => (f === null ? ft('{n} flyttet ut av mappen.', { n }) : ft('{n} flyttet til «{name}».', { n, name: f })))
  const duplicate = (list: readonly Row[], f?: string | null) => void run(() => each(list, async (r) => {
    const p = await repo.open(r.key)
    // prosjektmappen hører til originalen: en kopi uten filene ville vært tom
    const at = await files.status(p)
    if (at.folder && at.inBrowser < p.media.length) return false
    const id = await repo.save(null, { ...p, id: uid('p'), name: `${r.name} (${ft('kopi')})` })
    const to = f === undefined ? r.folder : f
    if (to !== null) await change((m) => assign(m, [id], to))
    return true
  }), (n) => ft('{n} kopiert.', { n }), (names) => ft('Ikke kopiert: {names}. Filene ligger bare i prosjektmappen på PC-en.', { names }))
  const rename = (r: Row, name: string) => void run(() => each([r], async () => {
    const p: Project = { ...(await repo.open(r.key)), name }
    await repo.save(r.key, p)
    await files.writeProject(p).catch(() => false)
  }), () => ft('Navnet er endret.'))
  async function remove(list: readonly Row[]) {
    const [one] = list
    if (!one || !await dialogs.confirm(list.length === 1 ? ft('Slette «{name}»? Du kan hente tilbake fra papirkurven i 30 dager.', { name: one.name }) : ft('Slette {n} prosjekter? De ligger i papirkurven i 30 dager og kan hentes tilbake.', { n: list.length }))) return
    // mappen i oversikten og koblingen til prosjektmappen på PC-en beholdes til prosjektet slettes for godt
    void run(() => each(list, (x) => repo.remove(x.key)), (n) => ft('{n} slettet.', { n }), (names) => ft('Ikke slettet: {names}.', { names }))
  }
  async function restore(p: Trashed): Promise<boolean> {
    if (!(await projects.restore(p.id))) return false
    // prosjektmappen er åpnet på nytt i mellomtiden: to prosjekter skal ikke skrive i samme mappe
    const doc = await repo.open(p.id)
    if (S.entries.some((e) => e.id !== p.id && e.docId === doc.id)) await repo.save(p.id, { ...doc, id: uid('p') })
    return true
  }
  /** Én .motion-fil per prosjekt (ikke ZIP: videoene er store og skal ikke leses inn i minnet samlet). */
  const save = (list: readonly Row[]) => void run(() => each(list, async (r) => {
    const p = await repo.open(r.key)
    let lost = false
    const b = await pack(p, async (id) => {
      const blob = await files.open(id)
      if (!blob) {
        lost = true
        return null
      }
      return { blob, name: (await files.name(id)) ?? p.media.find((x) => x.id === id)?.name ?? 'fil' }
    })
    // en prosjektfil uten alle videoene skal ikke se ut som en hel kopi
    if (lost) return false
    download(b, `${fileBase(p)}.motion`)
    return true
  }), (n) => ft('{n} lastet ned som prosjektfil.', { n }), (names) => ft('Ikke lastet ned: {names}. Noen av filene er ikke tilgjengelige her.', { names }))
  // også prosjektene i papirkurven, så en fjernet mappe ikke dukker opp igjen med dem
  const inside = (f: string) => Object.keys(map.of).filter((id) => sameFolder(map.of[id] ?? '', f))
  const renameFolder = (f: string, n: string) => void run(async () => {
    await change((m) => ({ ...assign(m, inside(f), n), names: [...m.names.filter((x) => !sameFolder(x, f)), n] }))
    if (folder !== null) setFolder(n)
    return all(1)
  }, () => ft('Mappen har fått nytt navn.'))
  async function removeFolder(f: string) {
    if (!await dialogs.confirm(ft('Fjerne mappen «{name}»? Prosjektene i den slettes ikke, men legges utenfor mappen.', { name: f }))) return
    void run(async () => {
      await change((m) => ({ ...assign(m, inside(f), null), names: m.names.filter((x) => !sameFolder(x, f)) }))
      setFolder(null)
      return all(1)
    }, () => ft('Mappen er fjernet.'))
  }

  const ratio = (e: MdEntry) => FORMATS.find((x) => x.k === e.fmt)?.ratio ?? `${e.w}×${e.h}`
  if (trash.open) return <TrashView trash={trash} id="motion" px="md" thumb={(p) => docOf(p)?.thumb ?? ''} many={(n) => ft('{n} prosjekter', { n })} run={run} busy={busy} flash={flash} restore={restore} />
  if (!rows.length && !trash.items.length) return null
  return (
    <section className={st.section}>
      <h2 className={st.h2}>{tx('Dine prosjekter')}</h2>
      <FileBrowser<Row> id="motion" px="md" rows={rows} groups={folders.map((name) => ({ name }))} folder={folder}
        words={{ search: ft('Søk i prosjektene'), title: tx('Dine prosjekter'), many: (n) => ft('{n} prosjekter', { n }), size: ft('Varighet'), move: ft('Flytt til mappe') }}
        ready busy={busy} drop={drop} flash={flash} attrs={(r) => ({ 'data-project': r.key })} open={(r) => void c.openEntry(r.e)}
        status={({ e, folder: f }) => [ratio(e), fmtD(e.dur), folder === null ? f : ''].filter(Boolean).join(' · ')}
        preview={({ e }, view) => <CardThumb c={c} e={e} ratio={ratio(e)} small={view === 'list'} />}
        move={move} duplicate={duplicate} rename={rename} save={save} remove={remove} tools={<TrashButton trash={trash} px="md" drop={drop} remove={remove} />}
        folders={{ shown: true, go: setFolder, create: (n, l) => void change((m) => ({ ...assign(m, ids(l), n), names: [...m.names, n] })).catch(() => flash(ft('Kunne ikke lagre. Prøv igjen.'))), rename: renameFolder, remove: removeFolder }}
        newItem={{ label: tx('Nytt prosjekt'), onSelect: () => c.newProject() }}
        onFiles={(l) => { const f = l.find((x) => /\.motion$/i.test(x.name)) ?? l[0]; if (f) void c.openProjectFile(f) }}
        empty={(searching) => <p className={st.note}>{ft(searching ? 'Ingen treff.' : 'Ingen prosjekter her. Dra et prosjekt hit, eller trykk «Nytt prosjekt».')}</p>} />
    </section>
  )
}
