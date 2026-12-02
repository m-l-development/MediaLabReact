import type { AssetId } from '../../domain/ids'
import type { ProjectSchema } from '../../services/projects/project-service'
import type { Validation } from '../../domain/validation'
import { FORMATS, uid, type Format, type PdDoc, type TextLayer } from '../photo-design/engine/model'
import { assetIdsOf, PROJECT_SCHEMA as PD_SCHEMA, type PdStored } from '../photo-design/repo'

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

export interface Page {
  id: string
  name: string
  stored: PdStored
  /** lag-ID → felt */
  binds: Record<string, EventKey>
  /** lag-ID → teksten som sist ble satt inn fra feltet */
  applied: Record<string, string>
}

export interface Version { id: string; at: number; name: string | null; kind: 'auto' | 'manual'; pages: Page[]; event: EventInfo }

export interface Campaign {
  v: 1
  id: string
  name: string
  folder: string | null
  cat: string | null
  event: EventInfo
  pages: Page[]
  versions: Version[]
  rev: number
  created: number
  updated: number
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
  return { v: 1, id: uid('c'), name: name.trim().slice(0, 120) || 'Ny kampanje', folder: null, cat: null, event: { ...EMPTY_EVENT }, pages: [], versions: [], rev: 0, created: now, updated: now }
}

export function newPage(doc: PdDoc, name?: string): Page {
  return { id: uid('s'), name: (name ?? doc.name ?? 'Side').slice(0, 80), stored: { doc, masks: {}, thumb: '', tpl: null }, binds: {}, applied: {} }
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

/** Setter inn ny tekst i de valgte lagene (`pick`: «sideId:lagId»). Andre lag og sider er urørt. */
export function applyEventUpdate(c: Campaign, e: EventInfo, pick: ReadonlySet<string>): Campaign {
  const pages = c.pages.map((p) => {
    let changed = false
    const applied = { ...p.applied }
    const layers = p.stored.doc.layers.map((L) => {
      const key = p.binds[L.id]
      if (!key || L.type !== 'text' || !pick.has(`${p.id}:${L.id}`)) return L
      const next = eventValue(e, key)
      if (!next) return L
      changed = true
      applied[L.id] = next
      return { ...L, text: next }
    })
    return changed ? { ...p, applied, stored: { ...p.stored, doc: { ...p.stored.doc, layers } } } : p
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

/** Ny versjon av sidene og informasjonen (uten skisser: de lages på nytt ved åpning). Eldste automatiske kastes over taket. */
export function addVersion(c: Campaign, kind: 'auto' | 'manual', name: string | null, now = Date.now()): Campaign {
  const v: Version = { id: uid('v'), at: now, name: name ? name.slice(0, 80) : null, kind, event: { ...c.event }, pages: structuredClone(c.pages).map((p) => ({ ...p, stored: { ...p.stored, thumb: '' } })) }
  const all = [...c.versions, v]
  const autos = all.filter((x) => x.kind === 'auto')
  const manual = all.filter((x) => x.kind === 'manual')
  const keep = new Set([...autos.slice(-MAX_AUTO), ...manual.slice(-MAX_MANUAL)].map((x) => x.id))
  return { ...c, versions: all.filter((x) => keep.has(x.id)) }
}

/** Gjenoppretter en versjon: dagens tilstand lagres først som egen versjon, ingen versjoner slettes. */
export function restoreVersion(c: Campaign, id: string, now = Date.now()): Campaign {
  const v = c.versions.find((x) => x.id === id)
  if (!v) return c
  const before = addVersion(c, 'auto', 'Før gjenoppretting', now)
  return { ...before, event: { ...v.event }, pages: structuredClone(v.pages) }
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
  return { id: x.id.slice(0, 40), name: str(x.name, 80) || 'Side', stored: st.value, binds, applied }
}

export function validateCampaign(input: unknown): Validation<Campaign> {
  if (!isRec(input) || input.v !== 1 || typeof input.id !== 'string' || !Array.isArray(input.pages)) return { ok: false, errors: ['kampanje: ugyldig'] }
  const pages = input.pages.map(cleanPage).filter((p): p is Page => !!p).slice(0, MAX_PAGES)
  const versions: Version[] = Array.isArray(input.versions)
    ? input.versions.flatMap((v): Version[] => {
        if (!isRec(v) || typeof v.id !== 'string' || !Array.isArray(v.pages)) return []
        return [{ id: v.id, at: Number(v.at) || 0, name: typeof v.name === 'string' ? v.name.slice(0, 80) : null, kind: v.kind === 'manual' ? 'manual' : 'auto', event: cleanEvent(v.event), pages: v.pages.map(cleanPage).filter((p): p is Page => !!p) }]
      })
    : []
  return {
    ok: true,
    value: {
      v: 1, id: input.id.slice(0, 40), name: str(input.name, 120) || 'Kampanje', folder: str(input.folder, 60) || null, cat: str(input.cat, 60) || null,
      event: cleanEvent(input.event), pages, versions, rev: Number(input.rev) || 0, created: Number(input.created) || 0, updated: Number(input.updated) || 0,
    },
  }
}

export const CAMPAIGN_SCHEMA: ProjectSchema<Campaign> = {
  tool: 'campaign-studio',
  version: 1,
  migrations: {},
  validate: validateCampaign,
  assetsOf: (c) => [...new Set(c.pages.flatMap((p) => assetIdsOf(p.stored.doc)))] as AssetId[],
}
