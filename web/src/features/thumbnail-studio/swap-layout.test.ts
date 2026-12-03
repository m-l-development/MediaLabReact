import { describe, expect, it } from 'vitest'
import { ThumbController, type Deps } from './controller'
import { cleanDoc } from './engine/backup'
import { base, layout, LAYOUT_KEYS } from './engine/layouts'
import { emptyDoc, H, L, W, type Doc, type ImageLayer, type Layer } from './engine/model'
import { sigOf, swapLayout } from './engine/swap-layout'

/**
 * S-T-01: «Bytt oppsett» skal ikke miste noe brukeren har laget. Egne lag (bilde, logo med trim, tekst, strek, form,
 * lys, QR) beholdes; bilder i felt følger med med beskjæring og utsnitt; personbildet går gjennom oppsett uten personfelt
 * og kommer tilbake; slots følger oppsettet; ett angresteg.
 */
const known = (() => {
  const m = new Map<string, { fit: ImageLayer['fit']; px: number; py: number; zoom: number } | null>()
  const add = (d: Doc) => { for (const l of d.layers) if (!m.get(sigOf(l))) m.set(sigOf(l), l.type === 'image' ? { fit: l.fit, px: l.px, py: l.py, zoom: l.zoom } : null) }
  for (const k of LAYOUT_KEYS) add(layout(k))
  for (const k of ['sunday', 'kbs', 'youth', 'blank']) add(base(k))
  return m
})()
const IMG = { w: 1200, h: 1600 }
const dims = () => IMG

/** Brukerens egne lag (ett av hvert slag). */
function userLayers(): Layer[] {
  return [
    L('image', { id: 'u-bilde', src: 'm:eget', x: 100, y: 700, w: 300, h: 200, fit: 'cover', cL: 0.1, cT: 0.05, cR: 0.1, cB: 0.2, zoom: 1.3, px: 0.3, py: 0.2 }),
    L('image', { id: 'u-logo', src: 'm:logo', x: 1600, y: 40, w: 265, h: 134, fit: 'contain', cL: 0.245, cT: 0.243, cR: 0.245, cB: 0.243 }),
    L('text', { id: 'u-tekst', text: 'Egen tekst som må overleve', x: 660, y: 460, w: 600, h: 160 }),
    L('shape', { id: 'u-strek', kind: 'line', x: 660, y: 536, w: 600, h: 8 }),
    L('shape', { id: 'u-form', kind: 'ellipse', x: 40, y: 40, w: 200, h: 200, fill: '#ff0000' }),
    L('glow', { id: 'u-lys', x: 1500, y: 600, w: 400, h: 400 }),
    L('shape', { id: 'u-qr', kind: 'qr', x: 1700, y: 860, w: 180, h: 180 }),
  ] as Layer[]
}
/** Grunnoppsettet (Søndagsmøte) med person (beskåret), navn og brukerens lag. */
function start(): Doc {
  const d = base('sunday')
  const p = d.layers.find((l) => l.role === 'person') as ImageLayer
  Object.assign(p, { src: 'm:person', cB: 0.3, bri: 12 })
  const n = d.layers.find((l) => l.role === 'name')
  if (n?.type === 'text') n.text = 'Testperson A'
  d.layers.push(...userLayers())
  return d
}
const apply = (cur: Doc, nd: Doc) => {
  const r = swapLayout(cur, nd, { dims, known })
  const doc = { ...cur, ...r.doc } as Doc
  if (!r.doc.slots) delete doc.slots
  if (!r.doc.lay) delete doc.lay
  return { doc, report: r.report }
}
const byId = (d: Doc, id: string) => d.layers.find((l) => l.id === id)
const inside = (l: Layer) => l.x >= -0.5 && l.y >= -0.5 && l.x + l.w <= W + 0.5 && l.y + l.h <= H + 0.5

describe('S-T-01: Bytt oppsett beholder brukerens lag', () => {
  it.each(LAYOUT_KEYS)('grunnoppsett → %s: alle 7 egne lag finnes, uendret og innenfor lerretet', (k) => {
    const cur = start()
    const { doc, report } = apply(cur, layout(k))
    for (const u of userLayers()) {
      const got = byId(doc, u.id)
      expect(got, `${k}: ${u.id}`).toBeTruthy()
      expect({ ...got, park: undefined }).toMatchObject({ ...u, park: undefined, x: got!.x, y: got!.y })
      expect(inside(got!), `${k}: ${u.id} innenfor`).toBe(true)
    }
    expect(report.kept).toBe(7)
    // oppsettets egne lag er byttet (ikke doble)
    expect(doc.layers.filter((l) => l.role === 'name').length).toBeLessThanOrEqual(1)
    // navnet og personen er enten i rollen eller lagt til side, aldri borte
    const txt = JSON.stringify(doc.layers)
    expect(txt).toContain('Testperson A')
    expect(txt).toContain('m:person')
  })

  it('kjeden grunnoppsett → Bibelvers (uten personfelt) → Person og tittel: personbildet kommer tilbake med beskjæring', () => {
    const a = apply(start(), layout('sundayverse'))
    const tileL = a.doc.layers.find((l) => l.park === 'person') as ImageLayer
    expect(tileL).toMatchObject({ src: 'm:person', cB: 0.3, bri: 12, role: null })
    expect(tileL.x + tileL.w).toBeLessThanOrEqual(W)
    expect(a.report.parkedRoles).toContain('person')
    const b = apply(a.doc, layout('speaker'))
    const p = b.doc.layers.find((l) => l.role === 'person') as ImageLayer
    expect(p).toMatchObject({ src: 'm:person', cB: 0.3, bri: 12 })
    expect(b.doc.layers.some((l) => l.park === 'person')).toBe(false)
    expect(b.report.restored).toContain('person')
    // og egne lag har overlevd begge byttene
    for (const u of userLayers()) expect(byId(b.doc, u.id), u.id).toBeTruthy()
  })

  it('bilder i bildefelt: til ledige felt med beskjæring, justeringer og samme motivpunkt; overskudd lagt til side og tilbake', () => {
    const cur = layout('promoframe')
    const f = cur.layers.find((l) => l.type === 'image' && !l.role) as ImageLayer
    Object.assign(f, { src: 'm:felt', cT: 0.1, cB: 0.1, sat: -30, zoom: 1.5, px: 0.2, py: 0.1, filters: [{ id: 'F01', amt: 40 }] })
    // til et oppsett uten frie bildefelt: bildet blir liggende (park), ikke borte
    const a = apply(cur, layout('sundayverse'))
    const parked = a.doc.layers.find((l) => l.park === 'image') as ImageLayer
    expect(parked).toMatchObject({ src: 'm:felt', cT: 0.1, sat: -30, zoom: 1.5 })
    expect(a.report.parkedImages).toBe(1)
    // tilbake til et oppsett med felt: inn i feltet, samme utsnitt (samme felt-form → samme px/py)
    const b = apply(a.doc, layout('promoframe'))
    const g = b.doc.layers.find((l) => l.type === 'image' && !l.role && l.src === 'm:felt') as ImageLayer
    expect(g).toMatchObject({ cT: 0.1, cB: 0.1, sat: -30, zoom: 1.5, filters: [{ id: 'F01', amt: 40 }] })
    expect(g.px).toBeCloseTo(0.2, 5)
    expect(g.py).toBeCloseTo(0.1, 5)
    expect(g.park ?? null).toBeNull()
  })

  it('egen logo legges ikke inn i et fotofelt, og en kopi av et oppsettlag (ny ID) regnes som brukerens', () => {
    const cur = start()
    const glow = cur.layers.find((l) => l.type === 'glow') as Layer
    cur.layers.push({ ...glow, id: 'kopi', x: glow.x + 50 })
    const { doc } = apply(cur, layout('promoframe'))
    expect(byId(doc, 'u-logo')).toMatchObject({ x: 1600, y: 40, src: 'm:logo' })
    expect(byId(doc, 'kopi')).toBeTruthy()
  })

  it('merket dokument: et oppsettlag brukeren har endret (tekst skrevet om) beholdes, urørte byttes', () => {
    const a = apply(start(), layout('speaker'))
    const kat = a.doc.layers.find((l) => l.type === 'text' && l.text === 'Kategori')!
    ;(kat as { text: string }).text = 'MIN KATEGORI'
    const b = apply(a.doc, layout('sundayverse'))
    expect(JSON.stringify(b.doc.layers)).toContain('MIN KATEGORI')
    // et urørt oppsettlag (lyset i speaker) er borte etter bytte til et oppsett uten det
    const glowSpeaker = a.doc.layers.find((l) => l.type === 'glow' && !l.id.startsWith('u-'))!
    expect(byId(b.doc, glowSpeaker.id)).toBeUndefined()
  })

  it('slots følger det nye oppsettet; lenker til borte lag nullstilles; ID-kollisjon med grunnoppsettet gir ny ID', () => {
    const cur = start()
    cur.slots = 12
    ;(cur.layers.find((l) => l.id === 'u-tekst') as Layer).link = 'b0'
    const { doc } = apply(cur, base('sunday'))
    expect(doc.slots).toBeUndefined()
    const t = byId(doc, 'u-tekst')!
    expect(t.link === null || doc.layers.some((l) => l.id === t.link)).toBe(true)
    expect(new Set(doc.layers.map((l) => l.id)).size).toBe(doc.layers.length)
  })

  it('lag utenfor lerretet trekkes inn', () => {
    const cur = start()
    cur.layers.push(L('text', { id: 'ute', text: 'ute', x: 1900, y: 1070, w: 200, h: 60 }))
    const t = byId(apply(cur, layout('speaker')).doc, 'ute')!
    expect(inside(t)).toBe(true)
  })

  it('sikkerhetskopi bevarer park, focus og layoutSigs', () => {
    const a = apply(start(), layout('sundayverse')).doc
    const d = cleanDoc(JSON.parse(JSON.stringify(a)), (x) => x) as Doc
    expect(d.layers.some((l) => l.park === 'person')).toBe(true)
    expect(d.layoutSigs).toEqual(a.layoutSigs)
  })
})

describe('S-T-01: i controlleren (ett angresteg, melding)', () => {
  function kit() {
    const deps = {
      storage: { get: () => null, set: () => undefined },
      images: { load: async () => undefined, loadAll: async () => undefined, get: () => ({ img: { naturalWidth: IMG.w, naturalHeight: IMG.h } }), onLoad: () => () => undefined },
      renderer: { snapshot: async () => 'data:image/jpeg;base64,x' },
      repo: { saveTpls: async (l: unknown) => l, saveCats: async () => undefined },
      confirm: () => true, prompt: () => null, t: (p: string, v?: Record<string, unknown>) => (v ? p.replace(/\{(\w+)\}/g, (_, k) => String(v[k])) : p), onLocation: () => undefined,
      shared: null,
    } as unknown as Deps
    const c = new ThumbController(deps)
    ;(c as unknown as { set: (p: object) => void }).set({ ready: true, cats: [{ id: 'sunday', name: 'Søndag', desc: '', base: 'sunday' }] as never, tpls: [] })
    return c
  }
  it('bytt, angre og gjør om; meldingen forteller hva som er beholdt og lagt til side', () => {
    const c = kit()
    c.enterEdit(start(), null, 'Test')
    const before = JSON.stringify(c.s.doc)
    c.applyLayout(layout('sundayverse'))
    const msg = JSON.stringify(c.s.msg)
    expect(msg).toContain('7 egne lag er beholdt')
    expect(msg).toContain('personbildet er lagt til side')
    const after = JSON.stringify(c.s.doc)
    c.undo()
    expect(JSON.stringify(c.s.doc)).toBe(before)
    c.redo()
    expect(JSON.stringify(c.s.doc)).toBe(after)
  })
})

void emptyDoc
