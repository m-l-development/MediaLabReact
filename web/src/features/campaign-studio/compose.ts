import { FORMATS, newDoc, uid, type Format, type ImageLayer, type PdDoc } from '../photo-design/engine/model'
import { adaptFormat } from './adapt'
import { buildPageFull, layoutById, variedSequence } from './layouts'
import { copyPage, eventValue, fillPage, newPage, type EventInfo, type Group, type Page, type PageLayout } from './model'
import { templateBuilt } from './remap'
import { themeById } from './themes'

/**
 * Nye sider: fra tema + layout, fra en annen mal (Photo-biblioteket eller egne maler), som kopi av en side (med eller
 * uten innhold) eller blank. Samme funksjoner lager forhåndsvisningene og sidene som opprettes, så det du ser, er det
 * du får (ingenting lages før du bekrefter).
 */
export type Choice =
  | { kind: 'theme'; themeId: string | null; layoutId: string }
  | { kind: 'template'; key: string; name: string; doc: PdDoc }
  | { kind: 'copy'; pageId: string; content: boolean }
  | { kind: 'blank' }

export const choiceKey = (c: Choice): string =>
  c.kind === 'theme' ? `theme:${c.themeId ?? '-'}:${c.layoutId}` : c.kind === 'template' ? `tpl:${c.key}` : c.kind === 'copy' ? `copy:${c.pageId}:${c.content ? 1 : 0}` : 'blank'

export const fmtByKey = (k: string | null | undefined): Format => FORMATS.find((f) => f.k === k) ?? (FORMATS[0] as Format)

/** Side fra tema + layout med arrangementsinformasjonen satt inn (tekstene måles med innholdet). */
function themedPage(themeId: string | null, layoutId: string, f: Pick<Format, 'w' | 'h'>, e: EventInfo, groupId: string, source: PageLayout['source'] = 'theme'): Page | null {
  const lay = layoutById(layoutId)
  if (!lay) return null
  const t = themeById(themeId)
  const probe = buildPageFull(t, lay, f)
  const texts: Record<string, string> = {}
  for (const [id, k] of Object.entries(probe.binds)) {
    const v = eventValue(e, k)
    if (v) texts[probe.info.slots[id] as string] = v
  }
  const b = Object.keys(texts).length ? buildPageFull(t, lay, f, { texts }) : probe
  const p = newPage(b.doc, lay.name, { groupId, layout: { ...b.info, source } })
  const applied: Record<string, string> = {}
  for (const [id, k] of Object.entries(b.binds)) {
    const v = eventValue(e, k)
    if (v) applied[id] = v
  }
  return { ...p, binds: b.binds, applied }
}

export function makePage(choice: Choice, f: Format, o: { groupId: string; event: EventInfo; pages?: readonly Page[] }): Page | null {
  if (choice.kind === 'theme') return themedPage(choice.themeId, choice.layoutId, f, o.event, o.groupId)
  if (choice.kind === 'template') {
    const b = templateBuilt(choice.doc, f, choice.key, choice.name)
    return fillPage(newPage(b.doc, choice.name, { groupId: o.groupId, layout: { ...b.info, source: 'template' } }), o.event)
  }
  if (choice.kind === 'copy') {
    const src = o.pages?.find((p) => p.id === choice.pageId)
    if (!src) return null
    const lay = src.layout
    if (!choice.content && lay?.source !== 'template' && lay?.layoutId && layoutById(lay.layoutId)) {
      const p = themedPage(lay.themeId, lay.layoutId, f, o.event, o.groupId, 'copy')
      return p ? { ...p, name: `${src.name} (ny)`.slice(0, 80) } : null
    }
    const c = copyPage(src)
    let doc = c.stored.doc
    if (doc.w !== f.w || doc.h !== f.h) doc = { ...adaptFormat(doc, f), id: doc.id }
    if (!choice.content) doc = { ...doc, layers: doc.layers.map((L) => (L.type === 'image' ? ({ ...L, src: null, mask: null } as ImageLayer) : L)) }
    return { ...c, groupId: o.groupId, stored: { ...c.stored, doc, thumb: '' }, layout: lay ? { ...lay, source: 'copy' } : { themeId: null, layoutId: null, source: 'copy', slots: {}, base: {} } }
  }
  const d = newDoc(f.w, f.h, 'blank')
  return newPage({ ...d, name: f.l }, f.l, { groupId: o.groupId, layout: { themeId: null, layoutId: null, source: 'blank', slots: {}, base: {} } })
}

// ---------- ny kampanje: grupper og fordeling ----------

export type RowMode = 'same' | 'varied' | 'choose'
export interface RowSpec {
  id: string
  /** Tema-ID, «blank» eller «template». */
  kind: 'theme' | 'blank' | 'template'
  themeId: string | null
  template: { key: string; name: string; doc: PdDoc } | null
  count: number
  mode: RowMode
  /** Layout for «samme layout» (og standard for «velg per side»). */
  layoutId: string
  /** «Velg per side»: layout per side. */
  perPage: string[]
  name: string
}

export const newRow = (themeId: string | null, count: number, mode: RowMode = 'varied'): RowSpec => ({ id: uid('r'), kind: themeId ? 'theme' : 'blank', themeId, template: null, count, mode, layoutId: 'forside-bilde', perPage: [], name: '' })

/** Layoutene i en rad, side for side. */
export function rowLayouts(r: RowSpec): string[] {
  if (r.mode === 'same') return Array.from({ length: r.count }, () => r.layoutId)
  if (r.mode === 'varied') return variedSequence(r.count)
  return Array.from({ length: r.count }, (_, i) => r.perPage[i] ?? r.layoutId)
}

/** Gruppene og sidene en fordeling gir (brukes både til forhåndsvisningen og til å opprette). */
export function planPages(rows: readonly RowSpec[], f: Format, e: EventInfo, names: { blank: string; template: string }): { groups: Group[]; pages: Page[] } {
  const groups: Group[] = []
  const pages: Page[] = []
  for (const r of rows) {
    if (r.count <= 0) continue
    const t = themeById(r.themeId)
    const g: Group = { id: uid('g'), name: (r.name.trim() || (r.kind === 'theme' && t ? t.name : r.kind === 'template' ? (r.template?.name ?? names.template) : names.blank)).slice(0, 80), themeId: r.kind === 'theme' ? (t?.id ?? null) : null, format: f.k }
    groups.push(g)
    const ls = rowLayouts(r)
    for (let i = 0; i < r.count; i++) {
      const choice: Choice = r.kind === 'theme' ? { kind: 'theme', themeId: g.themeId, layoutId: ls[i] as string } : r.kind === 'template' && r.template ? { kind: 'template', ...r.template } : { kind: 'blank' }
      const p = makePage(choice, f, { groupId: g.id, event: e })
      if (p) pages.push(p)
    }
  }
  return { groups, pages }
}
