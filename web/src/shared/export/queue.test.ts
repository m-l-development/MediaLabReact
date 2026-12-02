import { describe, expect, it } from 'vitest'
import { CANCELED_MSG, createExportQueue, ExportJobError, MEMORY_MSG } from './queue'

const tick = () => new Promise((r) => setTimeout(r, 0))
const blob = (s = 'x') => new Blob([s], { type: 'image/png' })

/** Oppgave som venter til testen slipper den. */
function gate() {
  let open!: (b: Blob | null) => void
  let fail!: (e: unknown) => void
  const p = new Promise<Blob | null>((ok, no) => {
    open = ok
    fail = no
  })
  return { p, open, fail }
}

describe('eksportkø', () => {
  it('kjører én jobb om gangen, i rekkefølge', async () => {
    const q = createExportQueue({ doneTtl: 0 })
    const a = gate()
    const b = gate()
    const order: string[] = []
    const ra = q.run({ name: 'a.png', format: 'PNG', task: () => (order.push('a'), a.p) })
    const rb = q.run({ name: 'b.png', format: 'PNG', task: () => (order.push('b'), b.p) })
    await tick()
    expect(order).toEqual(['a'])
    expect(q.store.get().map((j) => j.status)).toEqual(['running', 'queued'])
    a.open(blob('A'))
    expect(await (await ra).text()).toBe('A')
    await tick()
    expect(order).toEqual(['a', 'b'])
    b.open(blob('B'))
    await rb
    expect(q.store.get().map((j) => [j.status, j.progress])).toEqual([['done', 1], ['done', 1]])
  })

  it('melder fremdrift, merknad og nytt navn', async () => {
    const q = createExportQueue({ doneTtl: 0 })
    const g = gate()
    void q.run({ name: 'x.webp', format: 'WEBP', task: (ctx) => (ctx.progress(0.4), ctx.rename('x.png'), ctx.note('PNG'), g.p) })
    await tick()
    expect(q.store.get()[0]).toMatchObject({ progress: 0.4, name: 'x.png', note: 'PNG', status: 'running' })
    g.open(blob())
  })

  it('prøver automatisk én gang til ved feil', async () => {
    const q = createExportQueue({ doneTtl: 0 })
    let n = 0
    const b = await q.run({ name: 'a', format: 'PNG', task: async () => (++n === 1 ? null : blob()) })
    expect(b).toBeInstanceOf(Blob)
    expect(n).toBe(2)
    expect(q.store.get()[0]).toMatchObject({ status: 'done', attempts: 2 })
  })

  it('feiler med norsk forklaring etter to forsøk, og kan prøves igjen for hånd', async () => {
    const q = createExportQueue({ doneTtl: 0 })
    let n = 0
    const p = q.run({ name: 'a', format: 'TIFF', task: async () => (++n <= 2 ? null : blob()) })
    await expect(p).rejects.toBeTruthy()
    expect(n).toBe(2)
    const j = q.store.get()[0]
    expect(j).toMatchObject({ status: 'error', error: MEMORY_MSG })
    q.retry(j?.id as string)
    await new Promise((r) => setTimeout(r, 20))
    expect(q.store.get()[0]).toMatchObject({ status: 'done', attempts: 3 })
    expect(q.store.get()[0]?.result).toBeInstanceOf(Blob)
    expect(q.store.get()[0]?.error).toBeUndefined()
  })

  it('egen feiltekst vises som den er', async () => {
    const q = createExportQueue({ doneTtl: 0, autoRetry: 0 })
    await expect(q.run({ name: 'a', format: 'PNG', task: () => Promise.reject(new ExportJobError('For stort. Velg 1×.')) })).rejects.toBeTruthy()
    expect(q.store.get()[0]?.error).toBe('For stort. Velg 1×.')
  })

  it('avbryter en jobb som venter og en som kjører; køen går videre', async () => {
    const q = createExportQueue({ doneTtl: 0 })
    const a = gate()
    let seen: AbortSignal | null = null
    const ra = q.run({ name: 'a', format: 'PNG', task: (ctx) => ((seen = ctx.signal), a.p) })
    const rb = q.run({ name: 'b', format: 'PNG', task: async () => blob() })
    const rc = q.run({ name: 'c', format: 'PNG', task: async () => blob() })
    await tick()
    const [ja, jb] = q.store.get()
    q.cancel(jb?.id as string)
    await expect(rb).rejects.toMatchObject({ name: 'AbortError' })
    q.cancel(ja?.id as string)
    expect((seen as AbortSignal | null)?.aborted).toBe(true)
    expect(q.store.get()[0]).toMatchObject({ status: 'canceled', error: CANCELED_MSG })
    // c starter først når a faktisk har stoppet
    await tick()
    expect(q.store.get()[2]?.status).toBe('queued')
    a.open(blob())
    await expect(ra).rejects.toMatchObject({ name: 'AbortError' })
    await rc
    expect(q.store.get().map((j) => j.status)).toEqual(['canceled', 'canceled', 'done'])
  })

  it('fjerner ferdige jobber', async () => {
    const q = createExportQueue({ doneTtl: 0 })
    await q.run({ name: 'a', format: 'PNG', task: async () => blob() })
    q.add({ name: 'b', format: 'PNG', task: () => new Promise(() => undefined) })
    q.clearFinished()
    expect(q.store.get().map((j) => j.name)).toEqual(['b'])
  })

  it('ferdige jobber forsvinner av seg selv etter en stund', async () => {
    const q = createExportQueue({ doneTtl: 10 })
    await q.run({ name: 'a', format: 'PNG', task: async () => blob() })
    expect(q.store.get()).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 30))
    expect(q.store.get()).toHaveLength(0)
  })
})
