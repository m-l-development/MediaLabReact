import { describe, expect, it } from 'vitest'
import { createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { createProjectService } from '../../services/projects/project-service'
import { create, type Project } from './engine/model'
import { MdRepo } from './repo'

/** Samme video åpen i to faner: ingen lagring skal skrive over den andre fanens i stillhet. */
async function twoTabs() {
  const n = `md-${Math.random().toString(36).slice(2)}`
  const s1 = createProjectService(createProjectRepository(await openMediaDb(n)))
  const s2 = createProjectService(createProjectRepository(await openMediaDb(n)))
  return { a: new MdRepo(s1), b: new MdRepo(s2) }
}
const project = (name = 'Video'): Project => create({ k: 'wide', w: 1920, h: 1080 }, 'blank', name)

describe('MdRepo i to faner', () => {
  it('begge har endret: mine endringer blir et eget prosjekt, og den andres står', async () => {
    const { a, b } = await twoTabs()
    const id = await a.save(null, project())
    const p2 = await b.open(id)
    await a.save(id, { ...(await a.open(id)), dur: 11 } as Project)
    expect((await b.newer(id))?.project).toMatchObject({ dur: 11 }) // lest, men ikke tatt i bruk
    const mine = await b.save(id, { ...p2, dur: 22 } as Project)
    expect(mine).not.toBe(id)
    expect(b.takeCopy()).toMatchObject({ id: mine, name: 'Video (min versjon)' })
    expect(b.takeCopy()).toBeNull()
    expect((await a.open(id) as Project & { dur: number }).dur).toBe(11)
    expect((await a.open(mine) as Project & { dur: number }).dur).toBe(22)
    // neste lagring går til kopien, uten ny konflikt
    expect(await b.save(mine, { ...(await b.open(mine)), dur: 23 } as Project)).toBe(mine)
    expect(await a.list()).toHaveLength(2)
  })
  it('bare miniatyr og tid er endret i den andre fanen: ingen kopi', async () => {
    const { a, b } = await twoTabs()
    const id = await a.save(null, project())
    const p2 = await b.open(id)
    await a.save(id, { ...(await a.open(id)), thumb: 'data:x' })
    expect(await b.save(id, { ...p2, dur: 22 } as Project)).toBe(id)
    expect(b.takeCopy()).toBeNull()
  })
  it('slettet i den andre fanen: arbeidet lagres på nytt', async () => {
    const { a, b } = await twoTabs()
    const id = await a.save(null, project())
    const p2 = await b.open(id)
    await a.remove(id)
    expect(await b.save(id, { ...p2, dur: 22 } as Project)).toBe(id)
    expect((await a.open(id) as Project & { dur: number }).dur).toBe(22)
  })
})
