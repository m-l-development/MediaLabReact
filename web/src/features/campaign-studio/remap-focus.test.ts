import { describe, expect, it } from 'vitest'
import { FORMATS, type ImageLayer, type PdDoc } from '../photo-design/engine/model'
import { cover } from '../photo-design/engine/render'
import { buildPageFull, layoutById } from './layouts'
import type { PageLayout } from './model'
import { remapLayout, type RemapOpts } from './remap'
import { themeById } from './themes'

/**
 * F-03: layoutbytte beholder zoom og motivpunkt. Revisjonens sekvens (revisjon/B-overgang, d-remap.mjs):
 * delt 1:1, bilde 1080×1920, cz 1,25 / cx 0,3 / cy −0,9 → bilde-over → mosaikk → kontakt → delt → forside-bilde (story).
 * connecthub nullstilte (motiv-y 960 overalt); forslaget drev 290 → 432 (klemt tall ble nytt utgangspunkt).
 */
const SQ = FORMATS.find((f) => f.k === 'sq')!
const STORY = FORMATS.find((f) => f.k === 'story')!
const T = themeById('klassisk')!
const SRC = 'm:00000000-0000-4000-8000-000000000001'
const IMG = { w: 1080, h: 1920 }
const SEQ: [string, typeof SQ][] = [['bilde-over', SQ], ['mosaikk', SQ], ['kontakt', SQ], ['delt', SQ], ['forside-bilde', STORY]]

type Pg = { stored: { doc: PdDoc }; layout: PageLayout }
function start(withDims: boolean, crop = { cz: 1.25, cx: 0.3, cy: -0.9 }): Pg {
  const b = buildPageFull(T, layoutById('delt')!, SQ)
  const doc = structuredClone(b.doc)
  const img = doc.layers.find((L): L is ImageLayer => L.type === 'image')!
  Object.assign(img, { src: SRC, ...crop, adj: { ...img.adj, exp: 20, sat: 15 }, look: 'warm' }, withDims ? { srcW: IMG.w, srcH: IMG.h } : {})
  return { stored: { doc }, layout: b.info }
}
const imgOf = (d: PdDoc) => d.layers.find((L): L is ImageLayer => L.type === 'image' && !!L.src)!
const motiv = (L: ImageLayer) => {
  const r = cover(IMG.w, IMG.h, L.w, L.h, L.cz, L.cx, L.cy)
  return { x: r.sx + r.sw / 2, y: r.sy + r.sh / 2 }
}
function run(p: Pg, opt: RemapOpts = {}) {
  const steps: { to: string; L: ImageLayer }[] = []
  let page = p
  for (const [to, f] of SEQ) {
    const r = remapLayout(page, T, to, f, opt)
    steps.push({ to, L: imgOf(r.doc) })
    page = { stored: { doc: r.doc }, layout: r.info }
  }
  return steps
}

describe('F-03: layoutbytte beholder utsnittet (revisjonens sekvens)', () => {
  const m0 = motiv(imgOf(start(true).stored.doc))

  it('startpunktet er (572, 290) som i revisjonen', () => {
    expect(Math.round(m0.y)).toBe(290)
    expect(Math.round(m0.x)).toBe(572)
  })

  for (const mode of ['srcW/srcH', 'dims (eldre lag)'] as const) {
    it(`motivpunktet innen 1 px der det kan nås, og klemt mot det der det ikke kan – ${mode}`, () => {
      const steps = mode === 'srcW/srcH' ? run(start(true)) : run(start(false), { dims: (s) => (s === SRC ? IMG : null) })
      const log: string[] = []
      for (const { to, L } of steps) {
        const m = motiv(L)
        log.push(`${to}: cz ${L.cz} cx ${L.cx.toFixed(4)} cy ${L.cy.toFixed(4)} motiv ${m.x.toFixed(1)},${m.y.toFixed(1)}`)
        expect(L.cz, to).toBe(1.25)
        expect(L.look, to).toBe('warm')
        expect(L.adj.exp, to).toBe(20)
        expect(L.focus?.y, to).toBeCloseTo(m0.y / IMG.h, 9)
        // nås punktet (|c| < 1), ligger det innen 1 px; ellers er utsnittet klemt helt mot punktet
        if (Math.abs(L.cy) < 1) expect(Math.abs(m.y - m0.y), `${to} y`).toBeLessThanOrEqual(1)
        else expect(L.cy, `${to} klemt mot toppen`).toBe(-1)
        if (L.focus?.x != null) {
          if (Math.abs(L.cx) < 1) expect(Math.abs(m.x - m0.x), `${to} x`).toBeLessThanOrEqual(1)
          else expect(L.cx, `${to} klemt mot høyre`).toBe(1)
        }
      }
      // tilbake i startlayouten «delt»: samme cz/cx/cy som start
      const back = steps.find((s) => s.to === 'delt')!.L
      expect(back.cz).toBe(1.25)
      expect(back.cx).toBeCloseTo(0.3, 3)
      expect(back.cy).toBeCloseTo(-0.9, 3)
      expect(Math.abs(motiv(back).y - 290.4)).toBeLessThanOrEqual(1)
      // logg til rapporten
      console.info(`[F-03 ${mode}] start cz 1.25 cx 0.3 cy -0.9 motiv ${m0.x.toFixed(1)},${m0.y.toFixed(1)}\n  ` + log.join('\n  '))
    })
  }

  it('ingen drift: sekvensen kjørt 5 ganger etter hverandre gir samme utsnitt i «delt»', () => {
    let page = start(true)
    for (let i = 0; i < 5; i++) {
      for (const [to, f] of SEQ.slice(0, 4)) {
        const r = remapLayout(page, T, to, f)
        page = { stored: { doc: r.doc }, layout: r.info }
      }
    }
    const L = imgOf(page.stored.doc)
    expect(L.cx).toBeCloseTo(0.3, 9)
    expect(L.cy).toBeCloseTo(-0.9, 9)
  })

  it('nytt utsnitt etter en overgang vinner over det lagrede punktet', () => {
    let page = start(true)
    let r = remapLayout(page, T, 'mosaikk', SQ)
    // brukeren drar utsnittet til midten i mosaikk
    const doc = structuredClone(r.doc)
    imgOf(doc).cy = 0
    page = { stored: { doc }, layout: r.info }
    r = remapLayout(page, T, 'delt', SQ)
    const L = imgOf(r.doc)
    expect(Math.round(motiv(L).y)).toBe(960)
    expect(L.focus?.y).toBeCloseTo(0.5, 9)
  })

  it('urørt utsnitt (0/0/1) forblir 0/0/1 i alle layouter', () => {
    for (const { L } of run(start(true, { cz: 1, cx: 0, cy: 0 }))) expect([L.cz, L.cx, L.cy]).toEqual([1, 0, 0])
  })

  it('uten srcW/srcH og uten dims beholdes cz/cx/cy som andeler', () => {
    for (const { L } of run(start(false))) {
      expect([L.cz, L.cx, L.cy]).toEqual([1.25, 0.3, -0.9])
      expect(L.focus).toBeUndefined()
    }
  })

  it('tom bildeplass blir midtstilt som før', () => {
    const p = start(true)
    const img = imgOf(p.stored.doc)
    img.src = null
    const r = remapLayout(p, T, 'bilde-over', SQ)
    const L = r.doc.layers.find((q): q is ImageLayer => q.type === 'image' && q.id === img.id)
    if (L) expect([L.cz, L.cx, L.cy]).toEqual([1, 0, 0])
  })
})
