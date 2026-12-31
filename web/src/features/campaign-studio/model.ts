import { isUuid, type AssetId } from '../../domain/ids'
import { collectAssetRefs } from '../../services/projects/asset-refs'
import type { ProjectSchema } from '../../services/projects/project-service'
import type { Validation } from '../../domain/validation'
import { bounds } from '../photo-design/engine/layout'
import { FORMATS, textBox, uid, type Format, type PdDoc, type ShapeLayer, type TextLayer } from '../photo-design/engine/model'
import type { RoleStyles } from './identity'
import { fitText, marginOf } from './layouts'
import { PROJECT_SCHEMA as PD_SCHEMA, validDoc, type PdStored } from '../photo-design/repo'
import { inlineAll } from './version-chunks'
import { THEMES, type Deco, type Theme, type TplDeco, type TplRef } from './themes'

/**
 * Campaign Studio: en kampanje er felles arrangementsinformasjon og en rekke sider. Hver side er et vanlig Photo-dokument
 * (PdStored: dokument, masker, skisse) i sitt eget format, redigert i den innebygde Photo-editoren (PhotoWorkspace).
 * Tekstlag kan kobles til et felt i arrangementsinformasjonen (`binds`); `applied` husker teksten som sist ble satt inn,
 * så manuelle endringer kan oppdages og ikke overskrives uten at brukeren velger det.
 * Alle ID-er er stabile (kampanje, side, lag), og `rev` øker ved hver lagring – grunnlag for skylagring og samarbeid senere.
 */

export const EVENT_KEYS = ['title', 'when', 'date', 'time', 'place', 'desc', 'contact'] as const
export type EventKey = (typeof EVENT_KEYS)[number]
export interface EventInfo { title: string; date: string; time: string; place: string; desc: string; contact: string }
export const EMPTY_EVENT: EventInfo = { title: '', date: '', time: '', place: '', desc: '', contact: '' }

/** Verdiene temaet/layouten satte på et lag da det ble laget (endrer brukeren dem, er det en egen overstyring). */
export interface SlotBase { font: string | null; color: string | null; size: number; weight: number; x?: number; y?: number; /** layoutens egen tekst (etiketter og eksempeltekster) */ text?: string; /** F-09: eksempeltekstens formatering (textFmt i layouts.ts) */ fmt?: string; /** F-09: rollen innholdet opprinnelig hadde (`rolle:nummer`), når det står i et felt med en annen rolle */ home?: string; /** F-09: eksempeltekst som kom med et layoutbytte (ikke en side brukeren laget) */ fresh?: boolean; /** F-09: bildets egen dekkevne, mens det er dempet bak teksten */ op?: number; /** fargen på bakgrunnsboksen (`hl`) en parkert tekst fikk fordi den ligger på et bildefelt */ plate?: string }

/**
 * Hvordan siden ble laget: tema og layout (themes.ts, layouts.ts), en annen mal, blank eller kopi. `slots` knytter lagene
 * layouten laget til plassnøkler (`rolle:nummer`), `base` husker temaets verdier for dem. Sider uten dette (eldre
 * kampanjer) virker som før; plassene utledes da ved behov fra innholdet.
 */
export interface PageLayout {
  themeId: string | null
  layoutId: string | null
  source: 'theme' | 'template' | 'blank' | 'copy'
  slots: Record<string, string>
  base: Record<string, SlotBase>
  /** Identitet brukt bare på denne siden (en annen mal enn gruppens); ellers hentes temaet fra gruppen. */
  theme?: Theme | null
  /** Siden er bygd med malens eget underlag (F-04, `deco:mal:*`-lag). Mangler = som før. */
  under?: 'own' | null
  /** Malens rollestiler (overskrift, flate, strek) for sider med underlag, så de følger siden også når gruppen har en annen mal. */
  roles?: RoleStyles | null
}

export interface Page {
  id: string
  name: string
  stored: PdStored
  /** lag-ID → felt */
  binds: Record<string, EventKey>
  /** lag-ID → teksten som sist ble satt inn fra feltet */
  applied: Record<string, string>
  /** Gruppen siden står i (mangler = første gruppe). */
  groupId?: string
  layout?: PageLayout | null
}

/** En gruppe sider med felles tema (eller uten tema). Rekkefølgen på gruppene er rekkefølgen i oversikten. */
/**
 * En gruppe sider med felles identitet. Identiteten kommer fra malen brukeren valgte (tpl): temaet utledes av malen og
 * lagres som et øyeblikksbilde (theme), og malens eget dokument (tplDoc) gir valget «malens egen komposisjon». Begge
 * overlever om malen senere slettes. Rekkefølgen på gruppene er rekkefølgen i oversikten.
 */
export interface Group {
  id: string
  name: string
  themeId: string | null
  /** «Egne sider»: sider brukeren lager fritt (ikke fra en mal), i kampanjens identitet. */
  custom?: boolean
  format?: string | null
  tpl?: TplRef | null
  theme?: Theme | null
  tplDoc?: PdDoc | null
}

/** Temaet med denne ID-en: en innebygd kampanjemal, en gruppes mal, eller sidens egen (extra). */
export function themeIn(c: Pick<Campaign, 'groups'> | null | undefined, id: string | null | undefined, extra?: Theme | null): Theme | null {
  if (!id) return null
  return THEMES.find((t) => t.id === id) ?? c?.groups.find((g) => g.theme?.id === id)?.theme ?? (extra?.id === id ? extra : null)
}

/** Temaet en side har (sidens egen identitet, ellers gruppens). */
export const themeOfPage = (c: Pick<Campaign, 'groups'> | null | undefined, p: Pick<Page, 'layout'>): Theme | null => themeIn(c, p.layout?.themeId, p.layout?.theme)

/**
 * En versjon. Sidene ligger enten i versjonen (`pages`, eldre kampanjer og nye versjoner før lagring), eller i
 * versjonslageret (F-08): `refs` er hashene til sidene (i rekkefølge), `masks` hashene til maskene de bruker, `n`
 * antall sider. Da er `pages` tom. Se version-chunks.ts.
 */
export interface Version {
  id: string; at: number; name: string | null; kind: 'auto' | 'manual'; pages: Page[]; event: EventInfo; groups?: Group[]; thread?: Thread | null
  /** Beskyttet: «Før gjenoppretting» og det som ble valgt bort i en konflikt. Slettes aldri uten brukerens valg. */
  keep?: boolean
  /** Uløst konflikt (F-07): mine endringer, lagret før konfliktdialogen ble vist. Tilbys ved neste åpning. */
  draft?: boolean
  /** Uløst konflikt: sidene slik de var før konflikten (grunnlaget), så «Ta inn endringene mine» blir en tre-veis sammenslåing. */
  base?: Page[]
  refs?: string[]
  baseRefs?: string[]
  masks?: string[]
  n?: number
  /** Bildene (asset-ID-er) sidene i versjonslageret bruker, så de regnes som «i bruk» (S-P-08). */
  assets?: string[]
}

/** Antall sider i en versjon (uansett hvor sidene ligger). */
export const versionSize = (v: Version): number => (v.refs ? (v.n ?? v.refs.length) : v.pages.length)

/** Kampanjens røde tråd: hovedmalen (gruppe) og hva som er felles. Se thread.ts. */
export interface Thread {
  /** Gruppen (malen) den felles identiteten hentes fra. */
  lead: string
  fonts: boolean
  /** 'accent' = felles aksentfarge (sidens bakgrunn og tekst beholdes), 'all' = alle farger fra hovedmalen. */
  colors: 'none' | 'accent' | 'all'
  /** Felles grafiske detaljer (bånd, rammer, hjørner) fra hovedmalen. */
  deco: boolean
  /** Felles luft (marger). */
  rhythm: boolean
}

export const DEFAULT_THREAD = (lead: string): Thread => ({ lead, fonts: true, colors: 'accent', deco: true, rhythm: true })

export function cleanThread(x: unknown): Thread | null {
  if (!x || typeof x !== 'object') return null
  const r = x as Record<string, unknown>
  if (typeof r.lead !== 'string' || !r.lead) return null
  const colors = r.colors === 'none' || r.colors === 'all' ? r.colors : 'accent'
  return { lead: r.lead.slice(0, 40), fonts: r.fonts !== false, colors, deco: r.deco !== false, rhythm: r.rhythm !== false }
}

export interface Campaign {
  v: 1
  id: string
  name: string
  folder: string | null
  cat: string | null
  event: EventInfo
  /** Gruppene (minst én): hvilken mal (identitet) sidene har – ikke hvor de står. Rekkefølgen er `pages`. */
  groups: Group[]
  /** Kampanjens røde tråd (thread.ts): felles skrift, farger, pynt og luft fra én mal; null/mangler = av. */
  thread?: Thread | null
  pages: Page[]
  versions: Version[]
  rev: number
  created: number
  updated: number
}

/** Gruppen eldre kampanjer får (alle sidene, uten tema). Fast ID, så valideringen gir samme resultat hver gang. */
export const DEFAULT_GROUP_ID = 'g0'
export const defaultGroup = (): Group => ({ id: DEFAULT_GROUP_ID, name: 'Sider', themeId: null })

export const groupOf = (c: Pick<Campaign, 'groups'>, p: Pick<Page, 'groupId'>): Group => c.groups.find((g) => g.id === p.groupId) ?? (c.groups[0] as Group)

/**
 * Sidene i gruppenes rekkefølge (stabil innen gruppen), og hver side med en gyldig gruppe. Brukes etter hver endring,
 * så nummereringen i oversikten, eksporten og rekkefølgen alltid stemmer overens.
 */
export function normalizeOrder<T extends Pick<Campaign, 'groups' | 'pages'>>(c: T): T {
  const groups = c.groups.length ? c.groups : [defaultGroup()]
  const ids = new Set(groups.map((g) => g.id))
  const first = (groups[0] as Group).id
  const pages = c.pages.map((p) => (p.groupId && ids.has(p.groupId) ? p : { ...p, groupId: first }))
  // rekkefølgen er fri (2026-12): sider fra ulike maler og egne sider kan stå om hverandre; gruppen er bare identiteten
  return { ...c, groups, pages }
}

export const MAX_AUTO = 10
export const MAX_MANUAL = 20
export const MAX_PAGES = 60

/** Verdien et felt gir i et tekstlag («når» = dato og klokkeslett). */
export function eventValue(e: EventInfo, k: EventKey): string {
  if (k === 'when') return [e.date, e.time ? (/^kl\.?\s/i.test(e.time) ? e.time : `kl. ${e.time}`) : ''].filter(Boolean).join(' · ')
  return e[k]
}

export function newCampaign(name: string, now = Date.now()): Campaign {
  return { v: 1, id: uid('c'), name: name.trim().slice(0, 120) || 'Ny kampanje', folder: null, cat: null, event: { ...EMPTY_EVENT }, groups: [defaultGroup()], pages: [], versions: [], rev: 0, created: now, updated: now }
}

export function newPage(doc: PdDoc, name?: string, extra: { groupId?: string; layout?: PageLayout | null } = {}): Page {
  return { id: uid('s'), name: (name ?? doc.name ?? 'Side').slice(0, 80), stored: { doc, masks: {}, thumb: '', tpl: null }, binds: {}, applied: {}, ...(extra.groupId ? { groupId: extra.groupId } : {}), ...(extra.layout ? { layout: extra.layout } : {}) }
}

/** Kopi med ny side- og dokument-ID (lagene beholder ID-ene, så koblingene til feltene følger med). */
export function copyPage(p: Page, name?: string): Page {
  const c = structuredClone(p)
  return { ...c, id: uid('s'), name: (name ?? `${p.name} (kopi)`).slice(0, 80), stored: { ...c.stored, doc: { ...c.stored.doc, id: uid('p') } } }
}

/** Kopi av hele kampanjen med nye ID-er for kampanje og sider (versjonene følger ikke med). */
export function copyCampaign(c: Campaign, now = Date.now()): Campaign {
  const n = structuredClone(c)
  return { ...n, id: uid('c'), name: `${c.name} (kopi)`.slice(0, 120), pages: n.pages.map((p) => copyPage(p, p.name)), versions: [], rev: 0, created: now, updated: now }
}

export const formatOf = (d: Pick<PdDoc, 'w' | 'h'>): Format | null => FORMATS.find((f) => f.w === d.w && f.h === d.h) ?? null

// ---------- arrangementsinformasjon ----------

const DATE_LIKE = /\b\d{1,2}\.\s*(jan|feb|mar|apr|mai|jun|jul|aug|sep|okt|nov|des)|\b\d{1,2}[.:]\d{2}\b|\bkl\.?\s*\d|\b(mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag)\b/i
const PLACE_LIKE = /\b(kirke|kirken|salen|kapell|menighetshus|sted|hall|huset|kafé|kafe)\b/i

/**
 * Kobler tekstlag i en side til feltene etter enkle regler: største tekst = tittel, tekst som ligner dato/klokkeslett =
 * «når», tekst som ligner et sted = sted. Bare felt som har verdi, kobles. Gir nye koblinger (eksisterende beholdes).
 */
export function guessBinds(doc: PdDoc, e: EventInfo, have: Record<string, EventKey> = {}): Record<string, EventKey> {
  const texts = doc.layers.filter((L): L is TextLayer => L.type === 'text' && !L.hidden && !!String(L.text).trim())
  const out: Record<string, EventKey> = { ...have }
  const used = new Set(Object.values(out))
  const free = texts.filter((L) => !out[L.id])
  const take = (k: EventKey, pick: (L: TextLayer) => boolean) => {
    if (used.has(k) || !eventValue(e, k)) return
    const L = free.find((x) => !out[x.id] && pick(x))
    if (L) {
      out[L.id] = k
      used.add(k)
    }
  }
  const bySize = [...free].sort((a, b) => b.size - a.size)
  if (!used.has('title') && e.title && bySize[0]) {
    out[bySize[0].id] = 'title'
    used.add('title')
  }
  take('when', (L) => DATE_LIKE.test(L.text))
  take('place', (L) => PLACE_LIKE.test(L.text))
  return out
}

export interface UpdateItem { pageId: string; pageName: string; layerId: string; key: EventKey; now: string; next: string; edited: boolean }

/**
 * Hva en endring i arrangementsinformasjonen vil gjøre: for hvert koblet lag dagens tekst og ny tekst, og om laget er endret
 * for hånd siden sist (dagens tekst ≠ den som sist ble satt inn). Lag der ny tekst er lik dagens, tas ikke med.
 */
export function planEventUpdate(c: Pick<Campaign, 'pages'>, e: EventInfo): UpdateItem[] {
  const out: UpdateItem[] = []
  for (const p of c.pages) {
    for (const [layerId, key] of Object.entries(p.binds)) {
      const L = p.stored.doc.layers.find((x) => x.id === layerId)
      if (!L || L.type !== 'text') continue
      const next = eventValue(e, key)
      if (!next || next === L.text) continue
      const last = p.applied[layerId]
      out.push({ pageId: p.id, pageName: p.name, layerId, key, now: L.text, next, edited: last != null && last !== L.text })
    }
  }
  return out
}

/**
 * F-06: innsatt tekst holdes innenfor tekstfeltet og lerretet med layoutenes egen tilpasning (`fitText`, samme som
 * layoutbytte og «Fra en annen mal»). Feltet er det malteksten hadde, utvidet til margen rundt ankeret (samme regel som
 * `templateBuilt`). Får teksten plass der malteksten fikk plass, er laget urørt (malens størrelse beholdes); ellers
 * krympes skriften til den får plass. Teksten blir aldri større.
 */
export function fitInserted(L: TextLayer, next: string, d: { w: number; h: number }): TextLayer {
  const T: TextLayer = { ...L, text: next }
  if (L.arc) return T
  const t0 = textBox(L)
  const t1 = textBox(T)
  const inside = (X: TextLayer) => {
    const b = bounds([X])
    return b.x0 >= -1 && b.y0 >= -1 && b.x1 <= d.w + 1 && b.y1 <= d.h + 1
  }
  // like stor som malteksten (eller mindre), og innenfor lerretet: urørt
  if (t1.w <= t0.w + 0.5 && t1.h <= t0.h * 1.3 + 0.5 && (inside(T) || !inside(L))) return T
  const m = marginOf(d, null)
  const half = Math.max(t0.w / 2, Math.min(L.x - m, d.w - m - L.x))
  const bw = Math.max(Math.min(t0.w, d.w), Math.min(d.w - 2 * m, half * 2))
  const x0 = L.align === 'left' ? L.x - t0.w / 2 : L.align === 'right' ? L.x + t0.w / 2 - bw : L.x - bw / 2
  // høyden: malens linjehøyde × antall linjer i den nye teksten (luft som i templateBuilt)
  const hh = Math.max(t0.h, (t0.h / Math.max(1, t0.lines.length)) * t1.lines.length) * 0.65
  const box = { x0: Math.max(0, x0), y0: L.y - hh, x1: Math.min(d.w, x0 + bw), y1: L.y + hh, align: L.align, valign: 0.5 }
  let F = fitText(T, box)
  F = { ...F, y: L.y, ...(L.align === 'center' ? { x: L.x } : {}) }
  // rotert tekst (eller en mal som går helt ut til kanten): krymp videre til laget er innenfor lerretet
  for (let i = 0; i < 24 && !inside(F) && inside(L) && F.size > 8; i++) {
    const ls0 = F.size ? (F.ls ?? 0) / F.size : 0
    const size = Math.max(8, Math.floor(F.size * 0.94))
    F = { ...F, size, ls: size * ls0 }
  }
  return F.size > L.size ? { ...F, size: L.size, ls: L.ls } : F
}

/** Setter inn ny tekst i de valgte lagene (`pick`: «sideId:lagId»). Andre lag og sider er urørt. */
export function applyEventUpdate(c: Campaign, e: EventInfo, pick: ReadonlySet<string>): Campaign {
  const pages = c.pages.map((p) => {
    let changed = false
    const applied = { ...p.applied }
    const doc = p.stored.doc
    let base = p.layout?.base
    const layers = doc.layers.map((L) => {
      const key = p.binds[L.id]
      if (!key || L.type !== 'text' || !pick.has(`${p.id}:${L.id}`)) return L
      const next = eventValue(e, key)
      if (!next) return L
      changed = true
      applied[L.id] = next
      const T = fitInserted(L, next, doc)
      // tilpasningen er ikke en egen endring: layoutens grunnlag følger med (ellers ble den tolket som brukerens størrelse)
      const b = base?.[L.id]
      if (b && T.size !== L.size && Math.abs(b.size - L.size) <= 0.5) base = { ...base, [L.id]: { ...b, size: T.size } }
      return T
    })
    if (!changed) return p
    return { ...p, applied, stored: { ...p.stored, doc: { ...doc, layers } }, ...(p.layout && base !== p.layout.base ? { layout: { ...p.layout, base: base as Record<string, SlotBase> } } : {}) }
  })
  return { ...c, event: { ...e }, pages }
}

/** Fyller inn feltene i en ny side (ingen manuelle endringer å ta hensyn til ennå). */
export function fillPage(p: Page, e: EventInfo): Page {
  const binds = guessBinds(p.stored.doc, e, p.binds)
  const tmp: Campaign = { ...newCampaign(''), pages: [{ ...p, binds }] }
  const pick = new Set(Object.keys(binds).map((id) => `${p.id}:${id}`))
  return applyEventUpdate(tmp, e, pick).pages[0] as Page
}

// ---------- versjoner ----------

/** Ny versjon av sidene og informasjonen (uten skisser: de lages på nytt ved åpning). Se `capVersions` for grensene. */
export function addVersion(c: Campaign, kind: 'auto' | 'manual', name: string | null, now = Date.now(), opts: { keep?: boolean } = {}): Campaign {
  const v: Version = { id: uid('v'), at: now, name: name ? name.slice(0, 80) : null, kind, ...(opts.keep ? { keep: true } : {}), event: { ...c.event }, groups: structuredClone(c.groups), pages: structuredClone(c.pages).map((p) => ({ ...p, stored: { ...p.stored, thumb: '' } })), ...(c.thread ? { thread: { ...c.thread } } : {}) }
  const all = [...c.versions, v]
  return { ...c, versions: capVersions(all) }
}

/** Automatiske versjoner: de nyeste beholdes alltid … */
export const AUTO_RECENT = MAX_AUTO
/** … deretter den nyeste per dag (så mange dager tilbake) … */
export const AUTO_DAYS = 7
/** … og den nyeste per uke (så mange uker tilbake). */
export const AUTO_WEEKS = 4
/** Anbefalt grense for versjoner som aldri slettes automatisk (manuelle + beskyttede). Over den: brukeren rydder selv. */
export const MAX_SAVED = MAX_MANUAL + 10

const DAY = 86_400_000

/**
 * Grensene for versjoner (F-08). Bare automatiske versjoner tynnes ut automatisk: de AUTO_RECENT nyeste beholdes,
 * deretter den nyeste fra hver av de siste AUTO_DAYS dagene og hver av de siste AUTO_WEEKS ukene (så eldre historikk
 * ikke forsvinner bare fordi kampanjen er åpnet og endret mange ganger). Manuelle og beskyttede versjoner (`keep`:
 * «Før gjenoppretting», det som ble valgt bort i en konflikt, uløst konflikt) slettes aldri uten brukerens valg; over
 * MAX_SAVED får brukeren beskjed (`savedOverLimit`).
 */
export function capVersions(all: readonly Version[]): Version[] {
  const autos = all.filter((x) => !x.keep && x.kind === 'auto').sort((a, b) => b.at - a.at)
  const keep = new Set(autos.slice(0, AUTO_RECENT).map((x) => x.id))
  const days = new Set(autos.slice(0, AUTO_RECENT).map((x) => Math.floor(x.at / DAY)))
  const weeks = new Set(autos.slice(0, AUTO_RECENT).map((x) => Math.floor(x.at / (7 * DAY))))
  let nd = 0, nw = 0
  for (const v of autos.slice(AUTO_RECENT)) {
    const d = Math.floor(v.at / DAY), w = Math.floor(v.at / (7 * DAY))
    if (!days.has(d) && nd < AUTO_DAYS) {
      keep.add(v.id)
      days.add(d)
      weeks.add(w)
      nd++
    } else if (!weeks.has(w) && nw < AUTO_WEEKS) {
      keep.add(v.id)
      weeks.add(w)
      nw++
    }
  }
  return all.filter((x) => x.keep || x.kind === 'manual' || keep.has(x.id))
}

/** Manuelle og beskyttede versjoner over den anbefalte grensen (0 = innenfor). */
export function savedOverLimit(c: Pick<Campaign, 'versions'>): number {
  return Math.max(0, c.versions.filter((v) => v.keep || v.kind === 'manual').length - MAX_SAVED)
}

/**
 * Gjenoppretter en versjon: dagens tilstand lagres først som beskyttet versjon («Før gjenoppretting»), og ingen andre
 * versjoner slettes eller skyves ut. `pages` = versjonens sider når de ligger i versjonslageret (lastet av kalleren).
 */
export function restoreVersion(c: Campaign, id: string, now = Date.now(), pages?: Page[]): Campaign {
  const v = c.versions.find((x) => x.id === id)
  if (!v) return c
  const before = addVersion(c, 'auto', 'Før gjenoppretting', now, { keep: true })
  return normalizeOrder({ ...before, event: { ...v.event }, groups: v.groups?.length ? structuredClone(v.groups) : before.groups, pages: structuredClone(pages ?? v.pages), thread: v.thread ? { ...v.thread } : null })
}

// ---------- lagring ----------

const isRec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const str = (x: unknown, n: number): string => (typeof x === 'string' ? x.slice(0, n) : '')

function cleanEvent(x: unknown): EventInfo {
  const r = isRec(x) ? x : {}
  return { title: str(r.title, 200), date: str(r.date, 80), time: str(r.time, 40), place: str(r.place, 200), desc: str(r.desc, 2000), contact: str(r.contact, 300) }
}

function cleanPage(x: unknown): Page | null {
  if (!isRec(x) || typeof x.id !== 'string') return null
  const st = PD_SCHEMA.validate(x.stored)
  if (!st.ok) return null
  const binds: Record<string, EventKey> = {}
  if (isRec(x.binds)) for (const [k, v] of Object.entries(x.binds)) if ((EVENT_KEYS as readonly string[]).includes(String(v))) binds[k] = v as EventKey
  const applied: Record<string, string> = {}
  if (isRec(x.applied)) for (const [k, v] of Object.entries(x.applied)) if (typeof v === 'string') applied[k] = v.slice(0, 2000)
  const layout = cleanLayout(x.layout)
  return { id: x.id.slice(0, 40), name: str(x.name, 80) || 'Side', stored: st.value, binds, applied, ...(typeof x.groupId === 'string' && x.groupId ? { groupId: x.groupId.slice(0, 40) } : {}), ...(layout ? { layout } : {}) }
}

const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)

/** Lagrede rollestiler (se slimRoles): en stil uten gyldig lag faller bort. */
function cleanRoles(x: unknown): RoleStyles | null {
  if (!isRec(x)) return null
  const one = (v: unknown, type: 'text' | 'shape', nums: readonly string[]) => (isRec(v) && isRec(v.layer) && v.layer.type === type && nums.every((k) => num((v.layer as Record<string, unknown>)[k]) != null) ? v : null)
  const shape = (v: unknown): RoleStyles['panel'] => {
    const r = one(v, 'shape', ['w', 'h', 'radius', 'strokeW'])
    return r && typeof (r.layer as { fill?: unknown }).fill === 'string' ? { layer: r.layer as unknown as ShapeLayer, src: num(r.src) ?? 0, w: num(r.w) ?? 0, h: num(r.h) ?? 0 } : null
  }
  const h = one(x.heading, 'text', ['size', 'weight'])
  const hl = h?.layer as unknown as TextLayer | undefined
  return {
    heading: h && hl && typeof hl.font === 'string' && typeof hl.color === 'string' ? { layer: hl, src: num(h.src) ?? 0, size: num(h.size) ?? 0 } : null,
    display: [], panel: shape(x.panel), rule: shape(x.rule), frame: null,
  }
}

function cleanLayout(x: unknown): PageLayout | null {
  if (!isRec(x)) return null
  const id = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 60) : null)
  const source = (['theme', 'template', 'blank', 'copy'] as const).find((k) => k === x.source) ?? 'blank'
  const slots: Record<string, string> = {}
  if (isRec(x.slots)) for (const [k, v] of Object.entries(x.slots).slice(0, 400)) if (typeof v === 'string') slots[k.slice(0, 40)] = v.slice(0, 40)
  const base: Record<string, SlotBase> = {}
  if (isRec(x.base)) {
    for (const [k, v] of Object.entries(x.base).slice(0, 400)) {
      if (!isRec(v)) continue
      const b: SlotBase = { font: typeof v.font === 'string' ? v.font.slice(0, 80) : null, color: typeof v.color === 'string' ? v.color.slice(0, 40) : null, size: num(v.size) ?? 0, weight: num(v.weight) ?? 0 }
      const bx = num(v.x)
      const by = num(v.y)
      if (bx != null) b.x = bx
      if (by != null) b.y = by
      if (typeof v.text === 'string') b.text = v.text.slice(0, 400)
      if (typeof v.home === 'string' && /^(heading|quote|sub|body|meta|image):\d{1,4}$/.test(v.home)) b.home = v.home
      if (v.fresh === true) b.fresh = true
      if (typeof v.fmt === 'string') b.fmt = v.fmt.slice(0, 200)
      const bo = num(v.op)
      if (bo != null) b.op = Math.min(1, Math.max(0, bo))
      if (typeof v.plate === 'string' && /^#[0-9a-f]{6}$/i.test(v.plate)) b.plate = v.plate
      base[k.slice(0, 40)] = b
    }
  }
  const theme = cleanTheme(x.theme)
  const roles = x.under === 'own' ? cleanRoles(x.roles) : null
  return { themeId: id(x.themeId), layoutId: id(x.layoutId), source, slots, base, ...(theme ? { theme } : {}), ...(x.under === 'own' ? { under: 'own' as const } : {}), ...(roles ? { roles } : {}) }
}

const HEX = /^#[0-9a-f]{6}$/i
const DECOS: readonly Deco[] = ['frame', 'corners', 'band', 'circle', 'glow']

function cleanRef(x: unknown): TplRef | null {
  if (!isRec(x) || typeof x.id !== 'string' || !x.id) return null
  const kind = (['library', 'own', 'shared', 'builtin'] as const).find((k) => k === x.kind)
  return kind ? { kind, id: x.id.slice(0, 80), name: str(x.name, 120) || 'Mal' } : null
}

/** Et lagret tema (øyeblikksbilde av malens identitet). Ugyldige felt får trygge verdier; uten farger = ikke et tema. */
export function cleanTheme(x: unknown, depth = 0): Theme | null {
  if (!isRec(x) || typeof x.id !== 'string' || !Array.isArray(x.colors) || x.colors.length !== 3 || !x.colors.every((c) => typeof c === 'string' && HEX.test(c))) return null
  const f = isRec(x.fonts) ? x.fonts : {}
  const fs = (v: unknown, d: string) => (typeof v === 'string' && v ? v.slice(0, 80) : d)
  const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
  const deco = Array.isArray(x.deco) ? x.deco.filter((d): d is Deco => (DECOS as readonly string[]).includes(String(d))) : []
  const tplDeco: TplDeco[] = Array.isArray(x.tplDeco)
    ? x.tplDeco.flatMap((d): TplDeco[] => (isRec(d) && isRec(d.layer) && typeof d.layer.id === 'string' && typeof d.layer.type === 'string' && Array.isArray(d.box) && d.box.length === 4 && d.box.every((v) => typeof v === 'number')
      ? [{ layer: d.layer as unknown as TplDeco['layer'], box: d.box as TplDeco['box'], top: !!d.top, span: !!d.span }] : [])).slice(0, 8)
    : []
  return {
    id: x.id.slice(0, 80), name: str(x.name, 120) || 'Mal', desc: str(x.desc, 300),
    colors: [x.colors[0] as string, x.colors[1] as string, x.colors[2] as string],
    fonts: { heading: fs(f.heading, 'Archivo'), body: fs(f.body, 'Archivo'), headW: n(f.headW, 700), bodyW: n(f.bodyW, 400), upper: !!f.upper, ls: n(f.ls, 0) },
    bg: x.bg === 'gradient' || x.bg === 'vignette' ? x.bg : 'solid',
    deco, rhythm: Math.max(0.6, Math.min(1.6, n(x.rhythm, 1))), tone: x.tone === 'mørk' ? 'mørk' : 'lys',
    ...(typeof x.bg2 === 'string' && HEX.test(x.bg2) ? { bg2: x.bg2 } : {}),
    ...(typeof x.bgAng === 'number' ? { bgAng: x.bgAng } : {}),
    ...(isRec(x.vig) ? { vig: { on: true, amt: n(x.vig.amt, 0.55), size: n(x.vig.size, 0.5), color: typeof x.vig.color === 'string' ? x.vig.color : '#000000', top: !!x.vig.top } } : {}),
    ...(isRec(x.fill) ? { fill: x.fill as unknown as NonNullable<Theme['fill']> } : {}),
    ...(tplDeco.length ? { tplDeco } : {}),
    ...(typeof x.panel === 'string' && HEX.test(x.panel) ? { panel: x.panel.toLowerCase() } : {}),
    ...(depth < 1 && isRec(x.of) ? (() => { const of = cleanTheme(x.of, depth + 1); return of ? { of } : {} })() : {}),
  }
}

function cleanGroups(x: unknown): Group[] {
  if (!Array.isArray(x)) return []
  const seen = new Set<string>()
  return x.flatMap((g): Group[] => {
    if (!isRec(g) || typeof g.id !== 'string' || !g.id || seen.has(g.id)) return []
    seen.add(g.id)
    const fmt = typeof g.format === 'string' && FORMATS.some((f) => f.k === g.format) ? g.format : null
    const themeId = typeof g.themeId === 'string' && g.themeId ? g.themeId.slice(0, 60) : null
    let theme = cleanTheme(g.theme)
    let tpl = cleanRef(g.tpl)
    // grupper fra før malene bestemte temaet: et innebygd tema blir den innebygde kampanjemalen
    const builtin = THEMES.find((t) => t.id === themeId)
    if (!tpl && builtin) {
      tpl = { kind: 'builtin', id: builtin.id, name: builtin.name }
      theme = null
    }
    const tplDoc = validDoc(g.tplDoc) ? (g.tplDoc as PdDoc) : null
    return [{ id: g.id.slice(0, 40), name: str(g.name, 80) || 'Gruppe', themeId, ...(g.custom === true ? { custom: true } : {}), ...(fmt ? { format: fmt } : {}), ...(tpl ? { tpl } : {}), ...(theme ? { theme } : {}), ...(tplDoc ? { tplDoc } : {}) }]
  }).slice(0, 30)
}

const HASH = /^[0-9a-f]{64}$/
/** Liste med hasher (versjonslageret); null = mangler eller ugyldig. */
function hashList(x: unknown): string[] | null {
  return Array.isArray(x) && x.every((h) => typeof h === 'string' && HASH.test(h)) ? [...(x as string[])] : null
}

export function validateCampaign(input: unknown): Validation<Campaign> {
  if (!isRec(input) || input.v !== 1 || typeof input.id !== 'string' || !Array.isArray(input.pages)) return { ok: false, errors: ['kampanje: ugyldig'] }
  // S-P-06: sidene kuttes aldri ved lesing (eldre data, import, sammenslåing kan ha flere enn MAX_PAGES); grensen
  // gjelder bare når brukeren legger til sider
  const pages = input.pages.map(cleanPage).filter((p): p is Page => !!p)
  const versions: Version[] = Array.isArray(input.versions)
    ? input.versions.flatMap((v): Version[] => {
        if (!isRec(v) || typeof v.id !== 'string') return []
        const refs = hashList(v.refs)
        if (!Array.isArray(v.pages) && !refs) return []
        const groups = cleanGroups(v.groups)
        const th = cleanThread(v.thread)
        const baseRefs = hashList(v.baseRefs)
        const masks = hashList(v.masks)
        const base = Array.isArray(v.base) ? v.base.map(cleanPage).filter((p): p is Page => !!p) : null
        return [{
          id: v.id, at: Number(v.at) || 0, name: typeof v.name === 'string' ? v.name.slice(0, 80) : null, kind: v.kind === 'manual' ? 'manual' : 'auto', event: cleanEvent(v.event),
          pages: refs ? [] : (v.pages as unknown[]).map(cleanPage).filter((p): p is Page => !!p),
          ...(groups.length ? { groups } : {}), ...(th ? { thread: th } : {}), ...(v.keep === true ? { keep: true } : {}), ...(v.draft === true ? { draft: true } : {}),
          ...(refs ? { refs, n: typeof v.n === 'number' ? v.n : refs.length } : {}), ...(Array.isArray(v.assets) && v.assets.every((a) => typeof a === 'string' && isUuid(a)) ? { assets: [...(v.assets as string[])] } : {}), ...(masks ? { masks } : {}), ...(baseRefs ? { baseRefs } : {}), ...(base && !baseRefs ? { base } : {}),
        }]
      })
    : []
  // eldre kampanjer (uten grupper): én gruppe uten tema med alle sidene
  const groups = cleanGroups(input.groups)
  const value: Campaign = normalizeOrder({
    v: 1, id: input.id.slice(0, 40), name: str(input.name, 120) || 'Kampanje', folder: str(input.folder, 60) || null, cat: str(input.cat, 60) || null,
    event: cleanEvent(input.event), groups: groups.length ? groups : [defaultGroup()], pages, versions, rev: Number(input.rev) || 0, created: Number(input.created) || 0, updated: Number(input.updated) || 0,
    ...(cleanThread(input.thread) ? { thread: cleanThread(input.thread) } : {}),
  })
  return { ok: true, value }
}

export const CAMPAIGN_SCHEMA: ProjectSchema<Campaign> = {
  tool: 'campaign-studio',
  // 2: malunderlag og rollestiler på siden (F-04). En eldre fane skal ikke kunne åpne og lagre bort de nye feltene (B-13).
  version: 2,
  migrations: { 1: (doc) => doc },
  validate: validateCampaign,
  // S-P-08: alle bilder kampanjen trenger: sidene, gruppenes maler, versjonene i dokumentet og versjonene i
  // versjonslageret (deres bilder står i `assets`), så gjenoppretting aldri gir tom bildeplass
  assetsOf: (c) => {
    const out = collectAssetRefs({ pages: c.pages, groups: c.groups, versions: c.versions.map((v) => ({ pages: v.pages, base: v.base ?? null, groups: v.groups ?? null })) })
    for (const v of c.versions) for (const a of v.assets ?? []) out.add(a)
    return [...out] as AssetId[]
  },
  // samme pakke importert to ganger gir to uavhengige kampanjer; en uløst konflikt gjelder bare originalen
  reidentify: (c) => ({ ...c, id: uid('c'), rev: 0, versions: c.versions.map(({ draft, ...v }) => (draft ? { ...v, keep: true } : v)) }),
  forPackage: (c, chunks) => inlineAll(c, chunks),
}

/**
 * Tekstlag som er innhold uansett hva som står i dem: satt inn fra arrangementsinformasjonen, eller koblet til et felt som
 * har en verdi (oppdateringen hopper over tekster som allerede er like, så `applied` alene er ikke nok). F-09.
 */
export function eventContent(p: Pick<Page, 'binds' | 'applied'>, e: EventInfo): ReadonlySet<string> {
  return new Set([...Object.keys(p.applied), ...Object.entries(p.binds).filter(([, k]) => !!eventValue(e, k)).map(([id]) => id)])
}
