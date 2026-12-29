import { describe, expect, it } from 'vitest'
import type { ProjectService } from '../../services/projects/project-service'
import { FORMATS, type TextLayer } from '../photo-design/engine/model'
import { defaultsFor, planPages, type TplPick } from './compose'
import { builtinRef } from './derive-theme'
import { themeById } from './themes'
import { CampaignController } from './controller'
import { History } from './history'
import { CAMPAIGN_SCHEMA, EMPTY_EVENT, newPage, type Campaign } from './model'

const SQ = FORMATS.find((f) => f.k === 'sq')!

/** Prosjektlager i minnet (bare det kontrolleren bruker). */
function memProjects(): ProjectService {
  const rows = new Map<string, { id: string; name: string; doc: unknown; updatedAt: number }>()
  let n = 0
  const svc = {
    list: async () => [...rows.values()].map((r) => ({ id: r.id, name: r.name, updatedAt: r.updatedAt })),
    open: async (_s: unknown, id: string) => structuredClone(rows.get(id)),
    create: async (_s: unknown, name: string, doc: unknown) => {
      const r = { id: `p${++n}`, name, doc: structuredClone(doc), updatedAt: Date.now() }
      rows.set(r.id, r)
      return structuredClone(r)
    },
    save: async (_s: unknown, env: { id: string; name: string; doc: unknown }) => {
      const r = { ...env, doc: structuredClone(env.doc), updatedAt: Date.now() }
      rows.set(env.id, r)
      return structuredClone(r)
    },
    saveIfRev: async (_s: unknown, env: { id: string; name: string; doc: unknown; rev?: number }) => { const r = { ...env, rev: (env.rev ?? 0) + 1, doc: structuredClone(env.doc), updatedAt: Date.now() }; rows.set(env.id, r); return structuredClone(r) },
    remove: async (id: string) => {
      rows.delete(id)
    },
  }
  return svc as unknown as ProjectService
}

/** Innebygd kampanjemal som valg. */
const B = (id: string): TplPick => ({ ref: builtinRef(themeById(id)!), theme: themeById(id)!, doc: null })

async function withCampaign() {
  const c = new CampaignController(memProjects())
  const a = planPages(B('klassisk'), defaultsFor(null, 3), SQ, EMPTY_EVENT)
  const b = planPages(B('natt'), ['forside-bilde', 'forside-bilde'], SQ, EMPTY_EVENT)
  await c.create('Test', EMPTY_EVENT, [], { groups: [...a.groups, ...b.groups], pages: [...a.pages, ...b.pages] })
  return c
}

describe('Campaign Studio: grupper, tema og angre', () => {
  it('fordeling: to grupper med riktig antall sider, tema og rekkefølge', async () => {
    const c = await withCampaign()
    const cur = c.s.cur!
    expect(cur.groups.map((g) => g.themeId)).toEqual(['klassisk', 'natt'])
    expect(cur.pages).toHaveLength(5)
    expect(cur.pages.map((p) => p.groupId)).toEqual([cur.groups[0]!.id, cur.groups[0]!.id, cur.groups[0]!.id, cur.groups[1]!.id, cur.groups[1]!.id])
    expect(cur.pages.slice(3).every((p) => p.layout?.layoutId === 'forside-bilde')).toBe(true)
    expect(cur.pages.slice(0, 3).map((p) => p.layout?.layoutId)).toEqual(['forside-bilde', 'dato-program', 'kontakt'])
  })

  it('tema på én side endrer bare den siden; angre og gjør om', async () => {
    const c = await withCampaign()
    const before = structuredClone(c.s.cur!.pages)
    const id = before[1]!.id
    c.changeIdentity(B('ungdom'), { kind: 'pages', ids: [id] })
    const after = c.s.cur!.pages
    expect(after[1]!.layout?.themeId).toBe('ungdom')
    for (const i of [0, 2, 3, 4]) expect(after[i]).toEqual(before[i])
    expect(c.s.cur!.groups[0]!.themeId).toBe('klassisk')
    c.undo()
    expect(c.s.cur!.pages[1]!.layout?.themeId).toBe('klassisk')
    expect(c.s.cur!.pages[1]!.stored.doc).toEqual(before[1]!.stored.doc)
    c.redo()
    expect(c.s.cur!.pages[1]!.layout?.themeId).toBe('ungdom')
  })

  it('tema for gruppen setter gruppens tema; andre grupper urørt', async () => {
    const c = await withCampaign()
    const g = c.s.cur!.groups[1]!
    const first = structuredClone(c.s.cur!.pages[0]!)
    c.changeIdentity(B('sommer'), { kind: 'group', groupId: g.id })
    expect(c.s.cur!.groups[1]!.themeId).toBe('sommer')
    expect(c.s.cur!.pages.filter((p) => p.groupId === g.id).every((p) => p.layout?.themeId === 'sommer')).toBe(true)
    expect(c.s.cur!.pages[0]).toEqual(first)
  })

  it('flytte til gruppe (med gruppens tema), ny gruppe, slette og angre alt', async () => {
    const c = await withCampaign()
    const [g1, g2] = c.s.cur!.groups
    const id = c.s.cur!.pages[0]!.id
    c.movePagesToGroup([id], g2!.id, true)
    const moved = c.s.cur!.pages.find((p) => p.id === id)!
    expect(moved.groupId).toBe(g2!.id)
    expect(moved.layout?.themeId).toBe('natt')
    expect(c.s.cur!.pages[c.s.cur!.pages.length - 1]!.id).toBe(id)
    const gid = c.addGroup('Ekstra', null)
    expect(c.s.cur!.groups.map((g) => g.id)).toContain(gid)
    c.removePages([c.s.cur!.pages[0]!.id])
    expect(c.s.cur!.pages).toHaveLength(4)
    c.undo()
    c.undo()
    c.undo()
    expect(c.s.cur!.pages).toHaveLength(5)
    expect(c.s.cur!.pages[0]!.id).toBe(id)
    expect(c.s.cur!.pages[0]!.groupId).toBe(g1!.id)
    expect(c.s.cur!.groups).toHaveLength(2)
    expect(c.s.hist.redo).toBe(3)
  })

  it('angre beholder endringer gjort i editoren på andre sider', async () => {
    const c = await withCampaign()
    const a = c.s.cur!.pages[0]!.id
    const b = c.s.cur!.pages[1]!.id
    c.changeIdentity(B('ungdom'), { kind: 'pages', ids: [a] })
    // editoren lagrer side b etterpå
    const st = structuredClone(c.page(b)!.stored)
    ;(st.doc.layers.find((L) => L.type === 'text') as TextLayer).text = 'Redigert i editoren'
    await c.pageStore().save(b, st)
    c.undo()
    expect(c.page(a)!.layout?.themeId).toBe('klassisk')
    expect(c.page(b)!.stored.doc.layers.some((L) => L.type === 'text' && L.text === 'Redigert i editoren')).toBe(true)
  })

  it('historikken har et tak på 40 steg', () => {
    const h = new History()
    for (let i = 0; i < 50; i++) h.push({ snap: { pages: [], groups: [] }, touched: [], label: String(i) })
    expect(h.undo).toHaveLength(40)
  })
})

describe('Campaign Studio: lagring og eldre kampanjer', () => {
  it('eldre kampanje (uten grupper og layout) åpnes som én gruppe uten tema', () => {
    const old = {
      v: 1, id: 'c1', name: 'Gammel', folder: null, cat: null, event: { ...EMPTY_EVENT, title: 'Konsert' },
      pages: [newPage({ id: 'd1', name: 'A', w: 1080, h: 1080, bg: '#fff', layers: [], created: 1, updated: 1 }), newPage({ id: 'd2', name: 'B', w: 1080, h: 1920, bg: '#fff', layers: [], created: 1, updated: 1 })]
        .map((p) => { const { groupId: _g, layout: _l, ...rest } = p; return rest }),
      versions: [{ id: 'v1', at: 1, name: null, kind: 'auto', event: EMPTY_EVENT, pages: [] }], rev: 3, created: 1, updated: 2,
    }
    const r = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(old)))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.groups).toEqual([{ id: 'g0', name: 'Sider', themeId: null }])
    expect(r.value.pages.map((p) => p.groupId)).toEqual(['g0', 'g0'])
    expect(r.value.pages.every((p) => p.layout == null)).toBe(true)
    // samme resultat ved ny validering (stabil gruppe-ID)
    const again = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(r.value)))
    expect(again.ok && again.value).toEqual(r.value)
  })

  it('ny kampanje med grupper, tema og layout overlever lagring', async () => {
    const c = await withCampaign()
    const cur = c.s.cur as Campaign
    const r = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(cur)))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.groups).toEqual(cur.groups)
    expect(r.value.pages.map((p) => [p.groupId, p.layout?.themeId, p.layout?.layoutId])).toEqual(cur.pages.map((p) => [p.groupId, p.layout?.themeId, p.layout?.layoutId]))
    expect(r.value.pages[0]!.layout).toEqual(cur.pages[0]!.layout)
  })
})
