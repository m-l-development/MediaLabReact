import { describe, expect, it } from 'vitest'
import lib from '../photo-design/engine/templates/photos.json'
import { bounds } from '../photo-design/engine/layout'
import { FORMATS, textBox, type PdDoc, type TextLayer } from '../photo-design/engine/model'
import { applyEventUpdate, EMPTY_EVENT, fillPage, fitInserted, newPage, type EventInfo } from './model'
import { buildPageFull, layoutById, LAYOUTS } from './layouts'
import { templateBuilt } from './remap'
import { themeById } from './themes'

/**
 * F-06: arrangementsinformasjon som settes inn automatisk, holder seg innenfor lerretet (revisjonen: P1-09 «Vårkonsert REV»
 * 176 px gikk ut på begge sider). Kjøres over alle 165 Photo-malene (som de er og tilpasset Story og 16:9) og alle
 * Campaign-layoutene. Tekstmålingen er testmiljøets anslag (antall tegn); ekte fonter: e2e campaign-tittel.spec.ts.
 */
type Lib = { id: string; doc: PdDoc }[]
const LIB = lib as unknown as Lib
const inside = (L: TextLayer, d: { w: number; h: number }) => {
  const b = bounds([L])
  return b.x0 >= -1 && b.y0 >= -1 && b.x1 <= d.w + 1 && b.y1 <= d.h + 1
}
const EVENTS: [string, EventInfo][] = [
  ['revisjonen', { ...EMPTY_EVENT, title: 'Vårkonsert REV', date: 'Søndag 25. april', time: '18:00', place: 'Nordre kirke' }],
  ['lang', { ...EMPTY_EVENT, title: 'Stor sommerfest med konsert, grilling og leker for hele familien 2027', date: 'Lørdag 12. juni og søndag 13. juni', time: '11:00–16:00', place: 'Menighetshuset og parken bak kirken, Storgata 1', desc: 'Velkommen til en hel helg med musikk, mat og fellesskap for store og små. Ta gjerne med venner og naboer.' }],
  ['kort', { ...EMPTY_EVENT, title: 'Fest', date: '1/5', time: '18', place: 'Kirka' }],
]

function check(doc: PdDoc, e: EventInfo, where: string) {
  const p = newPage(structuredClone(doc), 'Side')
  const out = fillPage(p, e)
  let n = 0
  for (const [id] of Object.entries(out.binds)) {
    const before = doc.layers.find((L) => L.id === id) as TextLayer | undefined
    const after = out.stored.doc.layers.find((L) => L.id === id) as TextLayer | undefined
    if (!before || !after || before.type !== 'text') continue
    n++
    expect(after.size, `${where} ${id}: aldri større`).toBeLessThanOrEqual(before.size)
    if (inside(before, doc) && !before.arc) expect(inside(after, doc), `${where} ${id} «${after.text.slice(0, 30)}» ${after.size}px innenfor lerretet`).toBe(true)
    // får teksten plass der malteksten fikk plass, beholdes malens størrelse og plassering
    const t0 = textBox(before)
    const t1 = textBox({ ...before, text: after.text })
    if (t1.w <= t0.w && t1.h <= t0.h * 1.3 && inside({ ...before, text: after.text }, doc)) expect([after.size, after.x, after.y], `${where} ${id} uendret`).toEqual([before.size, before.x, before.y])
  }
  return n
}

describe('F-06: innsatt arrangementstekst holder seg innenfor lerretet', () => {
  it('revisjonens tilfelle: P1-09 «Vårkonsert REV» (176 px) krympes til å få plass, resten av malen er urørt', () => {
    const t = LIB.find((x) => x.id === 'P1-09')!
    const out = fillPage(newPage(structuredClone(t.doc), 'Side'), EVENTS[0]![1])
    const T = out.stored.doc.layers.find((L): L is TextLayer => L.type === 'text' && L.text === 'Vårkonsert REV')!
    expect(T).toBeDefined()
    expect(T.size).toBeLessThan(176)
    expect(inside(T, t.doc)).toBe(true)
    expect(textBox(T).w).toBeLessThanOrEqual(1080)
    expect(T.x).toBe(540)
    // kort tittel: malens størrelse
    const s = fillPage(newPage(structuredClone(t.doc), 'Side'), EVENTS[2]![1]).stored.doc.layers.find((L): L is TextLayer => L.type === 'text' && L.text === 'Fest')!
    expect(s.size).toBe(176)
  })

  for (const [nm, e] of EVENTS) {
    it(`alle 165 Photo-maler, tre formater – ${nm} tekst`, () => {
      let n = 0
      for (const t of LIB) {
        n += check(t.doc, e, `${t.id}/egen`)
        for (const k of ['story', 'wide']) {
          const f = FORMATS.find((x) => x.k === k)!
          n += check(templateBuilt(structuredClone(t.doc), f, 'library:' + t.id).doc, e, `${t.id}/${k}`)
        }
      }
      expect(n).toBeGreaterThan(300)
    })
  }

  it('Campaign-layoutene (alle temaer, fire formater) med lang tekst', () => {
    let n = 0
    for (const L of LAYOUTS) for (const th of ['klassisk', 'natt', 'hoytid']) for (const k of ['sq', 'story', 'wide', 'p45']) {
      const theme = themeById(th)
      if (!theme) continue
      const b = buildPageFull(theme, layoutById(L.id)!, FORMATS.find((x) => x.k === k)!)
      n += check(b.doc, EVENTS[1]![1], `${L.id}/${th}/${k}`)
    }
    expect(n).toBeGreaterThan(0)
  })

  it('oppdatering senere (applyEventUpdate) tilpasser også, og layoutens grunnlag følger med (ikke tolket som egen størrelse)', () => {
    const t = LIB.find((x) => x.id === 'P1-09')!
    const p0 = fillPage(newPage(structuredClone(t.doc), 'Side', { layout: { themeId: null, layoutId: null, source: 'template', slots: {}, base: {} } }), EVENTS[2]![1])
    const id = Object.entries(p0.binds).find(([, k]) => k === 'title')![0]
    const L0 = p0.stored.doc.layers.find((L) => L.id === id) as TextLayer
    const p1 = { ...p0, layout: { ...p0.layout!, base: { [id]: { font: L0.font, color: L0.color, size: L0.size, weight: L0.weight } } } }
    const c = applyEventUpdate({ pages: [p1], event: EVENTS[2]![1] } as never, EVENTS[1]![1], new Set([`${p1.id}:${id}`]))
    const pg = (c as unknown as { pages: typeof p1[] }).pages[0]!
    const T = pg.stored.doc.layers.find((L) => L.id === id) as TextLayer
    expect(T.size).toBeLessThan(L0.size)
    expect(inside(T, t.doc)).toBe(true)
    expect(pg.layout!.base[id]!.size).toBe(T.size)
  })

  it('fitInserted: tekst på bue og tekst som er like stor er urørt', () => {
    const L = { ...(LIB[0]!.doc.layers.find((x) => x.type === 'text') as TextLayer) }
    expect(fitInserted({ ...L, arc: 300 }, 'X'.repeat(80), { w: 1080, h: 1080 }).size).toBe(L.size)
    expect(fitInserted(L, L.text, LIB[0]!.doc)).toEqual({ ...L })
  })
})
