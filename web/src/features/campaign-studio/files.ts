import type { CloudProjectMeta } from '../../services/cloud-projects'
import { sameFolder } from '../media-library/folders'
import type { CEntry } from './controller'

/** Filoversikten i Campaign: kampanjene på enheten og i skyen som én liste (samme kampanje står aldri to ganger). */
export const CAMPAIGN_FOLDERS_KEY = 'campaign.folders'

export type Place = 'all' | 'device' | 'cloud' | 'shared' | 'trash'
export type SortKey = 'updated' | 'name' | 'pages'
export interface Sort { key: SortKey; desc: boolean }

export interface FileRow {
  /** Skyprosjektets ID når det finnes, ellers den lokale. */
  key: string
  name: string
  /** Mappen hører til eieren; delte kampanjer ligger utenfor mapper hos andre. */
  folder: string | null
  cat: string | null
  /** null = bare i skyen (innholdet er ikke hentet). */
  pages: number | null
  updated: number
  thumb: string
  local: CEntry | null
  cloud: CloudProjectMeta | null
  /** Delt med meg (en annen eier den). */
  shared: boolean
}

export function fileRows(list: readonly CEntry[], cloud: readonly CloudProjectMeta[] | null): FileRow[] {
  const meta = new Map((cloud ?? []).map((m) => [m.id, m]))
  const used = new Set<string>()
  const rows: FileRow[] = list.map((e) => {
    // en ny kopi av samme skyprosjekt skal ikke finnes; skulle den det, vises begge
    const m = e.cloud && !used.has(e.cloud) ? meta.get(e.cloud) ?? null : null
    if (m) used.add(m.id)
    const shared = m ? !m.mine : !!e.cloud && !!e.role && e.role !== 'owner'
    // endret på en annen enhet og ikke hentet hit ennå: navnet og mappen er de i skyen
    const now = m && m.version > e.ver ? m : e
    return { key: m?.id ?? e.id, name: now.name, folder: shared ? null : now.folder, cat: e.cat, pages: e.pages, updated: Math.max(e.updated, m ? Date.parse(m.updated_at) || 0 : 0), thumb: e.thumb, local: e, cloud: m, shared }
  })
  for (const m of cloud ?? []) {
    if (!used.has(m.id)) rows.push({ key: m.id, name: m.name, folder: m.mine ? m.folder : null, cat: null, pages: null, updated: Date.parse(m.updated_at) || 0, thumb: '', local: null, cloud: m, shared: !m.mine })
  }
  return rows
}

export function trashRows(trash: readonly CloudProjectMeta[] | null): FileRow[] {
  return (trash ?? []).filter((m) => m.mine).map((m) => ({ key: m.id, name: m.name, folder: null, cat: null, pages: null, updated: Date.parse(m.deleted_at ?? m.updated_at) || 0, thumb: '', local: null, cloud: m, shared: false }))
}

export function inPlace(rows: readonly FileRow[], place: Place): FileRow[] {
  return rows.filter((r) => (place === 'device' ? !!r.local : place === 'cloud' ? (!!r.cloud || !!r.local?.cloud) && !r.shared : place === 'shared' ? r.shared : true))
}

/** Mapper i alfabetisk rekkefølge: de brukeren har laget, og de som står på kampanjene. */
export function folderList(stored: readonly string[], rows: readonly FileRow[]): string[] {
  const out: string[] = []
  for (const f of [...stored, ...rows.map((r) => r.folder)]) if (f && !out.some((x) => sameFolder(x, f))) out.push(f)
  return out.sort((a, b) => a.localeCompare(b, 'nb', { numeric: true }))
}

const inFolder = (r: FileRow, folder: string | null) => (folder === null ? r.folder === null : r.folder !== null && sameFolder(r.folder, folder))
/** Det som vises. Søk går på tvers av mapper og treffer navn, mappe, kategori og eier. */
export function visibleRows(rows: readonly FileRow[], o: { folder: string | null; text: string; sort: Sort }): FileRow[] {
  const words = o.text.trim().toLocaleLowerCase('nb').split(/\s+/).filter(Boolean)
  const hit = (r: FileRow) => {
    const t = [r.name, r.folder, r.cat, r.shared ? r.cloud?.owner_name : ''].filter(Boolean).join(' ').toLocaleLowerCase('nb')
    return words.every((w) => t.includes(w))
  }
  const name = (a: FileRow, b: FileRow) => a.name.localeCompare(b.name, 'nb', { numeric: true })
  const by: Record<SortKey, (a: FileRow, b: FileRow) => number> = { name, updated: (a, b) => a.updated - b.updated, pages: (a, b) => (a.pages ?? -1) - (b.pages ?? -1) }
  return rows.filter(words.length ? hit : (r) => inFolder(r, o.folder)).sort((a, b) => (o.sort.desc ? -1 : 1) * by[o.sort.key](a, b) || name(a, b) || (a.key < b.key ? -1 : 1))
}
export const countIn = (rows: readonly FileRow[], folder: string) => rows.filter((r) => inFolder(r, folder)).length

/** Shift+klikk: alt fra det forrige valget til dette. */
export function rangeKeys(rows: readonly FileRow[], from: string | null, to: string): string[] {
  const a = rows.findIndex((r) => r.key === from), b = rows.findIndex((r) => r.key === to)
  if (b < 0) return []
  return rows.slice(a < 0 ? b : Math.min(a, b), Math.max(a, b) + 1).map((r) => r.key)
}

/**
 * Hva «Slett» gjør med hver kampanje. `trash`: egen i skyen (papirkurv i 30 dager). `gone`: finnes bare her, eller vi vet
 * ikke om skyen har den. `here`: en annen eier den, så bare kopien her fjernes. `skip`: delt, og ikke på denne enheten.
 */
export function deletePlan(rows: readonly FileRow[], cloudOn: boolean): { trash: FileRow[]; gone: FileRow[]; here: FileRow[]; skip: FileRow[] } {
  const p = { trash: [] as FileRow[], gone: [] as FileRow[], here: [] as FileRow[], skip: [] as FileRow[] }
  for (const r of rows) {
    if (cloudOn && r.cloud) (r.cloud.mine ? p.trash : r.local ? p.here : p.skip).push(r)
    else p.gone.push(r)
  }
  return p
}

/** Kopiert eller klippet ut (Ctrl+C / Ctrl+X). Lever så lenge appen er åpen. */
export interface FileClip { keys: string[]; cut: boolean }
let held: FileClip | null = null
export const fileClip = (): FileClip | null => held
export function setFileClip(v: FileClip | null): void {
  held = v
}
