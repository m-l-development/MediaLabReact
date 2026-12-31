import { describe, expect, it } from 'vitest'
import { createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { createProjectService } from '../../services/projects/project-service'
import { LoopRepo, PROJECT_SCHEMA, type WorkData } from './store'

/** Samme loop åpen i to faner, og feil ved lagring: ingenting skrives over eller forsvinner i stillhet. */
async function setup() {
  const n = `ls-${Math.random().toString(36).slice(2)}`
  const s1 = createProjectService(createProjectRepository(await openMediaDb(n)))
  const s2 = createProjectService(createProjectRepository(await openMediaDb(n)))
  return { s1, s2, a: new LoopRepo(s1), b: new LoopRepo(s2) }
}
const work = (programText: string): WorkData => ({ programText, slides: [], cfg: {} }) as unknown as WorkData
const works = async (s: Awaited<ReturnType<typeof setup>>['s1']) => (await s.list('loop-studio')).filter((r) => (r.doc as { kind: string }).kind === 'work')

describe('LoopRepo i to faner', () => {
  it('begge har endret: min lagres, den andres legges på Disk', async () => {
    const { a, b, s1 } = await setup()
    await a.load()
    await a.saveWork('week', work('start'), 'Uke')
    await b.load()
    await a.saveWork('week', work('fane 1'), 'Uke')
    await b.saveWork('week', work('fane 2'), 'Uke')
    expect(b.takeKept()).toBe(1)
    const all = (await s1.list('loop-studio')).map((r) => r.doc as { kind: string; data?: WorkData; entry?: { name: string; data: WorkData } })
    expect(all.find((d) => d.kind === 'work')?.data?.programText).toBe('fane 2')
    expect(all.find((d) => d.kind === 'disk')?.entry).toMatchObject({ name: 'Uke (fra en annen fane)', data: { programText: 'fane 1' } })
  })
  it('samme mal åpnet første gang i to faner gir én serie', async () => {
    const { a, b, s1 } = await setup()
    await a.load()
    await b.load()
    await a.saveWork('week', work('fane 1'), 'Uke')
    await b.saveWork('week', work('fane 2'), 'Uke')
    expect(await works(s1)).toHaveLength(1)
    expect(b.takeKept()).toBe(1)
  })
  it('den andre versjonen på Disk overlever at denne fanen samtidig oppdaterer sin egen oppføring', async () => {
    const { a, b, s1 } = await setup()
    await a.load()
    const entry = { id: 'd-abcd1234', name: 'Uke', base: 'week' as const, savedAt: 1, fav: false, count: 0, data: { programText: 'x', slides: [], cfg: {} } } as unknown as Parameters<LoopRepo['putDisk']>[0]
    await a.putDisk(entry)
    await a.saveWork('week', work('start'), 'Uke')
    await b.load()
    await a.saveWork('week', work('fane 1'), 'Uke')
    // som autolagringen: begge sendes i samme øyeblikk
    await Promise.all([b.saveWork('week', work('fane 2'), 'Uke'), b.putDisk({ ...entry, savedAt: 2 })])
    const disk = (await s1.list('loop-studio')).map((r) => r.doc as { kind: string; entry?: { name: string } }).filter((d) => d.kind === 'disk')
    expect(disk.map((d) => d.entry?.name).sort()).toEqual(['Uke', 'Uke (fra en annen fane)'])
  })
  it('endret her mens den nye versjonen ble lest: vanlig konflikt, ikke stille overskriving', async () => {
    const { a, b } = await setup()
    await a.load()
    await a.saveWork('week', work('start'), 'Uke')
    await b.load()
    await a.saveWork('week', work('fane 1'), 'Uke')
    expect(await b.peekWork('week')).toBeTypeOf('function') // lest, men ikke tatt i bruk
    await b.saveWork('week', work('fane 2'), 'Uke')
    expect(b.takeKept()).toBe(1)
  })
  it('uendret innhold skrives ikke', async () => {
    const { a } = await setup()
    await a.load()
    await a.saveWork('week', work('x'), 'Uke')
    const r = a.workRev('week')
    await a.saveWork('week', work('x'), 'Uke')
    expect(a.workRev('week')).toBe(r)
  })
  it('finnes serien to ganger fra før, åpnes den nyeste', async () => {
    const { s1, b } = await setup()
    await s1.create(PROJECT_SCHEMA, 'Uke', { kind: 'work', slot: 'week', data: work('gammel') })
    await new Promise((r) => setTimeout(r, 5))
    await s1.create(PROJECT_SCHEMA, 'Uke', { kind: 'work', slot: 'week', data: work('ny') })
    await b.load()
    await b.saveWork('week', work('ny'), 'Uke')
    expect(b.workRev('week')).toBe(0) // samme innhold som den nyeste: ingen skriving
  })
})
