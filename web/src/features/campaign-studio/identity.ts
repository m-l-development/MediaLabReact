import { bounds } from '../photo-design/engine/layout'
import { uid, type Format, type PdDoc, type PdLayer, type ShapeLayer, type TextLayer } from '../photo-design/engine/model'
import { adaptFormat } from './adapt'
import { decoChanged, DOC_BASE, docBase, isLandscape, marginOf, ownBackground, type BuildOpts, type LayoutVariant, type Role } from './layouts'
import type { Campaign, Page, PageLayout, SlotBase } from './model'

/**
 * Malidentitet (F-04, steg 1): hva i en Photo-mal som er malens grafiske identitet og hva som er innhold.
 *
 * Maldataene har ikke noe rollefelt (779 av 938 former heter bare «Form»), så rollen leses av geometri og egenskaper.
 * Klassene (samme regler som målingen i plan/malidentitet/klassifiser.cjs, så tallene i planen kan etterprøves):
 * - `bg`       dekker hele flaten (flat farge, gradient, korn eller mønster)
 * - `decor`    annen grafikk (kant, fri eller sentral pynt: sol, åser, sirkler …)
 * - `ornament` tekst som er grafikk: bare symboler, kontur uten fyll eller svært gjennomsiktig
 * - `bound`    grafikk som hører til innholdet: flate bak tekst, ramme/bakside rundt bilde, strek inntil tekst
 * - `display`  innholdstekst i plakatstørrelse (≥ 20 % av korteste side): identiteten ligger i selve teksten
 * - `text`     vanlig innholdstekst
 * - `image`    bildefelt
 *
 * `bg`, `decor` og `ornament` er malens grafikk og blir underlaget (`underlayOf`); resten er innhold. Klassifiseringen er
 * ren (ingen sideeffekter) og endrer aldri malen. Ingenting her er koblet til layoutene ennå (steg 4–6).
 */

export type LayerClass = 'bg' | 'decor' | 'ornament' | 'bound' | 'display' | 'text' | 'image'
export type LayerSub =
  | 'flat' | 'gradient' | 'gradient2' | 'korn' | 'monster' | 'annet'
  | 'edge' | 'free' | 'central'
  | 'symbol' | 'kontur' | 'gjennomsiktig'
  | 'flate-bak-tekst' | 'bilderamme' | 'strek-ved-tekst'
/**
 * Merking av lag der klassen er usikker (malidentitet.md §1 og §5):
 * - `tvetydig-tall-eller-ord`: ornament med bokstaver/tall (f.eks. konturtallet «27» i 047) – pynt eller en dato?
 * - `bakgrunnsbilde`: bildet dekker hele flaten – innhold, men bærer identiteten
 * - `sentral`: pynt midt på flaten (sol, åser) – pynt, men styrer hvor innholdet kan stå
 * - `form-som-bakgrunn`: en fri form/klippet form som dekker flaten bare med sin omsluttende boks (bølge, åser)
 * - `tekst-effekt`: innholdstekst med gradient, skygge, slitt kant eller fri bane (identitet i typografien)
 * - `skjult`: laget er skjult i malen
 */
export type LayerFlag = 'tvetydig-tall-eller-ord' | 'bakgrunnsbilde' | 'sentral' | 'form-som-bakgrunn' | 'tekst-effekt' | 'skjult'

export interface Box4 { x0: number; y0: number; x1: number; y1: number }
export interface LayerInfo {
  /** Indeks i malens lagliste (0 = nederst). */
  index: number
  cls: LayerClass
  sub: LayerSub | null
  flags: LayerFlag[]
  /** Omsluttende boks i dokumentpiksler (rotasjon tatt med). */
  box: Box4
}

/** Klassene som er malens grafikk (underlaget); resten er innhold som layouten flytter. */
export const IDENTITY_CLASSES: ReadonlySet<LayerClass> = new Set(['bg', 'decor', 'ornament'])
export const isContentClass = (c: LayerClass): boolean => !IDENTITY_CLASSES.has(c)
/** Flaggene som gjør klassen usikker (QA-listen). `tekst-effekt` og `skjult` er bare opplysninger. */
export const UNCERTAIN_FLAGS: ReadonlySet<LayerFlag> = new Set(['tvetydig-tall-eller-ord', 'bakgrunnsbilde', 'sentral', 'form-som-bakgrunn'])
export const isUncertain = (i: LayerInfo): boolean => i.flags.some((f) => UNCERTAIN_FLAGS.has(f))

const HEX = /^#[0-9a-f]{6}$/i
const ALNUM = /[\p{L}\p{N}]/u
const area = (b: Box4): number => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0)
const inter = (a: Box4, b: Box4): number =>
  area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) })
const contains = (b: Box4, x: number, y: number): boolean => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1
const hasPaint = (L: { paint?: unknown[] | null }): boolean => !!L.paint?.length

/** Klassen til hvert lag i malen, i lagrekkefølge. Alle lag får en klasse. */
export function classifyLayers(doc: PdDoc): LayerInfo[] {
  const W = doc.w
  const H = doc.h
  const mn = Math.min(W, H)
  const res: (Omit<LayerInfo, 'cls'> & { cls: LayerClass | null })[] = doc.layers.map((L, index) => ({ index, cls: null, sub: null, flags: L.hidden ? ['skjult'] : [], box: bounds([L]) }))
  // første runde: bakgrunn, bilder og tekst
  for (const r of res) {
    const L = doc.layers[r.index] as PdLayer
    const b = r.box
    const full = b.x0 <= W * 0.02 && b.y0 <= H * 0.02 && b.x1 >= W * 0.98 && b.y1 >= H * 0.98
    if (L.type === 'image') {
      r.cls = 'image'
      if (full) r.flags.push('bakgrunnsbilde')
      continue
    }
    if (L.type === 'text') {
      const symOnly = !ALNUM.test(String(L.text))
      const outline = !HEX.test(L.color) && !hasPaint(L) && (L.strokeW || 0) > 0
      const ghost = (L.op ?? 1) < 0.5
      if (symOnly || outline || ghost) {
        r.cls = 'ornament'
        r.sub = symOnly ? 'symbol' : outline ? 'kontur' : 'gjennomsiktig'
        if (!symOnly) r.flags.push('tvetydig-tall-eller-ord')
        continue
      }
      r.cls = L.size >= mn * 0.2 ? 'display' : 'text'
      if (hasPaint(L) || L.shadows?.length || L.grunge || L.arc) r.flags.push('tekst-effekt')
      continue
    }
    if (full) {
      r.cls = 'bg'
      const S = L as ShapeLayer
      r.sub = L.name === 'Korn' ? 'korn' : hasPaint(S) ? 'gradient' : S.pat ? 'monster' : HEX.test(S.fill ?? '') ? (S.fill2 ? 'gradient2' : 'flat') : 'annet'
      if (L.type === 'shape' && (S.kind === 'path' || S.path || S.poly)) r.flags.push('form-som-bakgrunn')
    }
  }
  // andre runde: former (og lys/effekter) som ikke dekker flaten – innholdsgrafikk eller pynt
  const contentTexts = res.filter((r) => r.cls === 'text' || r.cls === 'display')
  const imgs = res.filter((r) => r.cls === 'image')
  for (const r of res) {
    if (r.cls) continue
    const L = doc.layers[r.index] as PdLayer
    const b = r.box
    const a = area(b)
    const mid = (t: Box4): [number, number] => [(t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2]
    const underText = a <= W * H * 0.45 && contentTexts.some((t) => contains(b, ...mid(t.box)))
    const withImg = imgs.some((i) => {
      const o = inter(i.box, b)
      return o >= a * 0.5 || o >= area(i.box) * 0.5
    })
    const bw = b.x1 - b.x0
    const bh = b.y1 - b.y0
    const thin = Math.min(bw, bh) <= mn * 0.012 && Math.max(bw, bh) < Math.max(W, H) * 0.6
    const near = (t: Box4) => b.x1 >= t.x0 - mn * 0.05 && b.x0 <= t.x1 + mn * 0.05 && b.y1 >= t.y0 - mn * 0.05 && b.y0 <= t.y1 + mn * 0.05
    const rule = thin && contentTexts.some((t) => near(t.box))
    if (underText || withImg || rule) {
      r.cls = 'bound'
      r.sub = underText ? 'flate-bak-tekst' : withImg ? 'bilderamme' : 'strek-ved-tekst'
      continue
    }
    r.cls = 'decor'
    const edge = b.x0 <= W * 0.01 || b.y0 <= H * 0.01 || b.x1 >= W * 0.99 || b.y1 >= H * 0.99
    const cx = L.x / W
    const cy = L.y / H
    const central = cx > 0.2 && cx < 0.8 && cy > 0.2 && cy < 0.8 && a >= W * H * 0.03
    r.sub = central ? 'central' : edge ? 'edge' : 'free'
    if (central) r.flags.push('sentral')
  }
  return res as LayerInfo[]
}

// ---------- på/av (eieren godkjente utseendet 2026-12-30) ----------

let forced: boolean | null = null
/** Tester og forhåndsvisning: slå malunderlaget på/av uten nettleserlagring (null = følg lagringen). */
export const setUnderlayFlag = (v: boolean | null): void => {
  forced = v
}
/**
 * Malunderlag og rollestiler i Campaign-layoutene (F-04). PÅ som standard; kan slås av i én nettleser (feilsøking) med
 * `localStorage.setItem('ml:f04-malunderlag', '0')`. Sider som alt er laget, endres ikke av bryteren.
 */
export function underlayEnabled(): boolean {
  if (forced != null) return forced
  try {
    return globalThis.localStorage?.getItem('ml:f04-malunderlag') !== '0'
  } catch {
    return true
  }
}

const cache = new WeakMap<PdDoc, Map<string, { under: Underlay; roles: RoleStyles }>>()
/** Underlag og rollestiler for malen i formatet `f` (bufret per mal og format; ID-ene byttes når lagene settes inn). */
export function identityOpts(doc: PdDoc, f: Pick<Format, 'w' | 'h'>): { under: Underlay; roles: RoleStyles } {
  let m = cache.get(doc)
  if (!m) cache.set(doc, (m = new Map()))
  const k = `${f.w}x${f.h}`
  let v = m.get(k)
  if (!v) m.set(k, (v = { under: underlayOf(doc, f), roles: roleStylesOf(doc) }))
  return v
}

// ---------- underlaget: malens egen side minus innholdet ----------

/**
 * Flater bak tekst som er deler av en sammensatt form: malen bygger f.eks. en buet form av flere avrundede flater i samme
 * farge. Står noen av delene som pynt og andre som «flate bak tekst», ville formen blitt stykket opp; delene følger derfor
 * hverandre når de har samme farge og overlapper.
 */
export function compositeParts(doc: PdDoc, info: readonly LayerInfo[]): Set<number> {
  const fill = (i: LayerInfo) => {
    const L = doc.layers[i.index] as PdLayer
    return L.type === 'shape' && HEX.test(L.fill) && (L.op ?? 1) > 0.9 ? L.fill.toLowerCase() : null
  }
  const out = new Set<number>()
  const queue = info.filter((i) => (i.cls === 'decor' || (i.cls === 'bound' && i.sub === 'flate-bak-tekst')) && fill(i))
  const isIn = queue.filter((i) => i.cls === 'decor')
  // en form som bare består av flater bak tekst, regnes også som malens grafikk når minst tre henger sammen
  const touches = (a: LayerInfo, b: LayerInfo) => fill(a) === fill(b) && inter(a.box, b.box) > 0
  for (const i of queue) if (i.cls === 'bound' && queue.filter((o) => o !== i && touches(i, o)).length >= 2) isIn.push(i)
  for (let k = 0; k < isIn.length; k++) for (const i of queue) if (!isIn.includes(i) && touches(isIn[k] as LayerInfo, i)) isIn.push(i)
  for (const i of isIn) if (i.cls === 'bound') out.add(i.index)
  // illustrasjoner er tegnet som flere stier i samme tegneflate: boksen er lik for alle og sier ikke hvor stien ligger,
  // så stiene følger hverandre
  const art = new Map<string, LayerInfo[]>()
  for (const i of info) {
    const L = doc.layers[i.index] as PdLayer
    if (L.type !== 'shape' || L.kind !== 'path') continue
    const k = [i.box.x0, i.box.y0, i.box.x1, i.box.y1].map(Math.round).join()
    art.set(k, [...(art.get(k) ?? []), i])
  }
  for (const g of art.values()) if (g.length >= 2) for (const i of g) if (i.cls === 'bound') out.add(i.index)
  return out
}

export interface UnderLayer {
  layer: PdLayer
  cls: LayerClass
  sub: LayerSub | null
  /** Indeks i malens lagliste. */
  src: number
  /** Nummeret i plassnøkkelen `deco:mal:<n>` når underlaget er lest fra en side (ellers plassen i listen). */
  n?: number
  /** Lag fra siden som ikke er den nye malens (omfarget bakgrunn, egen flate): legges inn med denne ID-en, uten plassnøkkel. */
  keepId?: string
  /** Brukeren har endret laget: det utelates aldri for å gi plass til teksten. */
  stay?: boolean
  /** Lå over innhold i malen (f.eks. korn eller et kantbånd øverst): legges over layoutens lag. */
  top: boolean
}
export interface Underlay {
  /** Malens dokument i formatet `f` med bare grafikken (bg, decor, ornament) – bakgrunnsfarge, gradient, fyll og vignett som malen. */
  doc: PdDoc
  /** Lagene i `doc.layers`, i samme rekkefølge, med klasse og plass i malen. */
  layers: UnderLayer[]
  /** Malens egen bakgrunn når `doc` har bakgrunnen brukeren har satt på siden, så den fortsatt regnes som brukerens. */
  docBase?: SlotBase
}

/**
 * Malens grafikk som underlag i formatet `f`: alle `bg`-, `decor`- og `ornament`-lag nøyaktig som i malen (maling, mønster,
 * stier, hjørner, skygger, korn, blandingsmodus og rekkefølge), innholdslagene (tekst, plakattekst, bilder og
 * innholdsgrafikk) tatt ut. I malens eget format er lagene identiske med malens (bare nye lag-ID-er). I andre formater
 * tilpasses hele malen med `adaptFormat` (samme vei som malens egen komposisjon), og underlaget plukkes ut etterpå.
 * Merk: til `changeFormat` skalerer `paint`, `radii` og `tile` (steg 2) står gradientene på feil sted i andre formater.
 */
export function underlayOf(doc: PdDoc, f: Pick<Format, 'w' | 'h'>): Underlay {
  const info = classifyLayers(doc)
  const part = compositeParts(doc, info)
  const same = f.w === doc.w && f.h === doc.h
  const src: PdDoc = same ? doc : adaptFormat(doc, f)
  let seenContent = false
  const layers: UnderLayer[] = []
  for (const i of info) {
    if (isContentClass(i.cls) && !part.has(i.index)) {
      seenContent = true
      continue
    }
    const L = structuredClone(src.layers[i.index]) as PdLayer
    L.id = uid('l')
    layers.push({ layer: L, cls: i.cls, sub: i.sub, src: i.index, top: seenContent })
  }
  const out: PdDoc = { ...structuredClone({ ...src, layers: [] as PdLayer[] }), w: f.w, h: f.h, layers: layers.map((u) => u.layer) }
  return { doc: out, layers }
}

// ---------- malens rollestiler (grunnlag for steg C) ----------

/** Overskriftsstil fra malen: tekstlaget (kopi) og størrelsen som andel av korteste side. */
export interface TextRoleStyle { layer: TextLayer; src: number; size: number }
/** Form fra malens innholdsgrafikk (kopi) og størrelsen som andel av flaten (w, h). */
export interface ShapeRoleStyle { layer: ShapeLayer; src: number; w: number; h: number }
export interface RoleStyles {
  /** Malens største innholdstekst (font, vekt, versaler, sperring, kontur, maling, skygger). */
  heading: TextRoleStyle | null
  /** Alle plakattekster, største først. */
  display: TextRoleStyle[]
  /** Største flate bak tekst (panel, pille). */
  panel: ShapeRoleStyle | null
  /** Lengste strek ved tekst. */
  rule: ShapeRoleStyle | null
  /** Største ramme/bakside rundt et bilde. */
  frame: ShapeRoleStyle | null
}

/**
 * Malens rollestiler, utledet av klassifiseringen: overskriften (største innholdstekst), plakattekstene og formene til
 * flater, streker og bilderammer. Rene kopier av malens lag – layoutene (steg C) bestemmer hva som brukes.
 * Vekten leses fra `weight`; når F-05 sin `textWeight()` er på plass, skal steg C lese vekten derfra.
 */
export function roleStylesOf(doc: PdDoc): RoleStyles {
  const info = classifyLayers(doc).filter((i) => !(doc.layers[i.index] as PdLayer).hidden)
  const mn = Math.min(doc.w, doc.h)
  const text = (i: LayerInfo): TextRoleStyle => {
    const L = doc.layers[i.index] as TextLayer
    return { layer: structuredClone(L), src: i.index, size: L.size / mn }
  }
  const shape = (i: LayerInfo): ShapeRoleStyle | null => {
    const L = doc.layers[i.index] as PdLayer
    if (L.type !== 'shape') return null
    return { layer: structuredClone(L), src: i.index, w: (i.box.x1 - i.box.x0) / doc.w, h: (i.box.y1 - i.box.y0) / doc.h }
  }
  const texts = info.filter((i) => (i.cls === 'text' || i.cls === 'display') && String((doc.layers[i.index] as TextLayer).text).trim())
  const bySize = [...texts].sort((a, b) => (doc.layers[b.index] as TextLayer).size - (doc.layers[a.index] as TextLayer).size || a.index - b.index)
  const pick = (sub: LayerSub, by: (i: LayerInfo) => number): ShapeRoleStyle | null => {
    const c = info.filter((i) => i.cls === 'bound' && i.sub === sub && (doc.layers[i.index] as PdLayer).type === 'shape').sort((a, b) => by(b) - by(a) || a.index - b.index)
    return c[0] ? shape(c[0]) : null
  }
  return {
    heading: bySize[0] ? text(bySize[0]) : null,
    display: bySize.filter((i) => i.cls === 'display').map(text),
    panel: pick('flate-bak-tekst', (i) => area(i.box)),
    rule: pick('strek-ved-tekst', (i) => Math.max(i.box.x1 - i.box.x0, i.box.y1 - i.box.y0)),
    frame: pick('bilderamme', (i) => area(i.box)),
  }
}

// ---------- underlaget til en side som alt er laget ----------

/** Grunnidentiteten til siden (malens tema, uten den røde tråden). */
const ownId = (l: PageLayout | null | undefined): string | null => l?.theme?.of?.id ?? l?.theme?.id ?? l?.themeId ?? null

/** Malens dokument for et tema i kampanjen (gruppen som bruker malen har det), ellers null. */
export function tplDocOf(c: Pick<Campaign, 'groups'> | null | undefined, theme: string | null | undefined): PdDoc | null {
  return (theme && c?.groups.find((g) => g.tplDoc && (g.theme?.id ?? g.themeId) === theme)?.tplDoc) || null
}

/**
 * Underlaget lest fra siden selv: grafikken slik den står der nå (også det brukeren har flyttet, farget eller slettet), så
 * rød tråd og layoutbytte ikke trenger malens dokument. Kortet blir liggende der det er. Rollestilene er lagret på siden
 * (eldre sider: hentes fra malen når kampanjen har den). Null = siden har ikke malunderlag.
 */
export function pageIdentity(c: Pick<Campaign, 'groups'> | null | undefined, p: Pick<Page, 'stored' | 'layout'>, f?: Pick<Format, 'w' | 'h'>, moveCard = false): BuildOpts | null {
  const { doc } = p.stored
  const info = p.layout
  if (info?.under !== 'own') return null
  const own = doc.layers.filter((L) => info.slots[L.id]?.startsWith('deco:mal:'))
  const firstContent = doc.layers.findIndex((L) => !!info.slots[L.id] && !info.slots[L.id]?.startsWith('deco:'))
  const to = f ?? doc
  const src = to.w === doc.w && to.h === doc.h ? doc : adaptFormat(doc, to)
  const by = new Map(src.layers.map((L) => [L.id, L]))
  const layers = own.map((L): UnderLayer => {
    const b = bounds([L])
    const full = b.x0 <= doc.w * 0.02 && b.y0 <= doc.h * 0.02 && b.x1 >= doc.w * 0.98 && b.y1 >= doc.h * 0.98
    const top = full && firstContent >= 0 && doc.layers.indexOf(L) > firstContent
    return { layer: structuredClone(by.get(L.id) ?? L), cls: full ? 'bg' : 'decor', sub: top ? 'korn' : null, src: -1, n: Number(info.slots[L.id]?.split(':')[2]) || 0, top, ...(decoChanged(L, info.base[L.id]) ? { stay: true } : {}) }
  })
  const under: Underlay = { doc: { ...structuredClone({ ...src, layers: [] as PdLayer[] }), layers: layers.map((u) => u.layer) }, layers, ...(ownBackground(doc, info) ? { docBase: info.base[DOC_BASE] as SlotBase } : {}) }
  const card = moveCard ? null : doc.layers.find((L) => info.slots[L.id] === 'deco:kort')
  // stilene lagret på siden først: gruppen kan ha fått en annen mal enn siden
  const tpl = info.roles ? null : tplDocOf(c, ownId(info))
  return {
    under, roles: info.roles ?? (tpl ? identityOpts(tpl, to).roles : null),
    ...(card?.type === 'shape' && !f ? { spot: { mode: 'card' as const, rect: { x: card.x - card.w / 2, y: card.y - card.h / 2, w: card.w, h: card.h }, range: null, drop: [] } } : {}),
  }
}

const ownCache = new WeakMap<PdDoc, { info: PageLayout; under: Underlay; out: Underlay }[]>()
/**
 * Underlaget `u` slik det står på siden som skal bygges om med samme mal: grafikk brukeren har endret (farge, plass, skjult …),
 * brukes i stedet for malens, og grafikk brukeren har slettet, kommer ikke tilbake. Egen bakgrunn på siden beholdes. Da måles
 * også ledig plass og lesbare tekstfarger mot det som faktisk vises. Uten egne endringer returneres `u` selv.
 */
export function ownUnder(u: Underlay, doc: PdDoc, info: PageLayout): Underlay {
  const hit = ownCache.get(doc)?.find((x) => x.info === info && x.under === u)
  if (hit) return hit.out
  const src = doc.w === u.doc.w && doc.h === u.doc.h ? doc : adaptFormat(doc, u.doc)
  const now = new Map(src.layers.map((L) => [L.id, L]))
  const byKey = new Map<string, { page: PdLayer; id: string }>()
  const gone = new Set<string>()
  const live = new Set(doc.layers.map((L) => L.id))
  for (const [id, k] of Object.entries(info.slots)) if (k.startsWith('deco:mal:')) {
    if (live.has(id)) byKey.set(k, { page: now.get(id) as PdLayer, id })
    else gone.add(k)
  }
  let changed = false
  const layers = u.layers.flatMap((x, i): UnderLayer[] => {
    const n = x.n ?? i
    const k = `deco:mal:${n}`
    const P = byKey.get(k)
    if (!P && gone.has(k)) {
      changed = true
      return []
    }
    const O = P && doc.layers.find((L) => L.id === P.id)
    if (!P || !O || !decoChanged(O, info.base[P.id])) return [{ ...x, n }]
    changed = true
    const b = bounds([P.page])
    const full = b.x0 <= src.w * 0.02 && b.y0 <= src.h * 0.02 && b.x1 >= src.w * 0.98 && b.y1 >= src.h * 0.98
    return [{ ...x, n, stay: true, layer: structuredClone(P.page), cls: full ? x.cls : x.cls === 'bg' ? 'decor' : x.cls }]
  })
  const bg = ownBackground(src, info)
  const out = changed || bg ? { ...u, doc: { ...u.doc, ...bg, layers: layers.map((x) => x.layer) }, layers, ...(bg ? { docBase: u.docBase ?? docBase(u.doc) } : {}) } : u
  ownCache.set(doc, [...(ownCache.get(doc) ?? []).slice(-8), { info, under: u, out }])
  return out
}

/**
 * Flater over hele siden som følger med til en ny mal eller layout (`kept`, nederst først), lagt inn i underlaget rett over
 * bakgrunnen, og sidens egen bakgrunn (`bg`). Slik måles ledig plass og lesbare tekstfarger mot det som faktisk vises, og den nye malens grafikk synes.
 */
export function withKept(u: Underlay, kept: readonly PdLayer[], doc: PdDoc, info: PageLayout): Underlay {
  const bg = ownBackground(doc, info)
  if (!kept.length && !bg) return u
  const hit = ownCache.get(doc)?.find((x) => x.info === info && x.under === u)
  if (hit) return hit.out
  const { w, h } = u.doc
  const layers = u.layers.map((x, i): UnderLayer => ({ ...x, n: x.n ?? i }))
  let i = 0
  while (i < layers.length && layers[i]?.cls === 'bg' && !layers[i]?.top) i++
  layers.splice(i, 0, ...kept.map((L): UnderLayer => ({ layer: structuredClone(L), cls: 'bg', sub: null, src: -1, top: false, keepId: L.id })))
  const out: Underlay = { ...u, doc: { ...u.doc, ...bg, w, h, layers: layers.map((x) => x.layer) }, layers, ...(bg ? { docBase: u.docBase ?? docBase(u.doc) } : {}) }
  ownCache.set(doc, [...(ownCache.get(doc) ?? []).slice(-8), { info, under: u, out }])
  return out
}

// ---------- kollisjon: dekker malens pynt layoutens innholdsplasser? ----------

const CONTENT_TEXT: ReadonlySet<Role> = new Set(['heading', 'sub', 'body', 'meta', 'quote', 'label'])
/** Største tillatte dekning per plass: overskrift 10 %, annen tekst 15 %, bilde 30 % (malidentitet.md §2). */
export const COLLISION_LIMITS = { heading: 0.1, text: 0.15, image: 0.3 } as const
/** Rutenettet målingen gjøres i (40 × 40, som i planen). */
export const COLLISION_GRID = 40

export interface SlotCollision { key: string; role: Role; cov: number; lim: number }
export interface Collision {
  /** Ingen innholdsplass dekkes mer enn grensen. */
  fits: boolean
  /** Største dekning/grense (≤ 1 = kollisjonsfri). */
  worst: number
  slots: SlotCollision[]
}

/** Rutenett over flaten: 1 der malens pynt og ornamenter (ikke bakgrunnen) ligger. Rammer uten fyll teller bare langs kanten. */
function decorMask(u: Underlay): Uint8Array {
  const N = COLLISION_GRID
  const { w, h } = u.doc
  const g = new Uint8Array(N * N)
  for (const x of u.layers) {
    if (x.cls !== 'decor' && x.cls !== 'ornament') continue
    const L = x.layer
    if (L.hidden) continue
    const b = bounds([L])
    const S = L.type === 'shape' ? L : null
    const ring = !!S && !HEX.test(S.fill) && !hasPaint(S) && !S.pat && (S.strokeW || 0) > 0
    for (let yi = 0; yi < N; yi++) for (let xi = 0; xi < N; xi++) {
      const px = ((xi + 0.5) / N) * w
      const py = ((yi + 0.5) / N) * h
      if (!contains(b, px, py)) continue
      if (ring && S) {
        const d = Math.min(px - b.x0, b.x1 - px, py - b.y0, b.y1 - py)
        if (d > Math.max(S.strokeW * 2, w / N)) continue
      }
      g[yi * N + xi] = 1
    }
  }
  return g
}

/** Plassens boks i dokumentpiksler, som `buildPageFull` (malbaserte temaer har luft 1). Null = plassen brukes ikke i formatet. */
function slotBox(def: LayoutVariant['slots'][number], f: Pick<Format, 'w' | 'h'>): Box4 | null {
  const box = isLandscape(f) && def.l !== undefined ? def.l : def.p
  if (!box) return null
  const m = marginOf(f, null)
  if (def.bleedBox) return { x0: Math.max(m, box.x * f.w), y0: box.y * f.h, x1: Math.min(f.w - m, (box.x + box.w) * f.w), y1: (box.y + box.h) * f.h }
  if (def.bleed) return { x0: box.x * f.w, y0: box.y * f.h, x1: (box.x + box.w) * f.w, y1: (box.y + box.h) * f.h }
  const S = { x0: m, y0: m, w: f.w - 2 * m, h: f.h - 2 * m }
  return { x0: S.x0 + box.x * S.w, y0: S.y0 + box.y * S.h, x1: S.x0 + (box.x + box.w) * S.w, y1: S.y0 + (box.y + box.h) * S.h }
}

/**
 * Hvor mye malens pynt (decor og ornament i underlaget) dekker hver innholdsplass i layouten, målt i et 40 × 40-rutenett
 * i formatet `f`. Layouten er kollisjonsfri når ingen overskrift dekkes > 10 %, ingen annen tekst > 15 % og ingen
 * bildeplass > 30 %. Former måles med omsluttende boks (frie former og runde hjørner regnes som hele boksen).
 * `under` bør være laget for `f` (`underlayOf(doc, f)`).
 */
export function collides(layout: LayoutVariant, under: Underlay, f: Pick<Format, 'w' | 'h'>): Collision {
  const N = COLLISION_GRID
  // rutenettet er i andeler av flaten: er underlaget laget for et annet format, måles det strukket forholdsmessig
  const mask = decorMask(under)
  const count: Record<string, number> = {}
  const slots: SlotCollision[] = []
  let worst = 0
  for (const def of layout.slots) {
    const n = count[def.role] ?? 0
    count[def.role] = n + 1
    const isText = CONTENT_TEXT.has(def.role)
    if (!isText && def.role !== 'image') continue
    const b = slotBox(def, f)
    if (!b) continue
    let cells = 0
    let hit = 0
    for (let yi = 0; yi < N; yi++) for (let xi = 0; xi < N; xi++) {
      if (!contains(b, ((xi + 0.5) / N) * f.w, ((yi + 0.5) / N) * f.h)) continue
      cells++
      if (mask[yi * N + xi]) hit++
    }
    const cov = cells ? hit / cells : 0
    const lim = def.role === 'heading' ? COLLISION_LIMITS.heading : isText ? COLLISION_LIMITS.text : COLLISION_LIMITS.image
    worst = Math.max(worst, cov / lim)
    slots.push({ key: `${def.role}:${n}`, role: def.role, cov, lim })
  }
  return { fits: worst <= 1, worst, slots }
}
