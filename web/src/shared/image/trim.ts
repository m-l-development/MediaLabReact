/**
 * «Fjern tomme kanter» som utsnitt (F-26/F-27): den tette rammen rundt det synlige innholdet **innenfor et område** av
 * originalbildet (kildepiksler). Brukes av Photo/Campaign (`trimEdges`) og Thumbnail (`alphaBox`), så trim alltid
 * arbeider på den gjeldende beskjæringen og aldri lager en ny fil.
 *
 * Måles i en kopi av området på høyst `sample` px (lengste side). Rammen rundes utover med én målepiksel, så motiv
 * aldri kuttes. Uten DOM-lerret (tester) kan `read` gi pikslene direkte.
 */

export interface Rect { x: number; y: number; w: number; h: number }

export interface OpaqueOpts {
  /** Lengste side i målekopien (standard 2000). */
  sample?: number
  /** Alfa over denne regnes som innhold (standard 8). */
  alpha?: number
  /** Maske (hvit + alfa, i bildets størrelse) som klipper bildet før målingen. */
  mask?: CanvasImageSource | null
  /** Pikslene (RGBA) i målekopien; standard er å tegne `img` i et lerret. */
  read?: (img: CanvasImageSource, r: Rect, w: number, h: number, mask: CanvasImageSource | null) => Uint8ClampedArray | null
}

function readCanvas(img: CanvasImageSource, r: Rect, w: number, h: number, mask: CanvasImageSource | null, iw: number, ih: number): Uint8ClampedArray | null {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, w, h)
  if (mask) {
    g.globalCompositeOperation = 'destination-in'
    // masken har bildets størrelse i sine egne piksler: samme andel av den
    const mw = (mask as { width: number }).width
    const mh = (mask as { height: number }).height
    g.drawImage(mask, (r.x / iw) * mw, (r.y / ih) * mh, (r.w / iw) * mw, (r.h / ih) * mh, 0, 0, w, h)
  }
  try {
    return g.getImageData(0, 0, w, h).data
  } finally {
    c.width = 0
    c.height = 0
  }
}

/** Rammen rundt innholdet i området `r` av bildet (`iw × ih`), i kildepiksler; null = ingen innhold. */
export function opaqueBox(img: CanvasImageSource, iw: number, ih: number, r: Rect, o: OpaqueOpts = {}): Rect | null {
  const x0r = Math.max(0, Math.min(iw, r.x))
  const y0r = Math.max(0, Math.min(ih, r.y))
  const rr: Rect = { x: x0r, y: y0r, w: Math.max(0, Math.min(iw, r.x + r.w) - x0r), h: Math.max(0, Math.min(ih, r.y + r.h) - y0r) }
  if (rr.w < 1 || rr.h < 1) return null
  const k = Math.min(1, (o.sample ?? 2000) / Math.max(rr.w, rr.h))
  const w = Math.max(1, Math.round(rr.w * k))
  const h = Math.max(1, Math.round(rr.h * k))
  const d = o.read ? o.read(img, rr, w, h, o.mask ?? null) : readCanvas(img, rr, w, h, o.mask ?? null, iw, ih)
  if (!d) return null
  const lim = o.alpha ?? 8
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y++) {
    const row = y * w * 4
    for (let x = 0; x < w; x++) {
      if ((d[row + x * 4 + 3] ?? 0) > lim) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
  }
  if (x1 < 0) return null
  // tilbake til kildepiksler; utover med én målepiksel når målekopien er nedskalert (aldri utenfor området)
  const pad = k < 1 ? 1 : 0
  const sx = rr.w / w
  const sy = rr.h / h
  const bx0 = Math.max(rr.x, rr.x + (x0 - pad) * sx)
  const by0 = Math.max(rr.y, rr.y + (y0 - pad) * sy)
  const bx1 = Math.min(rr.x + rr.w, rr.x + (x1 + 1 + pad) * sx)
  const by1 = Math.min(rr.y + rr.h, rr.y + (y1 + 1 + pad) * sy)
  return { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 }
}
