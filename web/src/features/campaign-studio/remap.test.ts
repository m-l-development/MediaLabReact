import { describe, expect, it } from 'vitest'
import { bounds } from '../photo-design/engine/layout'
import { applyScheme } from '../photo-design/engine/palette'
import { FORMATS, imageLayer, shapeLayer, textLayer, type ImageLayer, type PdDoc, type PdLayer, type TextLayer } from '../photo-design/engine/model'
import { buildPageFull, layoutById, LAYOUTS } from './layouts'
import type { PageLayout } from './model'
import { applyTheme, deriveLayout, overridesOf, remapLayout } from './remap'
import { schemeOf, themeById } from './themes'

const SQ = FORMATS.find((f) => f.k === 'sq')!
const STORY = FORMATS.find((f) => f.k === 'story')!
const T = themeById('klassisk')!
const N = themeById('natt')!

const texts = (d: PdDoc) => d.layers.filter((L): L is TextLayer => L.type === 'text')
const byId = (d: PdDoc, id: string) => d.layers.find((L) => L.id === id) as PdLayer
const SRC = 'm:00000000-0000-4000-8000-000000000001'

/** En side fra tema + layout med eget innhold: tekster, et bilde og et eget lag. */
function page(layoutId: string) {
  const b = buildPageFull(T, layoutById(layoutId)!, SQ)
  const doc = structuredClone(b.doc)
  const ts = texts(doc)
  ts.forEach((L, i) => {
    L.text = `Innhold ${i + 1}`
  })
  const img = doc.layers.find((L): L is ImageLayer => L.type === 'image')
  if (img) img.src = SRC
  const mine = textLayer({ id: 'mine', text: 'Eget lag', x: 300, y: 300, size: 40 })
  doc.layers.push(mine)
  return { stored: { doc }, layout: b.info as PageLayout }
}

describe('Campaign Studio: layoutbytte bevarer innholdet', () => {
  it('ingen tekst eller bilder forsvinner mellom alle layouter, og det som ikke får plass, meldes', () => {
    for (const from of LAYOUTS) {
      const p = page(from.id)
      const before = texts(p.stored.doc).map((L) => L.text).filter((x) => x.startsWith('Innhold') || x === 'Eget lag')
      for (const to of LAYOUTS) {
        const r = remapLayout(p, T, to.id, SQ)
        const after = texts(r.doc).map((L) => L.text)
        for (const x of before) expect(after, `${from.id} → ${to.id}: ${x}`).toContain(x)
        if (p.stored.doc.layers.some((L) => L.type === 'image' && L.src)) expect(r.doc.layers.some((L) => L.type === 'image' && L.src === SRC), `${from.id} → ${to.id}`).toBe(true)
        // eget lag er urørt (samme ID og tekst)
        expect((byId(r.doc, 'mine') as TextLayer).text).toBe('Eget lag')
        // ekstra tekster meldes
        const placedTexts = Object.entries(r.info.slots).filter(([, k]) => /^(heading|sub|body|meta|quote|label):/.test(k)).length
        const extra = r.unplaced.filter((u) => u.reason === 'extra' && u.kind === 'text').length
        expect(placedTexts + extra + 1, `${from.id} → ${to.id}`).toBeGreaterThanOrEqual(before.length)
        // alt innhold ligger på flaten
        for (const L of r.doc.layers.filter((x) => x.type === 'text' || x.type === 'image')) {
          const b = bounds([L])
          expect(b.x0).toBeGreaterThanOrEqual(-2)
          expect(b.x1).toBeLessThanOrEqual(SQ.w + 2)
        }
      }
    }
  })

  it('lag-ID-ene beholdes (koblinger og masker følger med), overskrift går til overskrift', () => {
    const p = page('forside-typo')
    const head = p.stored.doc.layers.find((L) => p.layout.slots[L.id] === 'heading:0')!
    const r = remapLayout(p, T, 'tekstside', SQ)
    expect(r.info.slots[head.id]).toBe('heading:0')
    expect((byId(r.doc, head.id) as TextLayer).text).toBe((head as TextLayer).text)
    expect(r.doc.id).toBe(p.stored.doc.id)
  })

  it('ekstra bilder beholdes og meldes; bildet beholder kilden og zoomen (F-03)', () => {
    const p = page('galleri')
    p.stored.doc.layers.forEach((L, i) => {
      if (L.type === 'image') {
        L.src = `m:00000000-0000-4000-8000-00000000000${i}`
        L.cz = 2
      }
    })
    const srcs = p.stored.doc.layers.filter((L): L is ImageLayer => L.type === 'image').map((L) => L.src)
    const r = remapLayout(p, T, 'bilde-over', SQ)
    const out = r.doc.layers.filter((L): L is ImageLayer => L.type === 'image')
    for (const s of srcs) expect(out.some((L) => L.src === s)).toBe(true)
    expect(r.unplaced.filter((u) => u.kind === 'image' && u.reason === 'extra')).toHaveLength(2)
    // før F-03 ble utsnittet nullstilt (cz 1); nå beholdes zoomen
    expect(out.find((L) => r.info.slots[L.id] === 'image:0')?.cz).toBe(2)
  })

  it('egne endringer (font, farge, størrelse) beholdes ved layoutbytte', () => {
    const p = page('forside-typo')
    const head = p.stored.doc.layers.find((L): L is TextLayer => p.layout.slots[L.id] === 'heading:0')!
    head.font = 'Anton'
    head.color = '#ff0000'
    const r = remapLayout(p, T, 'tekstside', SQ)
    const h = byId(r.doc, head.id) as TextLayer
    expect(h.font).toBe('Anton')
    expect(h.color).toBe('#ff0000')
    // fortsatt merket som egen endring etter byttet
    expect(overridesOf(r.doc, r.info).map((k) => k.what).sort()).toEqual(['farge', 'font'])
  })

  it('nytt format: innholdet følger med og ligger på flaten', () => {
    const p = page('bilde-over')
    const r = remapLayout(p, T, 'forside-bilde', STORY)
    expect(r.doc.w).toBe(STORY.w)
    expect(r.doc.layers.some((L) => L.type === 'image' && L.src === SRC)).toBe(true)
    const mine = bounds([byId(r.doc, 'mine')])
    expect(mine.y1).toBeLessThanOrEqual(STORY.h)
  })

  it('eldre side uten layoutinformasjon: plassene utledes (største tekst = overskrift)', () => {
    const d: PdDoc = { id: 'p', name: 'x', w: 1080, h: 1080, bg: '#ffffff', created: 1, updated: 1, layers: [
      shapeLayer({ id: 'bg', x: 540, y: 540, w: 1080, h: 1080, fill: '#223344' }),
      textLayer({ id: 'a', text: 'Liten', size: 30, y: 800 }),
      textLayer({ id: 'b', text: 'Stor tittel', size: 120, y: 300 }),
      imageLayer({ id: 'i', src: SRC }),
    ] }
    const info = deriveLayout(d)
    expect(info.slots.b).toBe('heading:0')
    expect(info.slots.i).toBe('image:0')
    const r = remapLayout({ stored: { doc: d } }, T, 'bilde-over', SQ)
    expect(r.info.slots.b).toBe('heading:0')
    expect(texts(r.doc).map((L) => L.text)).toEqual(expect.arrayContaining(['Liten', 'Stor tittel']))
    // malens pynt erstattes – og det meldes
    expect(r.replaced.map((x) => x.layerId)).toContain('bg')
  })
})

describe('Campaign Studio: tema', () => {
  it('nytt tema gir nye farger og fonter på layoutens lag, men egne endringer og egne lag er urørt', () => {
    const p = page('forside-typo')
    const head = p.stored.doc.layers.find((L): L is TextLayer => p.layout.slots[L.id] === 'heading:0')!
    const sub = p.stored.doc.layers.find((L): L is TextLayer => p.layout.slots[L.id] === 'sub:0')!
    sub.color = '#ff0000'
    const mineBefore = structuredClone(byId(p.stored.doc, 'mine'))
    const r = applyTheme(p.stored.doc, p.layout, N)
    expect(r.doc.bg).toBe(N.colors[0])
    expect((byId(r.doc, head.id) as TextLayer).font).toBe(N.fonts.heading)
    expect((byId(r.doc, sub.id) as TextLayer).color).toBe('#ff0000')
    expect(r.kept.some((k) => k.layerId === sub.id && k.what === 'farge')).toBe(true)
    expect(byId(r.doc, 'mine')).toEqual(mineBefore)
    expect(r.layout.themeId).toBe('natt')
    expect(r.doc.bg2).toBeTruthy() // natt har gradient
    // Photos fargevalg virker videre: et nytt fargevalg følger tc og respekterer brukerens farge
    const again = applyScheme(r.doc, schemeOf(T))
    expect(again.bg).toBe(T.colors[0])
    expect((byId(again, sub.id) as TextLayer).color).toBe('#ff0000')
    // tilbake til det første temaet: samme fonter som før
    const back = applyTheme(r.doc, r.layout, T)
    expect((byId(back.doc, head.id) as TextLayer).font).toBe(T.fonts.heading)
    expect(back.doc.bg2 ?? null).toBe(null)
  })

  it('temaets pynt byttes (ramme → ingen), endret pynt beholdes', () => {
    const p = page('forside-typo')
    const frame = p.stored.doc.layers.find((L) => p.layout.slots[L.id] === 'deco:frame')!
    expect(frame).toBeTruthy()
    const r = applyTheme(p.stored.doc, p.layout, themeById('minimal')!)
    expect(r.doc.layers.some((L) => L.id === frame.id)).toBe(false)
    frame.x += 40
    const r2 = applyTheme(p.stored.doc, p.layout, themeById('minimal')!)
    expect(r2.doc.layers.some((L) => L.id === frame.id)).toBe(true)
    expect(r2.kept.some((k) => k.what === 'dekor')).toBe(true)
  })
})
