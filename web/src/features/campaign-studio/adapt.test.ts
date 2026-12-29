import { describe, expect, it } from 'vitest'
import { FORMATS, type ImageLayer, type PdDoc, type PdLayer } from '../photo-design/engine/model'
import { cover } from '../photo-design/engine/render'
import { adaptFormat } from './adapt'
import { buildPageFull, layoutById } from './layouts'
import { themeById } from './themes'

/** F-03 (revisjon D3): «Samme design i annet format» flyttet motivpunktet (y 290 → 205 i 16:9). */
const F = (k: string) => FORMATS.find((f) => f.k === k)!
const IMG = { w: 1080, h: 1920 }
const SRC = 'm:x'

function page(layout = 'delt', o: Partial<ImageLayer> = { srcW: 1080, srcH: 1920 }): PdDoc {
  const d = structuredClone(buildPageFull(themeById('klassisk')!, layoutById(layout)!, F('sq')).doc)
  Object.assign(d.layers.find((L) => L.type === 'image')!, { src: SRC, cz: 1.25, cx: 0.3, cy: -0.9 }, o)
  return d
}
const img = (d: PdDoc) => d.layers.find((L): L is ImageLayer => L.type === 'image')!
const motiv = (L: ImageLayer) => {
  const r = cover(IMG.w, IMG.h, L.w, L.h, L.cz, L.cx, L.cy)
  return { x: r.sx + r.sw / 2, y: r.sy + r.sh / 2 }
}
const strip = (L: PdLayer) => {
  const { cx: _cx, cy: _cy, focus: _f, srcW: _w, srcH: _h, ...rest } = L as ImageLayer
  return rest
}

describe('F-03: formatbytte (adaptFormat) beholder motivpunktet', () => {
  const d = page()
  const m0 = motiv(img(d))

  it('D3: 1:1 → 16:9 gir motiv-y 290 (ikke 205), og formater med samme feltform er uendret', () => {
    expect(Math.round(m0.y)).toBe(290)
    for (const k of ['wide', 'story', 'p45']) {
      const L = img(adaptFormat(d, F(k)))
      const m = motiv(L)
      expect(Math.abs(m.y - m0.y), k).toBeLessThanOrEqual(1)
      expect(Math.abs(m.x - m0.x), k).toBeLessThanOrEqual(1)
      expect(L.cz, k).toBe(1.25)
    }
  })

  it('kjede 1:1 → 16:9 → 9:16 → 1:1 bevarer punktet i hvert steg (feltets form kommer ikke tilbake: changeFormat er ikke inverterbar)', () => {
    let cur = d
    for (const k of ['wide', 'story', 'sq']) {
      cur = adaptFormat(cur, F(k))
      const L = img(cur)
      expect(Math.abs(L.cy), k).toBeLessThan(1)
      expect(Math.abs(motiv(L).y - m0.y), k).toBeLessThanOrEqual(1)
      expect(Math.abs(motiv(L).x - m0.x), k).toBeLessThanOrEqual(1)
      expect(L.focus?.y, k).toBeCloseTo(m0.y / IMG.h, 9)
    }
  })

  it('eldre lag uten srcW/srcH: dims gir samme resultat; uten dims beholdes tallene (som før)', () => {
    const old = page('delt', {})
    const a = img(adaptFormat(old, F('wide'), { dims: (s) => (s === SRC ? IMG : null) }))
    const b = img(adaptFormat(d, F('wide')))
    expect([a.cz, a.cx, a.cy]).toEqual([b.cz, b.cx, b.cy])
    const c = img(adaptFormat(old, F('wide')))
    expect([c.cz, c.cx, c.cy]).toEqual([1.25, 0.3, -0.9])
  })

  it('alle andre felt er identiske med dagens adaptFormat; lag uten bilde er uendret', () => {
    const plain = structuredClone(d)
    delete img(plain).srcW
    delete img(plain).srcH
    for (const k of FORMATS.map((f) => f.k).filter((x) => x !== 'sq')) {
      const before = adaptFormat(plain, F(k)) // ukjent størrelse = dagens atferd
      const after = adaptFormat(d, F(k))
      expect(after.layers.map(strip), k).toEqual(before.layers.map(strip))
      expect({ ...after, layers: null }, k).toEqual({ ...before, layers: null })
    }
  })

  it('tom bildeplass og urørt utsnitt endres ikke', () => {
    const e = page('delt', { src: null })
    const L = img(adaptFormat(e, F('wide')))
    expect([L.cz, L.cx, L.cy]).toEqual([1.25, 0.3, -0.9])
    const u = page('delt', { srcW: 1080, srcH: 1920, cz: 1, cx: 0, cy: 0 })
    const U = img(adaptFormat(u, F('wide')))
    expect([U.cz, U.cx, U.cy]).toEqual([1, 0, 0])
  })
})
