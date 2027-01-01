import type { CloudProjectMeta } from '../../services/cloud-projects'
import type { BrowserRow } from '../file-browser/rows'
import type { CEntry } from './controller'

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
}

const extra = (shared: boolean, role: string | null | undefined, ...words: (string | null | undefined)[]) => ({ shared, fixed: shared, readOnly: role === 'viewer', words: words.filter(Boolean).join(' ') })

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
    return { key: m?.id ?? e.id, name: now.name, folder: shared ? null : now.folder, cat: e.cat, size: e.pages, updated: Math.max(e.updated, m ? Date.parse(m.updated_at) || 0 : 0), thumb: e.thumb, local: e, cloud: m, ...extra(shared, m?.role ?? e.role, e.cat, shared ? m?.owner_name : '') }
  })
  for (const m of cloud ?? []) {
    if (!used.has(m.id)) rows.push({ key: m.id, name: m.name, folder: m.mine ? m.folder : null, cat: null, size: null, updated: Date.parse(m.updated_at) || 0, thumb: '', local: null, cloud: m, ...extra(!m.mine, m.role, m.mine ? '' : m.owner_name) })
  }
  return rows
}

export function trashRows(trash: readonly CloudProjectMeta[] | null): FileRow[] {
  return (trash ?? []).filter((m) => m.mine).map((m) => ({ key: m.id, name: m.name, folder: null, cat: null, size: null, updated: Date.parse(m.deleted_at ?? m.updated_at) || 0, thumb: '', local: null, cloud: m, ...extra(false, null) }))
}

export function inPlace(rows: readonly FileRow[], place: Place): FileRow[] {
  return rows.filter((r) => (place === 'device' ? !!r.local : place === 'cloud' ? (!!r.cloud || !!r.local?.cloud) && !r.shared : place === 'shared' ? r.shared : true))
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
