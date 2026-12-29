import { describe, expect, it } from 'vitest'
import type { ProjectService } from '../../services/projects/project-service'
import { bounds } from '../photo-design/engine/layout'
import { FORMATS, type PdDoc, type TextLayer } from '../photo-design/engine/model'
import { loadLibrary } from '../photo-design/engine/templates'
import { choiceFor, planPages, tplFormat, type TplPick } from './compose'
import { CampaignController } from './controller'
import { themeFromTemplate } from './derive-theme'
import { TPL_LAYOUT } from './layouts'
import { CAMPAIGN_SCHEMA, DEFAULT_THREAD, EMPTY_EVENT, normalizeOrder, type Campaign } from './model'
import { groupTheme, threadPages, threadTheme } from './thread'

/**
 * Kampanjens røde tråd og fri rekkefølge (2026-12): sider fra ulike maler og egne sider kan stå om hverandre i hvilken
 * som helst rekkefølge; tråden gir felles skrift, aksent, pynt og luft fra én hovedmal uten å gjøre sidene like, og AV
 * gir hver side malens egen identitet tilbake.
 */
const SQ = FORMATS.find((f) => f.k === 'sq')!
const P45 = FORMATS.find((f) => f.k === 'p45')!

function memProjects(): ProjectService {
  const rows = new Map<string, { id: string; name: string; doc: unknown; updatedAt: number }>()
  let n = 0
  return {
    list: async () => [...rows.values()].map((r) => ({ id: r.id, name: r.name, updatedAt: r.updatedAt })),
    open: async (_s: unknown, id: string) => structuredClone(rows.get(id)),
    create: async (_s: unknown, name: string, doc: unknown) => { const r = { id: `p${++n}`, name, doc: structuredClone(doc), updatedAt: Date.now() }; rows.set(r.id, r); return structuredClone(r) },
    save: async (_s: unknown, env: { id: string; name: string; doc: unknown }) => { const r = { ...env, doc: structuredClone(env.doc), updatedAt: Date.now() }; rows.set(env.id, r); return structuredClone(r) },
    saveIfRev: async (_s: unknown, env: { id: string; name: string; doc: unknown; rev?: number }) => { const r = { ...env, rev: (env.rev ?? 0) + 1, doc: structuredClone(env.doc), updatedAt: Date.now() }; rows.set(env.id, r); return structuredClone(r) },
    remove: async (id: string) => { rows.delete(id) },
  } as unknown as ProjectService
}

async function pick(id: string): Promise<TplPick> {
  const t = (await loadLibrary()).find((x) => x.id === id)!
  const ref = { kind: 'library' as const, id, name: t.name }
  return { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
}

/** To maler (A = 001 «Søndag – tre felt», B = P2-03 Lucia) med malens egen side og to layouter hver, om hverandre. */
async function mixed(): Promise<CampaignController> {
  const A = await pick('001')
  const B = await pick('P2-03')
  const a = planPages(A, [TPL_LAYOUT, 'tekstside', 'dato-program'], tplFormat(A)!, EMPTY_EVENT)
  const b = planPages(B, [TPL_LAYOUT, 'tekstside', 'info'], tplFormat(B)!, EMPTY_EVENT)
  const c = new CampaignController(memProjects())
  // rekkefølge: A1, B1, A2, B2, A3, B3 (malene om hverandre)
  const pages = a.pages.flatMap((p, i) => [p, b.pages[i]!])
  await c.create('Rød tråd', EMPTY_EVENT, [], { groups: [...a.groups, ...b.groups], pages })
  return c
}

const texts = (d: PdDoc) => d.layers.filter((L): L is TextLayer => L.type === 'text')
const geo = (d: PdDoc) => d.layers.map((L) => [L.type, Math.round(L.x), Math.round(L.y)])

describe('fri rekkefølge', () => {
  it('sider fra ulike maler står om hverandre og beholder rekkefølgen (også etter lagring)', async () => {
    const c = await mixed()
    const cur = c.s.cur!
    const groups = cur.pages.map((p) => p.groupId)
    expect(groups[0]).not.toBe(groups[1])
    expect(groups[0]).toBe(groups[2])
    expect(normalizeOrder(cur).pages.map((p) => p.id)).toEqual(cur.pages.map((p) => p.id))
    const back = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(cur)))
    expect(back.ok && back.value.pages.map((p) => p.id)).toEqual(cur.pages.map((p) => p.id))
  })

  it('en side kan flyttes forbi sider fra en annen mal', async () => {
    const c = await mixed()
    const ids = c.s.cur!.pages.map((p) => p.id)
    c.movePages([ids[0]!], 1)
    expect(c.s.cur!.pages.map((p) => p.id).slice(0, 2)).toEqual([ids[1], ids[0]])
  })

  it('egen side settes inn hvor som helst, i kampanjens identitet, og kan angres', async () => {
    const c = await mixed()
    const r = c.makeCustomPage(SQ, c.s.cur!.pages[0])!
    expect(r.group.custom).toBe(true)
    // ingen malinnhold (ingen tekst eller bilder), men identitetens bakgrunn
    expect(r.page.stored.doc.layers.filter((L) => L.type === 'text' || L.type === 'image')).toHaveLength(0)
    c.addPage(r.page, r.group, 1)
    expect(c.s.cur!.pages[1]!.id).toBe(r.page.id)
    expect(c.s.cur!.groups.some((g) => g.custom)).toBe(true)
    c.undo()
    expect(c.s.cur!.pages.some((p) => p.id === r.page.id)).toBe(false)
  })
})

describe('rød tråd', () => {
  it('identiteten: skrift, aksent, pynt og luft fra hovedmalen – sidens bakgrunn og tekst beholdes', async () => {
    const A = await pick('001')
    const B = await pick('P2-03')
    const t = threadTheme(B.theme, A.theme, DEFAULT_THREAD('a'))
    expect(t.fonts).toEqual(A.theme.fonts)
    expect(t.colors[0]).toBe(B.theme.colors[0])
    expect(t.colors[1]).toBe(B.theme.colors[1])
    expect(t.rhythm).toBe(A.theme.rhythm)
    expect(t.of?.id).toBe(B.theme.id)
    // hovedmalens egne sider endres ikke
    expect(threadTheme(A.theme, A.theme, DEFAULT_THREAD('a'))).toBe(A.theme)
    // av: sidens egen identitet
    expect(threadTheme(B.theme, A.theme, null)).toBe(B.theme)
  })

  it('PÅ: alle sider fra den andre malen får hovedmalens skrift; malens egen side beholder komposisjonen; AV gir alt tilbake', async () => {
    const c = await mixed()
    const before = structuredClone(c.s.cur!.pages)
    const lead = c.s.cur!.pages[0]!.groupId!
    const A = groupTheme(c.s.cur!, lead)!
    c.setThread(DEFAULT_THREAD(lead))
    const on = c.s.cur!
    for (const [i, p] of on.pages.entries()) {
      const b = before[i]!
      if (p.groupId === lead) {
        // hovedmalens sider: uendret
        expect(p.stored.doc).toEqual(b.stored.doc)
        continue
      }
      const fonts = new Set(texts(p.stored.doc).map((L) => L.font))
      for (const f of fonts) expect([A.fonts.heading, A.fonts.body], `${p.name}: ${f}`).toContain(f)
      if (p.layout?.source === 'template') {
        // malens egen komposisjon: samme lag på samme plass, tekstene ikke bredere enn før
        expect(geo(p.stored.doc)).toEqual(geo(b.stored.doc))
        texts(p.stored.doc).forEach((L, j) => {
          const o = texts(b.stored.doc)[j]!
          const w = (x: TextLayer) => bounds([x]).x1 - bounds([x]).x0
          expect(w(L), `${L.text}`).toBeLessThanOrEqual(w(o) + 2)
        })
        // lys mal forblir lys
        expect(p.stored.doc.bg).toBe(b.stored.doc.bg)
      }
    }
    // lagret og lest inn igjen: tråden og sidene er med
    const back = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(on)))
    expect(back.ok && back.value.thread?.lead).toBe(lead)
    // av: hver side har malens egen identitet igjen (malsidene nøyaktig som før)
    c.setThread(null)
    const off = c.s.cur!
    off.pages.forEach((p, i) => {
      const b = before[i]!
      if (p.layout?.source === 'template') {
        expect(texts(p.stored.doc).map((L) => [L.font, L.size, L.color])).toEqual(texts(b.stored.doc).map((L) => [L.font, L.size, L.color]))
        expect(geo(p.stored.doc)).toEqual(geo(b.stored.doc))
      } else expect(new Set(texts(p.stored.doc).map((L) => L.font))).toEqual(new Set(texts(b.stored.doc).map((L) => L.font)))
    })
    expect(off.thread ?? null).toBe(null)
  })

  it('angre etter tråden gir sidene og innstillingen tilbake; nye sider følger tråden automatisk', async () => {
    const c = await mixed()
    const before = structuredClone(c.s.cur!.pages)
    const lead = c.s.cur!.pages[0]!.groupId!
    c.setThread(DEFAULT_THREAD(lead))
    c.undo()
    expect(c.s.cur!.thread ?? null).toBe(null)
    expect(c.s.cur!.pages).toEqual(before)
    c.redo()
    expect(c.s.cur!.thread?.lead).toBe(lead)
    // ny side fra den andre malen: får tråden (samme forhåndsvisning som resultat)
    const B = await pick('P2-03')
    const other = c.s.cur!.groups.find((g) => g.id !== lead)!
    const p = c.makePage(choiceFor(B, 'tekstside'), other.id, P45)!
    const A = groupTheme(c.s.cur!, lead)!
    for (const L of texts(p.stored.doc)) expect([A.fonts.heading, A.fonts.body]).toContain(L.font)
    c.addPage(p, null)
    expect(c.s.cur!.pages.at(-1)!.stored.doc).toEqual(p.stored.doc)
  })

  it('hele kampanjen: ingen tekst havner utenfor flaten med tråden på', async () => {
    const c = await mixed()
    c.setThread({ ...DEFAULT_THREAD(c.s.cur!.pages[1]!.groupId!), colors: 'all' })
    const cur: Campaign = c.s.cur!
    for (const p of cur.pages) for (const L of texts(p.stored.doc)) {
      const b = bounds([L])
      expect(b.x0 >= -2 && b.x1 <= p.stored.doc.w + 2, `${p.name} ${L.text}`).toBe(true)
    }
    expect(threadPages(cur, cur.thread).changed).toBe(0)
  })
})
