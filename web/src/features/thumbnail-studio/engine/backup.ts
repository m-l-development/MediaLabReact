import { isBaseKey, type BaseKey } from './layouts'
import { cleanFilters } from './filters'
import { cleanPaint } from './paint'
import { cleanQr } from '../../../shared/qr/qr'
import { ASSETS, emptyDoc, L, MAX_IMG, MAX_SLOTS, MAX_TPL, refsOf, uid, type Doc, type Layer, type LayerType } from './model'
import type { AdvAdj, AdvKey } from '../../../shared/image/AdvAdjust'
import { cleanTextStyle, imageRefOf } from '../../../components/fontpicker/images'
import { cleanOrigin, type Origin } from '../../../services/shared-versions'

/** Kategori (felles for menigheten når ConnectHub er tilgjengelig): navn, standardoppsett og grunnoppsett. */
export interface Category {
  id: string
  name: string
  desc: string
  base: BaseKey
  baseDoc?: Doc | null
  baseName?: string
  defaultLayout?: string
  layouts?: { id: string; name: string; doc: Doc }[]
}

/** Personlig mal (maks 5 per kategori). */
export interface Template {
  id: string
  catId: string
  name: string
  doc: Doc
  thumb: string
  updated: number
  /** Kopi av en mal delt med menigheten: den delte malens id og versjonen (L6, «Ny versjon finnes»). */
  from?: Origin | null
}

export const DEFAULT_CATS: readonly Category[] = [
  { id: 'sunday', name: 'Søndagsmøte', desc: 'Svart bakgrunn med gult scenelys og stort navn.', base: 'sunday' },
  { id: 'kbs', name: 'Kveldsbibelskole', desc: 'Blå bakgrunn, bilde i bue og navnet i en hvit boks.', base: 'kbs' },
  { id: 'youth', name: 'Ungdomsmøte', desc: 'Mørk lilla med skrå fargeblokk og stor tittel.', base: 'youth' },
]

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Kopierer bare kjente felt med riktig type (som dagens app). */
function cleanObj<T extends object>(dst: T, src: unknown): T {
  if (!isRec(src)) return dst
  const d = dst as Record<string, unknown>
  for (const k of Object.keys(d)) {
    const dv = d[k]
    const v = src[k]
    if (v === undefined || k === 'id') continue
    if (typeof v === 'number' && !Number.isFinite(v)) continue
    if (dv === null ? v === null || typeof v === 'string' : typeof v === typeof dv) d[k] = typeof v === 'string' ? v.slice(0, 2000) : v
  }
  return dst
}

const CH_REF = /^ch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const M_REF = /^m:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Bildekilde etter kontroll. `local` gjør om lokale kilder (`db:`/`m:`) til nye (eller null når bildet ikke finnes).
 * Fellesmappe-referanser og gamle innebygde logoer beholdes.
 */
export type LocalMap = (src: string) => string | null

function cleanSrc(v: unknown, local: LocalMap): string | null {
  if (typeof v !== 'string') return null
  if (v.startsWith('asset:')) return ASSETS[v.slice(6)] ? v : null
  if (CH_REF.test(v)) return v
  if (v.startsWith('db:') || M_REF.test(v)) return local(v)
  return null
}

const LAYER_TYPES: readonly LayerType[] = ['text', 'image', 'shape', 'glow']

/** Kontrollerer et dokument fra fil, database eller menigheten. → null når det ikke er et dokument. */
export function cleanDoc(doc: unknown, local: LocalMap): Doc | null {
  if (!isRec(doc) || !Array.isArray(doc.layers) || !isRec(doc.bg)) return null
  const d = emptyDoc()
  cleanObj(d.bg, doc.bg)
  cleanObj(d.vig, doc.vig)
  if (typeof doc.lay === 'string' && /^[a-z]{1,20}$/.test(doc.lay)) d.lay = doc.lay
  // «Bytt oppsett»: oppsettets lag (lag-ID → signatur), engine/swap-layout.ts
  if (isRec(doc.layoutSigs)) {
    const ls = Object.entries(doc.layoutSigs).filter(([k, v]) => /^[a-z0-9]{1,40}$/i.test(k) && typeof v === 'string' && v.length <= 2400).slice(0, 200)
    if (ls.length) d.layoutSigs = Object.fromEntries(ls) as Record<string, string>
  }
  if (typeof doc.slots === 'number' && Number.isFinite(doc.slots) && doc.slots > MAX_IMG) d.slots = Math.min(MAX_SLOTS, Math.floor(doc.slots))
  if (!['color', 'gradient', 'image'].includes(d.bg.type)) d.bg.type = 'color'
  d.bg.src = cleanSrc(d.bg.src, local)
  d.bg.orig = null
  const layers = (doc.layers as unknown[]).filter((l): l is Record<string, unknown> => isRec(l) && LAYER_TYPES.includes(l.type as LayerType)).slice(0, 120)
  d.layers = layers.map((l) => {
    const n = cleanObj(L(l.type as LayerType), l) as Layer
    n.id = typeof l.id === 'string' && /^[a-z0-9]{1,40}$/i.test(l.id) ? l.id : uid()
    if (typeof l.link === 'string' && /^[a-z0-9]{1,40}$/i.test(l.link)) n.link = l.link
    if (typeof l.grp === 'string' && /^[a-z0-9]{1,40}$/i.test(l.grp)) n.grp = l.grp
    cleanExtra(n, l, local)
    if (n.type === 'text') {
      if (typeof l.barW === 'number' && Number.isFinite(l.barW)) n.barW = l.barW
      if (typeof l.barGap === 'number' && Number.isFinite(l.barGap)) n.barGap = l.barGap
    }
    if (n.type === 'image') {
      n.src = cleanSrc(n.src, local)
      n.orig = cleanSrc(n.orig, local)
      // bildejusteringene finnes ikke i standardlaget, så cleanObj tar dem ikke med – før ble de borte når malen ble åpnet
      for (const k of ['bri', 'con', 'sat'] as const) {
        const v = l[k]
        if (typeof v === 'number' && Number.isFinite(v)) n[k] = Math.max(-100, Math.min(100, v))
      }
      const adj = cleanAdj(l.adj)
      if (adj) n.adj = adj
      // bildefiltrene (F01–F13) etter kontroll; mangler = ingen filtre
      const fl = cleanFilters(l.filters)
      if (fl?.length) n.filters = fl
      if (typeof l.fill === 'string' && /^#[0-9a-f]{6}$/i.test(l.fill)) n.fill = l.fill
      // motivpunktet i kildebildet («Bytt oppsett», engine/swap-layout.ts): andeler 0…1 eller null per akse
      const fo = l.focus
      if (isRec(fo)) {
        const ax = (v: unknown): number | null | undefined => (v === null ? null : (NUM(v, 0, 1) ?? undefined))
        const x = ax(fo.x)
        const y = ax(fo.y)
        if (x !== undefined && y !== undefined && (x !== null || y !== null)) n.focus = { x, y }
      }
    }
    return n
  })
  return d
}

const NUM = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null)
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s/%]+\)|transparent|color\(srgb[\d.\s/%-]+\))$/i
const BLEND = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'])
const nums = (v: unknown, n: number[], lo: number, hi: number): number[] | null => (Array.isArray(v) && n.includes(v.length) && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? v.map((x: number) => Math.max(lo, Math.min(hi, x))) : null)

/**
 * Feltene fra malene i fase 3 (blandemodus, uskarphet, skygger, egne hjørner, polygon, maling, kursiv, bredde, kontur,
 * stiplet/ensidig kant, fri form) etter kontroll. Mangler de, tegnes laget som før.
 */
function cleanExtra(n: Layer, l: Record<string, unknown>, local: LocalMap) {
  // «Bytt oppsett» (engine/swap-layout.ts): laget hører til oppsettet / er lagt til side
  if (l.park === 'person' || l.park === 'name' || l.park === 'theme' || l.park === 'image') n.park = l.park
  if (typeof l.blend === 'string' && BLEND.has(l.blend)) n.blend = l.blend
  const bl = NUM(l.blur, 0, 400)
  if (bl) n.blur = bl
  if (Array.isArray(l.shadows)) {
    const sh = l.shadows.slice(0, 8).flatMap((x: unknown) => {
      if (!isRec(x) || typeof x.c !== 'string' || !COLOR.test(x.c)) return []
      const o = { x: NUM(x.x, -2000, 2000) ?? 0, y: NUM(x.y, -2000, 2000) ?? 0, b: NUM(x.b, 0, 1000) ?? 0, c: x.c }
      const sp = NUM(x.s, -1000, 1000)
      return [{ ...o, ...(sp ? { s: sp } : {}), ...(x.inset === true ? { inset: true } : {}) }]
    })
    if (sh.length) n.shadows = sh
  }
  if (n.type === 'text') {
    if (l.italic === true) n.italic = true
    const sy = NUM(l.sy, 0.1, 10)
    if (sy && sy !== 1) n.sy = sy
    const st = NUM(l.stretch, 25, 200)
    if (st && st !== 100) {
      n.stretch = st
      if (l.stretchSrc === 'user') n.stretchSrc = 'user'
    }
    const sw = NUM(l.stroke, 0, 200)
    if (sw) n.stroke = sw
    if (typeof l.strokeColor === 'string' && COLOR.test(l.strokeColor)) n.strokeColor = l.strokeColor
    const p = cleanPaint(l.paint)
    if (p?.length) n.paint = p
    if ('fillSrc' in l) n.fillSrc = l.fillSrc == null ? null : cleanSrc(l.fillSrc, local)
    // fontpopupens stil (uendret); Bildefyll-bildet som de andre bildekildene
    const ts = cleanTextStyle(l.textStyle, (img) => cleanSrc(img, local))
    if (ts) n.textStyle = ts
  }
  if (n.type === 'image' || n.type === 'shape') {
    const r = nums(l.radii, [8], 0, 20000)
    if (r) n.radii = r
    const pl = Array.isArray(l.poly) && l.poly.length % 2 === 0 ? nums(l.poly, Array.from({ length: 62 }, (_, i) => i + 6), -2, 3) : null
    if (pl) n.poly = pl
  }
  if (n.type === 'shape') {
    const p = cleanPaint(l.paint)
    if (p?.length) n.paint = p
    const d = nums(l.dash, [2, 4], 0, 2000)
    if (d) n.dash = d
    const sd = nums(l.sides, [4], 0, 2000)
    if (sd) n.sides = sd
    const pa = l.path
    if (isRec(pa) && typeof pa.d === 'string' && pa.d.length < 20000 && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+eE-]+$/.test(pa.d)) {
      const vw = NUM(pa.vw, 0.001, 100000)
      const vh = NUM(pa.vh, 0.001, 100000)
      if (vw && vh) n.path = { d: pa.d, vw, vh, ...(pa.fillRule === 'evenodd' ? { fillRule: 'evenodd' as const } : {}) }
    }
    if (n.kind === 'path' && !n.path) n.kind = 'rect'
    if (n.kind === 'qr') {
      const q = cleanQr(l.qr)
      if (q) n.qr = q
      else n.kind = 'rect'
    }
  } 
}

const ADJ_RANGE: Record<AdvKey, [number, number]> = { exp: [-100, 100], bri: [-100, 100], con: [-100, 100], hi: [-100, 100], sh: [-100, 100], sat: [-100, 100], temp: [-100, 100], tint: [-100, 100], hue: [-180, 180], fade: [0, 100], blur: [0, 100], vig: [-100, 100], grain: [0, 100] }

/** Avanserte bildejusteringer etter kontroll: kjente tall innenfor grensene og kurver med 2–16 punkter i 0–1. */
function cleanAdj(v: unknown): AdvAdj | null {
  if (!isRec(v)) return null
  const out: AdvAdj = {}
  for (const k of Object.keys(ADJ_RANGE) as AdvKey[]) {
    const x = v[k]
    const [a, b] = ADJ_RANGE[k]
    const c = typeof x === 'number' && Number.isFinite(x) ? Math.max(a, Math.min(b, x)) : 0
    if (c) out[k] = c
  }
  for (const k of ['curve', 'curveR', 'curveG', 'curveB'] as const) {
    const p = v[k]
    if (!Array.isArray(p) || p.length < 2 || p.length > 16) continue
    const pts = p.filter((q): q is [number, number] => Array.isArray(q) && q.length === 2 && q.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1))
    if (pts.length === p.length) out[k] = pts.map((q) => [q[0], q[1]] as [number, number])
  }
  return Object.keys(out).length ? out : null
}

export function cleanCategory(c: unknown, local: LocalMap): Category | null {
  if (!isRec(c) || typeof c.id !== 'string') return null
  const out: Category = {
    id: c.id.slice(0, 40),
    name: String(c.name ?? 'Kategori').slice(0, 40),
    desc: String(c.desc ?? '').slice(0, 200),
    base: isBaseKey(c.base) ? c.base : 'blank',
    baseDoc: c.baseDoc ? cleanDoc(c.baseDoc, local) : null,
  }
  if (typeof c.baseName === 'string' && c.baseName) out.baseName = c.baseName.slice(0, 40)
  if (typeof c.defaultLayout === 'string' && c.defaultLayout) out.defaultLayout = c.defaultLayout.slice(0, 40)
  if (Array.isArray(c.layouts)) {
    out.layouts = c.layouts.slice(0, 4).flatMap((l: unknown) => {
      if (!isRec(l) || typeof l.id !== 'string') return []
      const doc = cleanDoc(l.doc, local)
      return doc ? [{ id: l.id.slice(0, 40), name: String(l.name ?? 'Grunnoppsett').slice(0, 40), doc }] : []
    })
  }
  return out
}

/** Alle dokumentene i kategoriene og malene. */
export function docsOf(cats: readonly Category[], tpls: readonly Template[]): Doc[] {
  const out: Doc[] = []
  for (const c of cats) {
    if (c.baseDoc) out.push(c.baseDoc)
    for (const l of c.layouts ?? []) out.push(l.doc)
  }
  for (const t of tpls) out.push(t.doc)
  return out
}

/** Nøkkel i sikkerhetskopien for en lokal kilde (samme form som dagens app: `u` + bokstaver/tall). */
export const backupKey = (src: string): string => (src.startsWith('db:') ? src.slice(3) : 'u' + src.slice(2).replace(/-/g, ''))

function mapDocSrcs(doc: Doc, f: (src: string) => string): Doc {
  const d: Doc = JSON.parse(JSON.stringify(doc)) as Doc
  const m = (v: string | null | undefined) => (v ? f(v) : v ?? null)
  for (const l of d.layers) {
    if (l.type === 'image') {
      l.src = m(l.src)
      l.orig = m(l.orig)
    }
    const ref = l.type === 'text' ? imageRefOf(l.textStyle) : null
    if (ref && l.type === 'text' && l.textStyle) l.textStyle = { ...l.textStyle, effect: { ...l.textStyle.effect, image: f(ref) } }
  }
  d.bg.src = m(d.bg.src)
  if (d.bg.orig) d.bg.orig = m(d.bg.orig)
  return d
}

/**
 * Sikkerhetskopi i dagens format (`app: 'thumbstudio', v: 1`), så den kan gjenopprettes i begge appene.
 * Lokale bilder legges ved som data-URL-er; Fellesmappe-bilder bare som referanse.
 */
export async function backup(cats: readonly Category[], tpls: readonly Template[], readBlob: (src: string) => Promise<Blob | null>, now = Date.now()): Promise<Blob> {
  const local = (s: string) => s.startsWith('m:') || s.startsWith('db:')
  const toKey = (s: string) => (local(s) ? 'db:' + backupKey(s) : s)
  const srcs = new Set<string>()
  for (const d of docsOf(cats, tpls)) for (const s of refsOf(d)) if (local(s)) srcs.add(s)
  const images: Record<string, string> = {}
  for (const s of srcs) {
    const b = await readBlob(s).catch(() => null)
    if (b) images[backupKey(s)] = await blobToData(b)
  }
  const outCats = cats.map((c) => ({
    ...c,
    baseDoc: c.baseDoc ? mapDocSrcs(c.baseDoc, toKey) : null,
    ...(c.layouts ? { layouts: c.layouts.map((l) => ({ ...l, doc: mapDocSrcs(l.doc, toKey) })) } : {}),
  }))
  const outTpls = tpls.map((t) => ({ ...t, doc: mapDocSrcs(t.doc, toKey) }))
  return new Blob([JSON.stringify({ app: 'thumbstudio', v: 1, date: now, cats: outCats, tpls: outTpls, images })], { type: 'application/json' })
}

/**
 * Leser en sikkerhetskopi. Bildene lagres med `putImage` (→ ny kilde, f.eks. `m:<id>`), og alle dokumenter kontrolleres.
 * Kaster Error('file') eller Error('format') når filen ikke kan brukes.
 */
export async function restore(file: File, putImage: (blob: Blob, key: string) => Promise<string | null>): Promise<{ cats: Category[]; tpls: Template[] }> {
  if (!file || file.size > 400 * 1024 * 1024 || !/\.json$/i.test(file.name || '')) throw new Error('file')
  let j: unknown
  try {
    j = JSON.parse(await file.text())
  } catch {
    throw new Error('format')
  }
  if (!isRec(j) || j.app !== 'thumbstudio' || !Array.isArray(j.cats) || !Array.isArray(j.tpls)) throw new Error('format')
  const images = isRec(j.images) ? j.images : {}
  const map = new Map<string, string>()
  for (const k of Object.keys(images)) {
    if (!/^u[a-z0-9]{4,40}$/i.test(k)) continue
    const b = dataToBlob(images[k])
    if (!b || b.size > 40 * 1024 * 1024) continue
    const src = await putImage(b, k)
    if (src) map.set('db:' + k, src)
  }
  const local: LocalMap = (s) => map.get(s) ?? (s.startsWith('m:') ? s : null)
  const cats = (j.cats as unknown[]).map((c) => cleanCategory(c, local)).filter((c): c is Category => !!c).slice(0, 30)
  // en fil uten en eneste brukbar kategori skal aldri erstatte (tømme) det brukeren har
  if (!cats.length) throw new Error('format')
  const per = new Map<string, number>()
  const tpls: Template[] = []
  for (const t of j.tpls as unknown[]) {
    if (!isRec(t) || typeof t.id !== 'string' || typeof t.catId !== 'string' || !cats.some((c) => c.id === t.catId)) continue
    const n = (per.get(t.catId) ?? 0) + 1
    per.set(t.catId, n)
    if (n > MAX_TPL) continue
    const doc = cleanDoc(t.doc, local)
    if (!doc) continue
    tpls.push({
      id: t.id.slice(0, 40), catId: t.catId, name: String(t.name ?? 'Uten navn').slice(0, 60), doc,
      thumb: typeof t.thumb === 'string' && /^data:image\/(jpeg|png);base64,/.test(t.thumb) ? t.thumb : '',
      updated: typeof t.updated === 'number' && Number.isFinite(t.updated) ? t.updated : Date.now(),
      ...((o) => (o ? { from: o } : {}))(cleanOrigin(t.from)),
    })
  }
  return { cats, tpls }
}

export async function blobToData(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${b.type || 'application/octet-stream'};base64,${btoa(bin)}`
}

export function dataToBlob(u: unknown): Blob | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(typeof u === 'string' ? u : '')
  if (!m?.[1] || !m[2]) return null
  const bin = atob(m[2])
  const a = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i)
  return new Blob([a], { type: m[1] })
}
