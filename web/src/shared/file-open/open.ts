/**
 * Åpner HEIC, PDF og PSD i nettleseren. Ingenting sendes ut av maskinen. Bibliotekene ligger på egen vert (/vendor, låst i
 * media-lab/build/vendor-lock.json) og hentes først når en slik fil åpnes.
 */
import { FOREIGN_MAX, OpenFileError, type ForeignKind } from './kind'
import { to8, type PsdFile } from './psd-plan'

const HEIF = '/vendor/libheif-1.23.7/'
const PDF = '/vendor/pdfjs-6.5.438/'
const PSD = '/vendor/ag-psd-34.4.5/ag-psd.js'

const scripts = new Map<string, Promise<void>>()
function script(src: string): Promise<void> {
  let p = scripts.get(src)
  if (!p) {
    p = new Promise<void>((res, rej) => {
      const el = document.createElement('script')
      el.src = src
      el.onload = () => res()
      el.onerror = () => {
        scripts.delete(src)
        el.remove()
        rej(new OpenFileError('load'))
      }
      document.head.appendChild(el)
    })
    scripts.set(src, p)
  }
  return p
}
const lib = <T>(name: string) => (window as unknown as Record<string, T>)[name] as T

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  if (!g || c.width !== w) throw new OpenFileError('large')
  return [c, g]
}
const encode = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new OpenFileError('large'))), type, q))

export function pixelsToPng(px: { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }): Promise<Blob> {
  const [c, g] = canvas(px.width, px.height)
  g.putImageData(new ImageData(px.data, px.width, px.height), 0, 0)
  return encode(c, 'image/png')
}

export function checkSize(f: Blob, kind: ForeignKind): void {
  if (f.size > FOREIGN_MAX[kind]) throw new OpenFileError('large')
}

// ---------- HEIC ----------

interface HeifImage { get_width(): number; get_height(): number; is_primary?(): boolean; display(d: { data: Uint8ClampedArray; width: number; height: number }, cb: (r: unknown) => void): void; free?(): void }
interface HeifLib { HeifDecoder: new () => { decode(d: Uint8Array): HeifImage[] } }
let heif: Promise<HeifLib> | null = null
function loadHeif(): Promise<HeifLib> {
  heif ??= (async () => {
    await script(`${HEIF}libheif.js`)
    const r = await fetch(`${HEIF}libheif.wasm`)
    if (!r.ok) throw new OpenFileError('load')
    const wasmBinary = await r.arrayBuffer()
    return await lib<(o: { wasmBinary: ArrayBuffer }) => HeifLib | Promise<HeifLib>>('libheif')({ wasmBinary })
  })().catch((e: unknown) => {
    heif = null
    throw e instanceof OpenFileError ? e : new OpenFileError('load')
  })
  return heif
}

/** HEIC til JPEG. Safari leser HEIC selv; ellers brukes libheif. Bildet snus slik telefonen viser det. */
export async function heicToJpeg(f: Blob): Promise<Blob> {
  checkSize(f, 'heic')
  const own = await createImageBitmap(f.type ? f : new Blob([f], { type: 'image/heic' })).catch(() => null)
  if (own) {
    const [c, g] = canvas(own.width, own.height)
    g.drawImage(own, 0, 0)
    own.close()
    return encode(c, 'image/jpeg', 0.95)
  }
  const L = await loadHeif()
  const imgs = new L.HeifDecoder().decode(new Uint8Array(await f.arrayBuffer()))
  const im = imgs.find((x) => x.is_primary?.()) ?? imgs[0]
  if (!im) throw new OpenFileError('corrupt')
  try {
    const [c, g] = canvas(im.get_width(), im.get_height())
    const d = g.createImageData(c.width, c.height)
    await new Promise<void>((res, rej) => im.display(d, (r) => (r ? res() : rej(new OpenFileError('corrupt')))))
    g.putImageData(d, 0, 0)
    return await encode(c, 'image/jpeg', 0.95)
  } finally {
    for (const x of imgs) x.free?.()
  }
}

// ---------- PDF ----------

interface PdfPage { getViewport(o: { scale: number }): { width: number; height: number }; render(o: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: unknown; background?: string }): { promise: Promise<void> }; cleanup(): void }
interface PdfDoc { numPages: number; getPage(n: number): Promise<PdfPage> }
interface PdfLib { GlobalWorkerOptions: { workerSrc: string }; getDocument(o: Record<string, unknown>): { promise: Promise<PdfDoc>; destroy(): Promise<void> } }

export interface OpenPdf {
  pages: number
  /** Siden som bilde. `px` = lengste side i piksler; ellers 300 dpi (høyst 5000 px). */
  page(n: number, px?: number): Promise<{ blob: Blob; w: number; h: number }>
  close(): void
}

let pdf: Promise<PdfLib> | null = null
function loadPdf(): Promise<PdfLib> {
  pdf ??= (import(/* @vite-ignore */ `${location.origin}${PDF}pdf.min.mjs`) as Promise<PdfLib>).then((L) => {
    L.GlobalWorkerOptions.workerSrc = `${PDF}pdf.worker.min.mjs`
    return L
  }).catch(() => {
    pdf = null
    throw new OpenFileError('load')
  })
  return pdf
}

export async function openPdf(f: Blob): Promise<OpenPdf> {
  checkSize(f, 'pdf')
  const L = await loadPdf()
  const task = L.getDocument({ data: new Uint8Array(await f.arrayBuffer()), standardFontDataUrl: `${location.origin}${PDF}standard_fonts/`, wasmUrl: `${location.origin}${PDF}wasm/`, enableXfa: false, isEvalSupported: false })
  let d: PdfDoc
  try {
    d = await task.promise
  } catch (e) {
    void task.destroy().catch(() => undefined)
    throw new OpenFileError((e as { name?: string }).name === 'PasswordException' ? 'password' : 'corrupt')
  }
  return {
    pages: d.numPages,
    async page(n, px) {
      const pg = await d.getPage(n)
      const v1 = pg.getViewport({ scale: 1 })
      const long = Math.max(v1.width, v1.height)
      const scale = (px ?? Math.min(5000, (long * 300) / 72)) / long
      const viewport = pg.getViewport({ scale })
      const [c, g] = canvas(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)))
      await pg.render({ canvas: c, canvasContext: g, viewport, background: '#ffffff' }).promise
      pg.cleanup()
      const out = { blob: await encode(c, 'image/png'), w: c.width, h: c.height }
      c.width = 0
      return out
    },
    close: () => void task.destroy().catch(() => undefined),
  }
}

// ---------- PSD ----------

interface PsdLib { readPsd(b: ArrayBuffer, o: { useImageData: boolean; skipThumbnail: boolean; skipLinkedFilesData: boolean }): PsdFile }

export async function readPsd(f: Blob): Promise<PsdFile> {
  checkSize(f, 'psd')
  await script(PSD)
  const buf = await f.arrayBuffer()
  try {
    return lib<PsdLib>('agPsd').readPsd(buf, { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true })
  } catch (e) {
    throw new OpenFileError(/support|color mode/i.test(e instanceof Error ? e.message : '') ? 'unsupported' : 'corrupt')
  }
}

/** Hele bildet slik Photoshop lagret det, eller null når filen ikke har et ferdig bilde. */
export async function psdImage(p: PsdFile): Promise<Blob | null> {
  const d = p.imageData
  if (!d) return null
  const data = to8(d)
  // uten «maksimer kompatibilitet» er det ferdige bildet helt hvitt eller tomt, selv om filen har lag
  if (p.children?.length) {
    let first = true
    for (let i = 4; i < data.length && first; i += 4) first = data[i] === data[0] && data[i + 1] === data[1] && data[i + 2] === data[2] && data[i + 3] === data[3]
    if (first && (data[3] === 0 || (data[0] === 255 && data[1] === 255 && data[2] === 255))) return null
  }
  return pixelsToPng({ width: d.width, height: d.height, data })
}
