import { describe, expect, it } from 'vitest'
import { bounds } from '../photo-design/engine/layout'
import { FORMATS, textBox, textLayer, uid, type Format, type ImageLayer, type PdDoc, type PdLayer, type TextLayer } from '../photo-design/engine/model'
import { buildPageFull, LAYOUTS, layoutById, marginOf } from './layouts'
import { adaptFormat } from './adapt'
import { EMPTY_EVENT, eventContent, newCampaign, newPage, validateCampaign, type PageLayout } from './model'
import { fitRect, freeRect, MIN_IMG, occupancy, overlap, placeImage, type Rect } from './place'
import { applyTheme, isParked, rebaseFormat, remapLayout, type RemapResult } from './remap'
import { themeById } from './themes'

/**
 * F-09: innhold uten felt etter layoutbytte legges på ledig flate (place.ts), parkeres (`park:`) og kommer tilbake.
 * Eierkrav: et layoutbytte skal aldri miste innhold, og fokus og utsnitt beholdes.
 */
const T = themeById('klassisk')!
const fmt = (k: string): Format => FORMATS.find((f) => f.k === k)!
const FMTS = ['sq', 'p45', 'story', 'wide'].map(fmt)
type Pg = { stored: { doc: PdDoc }; layout: PageLayout }
const IMG = { w: 1600, h: 1000 }

/** Side i layouten `id` med alt innhold fylt: egne tekster i alle tekstfelt og bilder med utsnitt i alle bildeplasser. */
function full(id: string, f: Format): Pg {
  const b = buildPageFull(T, layoutById(id)!, f)
  const doc = structuredClone(b.doc)
  let i = 0
  for (const L of doc.layers) {
    const k = b.info.slots[L.id] ?? ''
    if (L.type === 'text' && /^(heading|sub|body|meta|quote):/.test(k)) L.text = `Innhold ${k} nr ${i++}`
    if (L.type === 'image' && k.startsWith('image:')) Object.assign(L, { src: `m:test-${i++}`, srcW: IMG.w, srcH: IMG.h, cz: 1.3, cx: 0.4, cy: -0.6 })
  }
  return { stored: { doc }, layout: b.info }
}
const content = (d: PdDoc, info: PageLayout) => d.layers.filter((L) => (L.type === 'text' && /^(heading|sub|body|meta|quote):/.test(info.slots[L.id] ?? '')) || (L.type === 'image' && !!L.src))
const rectOf = (L: PdLayer): Rect => (L.type === 'text' ? (() => { const tb = textBox(L); return { x0: L.x - tb.w / 2, y0: L.y - tb.h / 2, x1: L.x + tb.w / 2, y1: L.y + tb.h / 2 } })() : bounds([L]))

describe('place.ts: rutenett og ledig flate', () => {
  const f = fmt('sq')
  const doc: PdDoc = { id: 'p', name: '', w: f.w, h: f.h, bg: '#ffffff', layers: [], created: 0, updated: 0 }

  it('tom side: hele det sikre området er ledig; margen er opptatt', () => {
    const m = marginOf(f, null)
    const g = occupancy({ doc, boxes: {} }, m)
    const r = freeRect(g, 1, 0, { w: 1e9, h: 1e9 })!
    expect(r.x0).toBeGreaterThanOrEqual(m - 1e-6)
    expect(r.x1).toBeLessThanOrEqual(f.w - m + 1e-6)
    expect(r.x1 - r.x0).toBeGreaterThan(f.w - 2 * m - 2 * (f.w / 40))
  })

  it('en tekstboks og en dekkende flate er opptatt; en ramme (bare strek) og en svak toning er ikke', () => {
    const T1 = textLayer({ id: 't', text: 'Overskrift', x: 540, y: 200, size: 80 })
    const panel: PdLayer = { ...doc, type: 'shape', id: 's', name: 'Flate', kind: 'rect', x: 540, y: 800, w: 1080, h: 300, rot: 0, op: 1, fill: '#222222', strokeC: '#000', strokeW: 0 } as unknown as PdLayer
    const frame: PdLayer = { ...panel, id: 'fr', y: 540, h: 1000, fill: 'rgba(0,0,0,0)', strokeW: 6 } as PdLayer
    const tint: PdLayer = { ...panel, id: 'ti', y: 540, h: 400, op: 0.14 } as PdLayer
    const g = occupancy({ doc: { ...doc, layers: [T1, panel, frame, tint] }, boxes: {} }, 0)
    const cell = (x: number, y: number) => g.occ[Math.floor(y / g.ch) * g.n + Math.floor(x / g.cw)]
    expect(cell(540, 200)).toBe(1)
    expect(cell(100, 800)).toBe(1)
    expect(cell(540, 480)).toBe(0)
  })

  it('fitRect velger den minste flaten teksten får plass i; freeRect den største med riktig form', () => {
    const top: PdLayer = textLayer({ id: 't', text: 'X', x: 540, y: 760, size: 10 })
    const g = occupancy({ doc: { ...doc, layers: [] }, boxes: { t: { x0: 0, y0: 300, x1: 1080, y1: 400, align: 'center', valign: 0.5, size0: 10 } } }, 0, [top])
    const small = fitRect(g, 400, 100)!
    expect(small.y1).toBeLessThanOrEqual(300 + 1e-6)
    const big = freeRect(g, 1, 0, { w: 1e9, h: 1e9 })!
    expect(big.y0).toBeGreaterThanOrEqual(400 - 1e-6)
    expect(Math.abs((big.x1 - big.x0) - (big.y1 - big.y0))).toBeLessThan(1e-6)
  })

  it('placeImage: ingen ledig flate → opprinnelig størrelse og plassering, innenfor lerretet («bak teksten»)', () => {
    const g = occupancy({ doc, boxes: { t: { x0: 0, y0: 0, x1: 1080, y1: 1080, align: 'center', valign: 0.5, size0: 10 } } }, 50)
    const p = placeImage(g, { x: 1000, y: 1000, w: 400, h: 300 }, 50)
    expect(p.where).toBe('behind')
    expect(p.rect.x1 - p.rect.x0).toBeCloseTo(400)
    expect(p.rect.x1).toBeLessThanOrEqual(1080 - 50 + 1e-6)
    expect(p.rect.y1).toBeLessThanOrEqual(1080 - 50 + 1e-6)
  })
})

describe('F-09: alle layoutpar med fullt innhold (1:1, 4:5, 9:16, 16:9)', () => {
  const ids = LAYOUTS.map((l) => l.id)

  it('ingenting går tapt; parkert innhold er stort nok eller ligger under all tekst, overlapper ikke layoutens tekst, og ligger på lerretet', () => {
    const fails: string[] = []
    let pairs = 0
    let parked = 0
    for (const f of FMTS) {
      const mn = Math.min(f.w, f.h)
      for (const a of ids) {
        const A = full(a, f)
        const before = content(A.stored.doc, A.layout)
        for (const b of ids) {
          if (a === b) continue
          pairs++
          const r = remapLayout(A, T, b, f)
          const tag = `${f.k} ${a}→${b}`
          // ingenting tapt
          for (const L of before) if (!r.doc.layers.some((x) => x.id === L.id)) fails.push(`${tag}: mistet ${L.id}`)
          const placedText = r.doc.layers.filter((L) => L.type === 'text' && !isParked(r.info.slots[L.id]))
          const idx = (id: string) => r.doc.layers.findIndex((L) => L.id === id)
          for (const u of r.unplaced.filter((x) => x.reason === 'extra')) {
            parked++
            const L = r.doc.layers.find((x) => x.id === u.layerId)!
            if (!isParked(r.info.slots[L.id])) fails.push(`${tag}: ${L.id} uten park-nøkkel`)
            const R = rectOf(L)
            if (R.x0 < -1 || R.y0 < -1 || R.x1 > f.w + 1 || R.y1 > f.h + 1) fails.push(`${tag}: ${L.id} utenfor lerretet`)
            if (L.type === 'image') {
              const short = Math.min(L.w, L.h)
              const underAll = placedText.every((t) => idx(t.id) > idx(L.id))
              if (u.where === 'behind' && !underAll) fails.push(`${tag}: bilde «bak teksten» ligger over tekst`)
              if (short < MIN_IMG * mn - 1 && !underAll) fails.push(`${tag}: bilde ${short.toFixed(0)} < 35 %`)
              // samme form som feltet før → samme utsnitt
              const O = before.find((x) => x.id === L.id) as ImageLayer
              if (Math.abs(L.w / L.h - O.w / O.h) > 0.01) fails.push(`${tag}: bildets form endret`)
              if (L.cz !== O.cz || Math.abs(L.cx - O.cx) > 1e-3 || Math.abs(L.cy - O.cy) > 1e-3) fails.push(`${tag}: utsnittet endret`)
            } else if (L.type === 'text') {
              const O = before.find((x) => x.id === L.id) as TextLayer
              const tb = textBox({ ...O, rot: 0 })
              const m = marginOf(f, T)
              if (L.size < O.size * 0.31 && tb.w <= f.w - 2 * m && tb.h <= f.h - 2 * m) fails.push(`${tag}: tekst krympet for mye`)
            }
            if (u.where === 'free') {
              for (const t of placedText) {
                const ov = overlap(R, rectOf(t))
                if (ov > 0.05) fails.push(`${tag}: ${L.id} dekker ${(ov * 100).toFixed(0)} % tekst`)
              }
            }
          }
        }
      }
    }
    expect(pairs).toBe(FMTS.length * ids.length * (ids.length - 1))
    expect(parked).toBeGreaterThan(0)
    expect(fails.slice(0, 20)).toEqual([])
  })

  it('fram og tilbake (A → B → A): alt innhold er i et felt igjen, ingen parkerte lag, samme zoom og utsnitt', () => {
    const fails: string[] = []
    for (const f of FMTS) {
      for (const a of ids) {
        const A = full(a, f)
        const before = content(A.stored.doc, A.layout)
        for (const b of ids) {
          if (a === b) continue
          const r = remapLayout(A, T, b, f)
          const back = remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, a, f)
          const tag = `${f.k} ${a}→${b}→${a}`
          for (const L of before) {
            const N = back.doc.layers.find((x) => x.id === L.id)
            const k = back.info.slots[L.id]
            if (!N) { fails.push(`${tag}: mistet ${L.id}`); continue }
            if (k !== A.layout.slots[L.id]) fails.push(`${tag}: ${A.layout.slots[L.id]} ikke tilbake i sitt eget felt (${k})`)
            if (L.type === 'image' && N.type === 'image') {
              if (N.src !== L.src || N.cz !== L.cz || Math.abs(N.cx - L.cx) > 1e-3 || Math.abs(N.cy - L.cy) > 1e-3) fails.push(`${tag}: bildet ${L.id} fikk annet utsnitt`)
            }
            if (L.type === 'text' && N.type === 'text' && N.text !== L.text) fails.push(`${tag}: teksten endret`)
          }
        }
      }
    }
    expect(fails.slice(0, 20)).toEqual([])
  })
})

describe('F-09: revisjonens c10 (forside med bilde → sitat → forside med bilde)', () => {
  for (const k of ['sq', 'story']) {
    it(`${k}: bildet og undertittelen parkeres, meldes, og kommer tilbake i sine felt`, () => {
      const f = fmt(k)
      const A = full('forside-bilde', f)
      const img = A.stored.doc.layers.find((L): L is ImageLayer => L.type === 'image')!
      const metaId = Object.entries(A.layout.slots).find(([, v]) => v === 'meta:0')![0]
      const subId = Object.entries(A.layout.slots).find(([, v]) => v === 'sub:0')![0]
      const r: RemapResult = remapLayout(A, T, 'sitat', f)
      expect(r.info.slots[img.id]).toBe('park:image:0')
      // detaljene har et eget felt i «Sitat»; undertittelen har ikke, og parkeres
      expect(r.info.slots[metaId]).toBe('meta:0')
      expect(r.info.slots[subId]).toBe('park:sub:0')
      const byId = new Map(r.unplaced.map((u) => [u.layerId, u]))
      expect(byId.get(img.id)?.reason).toBe('extra')
      expect(byId.get(subId)?.where).toBe('free')
      // teksten beholder størrelsen (ikke 30 %-krymping som før)
      const st = r.doc.layers.find((L) => L.id === subId) as TextLayer
      expect(st.size).toBeGreaterThanOrEqual((A.stored.doc.layers.find((L) => L.id === subId) as TextLayer).size * 0.5)
      const back = remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, 'forside-bilde', f)
      expect(back.info.slots[img.id]).toBe('image:0')
      expect(back.info.slots[metaId]).toBe('meta:0')
      expect(back.info.slots[subId]).toBe('sub:0')
      expect(back.unplaced.filter((u) => u.reason === 'extra')).toEqual([])
      const bi = back.doc.layers.find((L) => L.id === img.id) as ImageLayer
      expect([bi.cz, +bi.cx.toFixed(3), +bi.cy.toFixed(3)]).toEqual([1.3, 0.4, -0.6])
      // størrelsen på teksten i feltet er som før parkeringen (grunnlaget fulgte med)
      const m0 = A.stored.doc.layers.find((L) => L.id === metaId) as TextLayer
      const m2 = back.doc.layers.find((L) => L.id === metaId) as TextLayer
      expect(m2.size).toBeCloseTo(m0.size, 0)
    })
  }

  it('parkert tekst med egen farge beholder fargen; parkert tekst som er flyttet for hånd kommer likevel tilbake', () => {
    const f = fmt('sq')
    const A = full('forside-bilde', f)
    const metaId = Object.entries(A.layout.slots).find(([, v]) => v === 'meta:0')![0]
    A.stored.doc.layers = A.stored.doc.layers.map((L) => (L.id === metaId && L.type === 'text' ? { ...L, color: '#ff00aa' } : L))
    const r = remapLayout(A, T, 'sitat', f)
    const P = r.doc.layers.find((L) => L.id === metaId) as TextLayer
    expect(P.color).toBe('#ff00aa')
    const moved = { ...r.doc, layers: r.doc.layers.map((L) => (L.id === metaId ? { ...L, x: 200, y: 200 } : L)) }
    const back = remapLayout({ stored: { doc: moved }, layout: r.info }, T, 'forside-bilde', f)
    expect(back.info.slots[metaId]).toBe('meta:0')
    expect((back.doc.layers.find((L) => L.id === metaId) as TextLayer).color).toBe('#ff00aa')
  })

  it('parkert tekst gjennom to layouter uten felt (sitat → stor-tekst) beholder nøkkelen og kommer tilbake', () => {
    const f = fmt('sq')
    const A = full('forside-bilde', f)
    const metaId = Object.entries(A.layout.slots).find(([, v]) => v === 'meta:0')![0]
    let p: Pg = A
    for (const to of ['sitat', 'stor-tekst', 'minimal', 'forside-bilde']) {
      const r = remapLayout(p, T, to, f)
      p = { stored: { doc: r.doc }, layout: r.info }
      expect(r.doc.layers.some((L) => L.id === metaId), to).toBe(true)
    }
    expect(isParked(p.layout.slots[metaId])).toBe(false)
    expect(p.layout.slots[metaId]).toMatch(/^(meta|sub|body):/)
  })

  it('egne lag (uten nøkkel) er urørt av plasseringen og regnes som opptatt flate', () => {
    const f = fmt('sq')
    const A = full('forside-bilde', f)
    const own = textLayer({ id: uid('t'), text: 'Eget lag', x: 540, y: 540, size: 60 })
    A.stored.doc.layers.push(own)
    const r = remapLayout(A, T, 'sitat', f)
    const O = r.doc.layers.find((L) => L.id === own.id)!
    expect([O.x, O.y]).toEqual([540, 540])
    expect(r.info.slots[own.id]).toBeUndefined()
    for (const u of r.unplaced.filter((x) => x.where === 'free')) {
      const L = r.doc.layers.find((x) => x.id === u.layerId)!
      expect(overlap(rectOf(L), rectOf(O))).toBeLessThanOrEqual(0.05)
    }
  })
})

describe('F-09: eksempeltekster og opprinnelig rolle', () => {
  it('layoutens urørte eksempeltekst tar aldri plassen til brukerens tekst, og følger ikke med når den ikke er tatt i bruk', () => {
    const f = fmt('sq')
    const A = full('bilde-over', f)
    const r = remapLayout(A, T, 'dato', f)
    const sample = r.doc.layers.find((L): L is TextLayer => L.type === 'text' && r.info.slots[L.id] === 'meta:0')!
    const back = remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, 'bilde-over', f)
    expect(back.doc.layers.some((L) => L.id === sample.id)).toBe(false)
    for (const L of content(A.stored.doc, A.layout)) expect(back.info.slots[L.id]).toBe(A.layout.slots[L.id])
    for (const change of [{ text: 'kl. 18:30' }, { color: '#ff00aa' }]) {
      const doc = { ...r.doc, layers: r.doc.layers.map((L) => (L.id === sample.id ? ({ ...L, ...change } as PdLayer) : L)) }
      const b2 = remapLayout({ stored: { doc }, layout: r.info }, T, 'bilde-over', f)
      expect(b2.doc.layers.some((L) => L.id === sample.id)).toBe(true)
    }
  })

  it('sider lagret før endringen (uten huskede eksempeltekster) mister ingen tekst', () => {
    const f = fmt('sq')
    const r = remapLayout(full('bilde-over', f), T, 'dato', f)
    const base = Object.fromEntries(Object.entries(r.info.base).map(([k, { text: _t, home: _h, ...b }]) => [k, b]))
    const old = { ...r.info, base }
    const before = content(r.doc, old)
    const back = remapLayout({ stored: { doc: r.doc }, layout: old }, T, 'bilde-over', f)
    for (const L of before) expect(back.doc.layers.some((x) => x.id === L.id)).toBe(true)
  })
})

describe('F-09: funn fra uavhengig kontroll', () => {
  const CONTENT = /^(heading|sub|body|meta|quote|label):/

  it('delvis utfylte sider: rader og felt bytter aldri plass (A → B → A og A → A), også med omskrevne etiketter', () => {
    const fails: string[] = []
    let seed = 7
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    for (const f of FMTS) for (const a of LAYOUTS) for (const b of LAYOUTS) {
      const built = buildPageFull(T, a, f)
      const doc = structuredClone(built.doc)
      const mine: string[] = []
      for (const L of doc.layers) {
        const k = built.info.slots[L.id] ?? ''
        if (rnd() < 0.5) continue
        if (L.type === 'text' && CONTENT.test(k)) { L.text = `Mitt ${k}`; mine.push(L.id) }
        if (L.type === 'image' && k.startsWith('image:')) { Object.assign(L, { src: `m:${k}`, srcW: IMG.w, srcH: IMG.h }); mine.push(L.id) }
      }
      const r = remapLayout({ stored: { doc }, layout: built.info }, T, b.id, f)
      const back = remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, a.id, f)
      for (const id of mine) if (back.info.slots[id] !== built.info.slots[id]) fails.push(`${f.k} ${a.id}→${b.id}: ${built.info.slots[id]} ble ${back.info.slots[id]}`)
      // ingen tekst går tapt i noen av byttene, heller ikke layoutens egne eksempeltekster
      for (const [x, y] of [[doc, r.doc], [r.doc, back.doc]] as const) for (const L of x.layers) if (L.type === 'text' && !(x === doc ? built.info : r.info).base[L.id]?.fresh && /^(park:|heading|sub|body|meta|quote)/.test((x === doc ? built.info : r.info).slots[L.id] ?? '') && !y.layers.some((q) => q.id === L.id)) fails.push(`${f.k} ${a.id}→${b.id}: mistet ${L.text}`)
    }
    expect(fails.slice(0, 20)).toEqual([])
  })

  it('parkert tekst ligger nesten aldri oppå annen tekst (bare når layouten er helt full)', () => {
    const fails: string[] = []
    let n = 0
    for (const f of FMTS) for (const a of LAYOUTS) for (const b of LAYOUTS) {
      if (a.id === b.id) continue
      n++
      const r = remapLayout(full(a.id, f), T, b.id, f)
      const ts = r.doc.layers.filter((L) => L.type === 'text')
      for (const u of r.unplaced.filter((x) => x.reason === 'extra' && x.kind === 'text')) {
        const L = ts.find((x) => x.id === u.layerId)!
        if (ts.some((q) => q.id !== L.id && overlap(rectOf(L), rectOf(q)) > 0.25)) { fails.push(`${f.k} ${a.id}→${b.id} (${u.where})`); break }
      }
    }
    // målt: 2 av 2208 («Kontakt» med åtte tekster → «Delt»)
    expect(n).toBe(2208)
    expect(fails.length, fails.slice(0, 30).join(', ')).toBeLessThanOrEqual(2)
  })

  it('bilde bak teksten dempes (ingen ekstra lag) og får sin egen dekkevne tilbake, også etter formatbytte og temabytte', () => {
    const f = fmt('sq')
    const A = full('forside-bilde', f)
    const id = A.stored.doc.layers.find((L) => L.type === 'image')!.id
    A.stored.doc.layers = A.stored.doc.layers.map((L) => (L.id === id ? { ...L, op: 0.9 } : L))
    const r = remapLayout(A, T, 'sitat', f)
    const op = (d: PdDoc) => d.layers.find((L) => L.id === id)!.op
    expect(op(r.doc)).toBeCloseTo(0.9 * 0.35)
    const story = adaptFormat(r.doc, fmt('story'))
    const themed = applyTheme(story, rebaseFormat(r.doc, story, r.info), themeById('natt')!)
    for (const p of [{ doc: r.doc, info: r.info }, { doc: story, info: r.info }, { doc: themed.doc, info: themed.layout }]) {
      const back = remapLayout({ stored: { doc: p.doc }, layout: p.info }, T, 'forside-bilde', fmt('sq'))
      expect(op(back.doc)).toBeCloseTo(0.9)
      const again = remapLayout({ stored: { doc: p.doc }, layout: p.info }, T, 'sitat', fmt('sq'))
      expect(op(again.doc)).toBeCloseTo(0.9 * 0.35)
    }
    // en dekkevne brukeren har satt selv, beholdes
    const mine = { ...r.doc, layers: r.doc.layers.map((L) => (L.id === id ? { ...L, op: 0.8 } : L)) }
    expect(op(remapLayout({ stored: { doc: mine }, layout: r.info }, T, 'forside-bilde', f).doc)).toBeCloseTo(0.8)
  })

  it('eksempeltekster fra et layoutbytte ryddes bort når ingen er tatt i bruk; tekst fra arrangementet er alltid innhold', () => {
    const f = fmt('sq')
    const r = remapLayout(full('forside-bilde', f), T, 'redaksjonell', f)
    const samples = r.doc.layers.filter((L): L is TextLayer => L.type === 'text' && !!r.info.base[L.id]?.fresh)
    expect(samples.length).toBeGreaterThan(0)
    const next = (ids: string[], doc = r.doc) => remapLayout({ stored: { doc }, layout: r.info }, T, 'sitat', f, { content: new Set(ids) }).doc.layers.map((L) => L.id)
    for (const S of samples) expect(next([])).not.toContain(S.id)
    // lik eksempelteksten, men satt inn fra arrangementet
    expect(next([samples[0]!.id])).toContain(samples[0]!.id)
    // brukeren har skrevet i ett av feltene: de andre kan være bevisste
    const used = { ...r.doc, layers: r.doc.layers.map((L) => (L.id === samples[0]!.id ? ({ ...L, text: 'Mitt' } as PdLayer) : L)) }
    for (const S of samples.filter((x) => /^(heading|sub|body|meta|quote):/.test(r.info.slots[x.id]!))) expect(next([], used)).toContain(S.id)
  })

  it('en parkert eksempeltekst tar aldri feltet fra brukerens tekst', () => {
    const f = fmt('sq')
    const b = buildPageFull(T, layoutById('tidslinje')!, f)
    const doc = structuredClone(b.doc)
    const mine = doc.layers.filter((L): L is TextLayer => L.type === 'text' && /^(body|heading):/.test(b.info.slots[L.id] ?? ''))
    mine.forEach((L, i) => { L.text = `Min rad ${i}` })
    const r = remapLayout({ stored: { doc }, layout: b.info }, T, 'mosaikk', f)
    const r2 = remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, 'asymmetrisk', f)
    const inSlot = r2.doc.layers.filter((L) => L.type === 'text' && /^(heading|sub|body|meta|quote):/.test(r2.info.slots[L.id] ?? ''))
    expect(inSlot.length).toBeGreaterThan(0)
    expect(inSlot.every((L) => mine.some((m) => m.id === L.id))).toBe(true)
  })

  it('parkert tekst på en tom bildeplass har lesbar farge mot sidens bakgrunn (tomme plasser tegnes ikke i eksporten)', () => {
    const lum = (c: string) => [1, 3, 5].reduce((a, i, k) => a + parseInt(c.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k]!, 0)
    for (const f of FMTS) for (const b of ['mosaikk', 'galleri']) {
      const r = remapLayout(full('forside-bilde', f), T, b, f)
      for (const u of r.unplaced.filter((x) => x.kind === 'text' && x.reason === 'extra')) {
        const L = r.doc.layers.find((x) => x.id === u.layerId) as TextLayer
        expect(Math.abs(lum(L.color) - lum(r.doc.bg as string)), `${f.k} ${b}`).toBeGreaterThan(60)
      }
    }
  })

  it('koblet tekst er innhold når arrangementet har en verdi, også når den er lik eksempelteksten («Kirken»)', () => {
    const e = { ...EMPTY_EVENT, place: 'Kirken' }
    expect([...eventContent({ binds: { a: 'place', b: 'title' }, applied: { c: 'x' } }, e)].sort()).toEqual(['a', 'c'])
    const f = fmt('sq')
    const r = remapLayout(full('tekstside', f), T, 'delt', f)
    const id = Object.keys(r.newBinds).find((k) => r.newBinds[k] === 'place')
    if (!id) throw new Error('«Delt flate» har ikke stedsfelt')
    const go = (ev: typeof e) => remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, 'sitat', f, { content: eventContent({ binds: r.newBinds, applied: {} }, ev) }).doc.layers.some((L) => L.id === id)
    expect(go(e)).toBe(true)
    expect(go(EMPTY_EVENT)).toBe(false)
  })

  it('en eksempeltekst brukeren har formatert (kursiv, rotasjon, dekkevne, justering …), beholdes', () => {
    const f = fmt('sq')
    const r = remapLayout(full('forside-bilde', f), T, 'redaksjonell', f)
    const S = r.doc.layers.find((L): L is TextLayer => L.type === 'text' && !!r.info.base[L.id]?.fresh && /^(sub|body|meta):/.test(r.info.slots[L.id] ?? ''))!
    for (const c of [{ italic: true }, { rot: 5 }, { op: 0.5 }, { align: 'right' }, { upper: !S.upper }, { locked: true }, { shadow: 12 },
      { textStyle: { bold: true } }, { paint: [{ t: 'solid' }] }, { fillSrc: 'blob:x' }, { stretch: 80 }, { grunge: 0.3 }, { arc: 300 }, { bar: true }, { justify: true }, { strokeW: 4, strokeC: '#ff0000' }] as object[]) {
      const doc = { ...r.doc, layers: r.doc.layers.map((L) => (L.id === S.id ? ({ ...L, ...c } as PdLayer) : L)) }
      expect(remapLayout({ stored: { doc }, layout: r.info }, T, 'sitat', f).doc.layers.some((L) => L.id === S.id), JSON.stringify(c)).toBe(true)
    }
    // avtrykket får plass i det lagrede grunnlaget (cleanLayout kutter ved 200 tegn)
    for (const b of Object.values(r.info.base)) expect((b.fmt ?? '').length).toBeLessThan(200)
    // uendret: ryddes fortsatt
    expect(remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, 'sitat', f).doc.layers.some((L) => L.id === S.id)).toBe(false)
  })

  it('formatbytte: ingenting dobles, eksempeltekster ryddes fortsatt, og brukerens tekst beholder feltet', () => {
    for (const a of LAYOUTS) {
      const r = remapLayout(full('forside-bilde', fmt('sq')), T, a.id, fmt('sq'))
      const story = adaptFormat(r.doc, fmt('story'))
      const info = rebaseFormat(r.doc, story, r.info)
      const n = remapLayout({ stored: { doc: story }, layout: info }, T, 'sitat', fmt('story'))
      expect(n.unplaced.filter((u) => u.reason === 'kept-decor'), a.id).toEqual([])
      const samples = story.layers.filter((L) => L.type === 'text' && info.base[L.id]?.fresh)
      for (const S of samples) expect(n.doc.layers.some((L) => L.id === S.id), a.id).toBe(false)
    }
  })

  it('temabytte: parkert tekst er lesbar mot den nye bakgrunnen', () => {
    const lum = (c: string) => [1, 3, 5].reduce((q, i, k) => q + parseInt(c.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k]!, 0)
    const f = fmt('sq')
    for (const [from, to] of [['klassisk', 'natt'], ['natt', 'klassisk']] as const) {
      const r = remapLayout(full('forside-typo', f), themeById(from)!, 'sitat', f)
      const t = applyTheme(r.doc, r.info, themeById(to)!, themeById(from))
      const parked = t.doc.layers.filter((L): L is TextLayer => L.type === 'text' && isParked(t.layout.slots[L.id]))
      expect(parked.length).toBeGreaterThan(0)
      for (const L of parked) expect(Math.abs(lum(L.color) - lum(t.doc.bg as string)), `${from} → ${to}`).toBeGreaterThan(85)
    }
  })
})

describe('parkert tekst på bildefelt (Galleri og Bildemosaikk)', () => {
  const lum = (c: string) => [1, 3, 5].reduce((a, i, k) => a + parseInt(c.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k]!, 0)
  const parkedOn = (r: { doc: PdDoc; info: PageLayout }) => r.doc.layers.filter((L): L is TextLayer => L.type === 'text' && isParked(r.info.slots[L.id]) && r.doc.layers.some((I) => I.type === 'image' && overlap(rectOf(L), rectOf(I)) > 0))
  const next = (r: RemapResult, id: string, f: Format) => remapLayout({ stored: { doc: r.doc }, layout: r.info }, T, id, f)

  it('datoen får en boks bak seg med god kontrast til teksten, uansett hvor mørkt bildet er', () => {
    let n = 0
    for (const f of FMTS) for (const from of ['forside-bilde', 'forside-typo', 'sentrert']) for (const to of ['galleri', 'mosaikk']) {
      for (const L of parkedOn(remapLayout(full(from, f), T, to, f))) {
        n++
        expect(L.hl, `${f.k} ${from} → ${to}`).toBeTruthy()
        expect(Math.abs(lum(L.color) - lum(L.hl!.c))).toBeGreaterThanOrEqual(70)
      }
    }
    expect(n).toBeGreaterThan(10)
  })

  it('boksen forsvinner når teksten flyttes bort fra bildet; en boks brukeren har farget, beholdes', () => {
    const f = fmt('sq')
    const r = remapLayout(full('forside-bilde', f), T, 'mosaikk', f)
    const on = parkedOn(r)
    expect(on.length).toBeGreaterThan(0)
    const back = next(r, 'forside-bilde', f)
    const typo = next(r, 'sitat', f)
    for (const L of on) for (const d of [back.doc, typo.doc]) expect((d.layers.find((x) => x.id === L.id) as TextLayer).hl ?? null).toBeNull()
    expect(Object.values(back.info.base).some((b) => b.plate)).toBe(false)
    const mine = { ...r, doc: { ...r.doc, layers: r.doc.layers.map((L) => (L.id === on[0]!.id ? ({ ...L, hl: { c: '#ff0000', px: 4, py: 4, r: 0 } } as PdLayer) : L)) } }
    expect((next(mine, 'forside-bilde', f).doc.layers.find((L) => L.id === on[0]!.id) as TextLayer).hl?.c).toBe('#ff0000')
  })

  it('temabytte: teksten er fortsatt lesbar på boksen, og boksen følger skriftstørrelsen ved formatbytte', () => {
    const f = fmt('sq')
    const r = remapLayout(full('forside-bilde', f), T, 'mosaikk', f)
    const t = applyTheme(r.doc, r.info, themeById('natt')!, T)
    const on = parkedOn({ doc: t.doc, info: t.layout })
    expect(on.length).toBeGreaterThan(0)
    for (const L of on) expect(Math.abs(lum(L.color) - lum(L.hl!.c))).toBeGreaterThanOrEqual(70)
    const s = adaptFormat(r.doc, fmt('a3'))
    for (const L of parkedOn(r)) {
      const S = s.layers.find((x) => x.id === L.id) as TextLayer
      expect(S.hl!.px / S.size).toBeCloseTo(L.hl!.px / L.size, 5)
    }
  })

  it('eksempeltekster på bildefelt ryddes fortsatt ved neste layoutbytte', () => {
    const f = fmt('sq')
    const a = remapLayout(full('sitat', f), T, 'forside-bilde', f)
    const samples = a.doc.layers.filter((L) => a.info.base[L.id]?.fresh)
    expect(samples.length).toBeGreaterThan(0)
    const b = next(a, 'mosaikk', f)
    const c = next(b, 'sitat', f)
    for (const S of samples) expect(c.doc.layers.some((L) => L.id === S.id)).toBe(false)
  })
  it('merket for boksen overlever lagring', () => {
    const f = fmt('sq')
    const r = remapLayout(full('forside-bilde', f), T, 'mosaikk', f)
    const v = validateCampaign(JSON.parse(JSON.stringify({ ...newCampaign('Boks'), pages: [newPage(r.doc, 'Side', { layout: r.info })] })))
    if (!v.ok) throw new Error('ugyldig')
    const L = parkedOn(r)[0]!
    expect(v.value.pages[0]!.layout?.base[L.id]?.plate).toBe(L.hl!.c)
  })
})
