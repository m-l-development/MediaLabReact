import type { CloudAdapter } from '../../services/projects/cloud-sync'
import { same } from '../../shared/lib/merge3'
import { mergeCampaign, type Conflict } from './merge'
import { CAMPAIGN_SCHEMA, type Campaign, type Group, type Page } from './model'

/**
 * Kampanjen i skyformatet (plan-sky §2.2): én del per side, maske og gruppe, så en endring på én side bare sender den ene
 * siden. Skisser og lokale versjoner følger ikke med (skyen har sin egen, felles versjonshistorikk).
 */
interface Body { head: string; groups: string[]; pages: string[] }
type Head = Pick<Campaign, 'v' | 'id' | 'name' | 'folder' | 'cat' | 'event' | 'thread' | 'created'>
const MASK = '#'

export const CAMPAIGN_CLOUD: CloudAdapter<Campaign, Conflict> = {
  schema: CAMPAIGN_SCHEMA,
  tool: 'campaign-studio',
  nameOf: (c) => c.name,
  folderOf: (c) => c.folder,

  async encode(c, put): Promise<Body> {
    const head: Head = { v: c.v, id: c.id, name: c.name, folder: c.folder, cat: c.cat, event: c.event, created: c.created, ...(c.thread ? { thread: c.thread } : {}) }
    const groups: string[] = []
    for (const g of c.groups) groups.push(await put(JSON.stringify(g)))
    const pages: string[] = []
    for (const p of c.pages) {
      const masks: Record<string, string> = {}
      for (const [k, v] of Object.entries(p.stored.masks)) masks[k] = MASK + (await put(v))
      pages.push(await put(JSON.stringify({ ...p, stored: { ...p.stored, thumb: '', masks } })))
    }
    return { head: await put(JSON.stringify(head)), groups, pages }
  },

  decode(body, get) {
    const b = body as Body
    const groups = b.groups.map((r) => JSON.parse(get(r)) as Group)
    const pages = b.pages.map((r) => {
      const p = JSON.parse(get(r)) as Page
      const masks = Object.fromEntries(Object.entries(p.stored.masks).map(([k, v]) => [k, v.startsWith(MASK) ? get(v.slice(1)) : v]))
      return { ...p, stored: { ...p.stored, masks } }
    })
    return { ...(JSON.parse(get(b.head)) as Head), groups, pages, versions: [], rev: 0, updated: 0 }
  },

  merge(base, mine, theirs, choice) {
    // uten grunnlag: sider og grupper som bare finnes på én side, beholdes alltid, og felt som er ulike, blir en konflikt
    // (vi vet ikke hvem som endret dem)
    const x = '\u0000'
    const none = (): Campaign => ({
      ...theirs, pages: [], groups: [], name: x, folder: x, cat: x, thread: x as unknown as null,
      event: Object.fromEntries(Object.keys(theirs.event).map((k) => [k, x])) as unknown as Campaign['event'],
    })
    const r = mergeCampaign(base ?? none(), mine, theirs, choice)
    return { doc: r.doc, conflicts: r.conflicts, foreign: r.foreign }
  },

  keepLocal(theirs, local) {
    const mine = new Map(local.pages.map((p) => [p.id, p]))
    const bare = (p: Page) => ({ ...p, stored: { ...p.stored, thumb: '' } })
    const pages = theirs.pages.map((p) => {
      const m = mine.get(p.id)
      return !p.stored.thumb && m?.stored.thumb && same(bare(p), bare(m)) ? m : p
    })
    const have = new Set(theirs.versions.map((v) => v.id))
    return { ...theirs, id: local.id, pages, versions: [...theirs.versions, ...local.versions.filter((v) => !have.has(v.id))], rev: local.rev + 1, updated: Date.now() }
  },
}
