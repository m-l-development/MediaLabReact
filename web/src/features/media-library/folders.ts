import type { Asset } from '../../domain/asset'

/** Mappene i «Dine medier»: navnelisten ligger i `settings` i brukerens egen nettleserdatabase, og filene har `folder`. */
export const FOLDERS_KEY = 'media.folders'

/** Rydder navnet; null = ikke et gyldig navn. */
export function folderName(input: string): string | null {
  const clean = [...input].map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').replace(/\s+/g, ' ').trim().slice(0, 100)
  return clean || null
}
export const sameFolder = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Alle mapper i alfabetisk rekkefølge, også en som bare finnes på filene (så ingen fil blir usynlig). */
export function allFolders(stored: readonly string[] | undefined, assets: readonly Asset[]): string[] {
  const set = new Set(stored ?? [])
  for (const a of assets) if (a.folder) set.add(a.folder)
  return [...set].sort((a, b) => a.localeCompare(b, 'nb', { numeric: true }))
}

/** Det som vises: innholdet i mappen, eller filene utenfor mapper. Søk går på tvers av alle mapper. */
export function inView(rows: readonly Asset[], folder: string | null, searching: boolean): Asset[] {
  return searching ? [...rows] : rows.filter((a) => (a.folder ?? null) === folder)
}
