import { folderName } from '../media-library/folders'

/** Mapper for verktøy der prosjektet selv ikke har et felt for det: navnene, og mappen til hvert prosjekt (ID → navn). */
export interface FolderMap { names: string[]; of: Record<string, string> }
export const FOLDERS = (tool: string) => `${tool}.folders`

export function cleanFolders(v: unknown): FolderMap {
  const r = (v && typeof v === 'object' ? v : {}) as { names?: unknown; of?: unknown }
  const names = Array.isArray(r.names) ? r.names.filter((x): x is string => typeof x === 'string' && !!folderName(x)) : []
  const of: Record<string, string> = {}
  if (r.of && typeof r.of === 'object') for (const [k, x] of Object.entries(r.of)) if (typeof x === 'string' && folderName(x)) of[k] = x
  return { names, of }
}

/** Legger prosjektene i mappen (null = ut av mappen de er i). */
export function assign(m: FolderMap, ids: readonly string[], folder: string | null): FolderMap {
  const of = { ...m.of }
  for (const id of ids) {
    if (folder === null) delete of[id]
    else of[id] = folder
  }
  return { ...m, of }
}
