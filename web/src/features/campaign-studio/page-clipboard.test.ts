import { describe, expect, it } from 'vitest'
import type { PdDoc } from '../photo-design/engine/model'
import { freeName, insertClip, type PageClip } from './page-clipboard'
import { newCampaign, newPage, type Campaign, type Group } from './model'

const page = (name: string, groupId: string) => newPage({ id: `p-${name}`, name, w: 1080, h: 1080, bg: '#ffffff', layers: [], created: 1, updated: 1 } satisfies PdDoc, name, { groupId })
const camp = (name: string, names: string[]): Campaign => {
  const c = newCampaign(name)
  return { ...c, pages: names.map((n) => page(n, c.groups[0]!.id)) }
}
const clip = (c: Campaign, i: number[]): PageClip => ({ owner: {}, stamp: 's', campaignId: c.id, pages: i.map((x) => c.pages[x]!), groups: c.groups })
const nm = (c: Campaign) => c.pages.map((p) => p.name)

describe('kopierte kampanjesider', () => {
  it('limes inn etter den valgte siden med nye ID-er, og originalen er urørt', () => {
    const c = camp('A', ['En', 'To'])
    const r = insertClip(c, clip(c, [0]), c.pages[0]!.id)
    expect(nm(r.doc)).toEqual(['En', 'En (kopi)', 'To'])
    expect(r.doc.pages[1]!.id).toBe(r.ids[0])
    expect(new Set(r.doc.pages.map((p) => p.id)).size).toBe(3)
    expect(new Set(r.doc.pages.map((p) => p.stored.doc.id)).size).toBe(3)
    expect(nm(c)).toEqual(['En', 'To'])
  })
  it('etter «Klipp ut» beholder siden navnet, og havner sist uten valgt side', () => {
    const c = camp('A', ['En', 'To'])
    const k = clip(c, [0])
    expect(nm(insertClip({ ...c, pages: c.pages.slice(1) }, k, null).doc)).toEqual(['To', 'En'])
  })
  it('en slettet gruppe følger med tilbake', () => {
    const c = camp('A', ['En'])
    const g: Group = { id: 'g9', name: 'Sommer', themeId: null, custom: true }
    const k: PageClip = { ...clip(c, []), pages: [page('Egen', 'g9')], groups: [...c.groups, g] }
    const r = insertClip(c, k, null)
    expect(r.doc.groups.map((x) => x.name)).toContain('Sommer')
    expect(r.doc.pages.at(-1)!.groupId).toBe('g9')
  })
  it('i en annen kampanje: malen følger med, og en ulik gruppe med samme ID overskrives aldri', () => {
    const a = camp('A', [])
    const own: Group = { ...a.groups[0]!, custom: true, name: 'A-gruppe', format: 'story' }
    const b = camp('B', ['B1'])
    const k: PageClip = { owner: {}, stamp: 's', campaignId: a.id, pages: [page('A1', own.id), page('A2', own.id)], groups: [own] }
    const r = insertClip(b, k, null)
    expect(r.doc.groups).toHaveLength(2)
    expect(r.doc.groups[0]).toEqual(b.groups[0])
    expect(r.doc.pages[1]!.groupId).toBe(r.doc.groups[1]!.id)
    expect(r.doc.pages[2]!.groupId).toBe(r.doc.groups[1]!.id)
    // limt inn en gang til: den samme gruppen brukes
    expect(insertClip(r.doc, k, null).doc.groups).toHaveLength(2)
  })
  it('navn i bruk telles opp, og lange navn holder seg innenfor grensen', () => {
    expect(freeName('X', new Set(['X', 'X (kopi)']))).toBe('X (kopi 2)')
    expect(freeName('X (kopi)', new Set(['X (kopi)']))).toBe('X (kopi 2)')
    expect(freeName('a'.repeat(80), new Set(['a'.repeat(80)])).length).toBeLessThanOrEqual(80)
  })
})
