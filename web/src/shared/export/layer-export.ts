import { freeCanvas } from '../lib/free-canvas'
import { copyImage } from '../lib/clipboard'
import { downloadBlob } from './download'
import { encodeResult } from './encode'

/**
 * Eksport av ett lag (eller en gruppe) som bilde – «Kopier som bilde», «Last ned som PNG/WebP» i lagmenyen.
 *
 * Studioet beskriver laget med et anslag (`rect` + `pad`) og tegner det selv med sin egen renderer (`draw`) på et
 * gjennomsiktig lerret. Her måles den faktiske alfakanten: treffer noe kanten av lerretet (stor skygge, glød, glyfer
 * utenfor tekstboksen …), tegnes det på nytt med større marg, så ingenting kuttes. Til slutt beskjæres bildet til
 * nøyaktig de synlige pikslene (ingen tom kant). Dokumentet røres ikke: `draw` tegner fra en kopi.
 */
export interface LayerRect { x0: number; y0: number; x1: number; y1: number }

export interface LayerExportSpec {
  /** Lagets (lagenes) boks i dokumentkoordinater, med rotasjon. */
  rect: LayerRect
  /** Anslått utstrekning for effekter utenfor boksen (skygger, strek, uskarphet), i dokumentpiksler. */
  pad: number
  /** Ønsket skala (lerretspiksler per dokumentpiksel); senkes bare når minnebudsjettet krever det. */
  scale: number
  /** Tegner laget slik at dokumentpunktet (ox, oy) havner i lerretets (0, 0), i skala `scale`. */
  draw: (g: CanvasRenderingContext2D, scale: number, ox: number, oy: number) => void | Promise<void>
  /** Etter tegningen (f.eks. frigjøre store mellomlagre). */
  after?: () => void
}

export interface LayerImage {
  canvas: HTMLCanvasElement
  /** Skalaen som ble brukt (1 = dokumentets oppløsning). */
  scale: number
  /** Bildets plassering i dokumentkoordinater. */
  box: { x: number; y: number; w: number; h: number }
  /** Øverste venstre hjørne i bildepunkter for dokumentet tegnet i skala `scale` fra (0, 0). */
  px: { x: number; y: number }
}

/** iOS Safari tegner ingenting over 4096² piksler; samme grense her, så eksporten virker på alle enheter. */
export const LAYER_MAX_PX = 4096 * 4096
export const LAYER_MAX_SIDE = 16384

function mk(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** Den synlige delen (alfa > 0) av lerretet, eller null når alt er gjennomsiktig. */
export function alphaBounds(g: CanvasRenderingContext2D, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  const d = g.getImageData(0, 0, w, h).data
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y++) {
    const row = y * w * 4
    let first = -1
    for (let x = 0; x < w; x++) {
      if (d[row + x * 4 + 3]) {
        first = x
        break
      }
    }
    if (first < 0) continue
    let last = first
    for (let x = w - 1; x > first; x--) {
      if (d[row + x * 4 + 3]) {
        last = x
        break
      }
    }
    if (first < x0) x0 = first
    if (last > x1) x1 = last
    if (y < y0) y0 = y
    y1 = y
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** Skalaen innenfor budsjettet for et område på w × h dokumentpiksler. */
export function fitScale(want: number, w: number, h: number, maxPx = LAYER_MAX_PX, maxSide = LAYER_MAX_SIDE): number {
  const a = Math.max(1, w) * Math.max(1, h)
  return Math.max(0.01, Math.min(want, Math.sqrt(maxPx / a), maxSide / Math.max(1, w, h)))
}

/**
 * Tegner laget, måler alfakanten og beskjærer. null = ingenting synlig. Mellomlerreter frigjøres (freeCanvas);
 * det returnerte lerretet eies av kalleren, som frigjør det etter kodingen.
 */
export async function renderLayerImage(spec: LayerExportSpec, opt: { maxPx?: number; maxSide?: number } = {}): Promise<LayerImage | null> {
  const rw = Math.max(1, spec.rect.x1 - spec.rect.x0)
  const rh = Math.max(1, spec.rect.y1 - spec.rect.y0)
  let pad = Math.max(8, spec.pad) + 4
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const s = fitScale(spec.scale, rw + 2 * pad, rh + 2 * pad, opt.maxPx, opt.maxSide)
      // utsnittet starter på et helt bildepunkt i skala s: pikslene ligger i samme rutenett som dokumentet tegnet i
      // samme skala (vanlig eksport), så lagbildet blir piksel for piksel det samme som laget i dokumentet
      const ix = Math.floor((spec.rect.x0 - pad) * s)
      const iy = Math.floor((spec.rect.y0 - pad) * s)
      const cw = Math.max(1, Math.ceil((spec.rect.x1 + pad) * s) - ix)
      const ch = Math.max(1, Math.ceil((spec.rect.y1 + pad) * s) - iy)
      const c = mk(cw, ch)
      const g = c.getContext('2d', { willReadFrequently: true })
      if (!g) {
        freeCanvas(c)
        throw new Error('canvas')
      }
      await spec.draw(g, s, ix, iy)
      const b = alphaBounds(g, cw, ch)
      if (!b) {
        freeCanvas(c)
        return null
      }
      const touches = b.x === 0 || b.y === 0 || b.x + b.w >= cw || b.y + b.h >= ch
      if (touches && attempt < 4) {
        // noe går helt ut til kanten: større marg og ny tegning (ingen kutt)
        freeCanvas(c)
        pad = pad * 2 + Math.max(rw, rh) * 0.5
        continue
      }
      const out = mk(b.w, b.h)
      out.getContext('2d')?.drawImage(c, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h)
      freeCanvas(c)
      return { canvas: out, scale: s, px: { x: ix + b.x, y: iy + b.y }, box: { x: (ix + b.x) / s, y: (iy + b.y) / s, w: b.w / s, h: b.h / s } }
    }
    return null
  } finally {
    spec.after?.()
  }
}

export type LayerFormat = 'png' | 'webp'

export interface LayerBlob {
  blob: Blob
  /** WebP ble bedt om, men nettleseren lagde PNG. */
  fallback: boolean
  w: number
  h: number
}

/** Laget som PNG (tapsfritt) eller WebP (høy kvalitet), med gjennomsiktighet. null = ingenting synlig. */
export async function layerBlob(spec: LayerExportSpec, fmt: LayerFormat): Promise<LayerBlob | null> {
  const im = await renderLayerImage(spec)
  if (!im) return null
  try {
    const r = await encodeResult(im.canvas, { type: fmt, quality: 0.95, transparent: true })
    return { blob: r.blob, fallback: r.fallback, w: im.canvas.width, h: im.canvas.height }
  } finally {
    freeCanvas(im.canvas)
  }
}

export type CopyResult = 'ok' | 'empty' | 'denied' | 'unsupported'

/** Nettleseren kan skrive bilder til utklippstavlen (Firefox før 127, usikker side o.l. kan ikke). */
export function canCopyImage(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.clipboard?.write && typeof ClipboardItem !== 'undefined'
}

/**
 * Kopierer laget som PNG til utklippstavlen. Må kalles direkte i brukerens trykk (Safari): skrivingen starter straks,
 * bildet lages mens utklippstavlen venter (shared/lib/clipboard).
 */
export function copyLayer(make: () => Promise<Blob | null>): Promise<CopyResult> {
  if (!canCopyImage()) return Promise.resolve('unsupported')
  return copyImage(make)
}

/** Meldingene til brukeren (studioet oversetter dem med sine egne tekster). */
export type LayerMsg = 'copied' | 'downloaded' | 'webpFallback' | 'unsupported' | 'denied' | 'empty' | 'failed'

export type LayerAction = 'copy' | 'png' | 'webp'

/**
 * Menyvalget: kopier som PNG eller last ned som PNG/WebP. Kalles direkte fra klikket i menyen (utklippstavlen skrives
 * straks i trykket). `spec` lages én gang fra en kopi av dokumentet.
 */
export async function runLayerAction(
  kind: LayerAction,
  spec: LayerExportSpec | null,
  fileName: (ext: string) => string,
  report: (m: LayerMsg, v?: Record<string, string | number>) => void,
  save: (b: Blob, name: string) => void = downloadBlob,
): Promise<LayerMsg> {
  const say = (m: LayerMsg, v?: Record<string, string | number>) => {
    report(m, v)
    return m
  }
  if (!spec) return say('empty')
  if (kind === 'copy') {
    let size: { w: number; h: number } | null = null
    let failed = false
    const r = await copyLayer(async () => {
      try {
        const b = await layerBlob(spec, 'png')
        if (b) size = { w: b.w, h: b.h }
        return b?.blob ?? null
      } catch {
        failed = true
        return null
      }
    })
    const sz = size as { w: number; h: number } | null
    if (r === 'ok') return say('copied', { w: sz?.w ?? 0, h: sz?.h ?? 0 })
    if (r === 'empty') return say(failed ? 'failed' : 'empty')
    return say(failed ? 'failed' : r)
  }
  try {
    const b = await layerBlob(spec, kind)
    if (!b) return say('empty')
    const ext = b.blob.type === 'image/webp' ? 'webp' : 'png'
    const name = fileName(ext)
    save(b.blob, name)
    if (b.fallback) return say('webpFallback', { name, w: b.w, h: b.h })
    return say('downloaded', { name, w: b.w, h: b.h })
  } catch {
    return say('failed')
  }
}

/** Filnavn: «dokument-lag.png», bare a–z, 0–9 og bindestrek. */
export function layerFileName(doc: string | null | undefined, layer: string | null | undefined, ext: string): string {
  const clean = (v: string | null | undefined) => String(v || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[åÅ]/g, 'a').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40)
  const parts = [clean(doc), clean(layer)].filter(Boolean)
  return `${parts.join('-') || 'lag'}.${ext}`
}

/** Aksejustert boks rundt et rotert rektangel med midtpunkt (cx, cy). */
export function rotatedRect(cx: number, cy: number, w: number, h: number, rotDeg: number): LayerRect {
  const a = ((rotDeg || 0) * Math.PI) / 180
  const c = Math.abs(Math.cos(a))
  const s = Math.abs(Math.sin(a))
  const hw = (Math.abs(w) * c + Math.abs(h) * s) / 2
  const hh = (Math.abs(w) * s + Math.abs(h) * c) / 2
  return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh }
}

export function unionRect(rs: LayerRect[]): LayerRect | null {
  if (!rs.length) return null
  return rs.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }))
}

/** Hvor langt skyggene går utenfor laget (forskyvning + uskarphet + spredning). */
export function shadowReach(list: readonly { x: number; y: number; b: number; s?: number; inset?: boolean }[] | null | undefined): number {
  let r = 0
  for (const sh of list ?? []) {
    if (!sh || sh.inset) continue
    r = Math.max(r, Math.hypot(sh.x || 0, sh.y || 0) + Math.max(0, sh.b || 0) * 1.6 + Math.max(0, sh.s || 0))
  }
  return r
}
