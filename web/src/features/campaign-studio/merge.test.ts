import { describe, expect, it } from 'vitest'
import { newDoc } from '../photo-design/engine/model'
import { applyDraftPlan, mergeCampaign, mergeVersions, planDraft, settleDrafts, snapshot } from './merge'
import { addVersion, copyPage, MAX_AUTO, MAX_PAGES, newCampaign, newPage, validateCampaign, type Campaign, type Page } from './model'

/** F-07: sammenslåing side for side. Tabellene under er reglene i merge.ts. */
function camp(n: number): Campaign {
  const c = newCampaign('Kampanje', 1000)
  c.pages = Array.from({ length: n }, (_, i) => newPage(newDoc(1080, 1080, 'blank'), `Side ${i + 1}`, { groupId: 'g0' }))
  return c
}
const names = (c: Campaign) => c.pages.map((p) => p.name)
const ids = (c: Campaign) => c.pages.map((p) => p.id)
const rename = (p: Page, name: string): Page => ({ ...p, name })
const edit = (c: Campaign, i: number, name: string): Campaign => ({ ...c, pages: c.pages.map((p, j) => (j === i ? rename(p, name) : p)) })
const dupAfter = (c: Campaign, i: number): Campaign => {
  const pages = [...c.pages]
  pages.splice(i + 1, 0, copyPage(c.pages[i] as Page))
  return { ...c, pages }
}
const drop = (c: Campaign, i: number): Campaign => ({ ...c, pages: c.pages.filter((_, j) => j !== i) })

describe('mergeCampaign', () => {
  it('c13: slettet i fane 1 × kopiert i fane 2 gir 12 sider, ingen konflikt', () => {
    const base = camp(12)
    const theirs = drop(base, 11)
    const mine = dupAfter(base, 0)
    const r = mergeCampaign(base, mine, theirs)
    expect(r.conflicts).toEqual([])
    expect(r.doc.pages).toHaveLength(12)
    expect(names(r.doc)).toEqual(['Side 1', 'Side 1 (kopi)', ...Array.from({ length: 10 }, (_, i) => `Side ${i + 2}`)])
    expect(r.foreign).toBe(true)
    // samme svar uansett hvem som lagret først
    const r2 = mergeCampaign(base, theirs, mine)
    expect(r2.doc.pages).toHaveLength(12)
    expect(new Set(ids(r2.doc))).toEqual(new Set(ids(r.doc)))
  })

  it.each([
    ['slettet her, endret der: beholdes', (b: Campaign) => drop(b, 2), (b: Campaign) => edit(b, 2, 'Endret der')],
    ['endret her, slettet der: beholdes', (b: Campaign) => edit(b, 2, 'Endret der'), (b: Campaign) => drop(b, 2)],
  ])('%s', (_l, m, t) => {
    const base = camp(5)
    const r = mergeCampaign(base, m(base), t(base))
    expect(r.conflicts).toEqual([])
    expect(r.doc.pages).toHaveLength(5)
    expect(names(r.doc)[2]).toBe('Endret der')
    expect(r.kept).toEqual([base.pages[2]!.id])
  })

  it('slettet på én side og uendret på den andre: slettes', () => {
    const base = camp(5)
    expect(names(mergeCampaign(base, drop(base, 1), base).doc)).toEqual(['Side 1', 'Side 3', 'Side 4', 'Side 5'])
    expect(names(mergeCampaign(base, base, drop(base, 1)).doc)).toEqual(['Side 1', 'Side 3', 'Side 4', 'Side 5'])
  })

  it('samme side endret ulikt: konflikt; «Behold begge» gir deres på plassen og min rett etter', () => {
    const base = camp(4)
    const r = mergeCampaign(base, edit(base, 1, 'Min'), edit(base, 1, 'Deres'))
    expect(r.conflicts).toHaveLength(1)
    expect(r.conflicts[0]).toMatchObject({ kind: 'page', id: base.pages[1]!.id })
    expect(names(r.doc)).toEqual(['Side 1', 'Deres', 'Min (min versjon)', 'Side 3', 'Side 4'])
    expect(r.doc.pages[1]!.id).toBe(base.pages[1]!.id)
    expect(r.doc.pages[2]!.id).not.toBe(base.pages[1]!.id)
    expect(r.doc.pages[2]!.stored.doc.id).not.toBe(base.pages[1]!.stored.doc.id)
  })

  it('«Bruk deres» / «Bruk mine»: den ene vinner, den andre tas vare på som versjon', () => {
    const base = camp(3)
    const theirs = mergeCampaign(base, edit(base, 0, 'Min'), edit(base, 0, 'Deres'), 'theirs')
    expect(names(theirs.doc)).toEqual(['Deres', 'Side 2', 'Side 3'])
    expect(theirs.doc.versions.at(-1)?.name).toBe('Mine endringer (før «Bruk deres»)')
    expect(theirs.doc.versions.at(-1)?.pages[0]?.name).toBe('Min')
    const mine = mergeCampaign(base, edit(base, 0, 'Min'), edit(base, 0, 'Deres'), 'mine')
    expect(names(mine.doc)).toEqual(['Min', 'Side 2', 'Side 3'])
    expect(mine.doc.versions.at(-1)?.pages[0]?.name).toBe('Deres')
  })

  it('lik endring begge steder og bare ny skisse er ikke konflikt', () => {
    const base = camp(3)
    expect(mergeCampaign(base, edit(base, 0, 'X'), edit(base, 0, 'X')).conflicts).toEqual([])
    const thumb = { ...base, pages: base.pages.map((p, i) => (i === 0 ? { ...p, stored: { ...p.stored, thumb: 'data:image/png;base64,AAAA' } } : p)) }
    const r = mergeCampaign(base, edit(base, 0, 'Min'), thumb)
    expect(r.conflicts).toEqual([])
    expect(names(r.doc)[0]).toBe('Min')
  })

  it('rekkefølge flyttet her, innhold endret der: begge tas med', () => {
    const base = camp(4)
    const mine = { ...base, pages: [base.pages[3]!, ...base.pages.slice(0, 3)] }
    const r = mergeCampaign(base, mine, edit(base, 1, 'Endret der'))
    expect(names(r.doc)).toEqual(['Side 4', 'Side 1', 'Endret der', 'Side 3'])
  })

  it('ingen endring her: resultatet er deres; ingen endring der: resultatet er mitt', () => {
    const base = camp(3)
    const theirs = edit(drop(base, 0), 0, 'Ny')
    const a = mergeCampaign(base, base, theirs)
    expect(names(a.doc)).toEqual(names(theirs))
    expect(a.foreign).toBe(true)
    const mine = dupAfter(base, 2)
    const b = mergeCampaign(base, mine, base)
    expect(names(b.doc)).toEqual(names(mine))
    expect(b.foreign).toBe(false)
  })

  it('gruppe lagt til begge steder: begge gruppene', () => {
    const base = camp(2)
    const r = mergeCampaign(base, { ...base, groups: [...base.groups, { id: 'gm', name: 'Min', themeId: null }] }, { ...base, groups: [...base.groups, { id: 'gt', name: 'Deres', themeId: null }] })
    expect(r.doc.groups.map((g) => g.id).sort()).toEqual(['g0', 'gm', 'gt'])
    expect(r.conflicts).toEqual([])
  })

  it('gruppe slettet der mens en side ble lagt i den her: gruppen beholdes', () => {
    const base = { ...camp(2), groups: [{ id: 'g0', name: 'Sider', themeId: null }, { id: 'g1', name: 'Tom', themeId: null }] }
    const mine = { ...base, pages: [...base.pages, newPage(newDoc(1080, 1080, 'blank'), 'I g1', { groupId: 'g1' })] }
    const theirs = { ...base, groups: [base.groups[0]!] }
    const r = mergeCampaign(base, mine, theirs)
    expect(r.doc.groups.map((g) => g.id)).toEqual(['g0', 'g1'])
    expect(r.doc.pages.at(-1)?.groupId).toBe('g1')
  })

  it('arrangementsfelt endret hver sin side: begge; samme felt ulikt: konflikt (min verdi, deres som versjon)', () => {
    const base = camp(1)
    const r = mergeCampaign(base, { ...base, event: { ...base.event, title: 'Tittel' } }, { ...base, event: { ...base.event, place: 'Kirken' } })
    expect(r.doc.event).toMatchObject({ title: 'Tittel', place: 'Kirken' })
    expect(r.conflicts).toEqual([])
    const c = mergeCampaign(base, { ...base, event: { ...base.event, title: 'A' } }, { ...base, event: { ...base.event, title: 'B' } })
    expect(c.conflicts).toEqual([{ kind: 'field', key: 'event.title', label: 'event.title' }])
    expect(c.doc.event.title).toBe('A')
    expect(c.doc.versions.at(-1)?.event.title).toBe('B')
  })

  it('navn og rød tråd er enkeltverdier', () => {
    const base = camp(1)
    const r = mergeCampaign(base, { ...base, name: 'Nytt navn' }, { ...base, thread: { lead: 'g0', fonts: true, colors: 'accent', deco: true, rhythm: true } })
    expect(r.doc.name).toBe('Nytt navn')
    expect(r.doc.thread?.lead).toBe('g0')
    const c = mergeCampaign(base, { ...base, name: 'A' }, { ...base, name: 'B' }, 'theirs')
    expect(c.doc.name).toBe('B')
    expect(c.conflicts[0]).toMatchObject({ kind: 'field', key: 'name' })
  })

  it('versjoner: union på id med grensene', () => {
    let base = camp(1)
    for (let i = 0; i < 8; i++) base = addVersion(base, 'auto', null, 100 + i)
    const mine = addVersion(addVersion(base, 'auto', null, 200), 'manual', 'M', 201)
    const theirs = addVersion(addVersion(base, 'auto', null, 300), 'auto', null, 301)
    const r = mergeCampaign(base, mine, theirs)
    expect(r.doc.versions.filter((v) => v.kind === 'auto')).toHaveLength(MAX_AUTO)
    expect(r.doc.versions.some((v) => v.name === 'M')).toBe(true)
    expect(r.doc.versions.map((v) => v.at)).toEqual([...r.doc.versions.map((v) => v.at)].sort((a, b) => a - b))
    expect(mergeVersions(base.versions, base.versions)).toHaveLength(8)
  })

  it(`S-P-06: over ${MAX_PAGES} sider etter sammenslåing: ingen side kuttes, og lesing kutter heller ikke`, () => {
    const base = camp(MAX_PAGES)
    const r = mergeCampaign(base, dupAfter(base, 0), dupAfter(base, 5))
    expect(r.doc.pages).toHaveLength(MAX_PAGES + 2)
    expect(r.overflow).toBe(2)
    const back = validateCampaign(structuredClone(r.doc))
    expect(back.ok && back.value.pages).toHaveLength(MAX_PAGES + 2)
  })

  it('Q-08: det som velges bort er beskyttet og skyves aldri ut av grensen for automatiske versjoner', () => {
    const base = camp(2)
    let doc = mergeCampaign(base, edit(base, 0, 'Min'), edit(base, 0, 'Deres'), 'theirs').doc
    const dropped = doc.versions.at(-1)!
    expect(dropped.keep).toBe(true)
    for (let i = 0; i < MAX_AUTO + 5; i++) doc = addVersion(doc, 'auto', null, 10_000 + i)
    expect(doc.versions.filter((v) => !v.keep)).toHaveLength(MAX_AUTO)
    expect(doc.versions.some((v) => v.id === dropped.id)).toBe(true)
    expect(mergeVersions(doc.versions, []).some((v) => v.id === dropped.id)).toBe(true)
    // overlever lagring/lesing
    const back = validateCampaign(structuredClone(doc))
    expect(back.ok && back.value.versions.find((v) => v.id === dropped.id)?.keep).toBe(true)
  })

  it('uløst konflikt med grunnlag: tre-veis – en side den andre fanen slettet og jeg ikke endret, kommer ikke tilbake', () => {
    const base = camp(4)
    // her: kopi av side 1, side 2 endret, side 3 endret. Der: side 2 endret, side 3 og 4 slettet.
    const mine = edit(edit(dupAfter(base, 0), 2, 'Min'), 3, 'Side 3 endret her')
    const theirs = drop(drop(edit(base, 1, 'Deres'), 3), 2)
    const c = { ...theirs, versions: [{ ...snapshot(mine, 'Uløst', 5, true), base: base.pages }] }
    const back = validateCampaign(structuredClone(c))
    expect(back.ok && back.value.versions[0]?.draft && back.value.versions[0]?.base?.length).toBe(4)
    const plan = planDraft(c, mine.pages, base.pages)
    expect(plan.ambiguous).toBe(false)
    expect(plan.pages.map((p) => p.name)).toEqual(['Side 1', 'Side 1 (kopi)', 'Deres', 'Min (min versjon)', 'Side 3 endret her'])
    expect(plan.added.map((id) => plan.pages.find((p) => p.id === id)?.name)).toEqual(['Side 1 (kopi)'])
    expect(plan.copies).toHaveLength(1)
    // side 3: slettet der, endret her → brukeren ser den og velger
    expect(plan.revived.map((id) => plan.pages.find((p) => p.id === id)?.name)).toEqual(['Side 3 endret her'])
    const yes = applyDraftPlan(c, c.versions[0]!.id, plan, new Set(plan.revived))
    expect(names(yes)).toContain('Side 3 endret her')
    expect(yes.versions[0]?.draft).toBeUndefined()
    expect(yes.versions[0]?.keep).toBe(true)
    const no = applyDraftPlan(c, c.versions[0]!.id, plan, new Set())
    expect(names(no)).toEqual(['Side 1', 'Side 1 (kopi)', 'Deres', 'Min (min versjon)'])
  })

  it('uløst konflikt uten grunnlag (eldre): to-veis, sider som mangler nå vises som tvetydige', () => {
    const base = camp(4)
    const mine = dupAfter(edit(base, 1, 'Min'), 0)
    const theirs = drop(edit(base, 1, 'Deres'), 3)
    const c = { ...theirs, versions: [snapshot(mine, 'Uløst', 5, true)] }
    const plan = planDraft(c, mine.pages, null)
    expect(plan.ambiguous).toBe(true)
    expect(plan.pages.map((p) => p.name)).toEqual(['Side 1', 'Side 1 (kopi)', 'Deres', 'Min (min versjon)', 'Side 3', 'Side 4'])
    expect(plan.revived.map((id) => plan.pages.find((p) => p.id === id)?.name)).toEqual(['Side 1 (kopi)', 'Side 4'])
    expect(names(applyDraftPlan(c, c.versions[0]!.id, plan, new Set([plan.revived[0]!])))).toEqual(['Side 1', 'Side 1 (kopi)', 'Deres', 'Min (min versjon)', 'Side 3'])
    expect(planDraft({ ...mine, versions: c.versions }, mine.pages, null).pages).toHaveLength(mine.pages.length)
    expect(settleDrafts(c).versions[0]?.draft).toBeUndefined()
  })
})
