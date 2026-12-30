import { beforeAll, describe, expect, it } from 'vitest'
import { imageLayer, shapeLayer, type Format, type PdDoc, type PdLayer } from '../photo-design/engine/model'
import { loadLibrary, type LibPhoto } from '../photo-design/engine/templates'
import { choiceFor, groupFor, makePage, type TplPick } from './compose'
import { themeFromTemplate } from './derive-theme'
import { worstContrast } from './free-area'
import { identityOpts, pageIdentity, withKept } from './identity'
import { DEFAULT_THREAD, EMPTY_EVENT, CAMPAIGN_SCHEMA, newCampaign, type Group, type Page, type PageLayout } from './model'
import { applyTheme, remapLayout, templateBuilt, remapInto } from './remap'
import { decoChanged, ownBackground } from './layouts'
import { threadPage } from './thread'
import { THEMES } from './themes'

/** F-04, etter kontrollen 2026-12-30: det brukeren har endret på malens grafikk, kortet og egne lag, overlever og dekker aldri innholdet. */
let lib: LibPhoto[]
beforeAll(async () => {
  lib = await loadLibrary()
})
const pickOf = (t: LibPhoto): TplPick => {
  const ref = { kind: 'library' as const, id: t.id, name: t.name }
  return { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
}
const own = (t: LibPhoto): Format => ({ k: 'x', l: 'x', w: t.doc.w, h: t.doc.h }) as Format
function start(t: LibPhoto, layout: string): { g: Group; p: Page; pick: TplPick } {
  const pick = pickOf(t)
  const g = groupFor(pick, t.name)
  return { pick, g, p: makePage(choiceFor(pick, layout), own(t), { groupId: g.id, event: { ...EMPTY_EVENT, title: 'Sommerkonsert' } })! }
}
const edit = (p: Page, fn: (L: PdLayer, key: string | undefined) => PdLayer | null): Page => ({ ...p, stored: { ...p.stored, doc: { ...p.stored.doc, layers: p.stored.doc.layers.flatMap((L) => fn(L, p.layout?.slots[L.id]) ?? []) } } })
const setDoc = (p: Page, d: Partial<PdDoc>): Page => ({ ...p, stored: { ...p.stored, doc: { ...p.stored.doc, ...d } } })
const isFull = (L: PdLayer, d: PdDoc) => L.type === 'shape' && L.w >= d.w * 0.98 && L.h >= d.h * 0.98
interface R { doc: PdDoc; layout: PageLayout }
const at = (r: R, id: string) => r.doc.layers.findIndex((L) => L.id === id)
const fields = (r: R) => r.doc.layers.flatMap((L, i) => (r.layout.slots[L.id] && !r.layout.slots[L.id]?.startsWith('deco:') ? [i] : []))
const other = (i: number) => lib[(i + 37) % lib.length]!
/** Alle veiene en side kan bytte layout eller mal på. */
function ways(t: LibPhoto, i: number, p: Page, pick: TplPick): [string, R][] {
  const n = other(i)
  const rm = (theme: TplPick['theme'], doc: PdDoc, l: string): R => {
    const r = remapLayout(p, theme, l, own(t), { ident: identityOpts(doc, own(t)) })
    return { doc: r.doc, layout: r.info }
  }
  return [
    ['layout', rm(pick.theme, t.doc, 'program')],
    ['layout fra annen mal', rm(pickOf(n).theme, n.doc, 'program')],
    ['malbytte', applyTheme(p.stored.doc, p.layout, pickOf(n).theme, undefined, { under: n.doc })],
    ['innebygd tema', applyTheme(p.stored.doc, p.layout, THEMES[i % THEMES.length]!, undefined, { under: null })],
  ]
}

describe('F-04: brukerens endringer', () => {
  it('P1-1: et omfarget kort ligger under innholdet, i ett eksemplar, med lesbar tekst', () => {
    let n = 0
    lib.forEach((t, i) => {
      const { p, pick } = start(t, 'delt')
      const kort = p.stored.doc.layers.find((L) => p.layout?.slots[L.id] === 'deco:kort')
      if (!kort) return
      n++
      for (const fill of ['#ffee00', '#101040']) {
        const e = edit(p, (L) => (L.id === kort.id ? { ...L, fill } as PdLayer : L))
        for (const [w, r] of ways(t, i, e, pick)) {
          const cards = r.doc.layers.filter((L) => L.type === 'shape' && L.fill === fill && L.name === 'Kort')
          expect(cards, `${t.id} ${w}`).toHaveLength(1)
          const card = cards[0]!
          expect(at(r, card.id), `${t.id} ${w}`).toBeLessThan(Math.min(...fields(r)))
          expect(r.doc.layers.filter((L) => r.layout.slots[L.id] === 'deco:kort').length).toBeLessThanOrEqual(1)
          for (const L of r.doc.layers) {
            if (L.type !== 'text' || !fields(r).includes(at(r, L.id)) || !/^#[0-9a-f]{6}$/i.test(L.color)) continue
            const on = r.doc.layers.slice(0, at(r, L.id)).reverse().find((q) => q.type !== 'text' && q.type !== 'glow' && q.type !== 'fx' && !q.hidden && (q.op ?? 1) > 0.5 && Math.abs(L.x - q.x) <= q.w / 2 && Math.abs(L.y - q.y) <= q.h / 2 && (q.type === 'image' || (q.type === 'shape' && /^#/.test(q.fill))))
            if (on?.id === card.id) expect(worstContrast(L.color, [fill, fill]), `${t.id} ${w} ${r.layout.slots[L.id]}`).toBeGreaterThanOrEqual(3)
          }
        }
      }
    })
    expect(n).toBeGreaterThan(100)
  })

  it('P1-2: omfarget helsidegrafikk beholdes og ligger under kortet og innholdet', () => {
    let n = 0
    lib.forEach((t, i) => {
      const { p, pick } = start(t, 'tekstside')
      const bg = p.stored.doc.layers.find((L) => p.layout?.slots[L.id]?.startsWith('deco:mal:') && isFull(L, p.stored.doc))
      if (bg?.type !== 'shape') return
      n++
      const e = edit(p, (L) => (L.id === bg.id ? { ...bg, fill: '#ffee00' } : L))
      for (const [w, r] of ways(t, i, e, pick)) {
        expect(r.doc.layers.find((L) => L.id === bg.id), `${t.id} ${w}`).toEqual({ ...bg, fill: '#ffee00' })
        const first = r.doc.layers.findIndex((L) => r.layout.slots[L.id] === 'deco:kort' || fields(r).includes(at(r, L.id)))
        // korn og lignende som malen har øverst, blir liggende øverst i samme mal
        if (w !== 'layout' || at({ doc: p.stored.doc, layout: p.layout! }, bg.id) < 3) expect(at(r, bg.id), `${t.id} ${w}`).toBeLessThan(first)
      }
    })
    expect(n).toBeGreaterThan(20)
  })

  it('P1-3: tekst brukeren har skrevet i malens grafikk, finnes fortsatt etter hvert bytte, også to ganger', () => {
    let n = 0
    lib.forEach((t, i) => {
      const { p, pick } = start(t, 'tekstside')
      const orn = p.stored.doc.layers.find((L) => L.type === 'text' && p.layout?.slots[L.id]?.startsWith('deco:mal:'))
      if (!orn) return
      n++
      const e = edit(p, (L) => (L.id === orn.id ? { ...L, text: 'MIN 2027' } as PdLayer : L))
      const has = (d: PdDoc) => d.layers.filter((L) => L.type === 'text' && L.text === 'MIN 2027' && !L.hidden && (L.op ?? 1) > 0)
      for (const [w, r] of ways(t, i, e, pick)) {
        expect(has(r.doc), `${t.id} ${w}`).toHaveLength(1)
        if (w === 'layout') expect(has(r.doc)[0]).toEqual({ ...orn, text: 'MIN 2027' })
        const again = applyTheme(r.doc, r.layout, pickOf(other(i + 5)).theme, undefined, { under: other(i + 5).doc })
        expect(has(again.doc), `${t.id} ${w} to ganger`).toHaveLength(1)
      }
    })
    expect(n).toBeGreaterThan(20)
  })

  it('P1-4: malbytte beholder rekkefølge, plass, bildets form og tekstens utseende', () => {
    lib.forEach((t, i) => {
      const { p, g } = start(t, 'delt')
      const poly = [0, 0, 1, 0, 0.5, 1]
      const e = edit(p, (L, k) => {
        if (k === 'image:0' && L.type === 'image') return { ...L, src: 'm:a', rot: 12, cshape: 'ellipse', radii: [9, 9, 9, 9, 9, 9, 9, 9], poly }
        if ((k === 'heading:0' || k === 'body:0') && L.type === 'text') return { ...L, op: 0.6, poly, grp: 'g1', shadow: 7, shadows: [{ x: 11, y: 13, b: 4, c: '#000000' }] } as PdLayer
        return L
      })
      const hi = e.stored.doc.layers.findIndex((L) => e.layout?.slots[L.id] === 'heading:0')
      const head = e.stored.doc.layers[hi]!
      e.stored.doc.layers.splice(hi, 0, shapeLayer({ id: 'bak', x: head.x, y: head.y, w: 300, h: 100, fill: '#00aa88' }))
      e.stored.doc.layers.push(imageLayer({ id: 'utenfor', src: 'm:b', x: -20, y: 40, w: 200, h: 200 }))
      const n = other(i)
      const lead = groupFor(pickOf(n), n.name)
      const on = threadPage({ groups: [g, lead] }, e, DEFAULT_THREAD(lead.id)).page
      const off = threadPage({ groups: [g, lead] }, on, null).page
      const all: [string, R][] = [
        ['malbytte', applyTheme(e.stored.doc, e.layout, pickOf(n).theme, undefined, { under: n.doc })],
        ['innebygd tema', applyTheme(e.stored.doc, e.layout, THEMES[0]!, undefined, { under: null })],
        ['tråd på', { doc: on.stored.doc, layout: on.layout! }], ['tråd av', { doc: off.stored.doc, layout: off.layout! }],
      ]
      for (const [w, r] of all) {
        const m = `${t.id} ${w}`
        const by = (key: string) => r.doc.layers.find((L) => L.id === e.stored.doc.layers.find((q) => e.layout?.slots[q.id] === key)?.id)
        expect(at(r, 'bak'), m).toBeLessThan(at(r, head.id))
        expect(at(r, 'bak'), m).toBeGreaterThanOrEqual(0)
        expect(r.doc.layers.find((L) => L.id === 'utenfor'), m).toMatchObject({ x: -20, y: 40 })
        expect(at(r, 'utenfor'), m).toBeGreaterThan(at(r, head.id))
        const I = by('image:0')
        expect(I, m).toMatchObject({ src: 'm:a', rot: 12, cshape: 'ellipse', poly })
        expect(I?.type === 'image' && I.radii, m).toHaveLength(8)
        for (const k of ['heading:0', 'body:0']) if (e.stored.doc.layers.some((q) => e.layout?.slots[q.id] === k)) expect(by(k), `${m} ${k}`).toMatchObject({ op: 0.6, poly, grp: 'g1', shadow: 7, shadows: [{ x: 11, y: 13, b: 4, c: '#000000' }] })
      }
    })
  })

  it('P1-4: egen bakgrunn og vignett beholdes ved layoutbytte, malbytte og rød tråd; uten egen bakgrunn gjelder den nye malens', () => {
    lib.forEach((t, i) => {
      const { p, pick } = start(t, 'delt')
      const vig = { on: true, amt: 0.31, size: 0.4, color: '#123456', top: false }
      const e = setDoc(p, { bg: '#ffee00', vig })
      for (const [w, r] of ways(t, i, e, pick)) expect([r.doc.bg, r.doc.vig], `${t.id} ${w}`).toEqual(['#ffee00', vig])
      const n = other(i)
      expect(applyTheme(p.stored.doc, p.layout, pickOf(n).theme, undefined, { under: n.doc }).doc.bg).toBe(identityOpts(n.doc, own(t)).under.doc.bg)
    })
  })

  it('P2-5: andre endringer av malens grafikk står ved layoutbytte, og slettet grafikk kommer ikke tilbake', () => {
    const change: Record<string, Partial<PdLayer>> = { skjult: { hidden: true }, gjennomsiktig: { op: 0.35 }, rotert: { rot: 33 }, bredde: { w: 77 }, blanding: { blend: 'multiply' }, strek: { strokeW: 9, strokeC: '#00ff00' } }
    let n = 0
    for (const t of lib) {
      const { p, pick } = start(t, 'tekstside')
      const deco = p.stored.doc.layers.find((L) => p.layout?.slots[L.id]?.startsWith('deco:mal:') && L.type === 'shape')
      if (!deco) continue
      n++
      const go = (q: Page, l: string): Page => {
        const r = remapLayout(q, pick.theme, l, own(t), { ident: identityOpts(t.doc, own(t)) })
        return { ...q, stored: { ...q.stored, doc: r.doc }, layout: r.info }
      }
      for (const [k, c] of Object.entries(change)) {
        const want = { ...deco, ...c }
        const r = go(go(edit(p, (L) => (L.id === deco.id ? want as PdLayer : L)), 'program'), 'delt')
        expect(r.stored.doc.layers.find((L) => L.id === deco.id), `${t.id} ${k}`).toEqual(want)
      }
      const key = p.layout!.slots[deco.id]!
      const gone = go(go(edit(p, (L) => (L.id === deco.id ? null : L)), 'program'), 'delt')
      expect(gone.stored.doc.layers.some((L) => gone.layout?.slots[L.id] === key), `${t.id} slettet`).toBe(false)
    }
    expect(n).toBeGreaterThan(100)
  })

  it('P2-6: en side med en annen mal enn gruppen beholder malens overskriftsstil ved rød tråd og layoutbytte', () => {
    const style = (p: Pick<Page, 'stored' | 'layout'>) => {
      const H = p.stored.doc.layers.find((L) => p.layout?.slots[L.id] === 'heading:0')
      return H?.type === 'text' ? [H.font, H.weight, H.upper, H.strokeW > 0, !!H.shadows?.length, H.italic ?? false, H.stretch ?? 100] : null
    }
    lib.forEach((t, i) => {
      const { p, pick } = start(t, 'tekstside')
      const g = groupFor(pickOf(other(i)), 'annen')
      const lead = groupFor(pickOf(other(i + 3)), 'tråd')
      const alone: Page = { ...p, groupId: g.id, layout: { ...p.layout!, theme: pick.theme } }
      const c = { groups: [g, lead] }
      const off = threadPage(c, threadPage(c, alone, DEFAULT_THREAD(lead.id)).page, null).page
      expect(style(off), t.id).toEqual(style(p))
      const r = remapLayout(alone, pick.theme, 'program', own(t), { ident: pageIdentity(c, alone, undefined, true) })
      const full = remapLayout(p, pick.theme, 'program', own(t), { ident: identityOpts(t.doc, own(t)) })
      expect(style({ stored: { ...p.stored, doc: r.doc }, layout: r.info }), t.id).toEqual(style({ stored: { ...p.stored, doc: full.doc }, layout: full.info }))
    })
  })

  it('en lagret og åpnet side regnes ikke som endret, og beholder rollestilene', () => {
    for (const t of lib) {
      const { p, g } = start(t, 'delt')
      const v = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify({ ...newCampaign('x'), groups: [g], pages: [p] })))
      if (!v.ok) throw new Error(v.errors.join())
      const q = v.value.pages[0]!
      expect(q.layout, t.id).toEqual(JSON.parse(JSON.stringify(p.layout)))
      expect(ownBackground(q.stored.doc, q.layout!)).toBeNull()
      for (const L of q.stored.doc.layers) if (q.layout?.slots[L.id]?.startsWith('deco:')) expect(decoChanged(L, q.layout.base[L.id]), `${t.id} ${L.name}`).toBe(false)
    }
  })

  /** Tilfeldig, men fast rekkefølge av bytter: layout, malbytte, innebygd tema og rød tråd. */
  const step = (kind: string, q: Page, i: number, k: number, pick: TplPick, t: LibPhoto, g: Group): Page => {
    const to = (r: { doc: PdDoc; layout: PageLayout }): Page => ({ ...q, stored: { ...q.stored, doc: r.doc }, layout: r.layout })
    const n = other(i + k * 11)
    if (kind === 'mal') return to(applyTheme(q.stored.doc, q.layout, pickOf(n).theme, undefined, { under: n.doc }))
    if (kind === 'tilbake') return to(applyTheme(q.stored.doc, q.layout, pick.theme, undefined, { under: t.doc }))
    if (kind === 'innebygd') return to(applyTheme(q.stored.doc, q.layout, THEMES[(i + k) % THEMES.length]!, undefined, { under: null }))
    const lead = groupFor(pickOf(n), n.name)
    if (kind === 'tråd') return threadPage({ groups: [g, lead] }, threadPage({ groups: [g, lead] }, q, DEFAULT_THREAD(lead.id)).page, null).page
    const own1 = q.layout?.under === 'own'
    const r = remapLayout(q, own1 ? pick.theme : THEMES[0]!, k % 2 ? 'program' : 'sitat', own(t), { ident: own1 ? pageIdentity({ groups: [g] }, q, undefined, true) : null })
    return to({ doc: r.doc, layout: r.info })
  }
  const chains = [['mal', 'layout', 'mal', 'layout'], ['innebygd', 'layout', 'innebygd', 'mal'], ['tråd', 'layout', 'tilbake', 'layout'], ['layout', 'innebygd', 'innebygd', 'tilbake']]

  it('egen bakgrunn, egen etikett og egne lag overlever flere bytter etter hverandre', () => {
    let labels = 0
    lib.forEach((t, i) => {
      const { p, g, pick } = start(t, 'forside-typo')
      const lab = p.stored.doc.layers.find((L) => p.layout?.slots[L.id] === 'label:0')
      if (lab) labels++
      const e = setDoc(edit(p, (L) => (L.id === lab?.id ? { ...L, text: 'MIN ETIKETT' } as PdLayer : L)), { bg: '#fedc01', bg2: null })
      e.stored.doc.layers.push(shapeLayer({ id: 'egen', x: 100, y: 100, w: 50, h: 50, fill: '#00aa88' }))
      for (const chain of chains) {
        let q = e
        chain.forEach((kind, k) => {
          q = step(kind, q, i, k, pick, t, g)
          const m = `${t.id} ${chain.slice(0, k + 1).join(' → ')}`
          expect(q.stored.doc.bg, m).toBe('#fedc01')
          expect(ownBackground(q.stored.doc, q.layout!), m).not.toBeNull()
          if (lab) expect(q.stored.doc.layers.filter((L) => L.type === 'text' && L.text === 'MIN ETIKETT'), m).toHaveLength(1)
          expect(q.stored.doc.layers.filter((L) => L.id === 'egen'), m).toHaveLength(1)
          expect(new Set(q.stored.doc.layers.map((L) => L.id)).size, m).toBe(q.stored.doc.layers.length)
        })
      }
      // satt etter et malbytte
      const late = setDoc(step('mal', p, i, 0, pick, t, g), { bg: '#fedc01', bg2: null })
      expect(step('layout', late, i, 1, pick, t, g).stored.doc.bg, `${t.id} satt etterpå`).toBe('#fedc01')
    })
    expect(labels).toBe(lib.length)
  })

  it('uten egen bakgrunn følger siden malen gjennom flere bytter', () => {
    lib.forEach((t, i) => {
      const { p, g, pick } = start(t, 'delt')
      let q = p
      for (const [k, kind] of ['mal', 'layout', 'tråd', 'innebygd', 'innebygd', 'tilbake'].entries()) {
        q = step(kind, q, i, k, pick, t, g)
        expect(q.layout?.base['@doc'] ? ownBackground(q.stored.doc, q.layout) : null, `${t.id} ${kind}`).toBeNull()
      }
      expect(q.stored.doc.bg, t.id).toBe(p.stored.doc.bg)
    })
  })

  it('tekstfargene i en ny mal måles mot sidens egen bakgrunn', () => {
    const t = lib[0]!
    const { p } = start(t, 'delt')
    const u = identityOpts(other(0).doc, own(t)).under
    const e = setDoc(p, { bg: '#fff200' })
    expect(withKept(u, [], e.stored.doc, e.layout!).doc.bg).toBe('#fff200')
    expect(withKept(u, [], p.stored.doc, p.layout!)).toBe(u)
  })

  it('malens egen komposisjon: et eget lag under overskriften ligger over malens bakgrunn', () => {
    let n = 0
    lib.forEach((t, i) => {
      for (const layout of ['tekstside', 'delt']) {
        const { p } = start(t, layout)
        const e = edit(p, (L) => L)
        const hi = e.stored.doc.layers.findIndex((L) => e.layout?.slots[L.id] === 'heading:0')
        e.stored.doc.layers.splice(hi, 0, shapeLayer({ id: 'bak', x: t.doc.w / 2, y: t.doc.h / 2, w: 300, h: 100, fill: '#00aa88' }))
        for (const src of [t, other(i)]) {
          const r = remapInto(e.stored.doc, e.layout, templateBuilt(src.doc, own(t), 'x'))
          const me = r.doc.layers.findIndex((L) => L.id === 'bak')
          const full = r.doc.layers.flatMap((L, k) => (r.info.slots[L.id]?.startsWith('tdeco:') && isFull(L, r.doc) && L.type === 'shape' && (L.op ?? 1) >= 0.95 && /^#/.test(L.fill) && L.kind === 'rect' && !L.pat && L.blend === 'source-over' ? [k] : []))
          const firstText = r.doc.layers.findIndex((L) => L.type === 'text' && !!r.info.slots[L.id] && !r.info.slots[L.id]?.startsWith('tdeco:'))
          for (const k of full) if (k < firstText) { n++; expect(me, `${t.id} ${layout}`).toBeGreaterThan(k) }
        }
      }
    })
    expect(n).toBeGreaterThan(20)
  })
})
