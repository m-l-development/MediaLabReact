import { describe, expect, it } from 'vitest'
import { bounds } from '../photo-design/engine/layout'
import { FORMATS, type PdDoc, type TextLayer } from '../photo-design/engine/model'
import lib from '../photo-design/engine/templates/photos.json'
import { choiceFor, makePage, planPages, type TplPick } from './compose'
import { themeFromTemplate } from './derive-theme'
import { buildPageFull, CONTENT_ROLES, LAYOUTS, roleOf, TPL_LAYOUT } from './layouts'
import { CAMPAIGN_SCHEMA, EMPTY_EVENT, newCampaign } from './model'

const TPLS = (lib as unknown as { id: string; name: string; doc: PdDoc }[])
const FMT = ['sq', 'p45', 'story', 'wide', 'a4'].map((k) => FORMATS.find((f) => f.k === k)!)
const pick = (i: number): TplPick => {
  const t = TPLS[i]!
  const ref = { kind: 'library' as const, id: t.id, name: t.name }
  return { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
}
const texts = (d: PdDoc) => d.layers.filter((L): L is TextLayer => L.type === 'text')

describe('identitet fra malen (themeFromTemplate)', () => {
  it('temaet kommer fra malen: overskriftsfont = største tekst, bakgrunn og tekstfarge fra malen', () => {
    for (let i = 0; i < TPLS.length; i += 7) {
      const t = TPLS[i]!
      const th = pick(i).theme
      const big = texts(t.doc).filter((L) => !L.hidden && L.text.trim()).sort((a, b) => b.size - a.size)[0]
      if (big) expect(th.fonts.heading, t.name).toBe(big.font)
      expect(th.colors.every((c) => /^#[0-9a-f]{6}$/.test(c)), t.name).toBe(true)
      expect(th.id).toBe(`tpl:library:${t.id}`)
    }
  })

  it('alle layouter × formater i malens identitet: innhold på flaten, malens fonter og farger', () => {
    for (const i of [0, 21, 45, 63, 88]) {
      const p = pick(i)
      for (const l of LAYOUTS) {
        for (const f of FMT) {
          const b = buildPageFull(p.theme, l, f)
          expect(b.doc.bg, `${p.ref.name} ${l.id}`).toBe(p.theme.colors[0])
          const ts = texts(b.doc).filter((L) => (CONTENT_ROLES as readonly string[]).includes(roleOf(b.info.slots[L.id]) ?? ''))
          expect(ts.every((L) => L.font === p.theme.fonts.heading || L.font === p.theme.fonts.body), `${p.ref.name} ${l.id}`).toBe(true)
          for (const L of b.doc.layers.filter((x) => (CONTENT_ROLES as readonly string[]).includes(roleOf(b.info.slots[x.id]) ?? ''))) {
            const bb = bounds([L])
            expect(bb.x0 >= -1 && bb.y0 >= -1 && bb.x1 <= f.w + 1 && bb.y1 <= f.h + 1, `${l.id} ${f.k} ${L.name}`).toBe(true)
          }
        }
      }
    }
  })

  it('3 sider fra én mal: samme identitet, ulike komposisjoner; malens egen komposisjon først', () => {
    const p = pick(3)
    const plan = planPages(p, ['@mal', 'dato-program', 'kontakt'], FMT[0]!, EMPTY_EVENT)
    expect(plan.groups[0]!.tpl).toEqual(p.ref)
    expect(plan.groups[0]!.theme?.id).toBe(p.theme.id)
    const [a, b, c] = plan.pages
    expect(a!.layout?.source).toBe('template')
    expect(b!.layout?.layoutId).toBe('dato-program')
    expect(c!.layout?.layoutId).toBe('kontakt')
    for (const pg of [b!, c!]) {
      expect(pg.stored.doc.bg).toBe(p.theme.colors[0])
      expect(texts(pg.stored.doc).some((L) => L.font === p.theme.fonts.heading)).toBe(true)
    }
    const sig = (d: PdDoc) => d.layers.map((L) => roleOf((plan.pages.find((x) => x.stored.doc === d)?.layout?.slots ?? {})[L.id])).join(',')
    expect(new Set(plan.pages.map((x) => sig(x.stored.doc))).size).toBe(3)
    expect(TPL_LAYOUT).toBe('@mal')
  })

  it('gruppen husker malen og identiteten; lagring og validering beholder dem (også uten malen)', () => {
    const p = pick(5)
    const plan = planPages(p, ['@mal', 'info'], FMT[0]!, EMPTY_EVENT)
    const c = { ...newCampaign('x'), groups: plan.groups, pages: plan.pages }
    const r = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(c)))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.groups[0]!.tpl).toEqual(p.ref)
    expect(r.value.groups[0]!.theme).toEqual(JSON.parse(JSON.stringify(p.theme)))
    expect(r.value.groups[0]!.tplDoc?.id).toBe(p.doc!.id)
    // ny side i gruppen med identiteten fra øyeblikksbildet
    const pg = makePage(choiceFor({ ref: p.ref, theme: r.value.groups[0]!.theme!, doc: null }, 'galleri'), FMT[0]!, { groupId: plan.groups[0]!.id, event: EMPTY_EVENT })
    expect(pg?.stored.doc.bg).toBe(p.theme.colors[0])
  })

  it('eldre grupper med innebygd tema blir en innebygd kampanjemal', () => {
    const c = { ...newCampaign('x'), groups: [{ id: 'g1', name: 'A', themeId: 'natt' }], pages: [] }
    const r = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(c)))
    expect(r.ok && r.value.groups[0]!.tpl).toEqual({ kind: 'builtin', id: 'natt', name: 'Natt og lys' })
  })
})
