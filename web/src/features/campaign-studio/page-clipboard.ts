import { uid } from '../photo-design/engine/model'
import { copyPage, groupOf, themeIn, type Campaign, type Group, type Page } from './model'

/**
 * Kopierte kampanjesider (Ctrl/⌘+C, X, V og menyene). Sidene er øyeblikksbilder: de kan limes inn flere ganger, også i en
 * annen kampanje, og de endres ikke om originalen redigeres eller slettes. Gjelder bare arbeidsområdet (brukeren) som kopierte.
 */
export interface PageClip {
  /** Arbeidsområdets prosjektlager: et annet arbeidsområde (en annen bruker) ser ikke utklippet. */
  owner: object
  stamp: string
  campaignId: string
  pages: Page[]
  /** Gruppene i kampanjen sidene kom fra (malen følger med til en annen kampanje). */
  groups: Group[]
}

let clip: PageClip | null = null

export const setPageClip = (c: PageClip | null): void => {
  clip = c
}
export const pageClip = (owner: object): PageClip | null => (clip?.owner === owner ? clip : null)

/** «Forside» → «Forside (kopi)» → «Forside (kopi 2)» når navnet er i bruk; ellers uendret (f.eks. etter «Klipp ut»). */
export function freeName(name: string, used: ReadonlySet<string>): string {
  if (!used.has(name)) return name
  const base = name.replace(/ \(kopi(?: \d+)?\)$/, '')
  for (let i = 1; ; i++) {
    const tail = i === 1 ? ' (kopi)' : ` (kopi ${i})`
    const n = base.slice(0, 80 - tail.length) + tail
    if (!used.has(n)) return n
  }
}

const sameGroup = (a: Group, b: Group) => JSON.stringify({ ...a, id: '', name: '' }) === JSON.stringify({ ...b, id: '', name: '' })

/** Kampanjen med utklippet satt inn etter siden `after` (null = sist), og ID-ene til de nye sidene. */
export function insertClip(c: Campaign, k: PageClip, after: string | null): { doc: Campaign; ids: string[] } {
  const groups = [...c.groups]
  const map = new Map<string, string>()
  const groupFor = (p: Page): string => {
    const src = groupOf({ groups: k.groups }, p)
    const known = map.get(src.id)
    if (known) return known
    const own = k.campaignId === c.id ? groups.find((g) => g.id === src.id) : groups.find((g) => sameGroup(g, src))
    // gruppen er slettet, eller kampanjen har ikke malen: gruppen følger med siden
    const id = own ? own.id : groups.some((g) => g.id === src.id) ? uid('g') : src.id
    if (!own) groups.push({ ...structuredClone(src), id })
    map.set(src.id, id)
    return id
  }
  const used = new Set(c.pages.map((p) => p.name))
  const add = k.pages.map((p) => {
    const name = freeName(p.name, used)
    used.add(name)
    const n: Page = { ...copyPage(p, name), groupId: groupFor(p) }
    // identiteten siden har, må finnes i kampanjen den limes inn i
    const lay = n.layout
    if (lay?.themeId && !themeIn({ groups }, lay.themeId, lay.theme)) {
      const th = themeIn({ groups: k.groups }, lay.themeId)
      if (th) n.layout = { ...lay, theme: structuredClone(th) }
    }
    return n
  })
  const at = after ? c.pages.findIndex((p) => p.id === after) + 1 : 0
  const pages = [...c.pages]
  pages.splice(at || pages.length, 0, ...add)
  return { doc: { ...c, groups, pages }, ids: add.map((p) => p.id) }
}
