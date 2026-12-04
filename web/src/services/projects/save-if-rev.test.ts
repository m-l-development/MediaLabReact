import { describe, expect, it } from 'vitest'
import type { AssetId, ProjectId } from '../../domain/ids'
import { revOf, validateEnvelope, type ProjectEnvelope } from '../../domain/project'
import { object, string } from '../../domain/validation'
import { createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { createProjectService, isProjectConflict, ProjectConflictError, type ProjectSchema } from './project-service'

/**
 * F-07: samtidighetskontroll lokalt. `putIf` leser og skriver i én IndexedDB-transaksjon (fake-indexeddb her), og
 * `saveIfRev` lagrer bare hvis lagret revisjon er den man bygde på. Den gamle `save` er uendret.
 */
type Doc = { title: string }
const schema: ProjectSchema<Doc> = {
  tool: 'photo-design',
  version: 1,
  migrations: {},
  validate: (d) => object({ title: string })(d, 'doc') as ReturnType<ProjectSchema<Doc>['validate']>,
  assetsOf: () => [] as AssetId[],
}

let n = 0
async function setup() {
  const db = await openMediaDb(`rev-test-${++n}-${Math.random().toString(36).slice(2)}`)
  const repo = createProjectRepository(db)
  return { db, repo, projects: createProjectService(repo) }
}

describe('putIf / saveIfRev', () => {
  it('nytt prosjekt har revisjon 0; lagring med riktig revisjon gir +1', async () => {
    const { projects, repo } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    expect(revOf(p)).toBe(0)
    expect((await repo.get(p.id))?.rev).toBeUndefined()
    const s1 = await projects.saveIfRev(schema, { ...p, doc: { title: 'b' } })
    expect(s1.rev).toBe(1)
    const s2 = await projects.saveIfRev(schema, { ...s1, doc: { title: 'c' } })
    expect(s2.rev).toBe(2)
    const stored = await projects.open(schema, p.id)
    expect(stored.rev).toBe(2)
    expect(stored.doc.title).toBe('c')
  })

  it('utdatert revisjon gir konflikt med det som er lagret, og lagret verdi er uendret', async () => {
    const { projects } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    await projects.saveIfRev(schema, { ...p, doc: { title: 'fane 1' } })
    const err = await projects.saveIfRev(schema, { ...p, doc: { title: 'fane 2' } }).catch((e: unknown) => e)
    expect(isProjectConflict(err)).toBe(true)
    expect((err as ProjectConflictError<Doc>).code).toBe('project_conflict')
    expect((err as ProjectConflictError<Doc>).current?.rev).toBe(1)
    expect((err as ProjectConflictError<Doc>).current?.doc.title).toBe('fane 1')
    expect((await projects.open(schema, p.id)).doc.title).toBe('fane 1')
  })

  it('to samtidige lagringer fra samme revisjon: nøyaktig én vinner', async () => {
    const { projects } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    const r = await Promise.allSettled([
      projects.saveIfRev(schema, { ...p, doc: { title: 'x' } }),
      projects.saveIfRev(schema, { ...p, doc: { title: 'y' } }),
      projects.saveIfRev(schema, { ...p, doc: { title: 'z' } }),
    ])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    expect(r.filter((x) => x.status === 'rejected' && isProjectConflict(x.reason))).toHaveLength(2)
    const won = (r.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<ProjectEnvelope<Doc>>).value
    const stored = await projects.open(schema, p.id)
    expect(stored.rev).toBe(1)
    expect(stored.doc.title).toBe(won.doc.title)
  })

  it('eldre prosjekter uten rev leses som 0 og kan lagres med kontroll', async () => {
    const { projects, repo } = await setup()
    const p = await projects.create(schema, 'Gammel', { title: 'g' })
    const raw = (await repo.get(p.id)) as ProjectEnvelope
    expect('rev' in raw).toBe(false)
    const opened = await projects.open(schema, p.id)
    expect(revOf(opened)).toBe(0)
    expect((await projects.saveIfRev(schema, opened)).rev).toBe(1)
  })

  it('ugyldig rev/cloud gjør aldri prosjektet uleselig (feltet droppes)', async () => {
    const { projects, repo } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    await repo.put({ ...(await repo.get(p.id))!, rev: -3, cloud: { id: 5 } } as unknown as ProjectEnvelope)
    const o = await projects.open(schema, p.id)
    expect(o.rev).toBeUndefined()
    expect(o.cloud).toBeUndefined()
    await repo.put({ ...(await repo.get(p.id))!, rev: 1.5 } as unknown as ProjectEnvelope)
    expect((await projects.open(schema, p.id)).rev).toBeUndefined()
  })

  it('skykoblingen beholdes ved lesing og lagring', async () => {
    const { projects } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    const cloud = { id: 'c1', version: 4, churchId: null, syncedRev: 0 }
    await projects.saveIfRev(schema, { ...p, cloud })
    expect((await projects.open(schema, p.id)).cloud).toEqual(cloud)
    expect(validateEnvelope({ ...p, cloud: { ...cloud, churchId: 'k' } }).ok).toBe(true)
  })

  it('slettet et annet sted: konflikt uten innhold; expectedRev null gjenoppretter', async () => {
    const { projects } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    await projects.remove(p.id)
    const err = await projects.saveIfRev(schema, { ...p, doc: { title: 'min' } }).catch((e: unknown) => e)
    expect(isProjectConflict(err)).toBe(true)
    expect((err as ProjectConflictError).current).toBeNull()
    const back = await projects.saveIfRev(schema, { ...p, doc: { title: 'min' } }, { expectedRev: null })
    expect(back.rev).toBe(1)
    expect((await projects.open(schema, p.id)).doc.title).toBe('min')
    // finnes allerede: null gir konflikt
    expect(isProjectConflict(await projects.saveIfRev(schema, back, { expectedRev: null }).catch((e: unknown) => e))).toBe(true)
  })

  it('ugyldig dokument skrives ikke og gir invalid_project (ikke konflikt)', async () => {
    const { projects } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    const err = await projects.saveIfRev(schema, { ...p, doc: { title: 3 } as unknown as Doc }).catch((e: unknown) => e)
    expect(isProjectConflict(err)).toBe(false)
    expect((err as { code: string }).code).toBe('invalid_project')
    expect((await projects.open(schema, p.id)).rev).toBeUndefined()
  })

  it('den gamle save er uendret: ingen kontroll, revisjonen følger med som den er', async () => {
    const { projects, repo } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    const s1 = await projects.save(schema, { ...p, doc: { title: 'b' } })
    expect(s1.rev).toBeUndefined()
    expect((await repo.get(p.id))?.rev).toBeUndefined()
    const c = await projects.saveIfRev(schema, s1)
    // blind lagring fra en gammel tilstand skriver over (som før) og endrer ikke revisjonen
    await projects.save(schema, { ...c, rev: 0, doc: { title: 'blind' } })
    const o = await projects.open(schema, p.id)
    expect(o.doc.title).toBe('blind')
    expect(o.rev).toBe(0)
  })

  it('kopi får egen revisjon og ingen skykobling', async () => {
    const { projects } = await setup()
    const p = await projects.create(schema, 'A', { title: 'a' })
    await projects.saveIfRev(schema, { ...p, cloud: { id: 'c', version: 1, churchId: null, syncedRev: 1 } })
    const copy = await projects.duplicate(p.id, 'Kopi')
    expect(copy.rev).toBeUndefined()
    expect(copy.cloud).toBeUndefined()
    expect(copy.id).not.toBe(p.id as ProjectId)
  })
})

describe('A-2: «i bruk» leser innholdet, ikke bare den lagrede listen', () => {
  it('et prosjekt med tom assets-liste (lagret før S-P-08), men bildet i dokumentet, regnes som bruker', async () => {
    const { repo } = await setup()
    const asset = '0000000a-0000-4000-8000-000000000000'
    const p = { format: 'medialab.project', formatVersion: 1, id: crypto.randomUUID(), tool: 'photo-design', schemaVersion: 1, name: 'Gammel', createdAt: 1, updatedAt: 1, scope: 'personal', assets: [], doc: { title: 'x', layers: [{ textStyle: { effect: { type: 'imagefill', image: `m:${asset}` } } }] } }
    await repo.put(p as unknown as ProjectEnvelope)
    expect(await repo.usedBy(asset as AssetId)).toEqual([p.id])
    expect(await repo.usedBy('0000000b-0000-4000-8000-000000000000' as AssetId)).toEqual([])
  })
})
