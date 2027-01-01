import { describe, expect, it, vi } from 'vitest'
import { createChunkStore, createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { memChunkStore, sweepChunks } from '../../services/projects/chunk-store'
import { createProjectService } from '../../services/projects/project-service'
import type { ProjectChannel } from '../../services/projects/project-channel'
import { newDoc } from '../photo-design/engine/model'
import { CampaignController } from './controller'
import {
  addVersion, AUTO_DAYS, AUTO_RECENT, AUTO_WEEKS, CAMPAIGN_SCHEMA, capVersions, MAX_SAVED, newCampaign, newPage, restoreVersion, savedOverLimit,
  validateCampaign, versionSize, type Campaign, type Version,
} from './model'
import { encodeVersion, externalize, applyExternalized, referencedChunks, versionPages, VersionMissingError } from './version-chunks'

/** F-08: versjonene utenfor dokumentet (innholdsadressert), grenser som aldri sletter brukerens versjoner, og gamle kampanjer. */

/** «PNG» som ikke lar seg komprimere (tilfeldig innhold), som en ekte maske. */
function maskPng(bytes: number, seed: number): string {
  let x = seed >>> 0
  const b = new Uint8Array(bytes)
  for (let i = 0; i < bytes; i++) {
    x = (x * 1664525 + 1013904223) >>> 0
    b[i] = x >>> 24
  }
  return `data:image/png;base64,${Buffer.from(b).toString('base64')}`
}

function camp(pages: number, masked: number, maskBytes = 4000): Campaign {
  const c = newCampaign('Stor', 1000)
  c.pages = Array.from({ length: pages }, (_, i) => {
    const p = newPage(newDoc(1080, 1080, 'blank'), `Side ${i + 1}`, { groupId: 'g0' })
    return i < masked ? { ...p, stored: { ...p.stored, masks: { a: maskPng(maskBytes, i + 1), b: maskPng(maskBytes, 1000 + i) } } } : p
  })
  return c
}
const rename = (c: Campaign, i: number, name: string): Campaign => ({ ...c, pages: c.pages.map((p, j) => (j === i ? { ...p, name } : p)) })
const DAY = 86_400_000
const none = (): ProjectChannel => ({ live: false, post: () => undefined, subscribe: () => () => undefined, close: () => undefined })

describe('versjonslageret', () => {
  it('rundtur: sidene og maskene er like etter lagring; like sider og masker lagres én gang', async () => {
    const store = memChunkStore()
    let c = camp(6, 3)
    c = addVersion(c, 'manual', 'A', 2000)
    c = addVersion(rename(c, 5, 'Ny'), 'manual', 'B', 3000)
    const moved = await externalize(c, store)
    expect(moved.size).toBe(2)
    const out = applyExternalized(c, moved)
    expect(out.versions.every((v) => v.pages.length === 0 && v.refs?.length === 6)).toBe(true)
    // 6 sider i A, 1 ny side i B, 6 masker
    expect(store.data.size).toBe(6 + 1 + 6)
    for (const [i, v] of out.versions.entries()) {
      const pages = await versionPages(v, store)
      expect(pages).toEqual(c.versions[i]!.pages)
    }
    expect(versionSize(out.versions[0]!)).toBe(6)
    // dokumentet overlever kontrollen ved lesing
    const back = validateCampaign(structuredClone(out))
    expect(back.ok && back.value.versions.map((v) => v.refs?.length)).toEqual([6, 6])
  })

  it('mangler innholdet: tydelig feil, ikke en tom gjenoppretting', async () => {
    const store = memChunkStore()
    const e = await encodeVersion(addVersion(camp(2, 1), 'manual', 'A', 2000).versions[0]!)
    await expect(versionPages(e.version, store)).rejects.toBeInstanceOf(VersionMissingError)
    await expect(versionPages(e.version, null)).rejects.toBeInstanceOf(VersionMissingError)
  })

  it('opprydding sletter bare deler ingen viser til, og aldri nye deler', async () => {
    let t = 0
    const store = memChunkStore(() => t)
    const c = addVersion(camp(3, 1), 'manual', 'A', 2000)
    const out = applyExternalized(c, await externalize(c, store))
    const used = referencedChunks([out])
    expect(used.size).toBe(store.data.size)
    await store.put(new Map([['f'.repeat(64), 'foreldreløs']]))
    t = 30 * 60 * 1000
    expect((await sweepChunks(store, used, { now: t })).deleted).toBe(0)
    t = 2 * 60 * 60 * 1000
    expect((await sweepChunks(store, used, { now: t })).deleted).toBe(1)
    expect(store.data.size).toBe(used.size)
    // versjonen slettet: delene ryddes bort
    expect((await sweepChunks(store, referencedChunks([{ versions: [] }]), { now: t })).deleted).toBe(used.size)
  })

  it('IndexedDB-lageret: skriv, les, oversikt og slett (fake-indexeddb)', async () => {
    const db = await openMediaDb(`chunks-${Math.random().toString(36).slice(2)}`)
    const s = createChunkStore(db)
    await s.put(new Map([['a'.repeat(64), 'x'], ['b'.repeat(64), 'yy']]))
    await s.put(new Map([['a'.repeat(64), 'ignorert (finnes)']]))
    expect(await s.get(['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)])).toEqual(new Map([['a'.repeat(64), 'x'], ['b'.repeat(64), 'yy']]))
    expect((await s.list()).map((x) => [x.hash[0], x.size]).sort()).toEqual([['a', 1], ['b', 2]])
    await s.delete(['a'.repeat(64)])
    expect((await s.list()).map((x) => x.hash[0])).toEqual(['b'])
  })
})

describe('grenser (F-08)', () => {
  it('automatiske: de nyeste + én per dag og uke; eldre historikk forsvinner ikke ved mange åpninger', () => {
    let c = camp(1, 0)
    const now = 100 * DAY
    // én versjon per dag i 60 dager, og 20 i dag
    for (let d = 60; d >= 1; d--) c = addVersion(c, 'auto', null, now - d * DAY)
    for (let i = 0; i < 20; i++) c = addVersion(c, 'auto', null, now + i * 1000)
    const autos = c.versions.filter((v) => v.kind === 'auto')
    expect(autos.length).toBe(AUTO_RECENT + AUTO_DAYS + AUTO_WEEKS)
    expect(Math.min(...autos.map((v) => v.at))).toBeLessThan(now - 20 * DAY)
  })

  it('manuelle og beskyttede slettes aldri automatisk; over grensen får brukeren beskjed', () => {
    let c = camp(1, 0)
    for (let i = 0; i < MAX_SAVED + 3; i++) c = addVersion(c, 'manual', `M${i}`, 2000 + i)
    for (let i = 0; i < 30; i++) c = addVersion(c, 'auto', null, 5000 + i)
    expect(c.versions.filter((v) => v.kind === 'manual')).toHaveLength(MAX_SAVED + 3)
    expect(savedOverLimit(c)).toBe(3)
    expect(capVersions(c.versions).filter((v) => v.kind === 'manual')).toHaveLength(MAX_SAVED + 3)
  })

  it('«Før gjenoppretting» er beskyttet og skyves ikke ut av senere automatiske versjoner (#403 §3.8)', () => {
    let c = addVersion(camp(2, 0), 'manual', 'Før trykk', 1000)
    const id = c.versions[0]!.id
    c = restoreVersion(rename(c, 0, 'Endret'), id, 2000)
    const before = c.versions.find((v) => v.name === 'Før gjenoppretting')!
    expect(before.keep).toBe(true)
    for (let i = 0; i < 40; i++) c = addVersion(c, 'auto', null, 3000 + i)
    expect(c.versions.some((v) => v.id === before.id)).toBe(true)
    expect(c.versions.some((v) => v.id === id)).toBe(true)
  })
})

describe('Campaign Studio med versjonslageret', () => {
  async function svc() {
    return createProjectService(createProjectRepository(await openMediaDb(`f08-${Math.random().toString(36).slice(2)}`)))
  }

  it('gammel kampanje (sidene i versjonene) åpnes, gjenopprettes og flyttes til lageret ved lagring', async () => {
    const projects = await svc()
    let old = camp(4, 2)
    old = addVersion(old, 'manual', 'Gammel', 1000)
    old = addVersion(rename(old, 0, 'Senere'), 'auto', null, 2000)
    const env = await projects.create(CAMPAIGN_SCHEMA, old.name, old)
    expect(JSON.stringify((await projects.open(CAMPAIGN_SCHEMA, env.id)).doc.versions[0]!.pages).length).toBeGreaterThan(15_000)
    const c = new CampaignController(projects, { channel: none() })
    await c.open(env.id)
    expect(c.s.dialog).toBeNull()
    const gammel = c.s.cur!.versions.find((v) => v.name === 'Gammel')!
    await c.restore(gammel.id)
    expect(c.s.cur!.pages[0]!.name).toBe('Side 1')
    await c.flush()
    const saved = (await projects.open(CAMPAIGN_SCHEMA, env.id)).doc
    expect(saved.versions.every((v: Version) => v.pages.length === 0 && !!v.refs)).toBe(true)
    // gjenoppretting etter flytting: samme innhold, maskene med
    await c.close()
    await c.open(env.id)
    await c.restore(c.s.cur!.versions.find((v) => v.name === 'Gammel')!.id)
    expect(c.s.cur!.pages.map((p) => p.name)).toEqual(['Side 1', 'Side 2', 'Side 3', 'Side 4'])
    expect(c.s.cur!.pages[1]!.stored.masks).toEqual(old.pages[1]!.stored.masks)
    await c.flush()
    // «Før gjenoppretting» to ganger, beskyttet; «Gammel» står fortsatt
    const doc = (await projects.open(CAMPAIGN_SCHEMA, env.id)).doc
    expect(doc.versions.filter((v) => v.name === 'Før gjenoppretting' && v.keep)).toHaveLength(2)
    expect(doc.versions.some((v) => v.name === 'Gammel')).toBe(true)
  })

  it('sletting av en versjon og opprydding: delene forsvinner bare når ingen versjon viser til dem', async () => {
    const projects = await svc()
    const env = await projects.create(CAMPAIGN_SCHEMA, 'K', camp(3, 1))
    const c = new CampaignController(projects, { channel: none() })
    await c.open(env.id)
    c.saveVersion('A')
    await c.flush()
    const n = (await projects.chunks!.list()).length
    expect(n).toBeGreaterThan(0)
    for (const v of [...c.s.cur!.versions]) c.deleteVersion(v.id)
    await c.flush()
    expect(c.s.cur!.versions).toEqual([])
    // ferske deler slettes ikke (en annen fane kan holde på å lagre)
    await c.sweep()
    expect((await projects.chunks!.list()).length).toBe(n)
    const r = await sweepChunks(projects.chunks!, referencedChunks([c.s.cur!]), { minAgeMs: 0 })
    expect(r.deleted).toBe(n)
  })

  it('en kampanje i papirkurven beholder versjonene sine, og kan hentes tilbake hel', async () => {
    const projects = await svc()
    const env = await projects.create(CAMPAIGN_SCHEMA, 'K', camp(3, 1))
    const c = new CampaignController(projects, { channel: none() })
    await c.open(env.id)
    c.saveVersion('A')
    await c.close()
    await c.remove(env.id)
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3_600_000)
    await c.sweep()
    later.mockRestore()
    expect(c.s.list).toEqual([])
    const [t] = await projects.listTrash('campaign-studio')
    expect(await c.untrash(t!)).toBe(true)
    const doc = (await projects.open(CAMPAIGN_SCHEMA, env.id)).doc
    expect((await versionPages(doc.versions.find((v) => v.name === 'A')!, projects.chunks)).map((p) => p.name)).toEqual(['Side 1', 'Side 2', 'Side 3'])
  })

  it('er skykampanjen hentet hit på nytt, blir den fra papirkurven en egen kampanje', async () => {
    const projects = await svc()
    const c = new CampaignController(projects, { channel: none() })
    const cloud = { id: 'sky-1', version: 1, churchId: null, syncedRev: 0 }
    const a = await projects.create(CAMPAIGN_SCHEMA, 'A', camp(1, 0))
    const b = await projects.create(CAMPAIGN_SCHEMA, 'B', camp(1, 0))
    await projects.setCloud(a.id, cloud)
    await projects.trash(a.id)
    await c.untrash((await projects.listTrash('campaign-studio'))[0]!)
    expect((await projects.open(CAMPAIGN_SCHEMA, a.id)).cloud?.id).toBe('sky-1')
    await projects.trash(a.id)
    await projects.setCloud(b.id, cloud)
    await c.untrash((await projects.listTrash('campaign-studio'))[0]!)
    expect((await projects.open(CAMPAIGN_SCHEMA, a.id)).cloud).toBeUndefined()
  })
})

describe('størrelse før og etter (F-08, #402 §10.3)', () => {
  it('kampanje med 40 sider, 12 med to masker, 30 versjoner: dokument og lager', async () => {
    const MASK = 150_000
    let c = camp(40, 12, MASK)
    // som før F-08: 10 automatiske og 20 manuelle fulle kopier, med små endringer imellom
    for (let i = 0; i < 30; i++) {
      c = rename(c, i % 40, `Side ${(i % 40) + 1} v${i}`)
      c = addVersion(c, i % 3 === 0 ? 'manual' : 'auto', i % 3 === 0 ? `M${i}` : null, 1000 + i * 60_000)
    }
    const oldDoc = JSON.stringify(c).length
    const store = memChunkStore()
    const out = applyExternalized(c, await externalize(c, store))
    const docAfter = JSON.stringify(out).length
    const chunks = [...store.data.values()].reduce((n, x) => n + x.v.length, 0)
    const current = JSON.stringify({ ...c, versions: [] }).length
    const row = { versjoner: c.versions.length, gammeltDokument: oldDoc, nyttDokument: docAfter, lager: chunks, nyttTotalt: docAfter + chunks, utenVersjoner: current }
    console.log('F08-STORRELSE', JSON.stringify(row))
    // hver vanlig lagring skriver bare dokumentet: nesten bare dagens sider
    expect(docAfter).toBeLessThan(current * 1.1)
    // historikken: hver maske én gang, ikke én gang per versjon
    expect(chunks).toBeLessThan(current * 1.2)
    expect(docAfter + chunks).toBeLessThan(oldDoc / 5)
  })
})
