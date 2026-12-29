import { describe, expect, it, vi } from 'vitest'
import type { ProjectId } from '../../domain/ids'
import { createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import type { ProjectChannel, ProjectChannelMsg } from '../../services/projects/project-channel'
import { createProjectService, type ProjectService } from '../../services/projects/project-service'
import { newDoc } from '../photo-design/engine/model'
import { CampaignController } from './controller'
import { CAMPAIGN_SCHEMA, EMPTY_EVENT, type Version } from './model'
import { versionPages } from './version-chunks'

/**
 * F-07 med to «faner»: to kontrollere med hver sin tilkobling til samme IndexedDB (fake-indexeddb) og ekte
 * ProjectService. Varslingen mellom fanene er en buss i minnet (som BroadcastChannel: ikke til avsenderen), eller ingen.
 */
function bus() {
  const subs = new Set<(m: ProjectChannelMsg) => void>()
  return (): ProjectChannel => {
    const own = new Set<(m: ProjectChannelMsg) => void>()
    return {
      live: true,
      post: (m) => {
        for (const f of subs) if (!own.has(f)) queueMicrotask(() => f(m))
      },
      subscribe: (fn) => {
        subs.add(fn)
        own.add(fn)
        return () => {
          subs.delete(fn)
        }
      },
      close: () => {
        for (const f of own) subs.delete(f)
      },
    }
  }
}
/** Nettleser uten BroadcastChannel. */
const none = (): ProjectChannel => ({ live: false, post: () => undefined, subscribe: () => () => undefined, close: () => undefined })

let n = 0
async function twoTabs(channel: 'bus' | 'none', pages = 12) {
  const name = `sync-${++n}-${Math.random().toString(36).slice(2)}`
  const svc1 = createProjectService(createProjectRepository(await openMediaDb(name)))
  const svc2 = createProjectService(createProjectRepository(await openMediaDb(name)))
  const mk = channel === 'bus' ? bus() : none
  const t1 = new CampaignController(svc1, { channel: mk() })
  const t2 = new CampaignController(svc2, { channel: mk() })
  await t1.create('Samtidig', EMPTY_EVENT, Array.from({ length: pages }, (_, i) => ({ doc: newDoc(1080, 1080, 'blank'), name: `Side ${i + 1}` })))
  const id = (await svc1.list('campaign-studio'))[0]!.id
  await t1.close()
  await t1.open(id)
  await t2.open(id)
  return { t1, t2, svc: svc1, id }
}
const stored = async (svc: ProjectService, id: ProjectId) => svc.open(CAMPAIGN_SCHEMA, id)
const vnames = async (svc: ProjectService, v: Version) => (await versionPages(v, svc.chunks)).map((p) => p.name)
const names = (c: CampaignController) => c.s.cur?.pages.map((p) => p.name) ?? []

describe('Campaign Studio: to faner (F-07)', () => {
  it('c13 med varsling: slett i fane 1, kopier i fane 2 → 12 sider i begge og lagret, ingen dialog', async () => {
    const { t1, t2, svc, id } = await twoTabs('bus')
    const last = t1.s.cur!.pages[11]!.id
    t1.removePages([last])
    await t1.flush()
    // fane 2 uten endringer lastes stille på nytt
    await vi.waitFor(() => expect(t2.s.cur!.pages).toHaveLength(11))
    t2.duplicatePages([t2.s.cur!.pages[0]!.id])
    await t2.flush()
    await vi.waitFor(() => expect(t1.s.cur!.pages).toHaveLength(12))
    expect(t2.s.cur!.pages).toHaveLength(12)
    expect((await stored(svc, id)).doc.pages).toHaveLength(12)
    expect(names(t1)).toEqual(names(t2))
    expect(t1.s.dialog).toBeNull()
    expect(t2.s.dialog).toBeNull()
  })

  it('c13 uten BroadcastChannel: revisjonskontrollen slår sammen → 12 sider; fane 1 ser det når den blir synlig', async () => {
    const { t1, t2, svc, id } = await twoTabs('none')
    t1.removePages([t1.s.cur!.pages[11]!.id])
    await t1.flush()
    // fane 2 vet ingenting, kopierer side 1 og lagrer: konflikt på revisjon → sammenslåing side for side
    t2.duplicatePages([t2.s.cur!.pages[0]!.id])
    await t2.flush()
    expect(t2.s.dialog).toBeNull()
    expect(t2.s.cur!.pages).toHaveLength(12)
    const st = await stored(svc, id)
    expect(st.doc.pages).toHaveLength(12)
    expect(st.doc.pages.map((p) => p.name)).toEqual(['Side 1', 'Side 1 (kopi)', ...Array.from({ length: 10 }, (_, i) => `Side ${i + 2}`)])
    expect(t1.s.cur!.pages).toHaveLength(11)
    await t1.syncRemote()
    expect(t1.s.cur!.pages).toHaveLength(12)
  })

  it('samme side endret i begge: dialog, ingenting lagres før valget; «Behold begge» gir begge sidene', async () => {
    const { t1, t2, svc, id } = await twoTabs('none', 3)
    const pid = t1.s.cur!.pages[1]!.id
    t1.renamePage(pid, 'Fra fane 1')
    await t1.flush()
    t2.renamePage(pid, 'Fra fane 2')
    await t2.flush()
    expect(t2.s.dialog?.kind).toBe('conflict')
    const before = await stored(svc, id)
    // pause: nye lagringsforsøk skriver ingenting mens dialogen står
    t2.renamePage(t2.s.cur!.pages[0]!.id, 'Side 1 endret mens dialogen står')
    await t2.flush()
    expect((await stored(svc, id)).rev).toBe(before.rev)
    t2.resolveConflict('both')
    await t2.flush()
    expect(t2.s.dialog).toBeNull()
    const after = (await stored(svc, id)).doc
    expect(after.pages.map((p) => p.name)).toEqual(['Side 1 endret mens dialogen står', 'Fra fane 1', 'Fra fane 2 (min versjon)', 'Side 3'])
  })

  it.each([
    ['theirs', 'Fra fane 1', 'Fra fane 2'],
    ['mine', 'Fra fane 2', 'Fra fane 1'],
  ] as const)('«Bruk %s»: den ene vinner, den andre er lagret som versjon', async (choice, wins, version) => {
    const { t1, t2, svc, id } = await twoTabs('bus', 3)
    const pid = t1.s.cur!.pages[1]!.id
    t1.renamePage(pid, 'Fra fane 1')
    t2.renamePage(pid, 'Fra fane 2')
    await t1.flush()
    await vi.waitFor(() => expect(t2.s.dialog?.kind).toBe('conflict'))
    t2.resolveConflict(choice)
    await t2.flush()
    const doc = (await stored(svc, id)).doc
    expect(doc.pages.map((p) => p.name)).toEqual(['Side 1', wins, 'Side 3'])
    expect(await vnames(svc, doc.versions.at(-1)!)).toContain(version)
    // F-08: sidene ligger i versjonslageret, ikke i dokumentet
    expect(doc.versions.at(-1)?.pages).toEqual([])
    await vi.waitFor(() => expect(names(t1)).toEqual(['Side 1', wins, 'Side 3']))
  })

  it('åpning uten endringer skriver ingenting; første endring gir én automatisk versjon', async () => {
    const { t1, svc, id } = await twoTabs('none', 2)
    const a = await stored(svc, id)
    await t1.close()
    await t1.open(id)
    await t1.flush()
    const b = await stored(svc, id)
    expect(b.rev ?? 0).toBe(a.rev ?? 0)
    expect(b.updatedAt).toBe(a.updatedAt)
    expect(b.doc.versions).toHaveLength(a.doc.versions.length)
    t1.renamePage(t1.s.cur!.pages[0]!.id, 'Ny')
    t1.renamePage(t1.s.cur!.pages[1]!.id, 'Ny 2')
    await t1.flush()
    const c = await stored(svc, id)
    expect(c.rev).toBe((a.rev ?? 0) + 1)
    expect(c.doc.versions).toHaveLength(a.doc.versions.length + 1)
    expect(await vnames(svc, c.doc.versions.at(-1)!)).toEqual(['Side 1', 'Side 2'])
  })

  it('lukking med ubesvart konflikt: «Behold begge»; gjenåpning viser alt', async () => {
    const { t1, t2, svc, id } = await twoTabs('none', 2)
    const pid = t1.s.cur!.pages[0]!.id
    t1.renamePage(pid, 'A')
    await t1.flush()
    t2.renamePage(pid, 'B')
    await t2.flush()
    expect(t2.s.dialog?.kind).toBe('conflict')
    await t2.close()
    expect((await stored(svc, id)).doc.pages.map((p) => p.name)).toEqual(['A', 'B (min versjon)', 'Side 2'])
    await t1.close()
    await t1.open(id)
    expect(names(t1)).toEqual(['A', 'B (min versjon)', 'Side 2'])
  })

  it('angre etter sammenslåing kan ikke hente tilbake en side den andre fanen slettet', async () => {
    const { t1, t2 } = await twoTabs('bus', 3)
    t2.renamePage(t2.s.cur!.pages[0]!.id, 'x')
    t2.duplicatePages([t2.s.cur!.pages[0]!.id])
    expect(t2.s.hist.undo).toBe(1)
    await t2.flush()
    await vi.waitFor(() => expect(t1.s.cur!.pages).toHaveLength(4))
    t1.removePages([t1.s.cur!.pages[3]!.id])
    await t1.flush()
    await vi.waitFor(() => expect(t2.s.cur!.pages).toHaveLength(3))
    expect(t2.s.hist.undo).toBe(0)
  })

  it('slettet i en annen fane: uten endringer går fanen til oversikten; med endringer lagres de på nytt', async () => {
    const a = await twoTabs('bus', 2)
    await a.t1.close()
    await a.t1.remove(a.id)
    await vi.waitFor(() => expect(a.t2.s.view).toBe('home'))
    const b = await twoTabs('none', 2)
    await b.t1.close()
    await b.t1.remove(b.id)
    b.t2.renamePage(b.t2.s.cur!.pages[0]!.id, 'Reddet')
    await b.t2.flush()
    expect((await stored(b.svc, b.id)).doc.pages[0]!.name).toBe('Reddet')
    // aldri stille: brukeren spørres om kampanjen skal beholdes eller slettes igjen
    expect(b.t2.s.dialog).toEqual({ kind: 'deleted' })
    await b.t2.answerDeleted(false)
    expect(b.t2.s.view).toBe('home')
    expect(await b.svc.list('campaign-studio')).toHaveLength(0)
  })

  it('omdøping fra oversikten mens kampanjen er åpen i en annen fane: begge endringene beholdes', async () => {
    const { t1, t2, svc, id } = await twoTabs('none', 2)
    await t1.close()
    await t1.organize(id, { name: 'Nytt navn', folder: 'Mappe' })
    t2.renamePage(t2.s.cur!.pages[0]!.id, 'Endret i fane 2')
    await t2.flush()
    const doc = (await stored(svc, id)).doc
    expect(doc.name).toBe('Nytt navn')
    expect(doc.folder).toBe('Mappe')
    expect(doc.pages[0]!.name).toBe('Endret i fane 2')
  })

  it('Q-02: fanen forsvinner mens konfliktdialogen står (lukket/krasj, ingen dispose): ingenting tapt, tilbys ved neste åpning', async () => {
    const { t1, t2, svc, id } = await twoTabs('none', 3)
    const pid = t1.s.cur!.pages[1]!.id
    t1.renamePage(pid, 'Lukk 1')
    await t1.flush()
    t2.renamePage(pid, 'Lukk 2')
    await t2.flush()
    expect(t2.s.dialog?.kind).toBe('conflict')
    // før valget: deres sider er uendret, mine ligger i en beskyttet, uløst versjon
    const held = (await stored(svc, id)).doc
    expect(held.pages.map((p) => p.name)).toEqual(['Side 1', 'Lukk 1', 'Side 3'])
    const draft = held.versions.find((v) => v.draft)
    expect(draft?.keep).toBe(true)
    expect(await vnames(svc, draft!)).toContain('Lukk 2')
    expect(draft?.baseRefs).toHaveLength(3)
    // fane 2 «lukkes» uten opprydding; en ny fane åpner kampanjen
    const t3 = new CampaignController(svc, { channel: none() })
    await t3.open(id)
    expect(t3.s.dialog).toMatchObject({ kind: 'draft', versionId: draft!.id, pages: 3 })
    t3.settleDraft(draft!.id, true)
    await t3.flush()
    const after = (await stored(svc, id)).doc
    expect(after.pages.map((p) => p.name)).toEqual(['Side 1', 'Lukk 1', 'Lukk 2 (min versjon)', 'Side 3'])
    expect(after.versions.some((v) => v.draft)).toBe(false)
    expect(after.versions.some((v) => v.id === draft!.id && v.keep)).toBe(true)
    // neste åpning: ikke tilbudt igjen
    await t3.close()
    await t3.open(id)
    expect(t3.s.dialog).toBeNull()
  })

  it('Q-02: valget i dialogen fjerner den uløste versjonen; «Behold bare som versjon» beholder den beskyttet', async () => {
    const { t1, t2, svc, id } = await twoTabs('none', 2)
    const pid = t1.s.cur!.pages[0]!.id
    t1.renamePage(pid, 'A')
    await t1.flush()
    t2.renamePage(pid, 'B')
    await t2.flush()
    t2.resolveConflict('both')
    await t2.flush()
    expect((await stored(svc, id)).doc.versions.some((v) => v.draft || v.name === 'Uløst konflikt: mine endringer')).toBe(false)
    // ny konflikt, fanen forsvinner, neste fane velger «Behold bare som versjon»
    const p2 = t1.s.cur!.pages[1]!.id
    await t1.syncRemote()
    t1.renamePage(p2, 'C')
    await t1.flush()
    t2.renamePage(p2, 'D')
    await t2.flush()
    expect(t2.s.dialog?.kind).toBe('conflict')
    const t3 = new CampaignController(svc, { channel: none() })
    await t3.open(id)
    const vid = (t3.s.dialog as { versionId: string }).versionId
    t3.settleDraft(vid, false)
    await t3.flush()
    const doc = (await stored(svc, id)).doc
    expect(doc.pages.map((p) => p.name)).not.toContain('D (min versjon)')
    expect(doc.versions.find((v) => v.id === vid)).toMatchObject({ keep: true })
    expect(doc.versions.find((v) => v.id === vid)?.draft).toBeUndefined()
  })

  it('Q-05: uten BroadcastChannel oppdager fokus-sjekken at kampanjen er slettet (ingen stille gjenoppretting)', async () => {
    const { t1, t2, svc, id } = await twoTabs('none', 2)
    await t1.close()
    await t1.remove(id)
    await t2.syncRemote()
    expect(t2.s.view).toBe('home')
    expect(t2.s.cur).toBeNull()
    expect(t2.s.toast?.p).toBe('Kampanjen ble slettet i en annen fane.')
    await t2.flush()
    expect(await svc.list('campaign-studio')).toHaveLength(0)
  })
})

describe('S-P-06: aldri stille sletting av sider', () => {
  it('«Kopier» ved 60 sider avvises med melding; ingen side forsvinner', async () => {
    const { t1, svc, id } = await twoTabs('none', 60)
    const before = t1.s.cur!.pages.map((p) => p.id)
    t1.duplicatePages([t1.s.cur!.pages[0]!.id])
    expect(t1.s.cur!.pages.map((p) => p.id)).toEqual(before)
    expect(t1.s.toast?.p).toBe('Høyst {n} sider i en kampanje. Kopien er ikke laget.')
    await t1.flush()
    expect((await stored(svc, id)).doc.pages).toHaveLength(60)
    // 59 sider: kopien får plass
    t1.removePages([before[59]!])
    t1.duplicatePages([before[0]!])
    await t1.flush()
    expect((await stored(svc, id)).doc.pages).toHaveLength(60)
  })

  it('en lagret kampanje med flere enn 60 sider åpnes og lagres uten at sider kuttes', async () => {
    const { t1, svc, id } = await twoTabs('none', 60)
    const raw = await stored(svc, id)
    const extra = raw.doc.pages.slice(0, 3).map((p, i) => ({ ...p, id: `ekstra-${i}`, name: `Ekstra ${i}` }))
    await svc.saveIfRev(CAMPAIGN_SCHEMA, { ...raw, doc: { ...raw.doc, pages: [...raw.doc.pages, ...extra] } })
    await t1.close()
    await t1.open(id)
    expect(t1.s.cur!.pages).toHaveLength(63)
    t1.renamePage(t1.s.cur!.pages[0]!.id, 'Endret')
    await t1.flush()
    expect((await stored(svc, id)).doc.pages).toHaveLength(63)
  })
})

describe('S-P-07: angre etter redigering i editoren', () => {
  it('det som angres bort, tas vare på som beskyttet versjon', async () => {
    const { t1, svc, id } = await twoTabs('none', 2)
    const pid = t1.s.cur!.pages[0]!.id
    t1.commit('ny layout', [pid], (c) => ({ ...c, pages: c.pages.map((p) => (p.id === pid ? { ...p, name: 'Etter layout' } : p)) }))
    // editoren lagrer siden etterpå (som PhotoWorkspace gjør)
    const st = t1.page(pid)!.stored
    await t1.pageStore().save(pid, { ...st, doc: { ...st.doc, name: 'Redigert i editoren', layers: [...st.doc.layers, { id: 'ny', type: 'shape' } as never] } })
    t1.undo()
    expect(t1.s.cur!.pages[0]!.name).not.toBe('Etter layout')
    const v = t1.s.cur!.versions.find((x) => x.name?.startsWith('Før angring'))
    expect(v?.keep).toBe(true)
    await t1.flush()
    const saved = (await stored(svc, id)).doc.versions.find((x) => x.name?.startsWith('Før angring'))!
    const pages = await versionPages(saved, svc.chunks)
    expect(pages[0]!.stored.doc.layers.some((l) => l.id === 'ny')).toBe(true)
    // uten redigering etterpå: ingen ekstra versjon
    t1.commit('ny layout', [pid], (c) => ({ ...c, pages: c.pages.map((p) => (p.id === pid ? { ...p, name: 'Igjen' } : p)) }))
    const n = t1.s.cur!.versions.length
    t1.undo()
    expect(t1.s.cur!.versions.length).toBe(n)
  })
})

describe('S-P-11: grensen i commit', () => {
  it('en strukturell endring som ville gitt over 60 sider, avvises; ingen side kuttes', async () => {
    const { t1, svc, id } = await twoTabs('none', 60)
    t1.commit('ny side', [], (c) => ({ ...c, pages: [...c.pages, { ...c.pages[0]!, id: 'ekstra' }] }))
    expect(t1.s.cur!.pages).toHaveLength(60)
    expect(t1.s.toast?.p).toBe('Høyst {n} sider i en kampanje.')
    await t1.flush()
    expect((await stored(svc, id)).doc.pages).toHaveLength(60)
  })
})

describe('QA-funn C-9 og C-11', () => {
  it('C-9: angre → gjør om → rediger → angre: redigeringen tas vare på som beskyttet versjon', async () => {
    const { t1 } = await twoTabs('none', 2)
    const pid = t1.s.cur!.pages[0]!.id
    t1.commit('ny layout', [pid], (c) => ({ ...c, pages: c.pages.map((p) => (p.id === pid ? { ...p, name: 'Layout' } : p)) }))
    t1.undo()
    t1.redo()
    const st = t1.page(pid)!.stored
    await t1.pageStore().save(pid, { ...st, doc: { ...st.doc, layers: [...st.doc.layers, { id: 'etter-redo', type: 'shape' } as never] } })
    t1.undo()
    const v = t1.s.cur!.versions.find((x) => x.name?.startsWith('Før angring'))
    expect(v?.keep).toBe(true)
    expect(v?.pages[0]?.stored.doc.layers.some((l) => l.id === 'etter-redo')).toBe(true)
  })

  it('C-11: kampanjen slettes i en annen fane mens editoren har ulagret tekst: teksten lagres på nytt, og brukeren spørres', async () => {
    const { t1, t2, svc, id } = await twoTabs('bus', 2)
    const pid = t2.s.cur!.pages[0]!.id
    t2.edit(pid)
    // editoren har ulagret tekst; editorSync legger den inn i kampanjen
    t2.setEditorSync(async () => {
      const st = t2.page(pid)!.stored
      await t2.pageStore().save(pid, { ...st, doc: { ...st.doc, name: 'Ulagret i editoren' } })
      t2.setEditorSync(null)
    })
    await t1.close()
    await t1.remove(id)
    await vi.waitFor(() => expect(t2.s.dialog).toEqual({ kind: 'deleted' }))
    expect(t2.s.view).not.toBe('home')
    await vi.waitFor(async () => expect((await stored(svc, id)).doc.pages[0]!.stored.doc.name).toBe('Ulagret i editoren'))
  })
})
