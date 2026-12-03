/**
 * Regresjonsporten for editoren (EDITOR trinn 0, web/e2e-regresjon): tegner malene og de lagrede referansedokumentene med
 * appens egne renderere og gir SHA-256 per dokument og per lag. Lastes i nettleseren av e2e-regresjon/editor-regresjon.spec.ts
 * (`import('/app/src/test/regresjon/harness.ts')`). Endrer ingenting i appen; bare lesing og tegning på egne lerreter.
 *
 * Determinisme: tegningen starter først når fontene til dokumentet er lastet (docFonts / ensureFonts + document.fonts.ready),
 * tekstbildene med fontpopupens stil er ferdige (pdStyledReady / styledReady) og kornmaskene er hentet (docFonts laster
 * grunge-maskene). Tomme bildefelt tegnes uten plassholder (som eksporten), og malbildene (logoene) lastes før tegning.
 */
import { docFonts, pdStyledReady, render as pdRender, type Media } from '../../features/photo-design/engine/render'
import { newDoc, TEMPLATES, type PdDoc, type PdLayer } from '../../features/photo-design/engine/model'
import { loadLibrary as loadPhotoLib } from '../../features/photo-design/engine/templates'
import { ensureFonts, Renderer } from '../../features/thumbnail-studio/engine/render'
import { ImageCache } from '../../features/thumbnail-studio/engine/images'
import { H as TH, W as TW, type Doc as ThumbDoc, type TextLayer as ThumbText } from '../../features/thumbnail-studio/engine/model'
import { loadLibrary as loadThumbLib } from '../../features/thumbnail-studio/engine/templates'
import { base as thumbBase, BASE_KEYS, layout as thumbLayout, LAYOUT_KEYS } from '../../features/thumbnail-studio/engine/layouts'
import { legacyClear, thumbTextStyle } from '../../features/thumbnail-studio/engine/styled'

export type Kind = 'photo' | 'thumb'
export interface Case { key: string; kind: Kind; doc: PdDoc | ThumbDoc }
export interface LayerHash { i: number; name: string; type: string; data: string; px: string }
export interface CaseHash {
  key: string; kind: Kind; w: number; h: number; s1: string; s025: string; layers: LayerHash[]; png?: string
  /** Antall tegninger i skala 1 før to på rad var like (1 = første tegning var ferdig). */
  settle: number
  /** Hash for første tegning når den skilte seg fra den ferdige (fonter som lastes under tegningen, AK5). */
  first?: string
}

/** Skalaene dokumentet tegnes i (1 = full størrelse, 0,25 = skisse). */
export const SCALES = [1, 0.25] as const

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** SHA-256 (16 første hex-tegn) av pikslene i lerretet, med målene foran. */
async function pxHash(c: HTMLCanvasElement): Promise<string> {
  const g = c.getContext('2d')
  if (!g || !c.width || !c.height) return 'tomt'
  const d = g.getImageData(0, 0, c.width, c.height).data
  const head = new TextEncoder().encode(`${c.width}x${c.height}:`)
  const all = new Uint8Array(head.length + d.length)
  all.set(head)
  all.set(d, head.length)
  return hex(await crypto.subtle.digest('SHA-256', all)).slice(0, 16)
}

/** Kanonisk JSON (sorterte nøkler) uten lagets id, så nye ID-er ved åpning ikke gir avvik, men alle andre felt gjør det. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return '{' + Object.keys(o).filter((k) => k !== 'id' && o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}'
  }
  return JSON.stringify(v ?? null)
}

async function dataHash(v: unknown): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon(v)))).slice(0, 16)
}

function mkCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

const free = (c: HTMLCanvasElement) => {
  c.width = 0
  c.height = 0
}

// ---------- Photo ----------

const M: Media = { media: new Map(), masks: new Map() }

async function photoReady(d: PdDoc, s: number) {
  await Promise.all([document.fonts.ready, docFonts(d)])
  await pdStyledReady(d, s, M)
}

async function photoDraw(d: PdDoc, s: number, transparent = false): Promise<HTMLCanvasElement> {
  await photoReady(d, s)
  const c = mkCanvas(d.w * s, d.h * s)
  const g = c.getContext('2d')
  if (g) pdRender(g, d, s, M, { full: true, noPh: true, transparent })
  return c
}

// ---------- Thumbnail ----------

const images = new ImageCache(async () => null)
const renderer = new Renderer(images)

async function thumbDraw(d: ThumbDoc, s: number, transparent = false): Promise<HTMLCanvasElement> {
  await Promise.all([document.fonts.ready, ensureFonts(d)])
  await images.loadAll(d)
  await renderer.styledReady(d, s)
  const c = mkCanvas(TW * s, TH * s)
  const g = c.getContext('2d')
  if (g) renderer.render(g, d, { s, edit: false, transparent })
  return c
}

const sizeOf = (c: Case) => (c.kind === 'photo' ? { w: (c.doc as PdDoc).w, h: (c.doc as PdDoc).h } : { w: TW, h: TH })
const draw = (c: Case, d: PdDoc | ThumbDoc, s: number, transparent = false) => (c.kind === 'photo' ? photoDraw(d as PdDoc, s, transparent) : thumbDraw(d as ThumbDoc, s, transparent))

/**
 * Hasher for ett dokument: hele dokumentet i SCALES, og hvert lag alene (gjennomsiktig bakgrunn, skala `layerScale`)
 * med både data-hash (felt uten id) og piksel-hash. `png` = skisse (skala 0,25) som data-URL, til avvikskartet.
 */
export async function hashCase(c: Case, o: { layerScale?: number; png?: boolean; layerPx?: boolean } = {}): Promise<CaseHash> {
  const { w, h } = sizeOf(c)
  const out: CaseHash = { key: c.key, kind: c.kind, w, h, s1: '', s025: '', layers: [], settle: 1 }
  for (const s of SCALES) {
    let cv = await draw(c, c.doc, s)
    let hh = await pxHash(cv)
    // tegn på nytt til to tegninger på rad er like: en font som lastes under første tegning (f.eks. et snitt docFonts
    // ikke kjenner, N-03) gir ellers en hash som avhenger av hvilke dokumenter som ble tegnet før
    let n = 1
    for (; n < 5; n++) {
      await new Promise((r) => setTimeout(r, 30))
      const cv2 = await draw(c, c.doc, s)
      const h2 = await pxHash(cv2)
      free(cv)
      cv = cv2
      if (h2 === hh) break
      if (s === 1 && n === 1) out.first = hh
      hh = h2
    }
    if (s === 1) out.settle = n
    if (s === 1) out.s1 = hh
    else {
      out.s025 = hh
      if (o.png) out.png = cv.toDataURL('image/png')
    }
    free(cv)
  }
  const ls = o.layerScale ?? 0.5
  const layers = c.doc.layers as readonly (PdLayer | ThumbDoc['layers'][number])[]
  for (let i = 0; i < layers.length; i++) {
    const L = layers[i]!
    const alone = c.kind === 'photo' ? { ...(c.doc as PdDoc), layers: [L as PdLayer], vig: null, back: null } : { ...(c.doc as ThumbDoc), layers: [L] }
    let px = '-'
    if (o.layerPx !== false) {
      const cv = await draw(c, alone as PdDoc | ThumbDoc, ls, true)
      px = await pxHash(cv)
      free(cv)
    }
    out.layers.push({ i, name: String((L as { name?: string }).name ?? ''), type: L.type, data: await dataHash(L), px })
  }
  return out
}

/** Skisse (skala 0,25) som data-URL, for avvikskartet. */
export async function sketch(c: Case): Promise<string> {
  const cv = await draw(c, c.doc, 0.25)
  const u = cv.toDataURL('image/png')
  free(cv)
  return u
}

/** Alle dokumentene porten tegner: malbibliotekene, de innebygde malene og oppsettene, og de gitte referansedokumentene. */
export async function cases(refs: { key: string; kind: Kind; doc: unknown }[] = []): Promise<Case[]> {
  const out: Case[] = []
  for (const t of await loadPhotoLib()) out.push({ key: 'photo:' + t.id, kind: 'photo', doc: t.doc })
  // Photos egne maler (newDoc), i 1:1 som på startsiden; faste tidspunkt, ID-ene påvirker ikke tegningen
  for (const t of TEMPLATES) {
    if (t.k === 'blank') continue
    const d = newDoc(1080, 1080, t.k, 0)
    out.push({ key: 'photo-innebygd:' + t.k, kind: 'photo', doc: d })
    if (d.back?.layers.length) out.push({ key: 'photo-innebygd:' + t.k + '#bakside', kind: 'photo', doc: { ...d, bg: d.back.bg ?? d.bg, layers: d.back.layers, back: null } })
  }
  for (const t of await loadThumbLib()) out.push({ key: 'thumb:' + t.id, kind: 'thumb', doc: t.doc })
  for (const k of LAYOUT_KEYS) out.push({ key: 'thumb-oppsett:' + k, kind: 'thumb', doc: thumbLayout(k) })
  for (const k of BASE_KEYS) out.push({ key: 'thumb-grunn:' + k, kind: 'thumb', doc: thumbBase(k) })
  for (const r of refs) out.push({ key: r.key, kind: r.kind, doc: r.doc as PdDoc | ThumbDoc })
  return out
}

/** Hasher for en del av dokumentene (`from`–`to` i `cases(refs)`), så nettleserkallet ikke blir for langt. */
export async function hashRange(refs: { key: string; kind: Kind; doc: unknown }[], from: number, to: number, o: { layerScale?: number; png?: boolean; only?: string; layerPx?: boolean } = {}): Promise<{ total: number; items: CaseHash[] }> {
  const re = o.only ? new RegExp(o.only) : null
  const all = (await cases(refs)).filter((c) => !re || re.test(c.key))
  const items: CaseHash[] = []
  for (const c of all.slice(from, to)) items.push(await hashCase(c, o))
  return { total: all.length, items }
}

// ---------- avvikskart ----------

/** Avvikskart: piksler som skiller seg fra referansen (skisse), i rødt over et nedtonet bilde. → data-URL og andel avvik. */
export async function diffMap(a: string, b: string): Promise<{ url: string; share: number; maxD: number }> {
  const load = async (u: string) => createImageBitmap(await (await fetch(u)).blob())
  const [A, B] = [await load(a), await load(b)]
  const w = Math.max(A.width, B.width)
  const h = Math.max(A.height, B.height)
  const px = (bm: ImageBitmap) => {
    const c = mkCanvas(w, h)
    c.getContext('2d')?.drawImage(bm, 0, 0)
    const d = c.getContext('2d')?.getImageData(0, 0, w, h).data ?? new Uint8ClampedArray(w * h * 4)
    free(c)
    return d
  }
  const [p, q] = [px(A), px(B)]
  const c = mkCanvas(w, h)
  const g = c.getContext('2d') as CanvasRenderingContext2D
  const o = g.createImageData(w, h)
  let n = 0
  let maxD = 0
  for (let i = 0; i < p.length; i += 4) {
    const d = Math.max(Math.abs(p[i]! - q[i]!), Math.abs(p[i + 1]! - q[i + 1]!), Math.abs(p[i + 2]! - q[i + 2]!), Math.abs(p[i + 3]! - q[i + 3]!))
    maxD = Math.max(maxD, d)
    const y = (p[i]! + p[i + 1]! + p[i + 2]!) / 6
    if (d > 0) {
      n++
      o.data.set([255, 0, 0, 255], i)
    } else o.data.set([y, y, y, 255], i)
  }
  g.putImageData(o, 0, 0)
  const url = c.toDataURL('image/png')
  free(c)
  return { url, share: n / (w * h), maxD }
}

// ---------- måling: flytter Thumbnail-teksten seg ved konvertering (fontpopupen, plan A4)? ----------

export interface Shift { key: string; i: number; name: string; dx: number; dy: number; dTop: number; dBottom: number; dh: number; empty: boolean }

/** Blekkets ramme og tyngdepunkt (alfa ≥ 8) innenfor området `r` (lagets boks med god margin), i lerretets koordinater. */
function inkBox(c: HTMLCanvasElement, r: { x: number; y: number; w: number; h: number }): { x0: number; y0: number; x1: number; y1: number; cx: number; cy: number } | null {
  const rx = Math.max(0, Math.floor(r.x))
  const ry = Math.max(0, Math.floor(r.y))
  const rw = Math.min(c.width, Math.ceil(r.x + r.w)) - rx
  const rh = Math.min(c.height, Math.ceil(r.y + r.h)) - ry
  if (rw <= 0 || rh <= 0) return null
  const d = c.getContext('2d')?.getImageData(rx, ry, rw, rh).data
  if (!d) return null
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, sa = 0, sx = 0, sy = 0
  for (let yy = 0; yy < rh; yy++) {
    for (let xx = 0; xx < rw; xx++) {
      const x = xx + rx
      const y = yy + ry
      const a = d[(yy * rw + xx) * 4 + 3]!
      if (a < 8) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      sa += a
      sx += a * x
      sy += a * y
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1, cx: sx / sa, cy: sy / sa }
}

/**
 * For hvert eldre tekstlag (uten textStyle) i Thumbnail-malene: laget alene før og etter at fontpopupen gir det en stil
 * uten andre endringer (`legacyClear` + `thumbTextStyle`, som controller.setTextStyle gjør i dag). Forskyvning i px (skala 1).
 */
export async function thumbShift(from = 0, to = Infinity): Promise<{ total: number; items: Shift[] }> {
  const lib = await loadThumbLib()
  const items: Shift[] = []
  const list = lib.flatMap((t) => t.doc.layers.map((l, i) => ({ t, l, i }))).filter((x) => x.l.type === 'text' && !(x.l as ThumbText).textStyle && String((x.l as ThumbText).text || '').trim())
  for (const { t, l, i } of list.slice(from, to)) {
    const L = l as ThumbText
    const conv: ThumbText = { ...L, ...legacyClear(L), textStyle: thumbTextStyle(L) }
    const a = await thumbDraw({ ...t.doc, layers: [L] }, 1, true)
    const b = await thumbDraw({ ...t.doc, layers: [conv] }, 1, true)
    // lagets boks med en margin på boksens største side (tekst kan gå utenfor boksen, og laget kan være rotert)
    const m = Math.max(L.w, L.h)
    const r = { x: L.x - m, y: L.y - m, w: L.w + 2 * m, h: L.h + 2 * m }
    const A = inkBox(a, r)
    const B = inkBox(b, r)
    free(a)
    free(b)
    items.push(A && B
      ? { key: 'thumb:' + t.id, i, name: L.name || String(L.text).slice(0, 24), dx: B.cx - A.cx, dy: B.cy - A.cy, dTop: B.y0 - A.y0, dBottom: B.y1 - A.y1, dh: (B.y1 - B.y0) - (A.y1 - A.y0), empty: false }
      : { key: 'thumb:' + t.id, i, name: L.name || '', dx: 0, dy: 0, dTop: 0, dBottom: 0, dh: 0, empty: true })
  }
  return { total: list.length, items }
}
