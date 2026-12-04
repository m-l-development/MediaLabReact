import { describe, expect, it } from 'vitest'
import { opaqueBox, type Rect } from './trim'

/** Et syntetisk bilde (iw × ih) der `inside(x, y)` er dekkende; `read` gir målekopien som et lerret ville gitt. */
function img(iw: number, ih: number, inside: (x: number, y: number) => boolean) {
  const read = (_i: unknown, r: Rect, w: number, h: number) => {
    const d = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0
      // en målepiksel er dekkende hvis noe av området under den er dekkende
      for (let yy = Math.floor(r.y + (y * r.h) / h); yy < Math.ceil(r.y + ((y + 1) * r.h) / h); yy++) for (let xx = Math.floor(r.x + (x * r.w) / w); xx < Math.ceil(r.x + ((x + 1) * r.w) / w); xx++) if (inside(xx, yy)) a = 255
      d[(y * w + x) * 4 + 3] = a
    }
    return d
  }
  return { iw, ih, read }
}

describe('opaqueBox: tett ramme innenfor et område (F-26/F-27)', () => {
  // «logo»: merke 20–219 × 30–399, tekst 500–1979 × 80–350 (2000 × 434)
  const logo = img(2000, 434, (x, y) => (x >= 20 && x < 220 && y >= 30 && y < 400) || (x >= 500 && x < 1980 && y >= 80 && y < 350))

  it('hele bildet: rammen rundt alt innhold, eksakt i full oppløsning', () => {
    const b = opaqueBox({} as CanvasImageSource, logo.iw, logo.ih, { x: 0, y: 0, w: 2000, h: 434 }, { read: logo.read, sample: 2000 })
    expect(b).toEqual({ x: 20, y: 30, w: 1960, h: 370 })
  })

  it('innenfor en beskjæring (bare merket): rammen holder seg i beskjæringen og tar ikke med teksten', () => {
    const crop = { x: 0, y: 0, w: 400, h: 434 }
    const b = opaqueBox({} as CanvasImageSource, logo.iw, logo.ih, crop, { read: logo.read, sample: 2000 })!
    expect(b).toEqual({ x: 20, y: 30, w: 200, h: 370 })
    expect(b.x + b.w).toBeLessThanOrEqual(crop.x + crop.w)
  })

  it('nedskalert måling: rammen rundes utover (motiv kuttes aldri) og holder seg i området', () => {
    const r = { x: 0, y: 0, w: 2000, h: 434 }
    const b = opaqueBox({} as CanvasImageSource, logo.iw, logo.ih, r, { read: logo.read, sample: 300 })!
    expect(b.x).toBeLessThanOrEqual(20)
    expect(b.y).toBeLessThanOrEqual(30)
    expect(b.x + b.w).toBeGreaterThanOrEqual(1980)
    expect(b.y + b.h).toBeGreaterThanOrEqual(400)
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.x + b.w).toBeLessThanOrEqual(2000)
    // høyst to målepiksler (≈ 13 px) større på hver side
    expect(20 - b.x).toBeLessThan(15)
  })

  it('område utenfor bildet klemmes; tomt område gir null', () => {
    const b = opaqueBox({} as CanvasImageSource, logo.iw, logo.ih, { x: -100, y: -100, w: 500, h: 700 }, { read: logo.read })!
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(opaqueBox({} as CanvasImageSource, logo.iw, logo.ih, { x: 250, y: 0, w: 200, h: 434 }, { read: logo.read })).toBeNull()
    expect(opaqueBox({} as CanvasImageSource, logo.iw, logo.ih, { x: 5000, y: 0, w: 10, h: 10 }, { read: logo.read })).toBeNull()
  })

  it('gjentatt trim av resultatet endrer ingenting (ingen gradvis tap)', () => {
    let r: Rect = { x: 0, y: 0, w: 400, h: 434 }
    for (let i = 0; i < 5; i++) r = opaqueBox({} as CanvasImageSource, logo.iw, logo.ih, r, { read: logo.read })!
    expect(r).toEqual({ x: 20, y: 30, w: 200, h: 370 })
  })
})
