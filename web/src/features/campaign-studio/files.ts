import type { CloudProjectMeta } from '../../services/cloud-projects'
import type { BrowserRow } from '../file-browser/rows'
import type { Trashed } from '../file-browser/trash'
import type { CEntry } from './controller'
import type { Campaign } from './model'

/** Filoversikten i Campaign: kampanjene på enheten og i skyen som én liste (samme kampanje står aldri to ganger). */
export const CAMPAIGN_FOLDERS_KEY = 'campaign.folders'

export type Place = 'all' | 'device' | 'cloud' | 'shared' | 'trash'

export interface FileRow extends BrowserRow {
  /** Kategori. Nøkkelen er skyprosjektets ID når det finnes, ellers den lokale. */
  cat: string | null
  /** Sider; null = bare i skyen (innholdet er ikke hentet). */
  size: number | null
  local: CEntry | null
  cloud: CloudProjectMeta | null
  /** Delt med meg (en annen eier den). Mappen er eierens, så den vises og endres ikke her. */
  shared: boolean
  /** Koblet til et skyprosjekt som er slettet, eller ikke lenger er delt med meg: finnes bare her nå. */
  lost?: boolean
  /** Slettet på denne enheten, og ligger i papirkurven her. */
  here?: Trashed
}

const extra = (shared: boolean, role: string | null | undefined, ...words: (string | null | undefined)[]) => ({ shared, fixed: shared, readOnly: role === 'viewer', words: words.filter(Boolean).join(' ') })

/** `asked`: skyprosjektene som var koblet hit da skylisten ble hentet. Står et av dem ikke i listen, er det borte (et nyere kan være lastet opp etterpå). */
export function fileRows(list: readonly CEntry[], cloud: readonly CloudProjectMeta[] | null, asked: readonly string[] = []): FileRow[] {
  const known = new Set(asked)
  const meta = new Map((cloud ?? []).map((m) => [m.id, m]))
  const used = new Set<string>()
  const rows: FileRow[] = list.map((e) => {
    // en ny kopi av samme skyprosjekt skal ikke finnes; skulle den det, vises begge
    const m = e.cloud && !used.has(e.cloud) ? meta.get(e.cloud) ?? null : null
    if (m) used.add(m.id)
    const lost = !!cloud && !!e.cloud && !meta.has(e.cloud) && known.has(e.cloud)
    const other = m ? !m.mine : !!e.cloud && !!e.role && e.role !== 'owner'
    const shared = other && !lost
    // endret på en annen enhet og ikke hentet hit ennå: navnet og mappen er de i skyen
    const now = m && m.version > e.ver ? m : e
    return { key: m?.id ?? e.id, name: now.name, folder: other ? null : now.folder, cat: e.cat, size: e.pages, updated: Math.max(e.updated, m ? Date.parse(m.updated_at) || 0 : 0), thumb: e.thumb, local: e, cloud: m, ...extra(shared, m?.role ?? e.role, e.cat, shared ? m?.owner_name : ''), fixed: other, ...(lost ? { lost } : {}) }
  })
  for (const m of cloud ?? []) {
    if (!used.has(m.id)) rows.push({ key: m.id, name: m.name, folder: m.mine ? m.folder : null, cat: null, size: null, updated: Date.parse(m.updated_at) || 0, thumb: '', local: null, cloud: m, ...extra(!m.mine, m.role, m.mine ? '' : m.owner_name) })
  }
  return rows
}

/** Papirkurven: kampanjene som er slettet på denne enheten, og egne som er slettet i skyen. */
export function trashRows(trash: readonly CloudProjectMeta[] | null, here: readonly Trashed[]): FileRow[] {
  // slettet både i skyen og her: én rad, og «Hent tilbake» henter begge (versjonene ligger bare i kopien her)
  const left = new Map((trash ?? []).filter((m) => m.mine).map((m) => [m.id, m]))
  const mine = here.map((p): FileRow => {
    const pages = (p.doc as Partial<Campaign>).pages ?? []
    const m = (p.cloud && left.get(p.cloud.id)) || null
    if (m) left.delete(m.id)
    return { key: p.id, name: p.name, folder: null, cat: null, size: pages.length, updated: p.trashedAt ?? 0, thumb: pages[0]?.stored?.thumb ?? '', local: null, cloud: m, here: p, ...extra(false, null) }
  })
  return mine.concat([...left.values()].map((m) => ({ key: m.id, name: m.name, folder: null, cat: null, size: null, updated: Date.parse(m.deleted_at ?? m.updated_at) || 0, thumb: '', local: null, cloud: m, ...extra(false, null) })))
}

export function inPlace(rows: readonly FileRow[], place: Place): FileRow[] {
  return rows.filter((r) => (place === 'device' ? !!r.local : place === 'cloud' ? (!!r.cloud || (!!r.local?.cloud && !r.lost)) && !r.shared : place === 'shared' ? r.shared : true))
}

/** De valgte slik de er i skyen akkurat nå. En som bare lå i skyen og er borte, faller ut. */
export function nowInCloud(rows: readonly FileRow[], cloud: readonly CloudProjectMeta[], asked: readonly string[]): FileRow[] {
  const local = new Set(rows.flatMap((r) => (r.local ? [r.local.id] : []))), only = new Set(rows.flatMap((r) => (!r.local && r.cloud ? [r.cloud.id] : [])))
  return fileRows(rows.flatMap((r) => (r.local ? [r.local] : [])), cloud, asked).filter((r) => (r.local ? local.has(r.local.id) : !!r.cloud && only.has(r.cloud.id)))
}

/** Kan være i skyen, men vi vet det ikke (skyen svarte ikke). */
export const unsure = (r: FileRow): boolean => !!r.local?.cloud && !r.cloud && !r.lost

/**
 * Hva «Slett» gjør med hver kampanje. `trash`: egen i skyen (papirkurven der i 30 dager). `gone`: finnes bare her, eller vi
 * vet ikke om skyen har den (papirkurven på denne enheten i 30 dager). `here`: en annen eier den, så bare kopien her fjernes. `skip`: delt, og ikke på denne enheten.
 */
export function deletePlan(rows: readonly FileRow[], cloudOn: boolean): { trash: FileRow[]; gone: FileRow[]; here: FileRow[]; skip: FileRow[] } {
  const p = { trash: [] as FileRow[], gone: [] as FileRow[], here: [] as FileRow[], skip: [] as FileRow[] }
  for (const r of rows) {
    if (cloudOn && r.cloud) (r.cloud.mine ? p.trash : r.local ? p.here : p.skip).push(r)
    else p.gone.push(r)
  }
  return p
}
