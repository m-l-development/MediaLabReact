import { sameFolder } from '../media-library/folders'

/** Reglene i filoversikten, felles for Campaign, Photo, Thumbnail og Motion. */
export type SortKey = 'updated' | 'name' | 'size'
export interface Sort { key: SortKey; desc: boolean }

export interface BrowserRow {
  key: string
  name: string
  /** Mappen (Campaign, Motion) eller kategorien (Photo, Thumbnail). */
  folder: string | null
  /** Navnet på gruppen når `folder` er en ID. */
  folderLabel?: string
  updated: number
  thumb: string
  /** Sider eller varighet; null = ikke kjent. */
  size?: number | null
  /** Annet søket skal treffe (kategori, eier). */
  words?: string
  /** Kan ikke flyttes (delt: mappen hører til eieren). */
  fixed?: boolean
  /** Kan ikke få nytt navn (bare lesetilgang). */
  readOnly?: boolean
}

/** Mapper i alfabetisk rekkefølge: de brukeren har laget, og de som står på prosjektene. */
export function folderList(stored: readonly string[], rows: readonly BrowserRow[]): string[] {
  const out: string[] = []
  for (const f of [...stored, ...rows.map((r) => r.folder)]) if (f && !out.some((x) => sameFolder(x, f))) out.push(f)
  return out.sort((a, b) => a.localeCompare(b, 'nb', { numeric: true }))
}

const inFolder = (r: BrowserRow, folder: string | null) => (folder === null ? r.folder === null : r.folder !== null && sameFolder(r.folder, folder))
/** Det som vises. `folder` undefined = alt samlet. Søk går på tvers av mapper og treffer navn, mappe og `words`. */
export function visibleRows<R extends BrowserRow>(rows: readonly R[], o: { folder?: string | null; text: string; sort: Sort }): R[] {
  const words = o.text.trim().toLocaleLowerCase('nb').split(/\s+/).filter(Boolean)
  const hit = (r: R) => {
    const t = [r.name, r.folderLabel ?? r.folder, r.words].filter(Boolean).join(' ').toLocaleLowerCase('nb')
    return words.every((w) => t.includes(w))
  }
  const { folder } = o
  const name = (a: R, b: R) => a.name.localeCompare(b.name, 'nb', { numeric: true })
  const by: Record<SortKey, (a: R, b: R) => number> = { name, updated: (a, b) => a.updated - b.updated, size: (a, b) => (a.size ?? -1) - (b.size ?? -1) }
  return rows.filter(words.length ? hit : (r) => folder === undefined || inFolder(r, folder)).sort((a, b) => (o.sort.desc ? -1 : 1) * by[o.sort.key](a, b) || name(a, b) || (a.key < b.key ? -1 : 1))
}
export const countIn = (rows: readonly BrowserRow[], folder: string) => rows.filter((r) => inFolder(r, folder)).length

/** Shift+klikk: alt fra det forrige valget til dette. */
export function rangeKeys(rows: readonly BrowserRow[], from: string | null, to: string): string[] {
  const a = rows.findIndex((r) => r.key === from), b = rows.findIndex((r) => r.key === to)
  if (b < 0) return []
  return rows.slice(a < 0 ? b : Math.min(a, b), Math.max(a, b) + 1).map((r) => r.key)
}

/** Kopiert eller klippet ut (Ctrl+C / Ctrl+X). Lever så lenge appen er åpen. */
export interface FileClip { id: string; keys: string[]; cut: boolean }
let held: FileClip | null = null
export const fileClip = (id: string): FileClip | null => (held?.id === id ? held : null)
export function setFileClip(v: FileClip | null): void {
  held = v
}
