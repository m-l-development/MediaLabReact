import { FORMATS, newDoc, uid, type Format, type ImageLayer, type PdDoc } from '../photo-design/engine/model'
import { adaptFormat } from './adapt'
import { buildPageFull, defaultSequence, layoutById, themeFonts, TPL_LAYOUT, type BuildOpts } from './layouts'
import { copyPage, eventValue, fillPage, formatOf, newPage, themeOfPage, type EventInfo, type Group, type Page, type PageLayout } from './model'
import { identityOpts, pageIdentity, roleStylesOf, underlayEnabled } from './identity'
import { rebaseFormat, templateBuilt } from './remap'
import type { Theme, TplRef } from './themes'

/**
 * Nye sider: fra malens identitet + en layout, fra malens egen komposisjon, som kopi av en side (med eller uten innhold)
 * eller blank. Samme funksjoner lager forhåndsvisningene og sidene som opprettes, så det du ser, er det du får
 * (ingenting lages før du bekrefter).
 */
export type Choice =
  | { kind: 'theme'; theme: Theme | null; layoutId: string; /** malens dokument: siden får malens underlag (F-04) */ under?: PdDoc | null }
  | { kind: 'template'; key: string; name: string; doc: PdDoc; theme?: Theme | null }
  | { kind: 'copy'; pageId: string; content: boolean }
  | { kind: 'blank' }

export const choiceKey = (c: Choice): string =>
  c.kind === 'theme' ? `theme:${c.theme?.id ?? '-'}:${c.layoutId}` : c.kind === 'template' ? `tpl:${c.key}` : c.kind === 'copy' ? `copy:${c.pageId}:${c.content ? 1 : 0}` : 'blank'

export const fmtByKey = (k: string | null | undefined): Format => FORMATS.find((f) => f.k === k) ?? (FORMATS[0] as Format)

/** Valgt mal: hvor den kommer fra, identiteten (temaet) den gir, og malens eget dokument (null for innebygde). */
export interface TplPick { ref: TplRef; theme: Theme; doc: PdDoc | null }

export const pickKey = (p: Pick<TplPick, 'ref'> | null | undefined): string => (p ? `${p.ref.kind}:${p.ref.id}` : '')

/** Skriftene en mals sider bruker (temaets, og malens egen overskrift): lastes før bygging, så tekstene måles riktig. */
export function pickFonts(p: Pick<TplPick, 'theme' | 'doc'>): { font: string; weight: number }[] {
  const H = p.doc ? roleStylesOf(p.doc).heading?.layer : null
  return [...themeFonts(p.theme), ...(H ? [{ font: H.font, weight: H.weight }] : [])]
}

/** Valget for en layout-ID i en mals identitet (TPL_LAYOUT = malens egen komposisjon). */
export function choiceFor(p: TplPick, layoutId: string): Choice {
  if (layoutId === TPL_LAYOUT && p.doc) return { kind: 'template', key: pickKey(p), name: p.ref.name, doc: p.doc, theme: p.theme }
  return { kind: 'theme', theme: p.theme, layoutId: layoutId === TPL_LAYOUT ? 'forside-bilde' : layoutId, ...(p.doc && underlayEnabled() ? { under: p.doc } : {}) }
}

/** Gruppe for en mal (identiteten lagres som øyeblikksbilde, så gruppen virker selv om malen slettes). */
export function groupFor(p: TplPick | null, name: string, format?: string | null): Group {
  return {
    id: uid('g'), name: name.slice(0, 80), themeId: p?.theme.id ?? null, ...(format ? { format } : {}),
    ...(p ? { tpl: p.ref, ...(p.ref.kind === 'builtin' && p.theme.id === p.ref.id ? {} : { theme: p.theme }), ...(p.doc ? { tplDoc: p.doc } : {}) } : {}),
  }
}

/** Malen (identiteten) til en gruppe, eller null (uten mal). */
export function pickOfGroup(g: Group | null | undefined, builtin: (id: string) => Theme | null): TplPick | null {
  if (!g) return null
  const theme = g.theme ?? builtin(g.tpl?.id ?? g.themeId ?? '')
  if (!theme) return null
  return { ref: g.tpl ?? { kind: 'builtin', id: theme.id, name: theme.name }, theme, doc: g.tplDoc ?? null }
}

/** Side fra tema + layout med arrangementsinformasjonen satt inn (tekstene måles med innholdet). */
function themedPage(t: Theme | null, layoutId: string, f: Pick<Format, 'w' | 'h'>, e: EventInfo, groupId: string, source: PageLayout['source'] = 'theme', under?: PdDoc | null, ident?: BuildOpts | null): Page | null {
  const lay = layoutById(layoutId)
  if (!lay) return null
  const opts = ident ?? (under ? identityOpts(under, f) : undefined)
  const probe = buildPageFull(t, lay, f, undefined, opts)
  const texts: Record<string, string> = {}
  for (const [id, k] of Object.entries(probe.binds)) {
    const v = eventValue(e, k)
    if (v) texts[probe.info.slots[id] as string] = v
  }
  const b = Object.keys(texts).length ? buildPageFull(t, lay, f, { texts }, opts) : probe
  const p = newPage(b.doc, lay.name, { groupId, layout: { ...b.info, source } })
  const applied: Record<string, string> = {}
  for (const [id, k] of Object.entries(b.binds)) {
    const v = eventValue(e, k)
    if (v) applied[id] = v
  }
  return { ...p, binds: b.binds, applied }
}

export function makePage(choice: Choice, f: Format, o: { groupId: string; event: EventInfo; pages?: readonly Page[]; groups?: readonly Group[] }): Page | null {
  if (choice.kind === 'theme') return themedPage(choice.theme, choice.layoutId, f, o.event, o.groupId, 'theme', choice.under)
  if (choice.kind === 'template') {
    const b = templateBuilt(choice.doc, f, choice.key, choice.name)
    return fillPage(newPage(b.doc, choice.name, { groupId: o.groupId, layout: { ...b.info, source: 'template', themeId: choice.theme?.id ?? null } }), o.event)
  }
  if (choice.kind === 'copy') {
    const src = o.pages?.find((p) => p.id === choice.pageId)
    if (!src) return null
    const lay = src.layout
    if (!choice.content && lay?.source !== 'template' && lay?.layoutId && layoutById(lay.layoutId)) {
      const p = themedPage(themeOfPage({ groups: [...(o.groups ?? [])] }, src), lay.layoutId, f, o.event, o.groupId, 'copy', null, pageIdentity({ groups: [...(o.groups ?? [])] }, src, f))
      return p ? { ...p, name: `${src.name} (ny)`.slice(0, 80) } : null
    }
    const c = copyPage(src)
    let doc = c.stored.doc
    let lay2 = lay
    if (doc.w !== f.w || doc.h !== f.h) {
      const next = { ...adaptFormat(doc, f), id: doc.id }
      if (lay) lay2 = rebaseFormat(doc, next, lay)
      doc = next
    }
    if (!choice.content) doc = { ...doc, layers: doc.layers.map((L) => (L.type === 'image' ? ({ ...L, src: null, mask: null } as ImageLayer) : L)) }
    return { ...c, groupId: o.groupId, stored: { ...c.stored, doc, thumb: '' }, layout: lay2 ? { ...lay2, source: 'copy' } : { themeId: null, layoutId: null, source: 'copy', slots: {}, base: {} } }
  }
  const d = newDoc(f.w, f.h, 'blank')
  return newPage({ ...d, name: f.l }, f.l, { groupId: o.groupId, layout: { themeId: null, layoutId: null, source: 'blank', slots: {}, base: {} } })
}

// ---------- ny kampanje: én mal, antall sider og layout per side ----------

/**
 * Malens egen komposisjon tilbys bare når malens sideforhold ligger nær formatet (±12 %): et A4-oppsett tvunget inn i et
 * kvadrat gir overlappende tekst og bilder. Ellers brukes layoutene i malens identitet (samme farger, fonter og grafikk).
 */
export function ownFits(p: Pick<TplPick, 'doc'> | null | undefined, f: Pick<Format, 'w' | 'h'> | null | undefined): boolean {
  if (!p?.doc || !f) return false
  const a = p.doc.w / p.doc.h
  const b = f.w / f.h
  return Math.abs(a / b - 1) <= 0.12
}

/**
 * Formatet malen er laget i (null for innebygde grunnoppsett). Kampanjen bruker det som standard, så malens egen
 * komposisjon blir en nøyaktig kopi – ikke en tilpasning eller en annen layout.
 */
export const tplFormat = (p: Pick<TplPick, 'doc'> | null | undefined): Format | null => (p?.doc ? formatOf(p.doc) : null)

/** Standard layout per side for en mal (malens egen komposisjon først når den passer formatet). */
export const defaultsFor = (p: TplPick | null, n: number, f?: Pick<Format, 'w' | 'h'> | null): string[] => defaultSequence(n, f === undefined ? !!p?.doc : ownFits(p, f))

/** Gruppen og sidene en plan gir (brukes både til forhåndsvisningen og til å opprette). */
export function planPages(p: TplPick, layouts: readonly string[], f: Format, e: EventInfo): { groups: Group[]; pages: Page[] } {
  const g = groupFor(p, p.ref.name, f.k)
  const pages = layouts.map((lid) => makePage(choiceFor(p, lid), f, { groupId: g.id, event: e })).filter((x): x is Page => !!x)
  return { groups: [g], pages }
}
