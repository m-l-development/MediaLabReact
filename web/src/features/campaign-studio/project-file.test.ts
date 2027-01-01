import { describe, expect, it } from 'vitest'
import type { Asset } from '../../domain/asset'
import type { AssetId, ContentHash, ProjectId } from '../../domain/ids'
import { createChunkStore, createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { exportProjectPackage, importProjectPackage } from '../../services/projects/package'
import { createProjectService } from '../../services/projects/project-service'
import { newDoc } from '../photo-design/engine/model'
import { addVersion, CAMPAIGN_SCHEMA, newCampaign, newPage } from './model'
import { externalize, applyExternalized, versionPages } from './version-chunks'

/** Prosjektfilen (.mlproj) for Campaign: hele kampanjen, også versjonene som ligger utenfor dokumentet. */

const pc = async () => {
  const db = await openMediaDb(`mlproj-${crypto.randomUUID()}`)
  return { projects: createProjectService({ ...createProjectRepository(db), chunks: createChunkStore(db) }) }
}

const noAssets = {
  get: async () => undefined, open: async () => { throw new Error('ingen') },
  register: async (b: Blob, o?: { name?: string }) => ({ id: crypto.randomUUID() as AssetId, name: o?.name ?? '', content: { hash: '0'.repeat(64) as ContentHash, mime: b.type, size: b.size } }) as Asset,
} as never

describe('Campaign som prosjektfil', () => {
  it('sidene og versjonene kommer med, og samme fil åpnet to ganger gir to uavhengige kampanjer', async () => {
    const a = await pc()
    let c = newCampaign('Påskekonsert', 1000)
    c.pages = [newPage(newDoc(1080, 1080, 'blank'), 'Side 1', { groupId: 'g0' }), newPage(newDoc(1080, 1920, 'blank'), 'Side 2', { groupId: 'g0' })]
    c = addVersion(c, 'manual', 'Før endring', 2000)
    const before = c.versions[0]!.pages
    // som ved vanlig lagring: versjonens sider ligger i sitt eget lager
    const env = await a.projects.create(CAMPAIGN_SCHEMA, c.name, applyExternalized(c, await externalize(c, a.projects.chunks!)))
    const { blob, fileName } = await exportProjectPackage({ projects: a.projects, assets: noAssets }, CAMPAIGN_SCHEMA, env.id)
    expect(fileName).toMatch(/\.mlproj$/)

    const b = await pc()
    const r1 = await importProjectPackage({ projects: b.projects, assets: noAssets }, CAMPAIGN_SCHEMA, blob)
    const r2 = await importProjectPackage({ projects: b.projects, assets: noAssets }, CAMPAIGN_SCHEMA, blob)
    expect(r1.project.id).not.toBe(r2.project.id)
    expect(new Set([c.id, r1.project.doc.id, r2.project.doc.id]).size).toBe(3)
    const back = await b.projects.open(CAMPAIGN_SCHEMA, r1.project.id as ProjectId)
    expect(back.doc.pages.map((p) => p.name)).toEqual(['Side 1', 'Side 2'])
    expect(back.doc.versions.map((v) => v.name)).toEqual(['Før endring'])
    expect(await versionPages(back.doc.versions[0]!, b.projects.chunks!)).toEqual(before)
    // originalen er urørt
    expect((await a.projects.open(CAMPAIGN_SCHEMA, env.id)).doc.id).toBe(c.id)
  })
})
