import { describe, expect, it } from 'vitest'
import { groupHex, recolorGroup, resizedPaint, solidHex, stableGroups, stopGroups, type Paint } from '../../thumbnail-studio/engine/paint'
import thumbs from '../../thumbnail-studio/engine/templates/thumbs.json'
import type { PdLayer, ShapeLayer } from './model'
import { collectPresets } from './presets'
import photos from '../../../test/gamle-maler/photos.json'
import type { LibPhoto } from './templates'

const lib = photos as unknown as LibPhoto[]
const layers = lib.flatMap((t) => [...t.doc.layers, ...(t.doc.back?.layers ?? [])])
const painted = layers.filter((L): L is ShapeLayer & { paint: Paint[] } => L.type === 'shape' && stopGroups(L.paint).length > 0)

/** Fargeplasseringen (t) i et punkt for en vanlig gradient. */
const at = (p: Paint, x: number, y: number): number | null => {
  if (!('st' in p) || p.rep || p.tile || p.k === 'con') return null
  if (p.k === 'lin') return ((x - p.x1) * (p.x2 - p.x1) + (y - p.y1) * (p.y2 - p.y1)) / ((p.x2 - p.x1) ** 2 + (p.y2 - p.y1) ** 2)
  return Math.hypot((x - p.cx) / p.rx, (y - p.cy) / p.ry)
}

describe('F-05 A5: forløpet følger formen når brukeren skalerer', () => {
  it('alle forløpsformer i malene ser ut som den skalerte originalen, også strukket ujevnt', () => {
    let n = 0
    for (const L of painted) for (const [fx, fy] of [[2, 2], [2, 1], [1, 0.4]] as const) {
      const q = resizedPaint(L, L.w * fx, L.h * fy).paint as Paint[]
      L.paint.forEach((p, i) => {
        for (const [u, v] of [[0, 0], [1, 0], [0.5, 0.5], [0.2, 0.9]] as const) {
          const a = at(p, u * L.w, v * L.h)
          if (a == null) continue
          n++
          expect(Math.abs((at(q[i] as Paint, u * L.w * fx, v * L.h * fy) as number) - a)).toBeLessThan(1e-6)
        }
      })
    }
    expect(n).toBeGreaterThan(500)
  })

  it('uendret størrelse og lag uten maling gir ingen nye felt', () => {
    expect(resizedPaint({ w: 10, h: 10, paint: painted[0]?.paint }, 10, 10)).toEqual({ paint: painted[0]?.paint })
    expect(resizedPaint({ w: 10, h: 10 }, 20, 20)).toEqual({})
  })
})

describe('F-05 A7: forløpsfarger', () => {
  it('hver fargegruppe i alle Photo- og Thumbnail-maler kan endres, uten at plassering, type eller gjennomsiktighet endres', () => {
    interface T { doc: { layers: { type: string; paint?: Paint[] | null }[] } }
    const more = (thumbs as unknown as T[]).flatMap((t) => t.doc.layers).filter((l) => stopGroups(l.paint).length > 0).map((l) => l.paint as Paint[])
    const alpha = (c: string) => /^rgba\([^)]*,\s*([\d.]+)\)$/.exec(c)?.[1] ?? '1'
    for (const paint of [...painted.map((L) => L.paint), ...more]) for (const g of stopGroups(paint)) {
      const q = recolorGroup(paint, g, '#12ab34')
      expect(groupHex(q, g)).toBe('#12ab34')
      expect(q.map((p) => ({ ...p, st: 'st' in p ? p.st.map((s) => s[0]) : null }))).toEqual(paint.map((p) => ({ ...p, st: 'st' in p ? p.st.map((s) => s[0]) : null })))
      for (const [i, j] of g) {
        const a = paint[i] as Extract<Paint, { k: 'lin' }>
        const b = q[i] as Extract<Paint, { k: 'lin' }>
        if (/^rgba/.test(a.st[j]?.[1] ?? '')) expect(+alpha(b.st[j]?.[1] ?? '')).toBeCloseTo(+alpha(a.st[j]?.[1] ?? ''), 6)
      }
    }
  })

  it('to farger som blir like mens man drar, er fortsatt to farger', () => {
    const p: Paint[] = [{ k: 'lin', x1: 0, y1: 0, x2: 1, y2: 0, st: [[0, '#ff0000'], [1, '#0000ff']] }]
    const g = stableGroups('x', p)
    const same = recolorGroup(p, g[0] ?? [], '#0000ff')
    const g2 = stableGroups('x', same)
    expect(g2).toHaveLength(2)
    expect((recolorGroup(same, g2[0] ?? [], '#00ff00')[0] as Extract<Paint, { k: 'lin' }>).st).toEqual([[0, '#00ff00'], [1, '#0000ff']])
  })
})

describe('F-05 QA: bytte mellom forløp og draing tilbake', () => {
  it('alle bytter mellom to forløp fra malene gir virksomme fargeknapper for alle fargene', () => {
    const { grads } = collectPresets(lib.map((t) => t.doc))
    const cover = (g: number[][][]) => g.flat().map((q) => q.join()).sort()
    grads.forEach((a, i) => grads.forEach((b, j) => {
      if (i === j) return
      const id = `bytte-${i}-${j}`
      stableGroups(id, a)
      const g = stableGroups(id, b)
      if (cover(g).join('|') !== cover(stopGroups(b)).join('|')) throw new Error(`${i} → ${j}`)
      for (const x of g) expect(groupHex(recolorGroup(b, x, '#12ab34'), x)).toBe('#12ab34')
    }))
    expect(grads.length).toBeGreaterThan(30)
  })
  it('drar man ut og nøyaktig tilbake, er forløpet som før', () => {
    const L = painted[0] as ShapeLayer & { paint: Paint[] }
    const far = { ...L, ...resizedPaint(L, L.w * 2, L.h * 3) }
    expect({ ...far, ...resizedPaint(L, L.w, L.h) }.paint).toEqual(L.paint)
  })
})

describe('F-05 QA: «Fjern forløp»', () => {
  it('bare heldekkende forløp gir ny fyllfarge; toninger over bilder gir ingen', () => {
    const g = (a: string, b: string): Paint => ({ k: 'lin', x1: 0, y1: 0, x2: 1, y2: 0, st: [[0, a], [1, b]] })
    expect(solidHex([g('rgba(0,0,0,0.8)', 'rgba(0,0,0,0)')])).toBeNull()
    expect(solidHex([g('#000000', 'rgba(0,0,0,0)')])).toBeNull()
    expect(solidHex([g('rgba(0,0,0,0.5)', '#000000'), g('#102030', '#405060')])).toBe('#102030')
    expect(solidHex(null)).toBeNull()
  })
})

describe('F-05 S2/S5: valg hentet fra malene', () => {
  it('forløp (også radiale og med mer enn to farger), lukkede former og klippformer – uten å endre malene', () => {
    const before = JSON.stringify(lib)
    const p = collectPresets(lib.map((t) => t.doc))
    expect(JSON.stringify(lib)).toBe(before)
    expect(p.grads.length).toBeGreaterThan(30)
    expect(p.grads.some((g) => g.some((x) => x.k === 'rad' && x.st.length > 2))).toBe(true)
    expect(p.shapes.length).toBeGreaterThan(50)
    expect(p.clips.length).toBeGreaterThan(5)
    for (const c of p.clips) expect(c.length % 2 === 0 && c.every(Number.isFinite)).toBe(true)
  })

  it('tomme dokumenter gir tomme lister', () => {
    expect(collectPresets([{ layers: [] as PdLayer[] }])).toEqual({ grads: [], shapes: [], clips: [] })
  })
})
