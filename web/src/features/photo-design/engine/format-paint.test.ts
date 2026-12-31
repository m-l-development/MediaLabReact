import { describe, expect, it } from 'vitest'
import { scalePaint, scalePaintXY, scalePaintsXY, type Paint } from '../../thumbnail-studio/engine/paint'
import { changeFormat } from './layout'
import { shapeLayer, textLayer, imageLayer, type PdDoc, type PdLayer } from './model'
import photos from '../../../test/gamle-maler/photos.json'
import type { LibPhoto } from './templates'

/**
 * F-05 A5 / malidentitet steg 2 (B-5): `scalePaintXY` og at `changeFormat` skalerer `paint`, `radii` og `tile`.
 * Malene skal se ut som før i malens eget format; i andre formater er avvik bare tillatt på lag med `paint`/`radii`.
 */

type Lin = Extract<Paint, { k: 'lin' }>
type Rad = Extract<Paint, { k: 'rad' }>
const tLin = (p: Lin, x: number, y: number) => {
  const dx = p.x2 - p.x1
  const dy = p.y2 - p.y1
  return ((x - p.x1) * dx + (y - p.y1) * dy) / (dx * dx + dy * dy)
}
const tRad = (p: Rad, x: number, y: number) => Math.hypot((x - p.cx) / p.rx, (y - p.cy) / p.ry)
const ST: [number, string][] = [[0, '#ff0000'], [0.5, '#00ff00'], [1, '#0000ff']]
const PTS: [number, number][] = [[0, 0], [100, 0], [0, 60], [100, 60], [37, 11], [80, 45], [-20, 90]]

describe('scalePaintXY', () => {
  it('lineær gradient: tegnes som det strukne originalbildet (lik farge i samme punkt etter strekk)', () => {
    const p: Lin = { k: 'lin', x1: 10, y1: 5, x2: 90, y2: 55, st: ST }
    for (const [fx, fy] of [[2, 2], [1.7, 0.6], [0.5, 3], [1, 2.25]] as const) {
      const q = scalePaintXY(p, fx, fy) as Lin
      for (const [x, y] of PTS) expect(tLin(q, x * fx, y * fy), `${fx}×${fy} (${x},${y})`).toBeCloseTo(tLin(p, x, y), 9)
      expect(q.st).toEqual(ST)
    }
  })

  it('radial gradient: sentrum og radier per akse', () => {
    const p: Rad = { k: 'rad', cx: 40, cy: 20, rx: 30, ry: 50, st: ST }
    for (const [fx, fy] of [[2, 2], [1.7, 0.6], [0.5, 3]] as const) {
      const q = scalePaintXY(p, fx, fy) as Rad
      for (const [x, y] of PTS) expect(tRad(q, x * fx, y * fy)).toBeCloseTo(tRad(p, x, y), 9)
    }
  })

  it('konisk: sentrum og startretning følger formen', () => {
    const p: Paint = { k: 'con', cx: 50, cy: 30, a: Math.PI / 4, st: ST }
    const q = scalePaintXY(p, 2, 1)
    expect(q).toMatchObject({ cx: 100, cy: 30 })
    if (q.k === 'con') expect(q.a).toBeCloseTo(Math.atan2(Math.SQRT1_2 * 2, Math.SQRT1_2), 9)
    expect(scalePaintXY(p, 3, 3)).toMatchObject({ cx: 150, cy: 90, a: Math.PI / 4 })
  })

  it('likt med k gir det samme som konvertererens scalePaint for vanlige gradienter', () => {
    const lin: Paint = { k: 'lin', x1: 3, y1: 7, x2: 91, y2: 13, st: ST }
    const rad: Paint = { k: 'rad', cx: 3, cy: 7, rx: 20, ry: 11, st: ST }
    for (const p of [lin, rad]) {
      const a = scalePaintXY(p, 1.5, 1.5, 1.5) as Record<string, unknown>
      const b = scalePaint(p, 1.5) as Record<string, unknown>
      for (const k of Object.keys(b)) if (typeof b[k] === 'number') expect(a[k]).toBeCloseTo(b[k] as number, 9)
    }
  })

  it('mønstre beholder pikselstørrelsen ved brukerskalering (tileK = 1), og følger designet med tileK', () => {
    const tile: Paint = { k: 'lin', x1: 0, y1: 0, x2: 0, y2: 8, st: ST, tile: [8, 8, 2, 3] }
    expect(scalePaintXY(tile, 3, 0.5)).toEqual(tile)
    expect(scalePaintXY(tile, 3, 0.5, 2)).toEqual({ ...tile, y2: 16, tile: [16, 16, 4, 6] })
    const grain: Paint = { k: 'grain', sc: 1.5 }
    expect(scalePaintXY(grain, 4, 4)).toEqual(grain)
    expect(scalePaintXY(grain, 4, 4, 2)).toEqual({ k: 'grain', sc: 3 })
    // gjentatt lineær: perioden (lengden) beholdes, midtpunktet følger formen
    const rep: Lin = { k: 'lin', x1: 40, y1: 20, x2: 60, y2: 20, st: ST, rep: true }
    expect(scalePaintXY(rep, 2, 3)).toEqual({ ...rep, x1: 90, y1: 60, x2: 110, y2: 60 })
    expect(scalePaintXY(rep, 2, 3, 2)).toEqual({ ...rep, x1: 80, y1: 60, x2: 120, y2: 60 })
    const rrep: Rad = { k: 'rad', cx: 10, cy: 10, rx: 5, ry: 5, st: ST, rep: true }
    expect(scalePaintXY(rrep, 2, 3)).toEqual({ ...rrep, cx: 20, cy: 30 })
  })

  it('liste: null/tom og faktor 1 gis tilbake uendret', () => {
    expect(scalePaintsXY(null, 2, 2)).toBeNull()
    expect(scalePaintsXY(undefined, 2, 2)).toBeUndefined()
    const ps: Paint[] = [{ k: 'grain', sc: 1 }]
    expect(scalePaintsXY(ps, 1, 1, 1)).toBe(ps)
    expect(scalePaintsXY(ps, 2, 2, 2)).toEqual([{ k: 'grain', sc: 2 }])
  })
})

const doc = (w: number, h: number, layers: PdLayer[]): PdDoc => ({ id: 'p1', name: 'Test', w, h, bg: '#ffffff', layers, created: 1, updated: 1 })

describe('changeFormat skalerer paint, radii og tile', () => {
  // heldekkende gradient på skrå (hjørne til hjørne) i 4:5
  const full = () => shapeLayer({ id: 'bg', x: 540, y: 675, w: 1080, h: 1350, paint: [{ k: 'lin', x1: 0, y1: 0, x2: 1080, y2: 1350, st: ST }, { k: 'rad', cx: 540, cy: 0, rx: 540, ry: 675, st: ST }] })
  for (const f of [{ w: 1080, h: 1920 }, { w: 1920, h: 1080 }, { w: 1080, h: 1080 }]) {
    it(`heldekkende gradient dekker hele den nye flaten (4:5 → ${f.w}×${f.h})`, () => {
      const L = changeFormat(doc(1080, 1350, [full()]), f, null, null).doc.layers[0]
      expect(L?.type === 'shape' && [L.w, L.h]).toEqual([f.w, f.h])
      if (L?.type !== 'shape') return
      const [lin, rad] = L.paint as [Lin, Rad]
      // hjørnene har samme posisjon i gradienten som før: øverst til venstre 0, nederst til høyre 1
      expect(tLin(lin, 0, 0)).toBeCloseTo(0, 9)
      expect(tLin(lin, f.w, f.h)).toBeCloseTo(1, 9)
      expect(tLin(lin, f.w, 0)).toBeCloseTo(tLin(full().paint![0] as Lin, 1080, 0), 9)
      // radial: midt på toppkanten, når til midten av sidekantene som før
      expect([rad.cx, rad.cy]).toEqual([f.w / 2, 0])
      expect(tRad(rad, 0, f.h / 2)).toBeCloseTo(tRad(full().paint![1] as Rad, 0, 675), 9)
    })
  }

  it('fritt lag skaleres likt (k); egne hjørner på form og bilde skaleres med k', () => {
    const s = shapeLayer({ id: 's', x: 300, y: 300, w: 200, h: 100, radii: [10, 10, 20, 20, 0, 0, 5, 5], paint: [{ k: 'rad', cx: 100, cy: 50, rx: 100, ry: 50, st: ST }] })
    const i = imageLayer({ id: 'i', x: 700, y: 700, w: 200, h: 200, radii: [8, 8, 8, 8, 8, 8, 8, 8] })
    const r = changeFormat(doc(1000, 1000, [s, i]), { w: 2000, h: 1000 }, null, null).doc.layers
    const k = 1
    const [s2, i2] = r
    expect(s2?.type === 'shape' && s2.radii).toEqual([10, 10, 20, 20, 0, 0, 5, 5].map((v) => v * k))
    expect(s2?.type === 'shape' && s2.paint).toEqual([{ k: 'rad', cx: 100, cy: 50, rx: 100, ry: 50, st: ST }])
    const r2 = changeFormat(doc(1000, 1000, [s, i]), { w: 2000, h: 2000 }, null, null).doc.layers
    expect(r2[0]?.type === 'shape' && r2[0].radii).toEqual([20, 20, 40, 40, 0, 0, 10, 10])
    expect(r2[0]?.type === 'shape' && r2[0].paint).toEqual([{ k: 'rad', cx: 200, cy: 100, rx: 200, ry: 100, st: ST }])
    expect(r2[1]?.type === 'image' && r2[1].radii).toEqual(Array(8).fill(16))
    expect(i2?.type === 'image' && i2.radii).toEqual(Array(8).fill(8))
  })

  it('tekst med gradient: malingen skaleres likt med størrelsen', () => {
    const t = textLayer({ id: 't', x: 500, y: 500, size: 100, paint: [{ k: 'lin', x1: 0, y1: 0, x2: 0, y2: 110, st: ST }] })
    const L = changeFormat(doc(1000, 1000, [t]), { w: 2000, h: 3000 }, null, null).doc.layers[0]
    expect(L?.type === 'text' && L.paint).toEqual([{ k: 'lin', x1: 0, y1: 0, x2: 0, y2: 220, st: ST }])
  })

  it('kornrute følger designet (k), og frem og tilbake gir samme oppsett', () => {
    const g = shapeLayer({ id: 'g', x: 500, y: 500, w: 1000, h: 1000, paint: [{ k: 'grain', sc: 1.5 }, { k: 'lin', x1: 0, y1: 0, x2: 4, y2: 4, st: ST, tile: [4, 4, 0, 0] }] })
    const d = doc(1000, 1000, [g])
    const r1 = changeFormat(d, { w: 2000, h: 4000 }, null, null)
    const L = r1.doc.layers[0]
    expect(L?.type === 'shape' && L.paint).toEqual([{ k: 'grain', sc: 3 }, { k: 'lin', x1: 0, y1: 0, x2: 8, y2: 8, st: ST, tile: [8, 8, 0, 0] }])
    expect(changeFormat(r1.doc, { w: 1000, h: 1000 }, r1.base, null).doc.layers).toEqual(d.layers)
  })

  it('lag uten maling og hjørner får ingen nye felt', () => {
    const s = shapeLayer({ id: 's', x: 300, y: 300 })
    const L = changeFormat(doc(1000, 1000, [s]), { w: 2000, h: 1000 }, null, null).doc.layers[0] as unknown as Record<string, unknown>
    expect('paint' in L).toBe(false)
    expect('radii' in L).toBe(false)
  })
})

describe('changeFormat på alle Photo-maler (R3-forhåndsliste)', () => {
  const lib = photos as unknown as LibPhoto[]
  /** Det gamle resultatet: samme bytte uten paint/radii-skalering. */
  const strip = (L: PdLayer) => {
    const { paint: _p, radii: _r, ...rest } = L as PdLayer & { paint?: unknown; radii?: unknown }
    return rest
  }
  const TARGETS = [{ w: 1080, h: 1920 }, { w: 1920, h: 1080 }, { w: 1080, h: 1080 }]

  it('malene finnes', () => expect(lib.length).toBeGreaterThanOrEqual(165))

  it('i malens eget format er alt uendret; i andre formater endres bare paint og radii', () => {
    let changed = 0
    let affected = 0
    for (const t of lib) {
      const same = changeFormat(t.doc, { w: t.doc.w, h: t.doc.h }, null, null).doc
      expect(same.layers, `${t.id} eget format`).toEqual(t.doc.layers)
      for (const f of TARGETS) {
        const nd = changeFormat(t.doc, f, null, null).doc
        nd.layers.forEach((L, i) => {
          const o = t.doc.layers[i] as PdLayer & { paint?: unknown; radii?: unknown }
          const has = !!((Array.isArray(o.paint) && o.paint.length) || (Array.isArray(o.radii) && o.radii.length))
          if (has) affected++
          // alle andre felt er nøyaktig som før endringen
          expect(strip(L), `${t.id} lag ${i} ${f.w}×${f.h}`).toEqual(strip(changeFormatOld(o, t.doc, f)))
          if (!has) expect(L, `${t.id} lag ${i}`).toEqual(changeFormatOld(o, t.doc, f))
          else if (JSON.stringify(L) !== JSON.stringify(changeFormatOld(o, t.doc, f))) changed++
        })
      }
    }
    expect(affected).toBeGreaterThan(0)
    expect(changed).toBeGreaterThan(0)
  })

  it('heldekkende malgradienter dekker hele flaten i alle formater (samme t i hjørnene)', () => {
    let n = 0
    for (const t of lib) {
      for (const f of TARGETS) {
        const nd = changeFormat(t.doc, f, null, null).doc
        t.doc.layers.forEach((o, i) => {
          if (o.type !== 'shape' || o.rot || !o.paint?.length) return
          const fullW = Math.abs(o.w - t.doc.w) < 1 && Math.abs(o.x - t.doc.w / 2) < 1
          const fullH = Math.abs(o.h - t.doc.h) < 1 && Math.abs(o.y - t.doc.h / 2) < 1
          if (!fullW || !fullH) return
          const L = nd.layers[i]
          if (L?.type !== 'shape') return
          expect([L.w, L.h]).toEqual([f.w, f.h])
          o.paint.forEach((p, j) => {
            const q = L.paint?.[j]
            if (p.k === 'lin' && !p.rep && !p.tile && q?.k === 'lin') {
              n++
              for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) expect(tLin(q, u! * f.w, v! * f.h), `${t.id} lag ${i}`).toBeCloseTo(tLin(p, u! * o.w, v! * o.h), 6)
            }
            if (p.k === 'rad' && !p.rep && !p.tile && q?.k === 'rad') {
              n++
              for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) expect(tRad(q, u! * f.w, v! * f.h), `${t.id} lag ${i}`).toBeCloseTo(tRad(p, u! * o.w, v! * o.h), 6)
            }
          })
        })
      }
    }
    expect(n).toBeGreaterThan(20)
  })
})

/** Én lags formatbytte slik koden var før B-5 (fasit for «alt annet er uendret»). */
function changeFormatOld(L: PdLayer, d: PdDoc, f: { w: number; h: number }): PdLayer {
  const bare = { ...L } as Record<string, unknown>
  const keep = { paint: bare.paint, radii: bare.radii }
  delete bare.paint
  delete bare.radii
  const out = changeFormat({ ...d, layers: [bare as unknown as PdLayer], back: null }, f, null, null).doc.layers[0] as PdLayer & Record<string, unknown>
  if (keep.paint !== undefined) Object.assign(out, { paint: keep.paint })
  if (keep.radii !== undefined) Object.assign(out, { radii: keep.radii })
  return out
}
