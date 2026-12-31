/**
 * Regresjonsporten for editoren (EDITOR trinn 0, web/e2e-regresjon): tegner malene og de lagrede referansedokumentene med
 * appens egne renderere og gir SHA-256 per dokument og per lag. Lastes i nettleseren av e2e-regresjon/editor-regresjon.spec.ts
 * (`import('/app/src/test/regresjon/harness.ts')`). Endrer ingenting i appen; bare lesing og tegning på egne lerreter.
 *
 * Determinisme: tegningen starter først når fontene til dokumentet er lastet (docFonts / ensureFonts + document.fonts.ready),
 * tekstbildene med fontpopupens stil er ferdige (pdStyledReady / styledReady) og kornmaskene er hentet (docFonts laster
 * grunge-maskene). Tomme bildefelt tegnes uten plassholder (som eksporten), og malbildene (logoene) lastes før tegning.
 */
import { docFonts, loadImg, pdStyledReady, render as pdRender, type Media } from '../../features/photo-design/engine/render'
import { convertShift as photoConvertShift } from '../../features/photo-design/engine/text-convert'
import { legacyTextStyle } from '../../components/fontpicker/styled-layer'
import { imageLayer, newDoc, pdFace, TEMPLATES, textBox, textLayer, type PdDoc, type PdLayer, type TextLayer as PdText } from '../../features/photo-design/engine/model'
import { loadLibrary as loadPhotoLib } from '../gamle-maler'
import { convertPlace, ensureFonts, Renderer } from '../../features/thumbnail-studio/engine/render'
import { ImageCache } from '../../features/thumbnail-studio/engine/images'
import { H as TH, L as thumbL, W as TW, type Doc as ThumbDoc, type TextLayer as ThumbText } from '../../features/thumbnail-studio/engine/model'
import { loadLibrary as loadThumbLib } from '../../features/thumbnail-studio/engine/templates'
import { base as thumbBase, BASE_KEYS, layout as thumbLayout, LAYOUT_KEYS } from '../../features/thumbnail-studio/engine/layouts'
import { legacyClear, thumbTextStyle } from '../../features/thumbnail-studio/engine/styled'
import { normalizeStyle } from '../../components/fontpicker/TextStyle.jsx'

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

// ---------- syntetiske testbilder ----------

/**
 * Deterministiske testbilder (ingen personer): pikslene regnes ut (forløp, rutenett, sirkel og diagonaler) og legges
 * med putImageData, så PNG-en er lik på alle maskiner. Kildene heter «test:navn» og brukes i bildefeltene, så
 * bildetegningen (cover/contain, utsnitt, zoom, justeringer, filtre, kanter og skygger) dekkes av porten.
 */
export const TEST_IMAGES: Readonly<Record<string, [w: number, h: number, seed: number]>> = {
  'test:liggende': [1600, 1000, 1],
  'test:staaende': [800, 1200, 2],
  'test:kvadrat': [1000, 1000, 3],
}

const blobs = new Map<string, Promise<Blob | null>>()
export function testImageBlob(src: string): Promise<Blob | null> {
  const spec = TEST_IMAGES[src]
  if (!spec) return Promise.resolve(null)
  let p = blobs.get(src)
  if (!p) {
    const [w, h, seed] = spec
    const c = mkCanvas(w, h)
    const g = c.getContext('2d') as CanvasRenderingContext2D
    const im = g.createImageData(w, h)
    const R = Math.min(w, h) * 0.3
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const grid = ((x >> 5) + (y >> 5)) & 1
        const inC = (x - w / 2) ** 2 + (y - h / 2) ** 2 < R * R
        const diag = (x + y * seed) % 97 < 3
        im.data[i] = inC ? 240 : Math.round((x / w) * 220) + grid * 20
        im.data[i + 1] = inC ? 200 - seed * 40 : Math.round((y / h) * 200) + (diag ? 50 : 0)
        im.data[i + 2] = inC ? 40 * seed : 90 + grid * 80
        im.data[i + 3] = 255
      }
    }
    g.putImageData(im, 0, 0)
    p = new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'))
    blobs.set(src, p)
  }
  return p
}

/** Testbildet for et felt: liggende, stående eller kvadratisk ut fra feltets form (andre former gir utsnitt). */
const pick = (w: number, h: number, i: number) => (i % 3 === 2 ? 'test:kvadrat' : w / Math.max(1, h) > 1.15 ? 'test:staaende' : 'test:liggende')

// ---------- Photo ----------

const M: Media = { media: new Map(), masks: new Map() }

async function photoMedia(d: PdDoc) {
  for (const L of [...d.layers, ...(d.back?.layers ?? [])]) {
    const src = L.type === 'image' ? L.src : null
    if (!src || M.media.has(src)) continue
    const b = await testImageBlob(src)
    if (b) M.media.set(src, await loadImg(b))
  }
}

async function photoReady(d: PdDoc, s: number) {
  await photoMedia(d)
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

const images = new ImageCache((src) => testImageBlob(src))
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
export async function hashCase(c: Case, o: { layerScale?: number; png?: boolean; pngFull?: boolean; layerPx?: boolean } = {}): Promise<CaseHash> {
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
    // bildet til avvikskart/klassifisering: skisse (0,25) eller, med pngFull, full størrelse
    if (o.png && (s === 1) === !!o.pngFull) out.png = cv.toDataURL('image/png')
    if (s === 1) out.s1 = hh
    else out.s025 = hh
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
/**
 * Rasteriseringsprobe: fast tekst i noen av appens fonter (egne lerret, gråtone på hvit og hvit på mørk), hashet.
 * Lagres i fasiten per miljø. Avviker den, tegner nettleseren tekst annerledes enn da fasiten ble laget (skjerm-,
 * ClearType- eller nettleserinnstillinger), og porten stopper med «INKOMPATIBELT MILJØ» i stedet for å liste
 * hundrevis av tekstavvik.
 */
export async function probe(): Promise<string> {
  const fonts = ['Archivo', 'Montserrat', 'Anton', 'Oswald', 'Playfair Display']
  await Promise.all([document.fonts.ready, ...fonts.map((f) => document.fonts.load(`400 40px "${f}"`, 'ÆØÅ æøå Hg'))])
  const c = mkCanvas(900, 60 * fonts.length * 2)
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, c.width, c.height / 2)
  g.fillStyle = '#111111'
  g.fillRect(0, c.height / 2, c.width, c.height / 2)
  fonts.forEach((f, i) => {
    for (const [dark, y0] of [[true, 0], [false, c.height / 2]] as const) {
      g.fillStyle = dark ? '#222222' : '#f0f0f0'
      g.font = `${i % 2 ? 700 : 400} ${18 + i * 7}px "${f}"`
      g.fillText('Søndag 08 NOVEMBER – Hg æøå 0123', 10.3, y0 + 45 + i * 60)
    }
  })
  const hsh = await pxHash(c)
  free(c)
  return hsh
}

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
  // malene med testbilder i alle bildefeltene (og bildefyll i Thumbnail-tekst): malens egne utsnitt, former og kanter
  for (const t of await loadPhotoLib()) {
    if (!t.doc.layers.some((L) => L.type === 'image')) continue
    out.push({ key: 'photo-bilde:' + t.id, kind: 'photo', doc: { ...t.doc, layers: t.doc.layers.map((L, i) => (L.type === 'image' ? { ...L, src: pick(L.w, L.h, i) } : L)) } })
  }
  for (const t of await loadThumbLib()) {
    if (!t.doc.layers.some((l) => l.type === 'image' || (l.type === 'text' && 'fillSrc' in l))) continue
    out.push({ key: 'thumb-bilde:' + t.id, kind: 'thumb', doc: { ...t.doc, layers: t.doc.layers.map((l, i) => (l.type === 'image' && !l.src ? { ...l, src: pick(l.w, l.h, i) } : l.type === 'text' && 'fillSrc' in l ? { ...l, fillSrc: 'test:kvadrat' } : l)) } })
  }
  out.push({ key: 'syn:photo-bilde-og-skygge', kind: 'photo', doc: synPhoto() }, { key: 'syn:thumb-bilde-og-skygge', kind: 'thumb', doc: synThumb() })
  return out
}

/** Photo: bilder med utsnitt, rotasjon, justeringer, look, egne hjørner, skygge og speiling, og tekst med skygge (eldre og textStyle). */
function synPhoto(): PdDoc {
  const d = newDoc(1080, 1350, undefined, 0)
  d.bg = '#203040'
  const adj = { ...imageLayer().adj, exp: 0.3, con: 20, sat: -30, temp: 15, fade: 10, vig: 30 }
  d.layers = [
    imageLayer({ src: 'test:liggende', x: 290, y: 240, w: 500, h: 400 }),
    imageLayer({ src: 'test:staaende', x: 790, y: 260, w: 460, h: 400, cz: 1.4, cx: 0.5, cy: -0.4, rot: 8, adj }),
    imageLayer({ src: 'test:kvadrat', x: 290, y: 720, w: 440, h: 440, look: 'bw', adj: { ...adj, sat: -100, con: 18, vig: 0 }, flipX: true, radii: [60, 60, 60, 60, 20, 20, 20, 20], shadows: [{ x: 12, y: 16, b: 24, c: 'rgba(0,0,0,0.6)' }] }),
    imageLayer({ src: 'test:liggende', x: 790, y: 720, w: 400, h: 320, cshape: 'rounded', cz: 1.2, cx: -0.6, cy: 0.3 }),
    textLayer({ text: 'Skygge', x: 540, y: 1080, size: 110, shadow: 60 }) as PdText,
    textLayer({ text: 'Stilskygge', x: 540, y: 1240, size: 90, shadow: 70, textStyle: normalizeStyle({ bold: true }) }) as PdText,
  ]
  return d
}

/** Thumbnail: cover/contain, zoom og fokuspunkt, filtre, toning, kant, skygger og speiling, og tekst med skygge. */
function synThumb(): ThumbDoc {
  const d = thumbBase('blank')
  d.layers = [
    thumbL('image', { src: 'test:liggende', x: 60, y: 60, w: 600, h: 420, fit: 'cover', zoom: 1.3, px: 0.2, py: 0.7, shadow: 40, border: 6, borderColor: '#ffcc00' }),
    thumbL('image', { src: 'test:staaende', x: 700, y: 60, w: 600, h: 420, fit: 'contain', bri: 15, con: 20, sat: -40, radius: 40 }),
    thumbL('image', { src: 'test:kvadrat', x: 1340, y: 60, w: 500, h: 500, flip: true, shadows: [{ x: 10, y: 14, b: 20, c: '#000000' }] }),
    thumbL('text', { text: 'Skygge', x: 100, y: 620, w: 900, h: 200, size: 120, color: '#ffffff', shadow: 60 }),
    thumbL('text', { text: 'Stil', x: 1000, y: 620, w: 800, h: 200, size: 110, color: '#ffffff', shadow: 50, textStyle: normalizeStyle({ bold: true }), shadows: [{ x: 6, y: 8, b: 12, c: '#000000' }] }),
  ]
  return d
}

/** Hasher for en del av dokumentene (`from`–`to` i `cases(refs)`), så nettleserkallet ikke blir for langt. */
export async function hashRange(refs: { key: string; kind: Kind; doc: unknown }[], from: number, to: number, o: { layerScale?: number; png?: boolean; pngFull?: boolean; only?: string; layerPx?: boolean } = {}): Promise<{ total: number; items: CaseHash[] }> {
  const re = o.only ? new RegExp(o.only) : null
  const all = (await cases(refs)).filter((c) => !re || re.test(c.key))
  const items: CaseHash[] = []
  // syntetiske dokumenter: lagene alene i skala 1, så små endringer (skygge, utsnitt) også lokaliseres til lag
  for (const c of all.slice(from, to)) items.push(await hashCase(c, c.key.startsWith('syn:') ? { ...o, layerScale: 1 } : o))
  return { total: all.length, items }
}

// ---------- avvikskart ----------

/** Avvikskart: piksler som skiller seg fra referansen (skisse), i rødt over et nedtonet bilde. → data-URL og andel avvik. */
/**
 * Klassifiserer forskjellen mellom en referansetegning `a` og en ny tegning `b` (samme størrelse, helst skala 1):
 * - «lik»: ingen piksel er ulik.
 * - «ufarlig»: alle avvik ligger på kanter og er små i forhold til kantens kontrast (kantutjevning/fontrasterisering):
 *   for hver piksel tillates avvik ≤ floor(EDGE_SHARE × lokal kontrast i a), der lokal kontrast er største forskjell (per
 *   kanal) mot de 8 nabopikslene. På flate områder er kontrasten 0, og da tillates INGEN avvik.
 * - «reell»: minst én piksel avviker mer enn det. En fargeendring på 1 nivå i en flate, en skygge som blir bredere,
 *   1 px forskyvning (avviket blir like stort som kantkontrasten) og et annet utsnitt blir derfor «reell».
 * Brukes bare til å vurdere et fasitbytte (ny nettleser/maskin), ikke i selve porten, som krever eksakt hash.
 */
export const EDGE_SHARE = 0.3
export async function classify(a: string, b: string): Promise<{ verdict: 'lik' | 'ufarlig' | 'reell'; ulike: number; overTerskel: number; maksAvvik: number; maksFlate: number }> {
  const load = async (u: string) => createImageBitmap(await (await fetch(u)).blob())
  const [A, B] = [await load(a), await load(b)]
  if (A.width !== B.width || A.height !== B.height) return { verdict: 'reell', ulike: -1, overTerskel: -1, maksAvvik: 255, maksFlate: 255 }
  const w = A.width
  const h = A.height
  const px = (bm: ImageBitmap) => {
    const c = mkCanvas(w, h)
    const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    g.drawImage(bm, 0, 0)
    const d = g.getImageData(0, 0, w, h).data
    free(c)
    return d
  }
  const [p, q] = [px(A), px(B)]
  let ulike = 0, over = 0, maks = 0, maksFlate = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      let d = 0
      for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(p[i + k]! - q[i + k]!))
      if (!d) continue
      ulike++
      maks = Math.max(maks, d)
      let con = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy
          if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = (yy * w + xx) * 4
          for (let k = 0; k < 4; k++) con = Math.max(con, Math.abs(p[i + k]! - p[j + k]!))
        }
      }
      if (con === 0) maksFlate = Math.max(maksFlate, d)
      if (d > Math.floor(EDGE_SHARE * con)) over++
    }
  }
  return { verdict: ulike === 0 ? 'lik' : over === 0 ? 'ufarlig' : 'reell', ulike, overTerskel: over, maksAvvik: maks, maksFlate }
}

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
    await thumbDraw({ ...t.doc, layers: [L] }, 1, true).then(free) // fontene lastes før målingen
    const conv: ThumbText = { ...L, ...legacyClear(L), textStyle: thumbTextStyle(L), ...convertPlace(L) }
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

/** Som `thumbShift`, for Photo-malenes tekst (controller.setTextStyle: egne felt tømmes, stilen har lagets verdier). */
export async function photoShift(from = 0, to = Infinity): Promise<{ total: number; items: Shift[] }> {
  const items: Shift[] = []
  const list = (await loadPhotoLib()).flatMap((t) => t.doc.layers.map((l, i) => ({ t, l, i }))).filter((x) => x.l.type === 'text' && x.l.bl != null && !x.l.textStyle && !x.l.paint?.length && !x.l.shadows?.length && !x.l.grunge && !x.l.arc && String(x.l.text || '').trim())
  for (const { t, l, i } of list.slice(from, to)) {
    const L = l as PdText
    const a = await photoDraw({ ...t.doc, layers: [L] }, 1, true)
    const ts = legacyTextStyle({ align: L.align, valign: 'middle', lh: L.lh, ls: (L.ls || 0) / Math.max(1, L.size), ...pdFace(L), effect: null })
    const by = photoConvertShift(L, ts)
    const b = await photoDraw({ ...t.doc, layers: [{ ...L, textStyle: ts, strokeW: 0, x: L.x + by.x, y: L.y + by.y }] }, 1, true)
    const m = Math.max(textBox(L).w, textBox(L).h)
    const r = { x: L.x - m, y: L.y - m, w: 2 * m, h: 2 * m }
    const A = inkBox(a, r)
    const B = inkBox(b, r)
    free(a)
    free(b)
    items.push({ key: 'photo:' + t.id, i, name: L.name || '', dx: A && B ? B.cx - A.cx : 0, dy: A && B ? B.cy - A.cy : 0, dTop: A && B ? B.y0 - A.y0 : 0, dBottom: A && B ? B.y1 - A.y1 : 0, dh: 0, empty: !A || !B })
  }
  return { total: list.length, items }
}
