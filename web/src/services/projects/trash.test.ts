import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { AssetId } from '../../domain/ids'
import { createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { object, string } from '../../domain/validation'
import { createProjectService, isProjectConflict, purgeAt, type ProjectSchema } from './project-service'

interface Doc { title: string }
const schema: ProjectSchema<Doc> = { tool: 'photo-design', version: 1, migrations: {}, validate: (d) => object({ title: string })(d, 'doc'), assetsOf: () => ['11111111-1111-4111-8111-111111111111' as AssetId] }
const setup = async () => {
  const repo = createProjectRepository(await openMediaDb(`trash-${Math.random().toString(36).slice(2)}`))
  return { repo, s: createProjectService(repo, () => 1000) }
}

describe('papirkurven på enheten', () => {
  it('slettet prosjekt er borte fra listen, men kan hentes tilbake helt likt, og bildene regnes som i bruk', async () => {
    const { repo, s } = await setup()
    const a = await s.create(schema, 'A', { title: 'a' })
    await s.create(schema, 'B', { title: 'b' })
    const before = await s.open(schema, a.id)
    await s.trash(a.id)
    expect((await s.list('photo-design')).map((p) => p.name)).toEqual(['B'])
    await expect(s.open(schema, a.id)).rejects.toMatchObject({ code: 'not_found' })
    const [t] = await s.listTrash('photo-design')
    expect([t?.id, t?.trashedAt, t && purgeAt(t)]).toEqual([a.id, 1000, 1000 + 30 * 86_400_000])
    expect(await s.listTrash('motion-design')).toEqual([])
    expect(await repo.usedBy('11111111-1111-4111-8111-111111111111' as AssetId)).toContain(a.id)
    expect(await s.restore(a.id)).toBe(true)
    expect(await s.open(schema, a.id)).toEqual(before)
    expect(await s.listTrash('photo-design')).toEqual([])
    expect(await s.restore(a.id)).toBe(false)
  })

  it('endret i en annen fane: ikke slettet. Åpent i en annen fane: lagres på nytt, og tømming rører det ikke', async () => {
    const { s } = await setup()
    const a = await s.create(schema, 'A', { title: 'a' })
    const a1 = await s.saveIfRev(schema, { ...a, doc: { title: 'nyere' } })
    await expect(s.trashIfRev(schema, a.id, 0)).rejects.toSatisfy(isProjectConflict)
    await s.trashIfRev(schema, a.id, 1)
    const e = await s.saveIfRev(schema, { ...a1, doc: { title: 'mine' } }).catch((x: unknown) => x)
    expect(isProjectConflict(e) && e.current).toBe(null)
    await s.saveIfRev(schema, { ...a1, doc: { title: 'mine' } }, { expectedRev: null })
    expect(await s.listTrash('photo-design')).toEqual([])
    await s.purge(a.id)
    expect((await s.open(schema, a.id)).doc.title).toBe('mine')
  })

  it('slett for godt fjerner bare det som ligger i papirkurven', async () => {
    const { repo, s } = await setup()
    const a = await s.create(schema, 'A', { title: 'a' })
    await s.trash(a.id)
    await s.purge(a.id)
    expect(await s.listTrash('photo-design')).toEqual([])
    expect(await repo.usedBy('11111111-1111-4111-8111-111111111111' as AssetId)).toEqual([])
  })
})
