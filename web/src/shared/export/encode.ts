import { freeCanvas } from '../lib/free-canvas'
import { encodeTiff, type TiffCompression } from './tiff'

/**
 * Felles bildekoding for eksport (Thumbnail Studio og Photo Design). PNG, JPEG og WebP kodes av nettleseren
 * (canvas.toBlob), TIFF av den lille koderen i tiff.ts. Midlertidige lerreter frigjøres straks (freeCanvas).
 */

export type ExportType = 'png' | 'jpeg' | 'webp' | 'tiff'

export const MIME: Record<ExportType, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', tiff: 'image/tiff' }
export const EXT: Record<ExportType, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', tiff: 'tiff' }

/** Formatet til en MIME-type (null = ukjent). */
export function typeOfMime(mime: string | null | undefined): ExportType | null {
  const m = (mime || '').toLowerCase()
  if (m === 'image/png') return 'png'
  if (m === 'image/jpeg') return 'jpeg'
  if (m === 'image/webp') return 'webp'
  if (m === 'image/tiff') return 'tiff'
  return null
}

/** Filendelsen til en kodet fil (etter hva den faktisk ble, f.eks. PNG når WebP ikke støttes). */
export function extOf(b: Blob, fallback = 'png'): string {
  const t = typeOfMime(b.type)
  return t ? EXT[t] : fallback
}

export interface EncodeOptions {
  type: ExportType
  /** 0–1 for JPEG og WebP (standard 0.92). */
  quality?: number
  /**
   * Gjennomsiktighet beholdes (PNG, WebP, TIFF). false + `background` legger bildet på en flate først; JPEG har aldri
   * alfa og legges alltid på `background` når den er gitt.
   */
  transparent?: boolean
  /** Bakgrunnsfarge når bildet skal flates ut (JPEG, eller ikke gjennomsiktig). */
  background?: string
  /** TIFF: komprimering (standard PackBits, ukomprimert når det lønner seg). */
  tiffCompression?: TiffCompression
  /** TIFF: oppløsning i punkter per tomme. */
  dpi?: number
  /** Fremdrift 0–1 (bare TIFF gir mellomtrinn). */
  onProgress?: (p: number) => void
  signal?: AbortSignal
}

export interface Encoded {
  blob: Blob
  /** Formatet filen faktisk fikk. */
  type: ExportType
  /** WebP ble bedt om, men nettleseren lagde noe annet: filen er PNG. */
  fallback: boolean
}

type Cv = HTMLCanvasElement | OffscreenCanvas

/** Feil fra kodingen med en forklaring brukeren forstår. */
export class EncodeError extends Error {
  readonly kind: 'memory' | 'unsupported'
  constructor(kind: 'memory' | 'unsupported', message: string) {
    super(message)
    this.name = 'EncodeError'
    this.kind = kind
  }
}

const isOffscreen = (c: Cv): c is OffscreenCanvas => typeof OffscreenCanvas !== 'undefined' && c instanceof OffscreenCanvas

function toBlob(c: Cv, mime: string, quality?: number): Promise<Blob | null> {
  if (isOffscreen(c)) return c.convertToBlob({ type: mime, ...(quality != null ? { quality } : {}) }).catch(() => null)
  return new Promise((res) => {
    try {
      c.toBlob(res, mime, quality)
    } catch {
      res(null)
    }
  })
}

function blank(c: Cv, w: number, h: number): Cv {
  if (isOffscreen(c)) return new OffscreenCanvas(w, h)
  const n = (c.ownerDocument ?? document).createElement('canvas')
  n.width = w
  n.height = h
  return n
}

/** Lerretet lagt på en bakgrunnsfarge (nytt, midlertidig lerret som kalleren frigjør). */
function flatten(c: Cv, color: string): Cv {
  const j = blank(c, c.width, c.height)
  const g = j.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!g) throw new EncodeError('memory', 'Bildet er for stort for denne enheten.')
  g.fillStyle = color
  g.fillRect(0, 0, j.width, j.height)
  g.drawImage(c, 0, 0)
  return j
}

const abortError = () => new DOMException('Avbrutt', 'AbortError')

/** Koder lerretet og forteller hva det faktisk ble (se `encode` for bare filen). */
export async function encodeResult(canvas: Cv, opt: EncodeOptions): Promise<Encoded> {
  if (opt.signal?.aborted) throw abortError()
  const q = opt.quality ?? 0.92
  const flat = opt.background != null && (opt.type === 'jpeg' || opt.transparent === false)
  const src = flat ? flatten(canvas, opt.background as string) : canvas
  try {
    if (opt.type === 'tiff') {
      const g = src.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
      if (!g) throw new EncodeError('memory', 'Bildet er for stort for denne enheten.')
      const blob = encodeTiff(src.width, src.height, (y, h) => g.getImageData(0, y, src.width, h).data, {
        ...(opt.tiffCompression ? { compression: opt.tiffCompression } : {}),
        ...(opt.dpi ? { dpi: opt.dpi } : {}),
        ...(opt.onProgress ? { onProgress: opt.onProgress } : {}),
        ...(opt.signal ? { signal: opt.signal } : {}),
      })
      return { blob, type: 'tiff', fallback: false }
    }
    const mime = MIME[opt.type]
    const b = await toBlob(src, mime, opt.type === 'png' ? undefined : q)
    if (!b) throw new EncodeError('memory', 'Bildet er for stort for denne enheten.')
    if (opt.type === 'webp' && b.type !== mime) {
      // eldre Safari lager PNG i stedet for WebP (toBlob faller stille tilbake til PNG)
      const png = b.type === 'image/png' ? b : await toBlob(src, 'image/png')
      if (!png) throw new EncodeError('memory', 'Bildet er for stort for denne enheten.')
      return { blob: png, type: 'png', fallback: true }
    }
    opt.onProgress?.(1)
    return { blob: b, type: opt.type, fallback: false }
  } finally {
    if (src !== canvas) freeCanvas(src)
  }
}

/** Koder lerretet til en fil i valgt format. WebP blir PNG der nettleseren ikke kan lage WebP (se encodeResult). */
export async function encode(canvas: Cv, opt: EncodeOptions): Promise<Blob> {
  return (await encodeResult(canvas, opt)).blob
}
