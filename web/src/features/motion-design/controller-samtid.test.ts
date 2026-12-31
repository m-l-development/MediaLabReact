import { describe, expect, it } from 'vitest'
import { createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { createProjectService } from '../../services/projects/project-service'
import { MotionController, type MDeps } from './controller'
import { create, type Project } from './engine/model'
import { MdRepo } from './repo'

/** Editoren i to faner, og lukking med ulagrede endringer: ingenting overskrives, dobles eller forsvinner. */
const sleep = (n: number) => new Promise((r) => setTimeout(r, n))
const project = (name: string): Project => create({ k: 'wide', w: 1920, h: 1080 }, 'blank', name)

async function setup(autosave = false) {
  const n = `mc-${Math.random().toString(36).slice(2)}`
  const repo = async () => new MdRepo(createProjectService(createProjectRepository(await openMediaDb(n))))
  const other = await repo(), mine = await repo()
  const id = await other.save(null, project('V'))
  await other.open(id)
  const o = { slow: 0, asked: 0, folder: [] as string[] }
  const c = new MotionController({
    repo: mine, owner: 'u', t: (p: string) => p, now: () => Date.now(), confirm: () => true, onLocation: () => undefined, foldersSupported: () => false,
    askLeave: async () => { o.asked++; return 'stay' },
    storage: { get: (k: string) => (k === 'motiondesign.autosave' ? (autosave ? '1' : '0') : null), set: () => undefined },
    files: {
      status: async () => { await sleep(o.slow); return { folder: null, access: false, inBrowser: 0, notCopied: 0 } },
      requestAccess: async () => false, open: async () => null, writeProject: async (p: Project) => { o.folder.push(p.id); return true },
    },
  } as unknown as MDeps)
  await c.openProject(await mine.open(id), id)
  const otherSaves = async () => other.save(id, { ...(await other.open(id)), name: 'ANNEN' })
  const names = async () => (await other.list()).map((x) => x.name).sort()
  return { c, id, other, o, otherSaves, names }
}

describe('MotionController', () => {
  it('oppdateres fra en annen fane når ingenting er endret her', async () => {
    const { c, otherSaves } = await setup()
    await otherSaves()
    await c.checkRemote()
    expect(c.s.proj?.name).toBe('ANNEN')
  })
  it('begynner brukeren å redigere mens den nye versjonen lastes, beholdes endringen, og lagringen skriver ikke over den andre', async () => {
    const { c, o, otherSaves, names } = await setup()
    await otherSaves()
    o.slow = 60
    const r = c.checkRemote()
    await sleep(25)
    c.setProj((p) => ({ ...p, name: 'MIN' }))
    await r
    expect(c.s.proj?.name).toBe('MIN')
    expect(c.dirty).toBe(true)
    await c.saveNow()
    expect(await names()).toEqual(['ANNEN', 'MIN (min versjon)'])
  })
  it('lukkes med ulagrede endringer: lagres én gang, også ved konflikt og selv om lukkingen meldes to ganger', async () => {
    const { c, otherSaves, names } = await setup()
    await otherSaves()
    c.setProj((p) => ({ ...p, name: 'MIN' }))
    c.dispose()
    c.dispose()
    await sleep(150)
    expect(await names()).toEqual(['ANNEN', 'MIN (min versjon)'])
  })
  it('et prosjekt som aldri er lagret, blir ikke til to når editoren lukkes', async () => {
    const { c, names } = await setup()
    await c.openProject(project('NY'), null)
    c.setProj((p) => ({ ...p, name: 'NY2' }))
    void c.saveNow()
    c.dispose()
    await sleep(150)
    expect(await names()).toEqual(['NY2', 'V'])
  })
  it('angre etter «min versjon» går aldri tilbake til originalens identitet eller mappe', async () => {
    const { c, o, otherSaves } = await setup()
    const orig = c.s.proj?.id
    await otherSaves()
    c.setProj((p) => ({ ...p, bg: '#111111' }))
    await c.saveNow()
    const copy = c.s.proj?.id
    expect(copy).not.toBe(orig)
    c.undo()
    expect(c.s.proj).toMatchObject({ id: copy, name: 'V (min versjon)' })
    await c.saveNow()
    expect(o.folder).not.toContain(orig)
  })
  it('autolagring på: ingen spørsmål om ulagrede endringer når lagringen bare ikke er ferdig', async () => {
    const { c, o } = await setup(true)
    c.setProj((p) => ({ ...p, bg: '#111111' }))
    void c.saveNow()
    await c.leave()
    expect(o.asked).toBe(0)
    expect(c.s.view).toBe('home')
  })
})
