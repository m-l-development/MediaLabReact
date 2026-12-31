import { applyScheme, BRAND_BG_K, BRAND_K, brandScheme } from '../photo-design/engine/palette'
import { textBox, type Format, type PdDoc, type TextLayer } from '../photo-design/engine/model'
import { groupOf, newPage, themeIn, type Campaign, type Page, type PageLayout, type Thread } from './model'
import { applyTheme, CUSTOM_LAYOUT, layoutOf, type Kept } from './remap'
import { identityOpts, tplDocOf, underlayEnabled } from './identity'
import { buildPageFull, roleOf } from './layouts'
import type { Theme } from './themes'

/**
 * Kampanjens røde tråd (2026-12): en felles visuell identitet over sider fra ulike maler og egne sider – uten at sidene
 * blir like. Hver side beholder sin layout og malens grunnpreg (bakgrunn, tekstfarge, komposisjon); tråden legger felles
 * skrift, aksentfarge, grafiske detaljer og luft fra én hovedmal («lead», en gruppe) over sidens egen identitet.
 *
 * - Sider fra layoutene (tema + layout) og egne sider får den sammensatte identiteten med `applyTheme` (som beholder
 *   brukerens egne endringer og bygger tekstene på nytt for den nye fonten).
 * - Sider som er malens egen komposisjon (eksakt kopi) endres skånsomt: malens mettede farger får aksentfargen med
 *   malens egen lyshet (Photos skånsomme fargevalg), og tekstene får trådens skrift med samme bredde som før (mindre
 *   skrift om fonten er bredere), så komposisjonen ikke sprekker. Grafikken i malen beholdes.
 * - Av: alt går tilbake til sidens egen identitet. Rekkefølgen er fri: tråden avhenger ikke av hvor sidene står.
 */
export { CUSTOM_LAYOUT }
export { cleanThread, DEFAULT_THREAD, type Thread } from './model'

const HEX = /^#[0-9a-f]{6}$/i
function luma(h: string): number {
  const n = parseInt(h.slice(1), 16)
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
}

/** Identiteten til en gruppe (malens tema), eller null. */
export function groupTheme(c: Pick<Campaign, 'groups'>, groupId: string): Theme | null {
  const g = c.groups.find((x) => x.id === groupId)
  return g ? (g.theme ?? themeIn(c, g.themeId)) : null
}

/** Sidens egen identitet (malens, uten tråden): sidens egen, ellers gruppens. */
export function ownTheme(c: Pick<Campaign, 'groups'>, p: Pick<Page, 'layout' | 'groupId'>): Theme | null {
  const cur = p.layout?.theme ?? themeIn(c, p.layout?.themeId)
  if (cur) return cur.of ?? cur
  return groupTheme(c, groupOf(c, p).id)
}

/** Hovedmalens identitet (uten tråd). */
export const leadTheme = (c: Pick<Campaign, 'groups'>, t: Thread | null | undefined): Theme | null => (t ? groupTheme(c, t.lead) : null)

/** Sidens identitet med tråden: hovedmalens skrift/aksent/pynt/luft over sidens egen identitet. */
export function threadTheme(own: Theme, lead: Theme | null, t: Thread | null | undefined): Theme {
  if (!t || !lead || own.id === lead.id) return own
  const out: Theme = { ...own, id: `${own.id}~${lead.id}`.slice(0, 80), of: own }
  if (t.fonts) out.fonts = { ...lead.fonts }
  if (t.colors === 'all') {
    out.colors = [...lead.colors]
    out.bg = lead.bg
    out.tone = lead.tone
    if (lead.bg2) out.bg2 = lead.bg2
    else delete out.bg2
    if (lead.vig) out.vig = lead.vig
    else delete out.vig
    if (lead.fill) out.fill = lead.fill
    else delete out.fill
    out.panel = lead.panel ?? null
  } else if (t.colors === 'accent') {
    // aksenten må skille seg fra sidens bakgrunn; ellers beholdes sidens egen (lesbarhet foran likhet)
    const acc = lead.colors[2]
    if (HEX.test(acc) && Math.abs(luma(acc) - luma(own.colors[0])) >= 45) out.colors = [own.colors[0], own.colors[1], acc]
    if (lead.panel && HEX.test(lead.panel) && Math.abs(luma(lead.panel) - luma(own.colors[0])) >= 30) out.panel = lead.panel
  }
  if (t.deco) {
    out.deco = [...lead.deco]
    if (lead.tplDeco?.length) out.tplDeco = lead.tplDeco
    else delete out.tplDeco
  }
  if (t.rhythm) out.rhythm = lead.rhythm
  return out
}

/** Skriften malsiden skal ha for en plass (overskrift og sitat → overskriftsfont, ellers brødtekstfont). */
const fontFor = (key: string | undefined, th: Theme) => {
  const r = roleOf(key)
  return r === 'heading' || r === 'quote' || r === 'glyph' ? th.fonts.heading : th.fonts.body
}

/**
 * Malens egen komposisjon (eksakt kopi): skånsom tråd. Farger med Photos skånsomme fargevalg (malens mettede farger får
 * trådens aksent/flatefarge med malens lyshet; nøytrale farger og bakgrunn beholdes), og trådens skrift med samme
 * tekstbredde som malens original. Tekster brukeren har gitt en annen font, røres ikke. Av = malens original tilbake.
 */
function threadTemplatePage(doc: PdDoc, layout: PageLayout, own: Theme, eff: Theme, cur: Theme): PdDoc {
  const on = eff !== own && !!eff.of
  const acc = eff.colors[2]
  const sameColors = eff.colors.every((x, i) => x === own.colors[i]) && (eff.panel ?? null) === (own.panel ?? null)
  // av: bare fargevalget tråden satte (k «brand») tas bort – et fargevalg brukeren har valgt i editoren, beholdes
  // felles aksent (sidens bakgrunn beholdes): malens bakgrunn og flater over hele siden er malens identitet og røres ikke
  const keepBg = eff.colors[0] === own.colors[0]
  let d = on && !sameColors ? applyScheme(doc, brandScheme({ primary: eff.panel ?? acc, secondary: acc, accent: acc }, keepBg)) : doc.scheme?.k === BRAND_K || doc.scheme?.k === BRAND_BG_K ? applyScheme(doc, null) : doc
  const sameFonts = eff.fonts.heading === own.fonts.heading && eff.fonts.body === own.fonts.body
  d = {
    ...d,
    layers: d.layers.map((L) => {
      if (L.type !== 'text') return L
      const key = layout.slots[L.id]
      const b = layout.base[L.id]
      if (!key || !b?.font) return L
      // fonter som tråden har satt tidligere (eller malens), ellers har brukeren valgt selv
      const known = new Set([b.font, own.fonts.heading, own.fonts.body, eff.fonts.heading, eff.fonts.body, cur.fonts.heading, cur.fonts.body])
      if (!known.has(L.font)) return L
      const want = on && !sameFonts ? fontFor(key, eff) : b.font
      if (want === L.font && (want !== b.font || L.size === b.size)) return L
      if (want === b.font) return { ...L, font: b.font, size: b.size || L.size }
      // samme bredde som malens original: mindre skrift hvis den nye fonten er bredere (aldri større)
      const orig: TextLayer = { ...L, font: b.font, size: b.size || L.size }
      const w0 = textBox(orig).w
      const w1 = textBox({ ...orig, font: want }).w
      const size = w1 > w0 && w1 > 0 ? Math.max(6, Math.floor(orig.size * (w0 / w1))) : orig.size
      return { ...L, font: want, size }
    }),
  }
  return d
}

/**
 * Tråden på én side: ny identitet (eller sidens egen når tråden er av). Returnerer siden uendret hvis ingenting endres.
 * `kept` = egne endringer som ble beholdt (fra applyTheme).
 */
export function threadPage(c: Pick<Campaign, 'groups'>, p: Page, t: Thread | null | undefined): { page: Page; kept: Kept[] } {
  const own = ownTheme(c, p)
  if (!own) return { page: p, kept: [] }
  const eff = threadTheme(own, leadTheme(c, t), t)
  const cur = p.layout?.theme ?? themeIn(c, p.layout?.themeId) ?? own
  if (cur.id === eff.id) return { page: p, kept: [] }
  const groupOwn = groupTheme(c, groupOf(c, p).id)
  // identiteten lagres på siden når den ikke er gruppens egen (tråden, eller en annen mal for siden)
  const keepOnPage = (th: Theme) => (groupOwn && th.id === groupOwn.id ? null : th)
  if (p.layout?.source === 'template') {
    const info = layoutOf(p.stored.doc, p.layout)
    const doc = threadTemplatePage(p.stored.doc, info, own, eff, cur)
    const th = keepOnPage(eff)
    const layout: PageLayout = { ...info, themeId: eff.id }
    if (th) layout.theme = th
    else delete layout.theme
    return { page: { ...p, stored: { ...p.stored, doc, thumb: '' }, layout }, kept: [] }
  }
  const r = applyTheme(p.stored.doc, p.layout, eff, cur, { groups: c.groups })
  const th = keepOnPage(eff)
  const layout: PageLayout = { ...r.layout, themeId: eff.id }
  if (th) layout.theme = th
  else delete layout.theme
  return { page: { ...p, stored: { ...p.stored, doc: r.doc, thumb: '' }, layout }, kept: r.kept }
}

/** Tråden på alle sidene (eller de gitte). */
export function threadPages(c: Pick<Campaign, 'groups' | 'pages'>, t: Thread | null | undefined, ids?: ReadonlySet<string>): { pages: Page[]; changed: number; kept: Kept[] } {
  const kept: Kept[] = []
  let changed = 0
  const pages = c.pages.map((p) => {
    if (ids && !ids.has(p.id)) return p
    const r = threadPage(c, p, t)
    if (r.page !== p) changed++
    kept.push(...r.kept)
    return r.page
  })
  return { pages, changed, kept }
}

/** Ny egen side i identiteten `own` (sidens grunnidentitet) med tråden lagt over. */
export function customPage(c: Pick<Campaign, 'groups'>, own: Theme | null, t: Thread | null | undefined, f: Pick<Format, 'w' | 'h' | 'l'>, groupId: string): Page {
  const eff = own ? threadTheme(own, leadTheme(c, t), t) : null
  // F-04: gruppens mal (eller malen identiteten kommer fra) gir siden malens eget underlag
  const tpl = underlayEnabled() ? (c.groups.find((g) => g.id === groupId)?.tplDoc ?? tplDocOf(c, own?.id)) : null
  const ident = tpl ? identityOpts(tpl, f) : null
  // en egen side har ingen tekst fra malen, heller ikke tekst brukt som pynt
  const pure = ident ? { ...ident.under, layers: ident.under.layers.filter((u) => u.layer.type !== 'text') } : null
  const b = buildPageFull(eff, CUSTOM_LAYOUT, f, undefined, pure ? { under: { ...pure, doc: { ...pure.doc, layers: pure.layers.map((u) => u.layer) } } } : undefined)
  const layout: PageLayout = { ...b.info, source: 'theme', layoutId: CUSTOM_LAYOUT.id, themeId: eff?.id ?? null, ...(eff ? { theme: eff } : {}) }
  return newPage({ ...b.doc, name: 'Egen side' }, 'Egen side', { groupId, layout })
}
