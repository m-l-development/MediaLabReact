import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./raster', () => ({ shrink: (c: unknown) => c, makeCanvas: () => ({}), alphaAtSize: () => null, rgbaOf: () => null }))
const { AiSegmenter, CancelledError, IDLE_MS, SILENT_MS } = await import('./segment-client')
const { StallError } = await import('./segmenter')

class FakeWorker extends EventTarget {
  static all: FakeWorker[] = []
  sent: { id: number; op: string }[] = []
  dead = false
  constructor() {
    super()
    FakeWorker.all.push(this)
  }
  postMessage(m: { id: number; op: string }) { this.sent.push(m) }
  terminate() { this.dead = true }
  say(data: object) { this.dispatchEvent(new MessageEvent('message', { data })) }
}
const src = { width: 4000, height: 3000 } as HTMLCanvasElement
const start = (s: InstanceType<typeof AiSegmenter>) => s.removeBackground('fine', src, () => undefined, () => undefined)
const tick = () => vi.advanceTimersByTimeAsync(0)
const last = () => FakeWorker.all[FakeWorker.all.length - 1] as FakeWorker

describe('AiSegmenter: avbryt og låst tråd', () => {
  beforeEach(() => {
    FakeWorker.all = []
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    vi.stubGlobal('createImageBitmap', async () => ({ close: () => undefined }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('avbryt under kjøringen: kallet avvises straks, tråden avsluttes, og neste kjøring får en ny', async () => {
    const s = new AiSegmenter()
    const p = start(s).catch((e: unknown) => e)
    await tick()
    last().say({ id: 1, type: 'phase', phase: 'run' })
    s.cancel()
    expect(await p).toBeInstanceOf(CancelledError)
    expect(last().dead).toBe(true)
    const q = start(s)
    await tick()
    expect(FakeWorker.all).toHaveLength(2)
    const mask = new Uint8ClampedArray([1])
    last().say({ id: 2, type: 'done', mask })
    expect(await q).toBe(mask)
  })

  it('avbryt under en nedlasting med fremdrift: nedlastingen går ferdig, så modellen ikke lastes ned på nytt', async () => {
    const s = new AiSegmenter()
    const p = start(s).catch((e: unknown) => e)
    await tick()
    last().say({ id: 1, type: 'phase', phase: 'model' })
    last().say({ id: 1, type: 'pct', pct: 40 })
    s.cancel()
    expect(await p).toBeInstanceOf(CancelledError)
    expect(last().dead).toBe(false)
    expect(last().sent.at(-1)).toEqual({ id: 1, op: 'drop' })
    void start(s).catch(() => undefined)
    await tick()
    expect(FakeWorker.all).toHaveLength(1)
    s.dispose()
  })

  it('avbryt under en nedlasting som har stoppet opp: tråden avsluttes', async () => {
    const s = new AiSegmenter()
    const p = start(s).catch((e: unknown) => e)
    await tick()
    last().say({ id: 1, type: 'phase', phase: 'model' })
    await vi.advanceTimersByTimeAsync(20_000)
    s.cancel()
    expect(await p).toBeInstanceOf(CancelledError)
    expect(last().dead).toBe(true)
  })

  it('avbryt før bildet er klargjort: ingenting sendes til tråden', async () => {
    const s = new AiSegmenter()
    const p = start(s).catch((e: unknown) => e)
    s.cancel()
    expect(await p).toBeInstanceOf(CancelledError)
    expect(FakeWorker.all).toHaveLength(0)
  })

  it('en tråd som blir helt stille, avsluttes med StallError i stedet for å henge', async () => {
    const s = new AiSegmenter()
    const p = start(s).catch((e: unknown) => e)
    await tick()
    last().say({ id: 1, type: 'phase', phase: 'run' })
    await vi.advanceTimersByTimeAsync(SILENT_MS + 1)
    expect(await p).toBeInstanceOf(StallError)
    expect(last().dead).toBe(true)
  })

  it('feil i tråden (f.eks. tomt for minne): neste forsøk får en ny tråd', async () => {
    const s = new AiSegmenter()
    const p = start(s).catch((e: unknown) => e)
    await tick()
    last().say({ id: 1, type: 'error', name: 'RangeError', message: 'out of memory' })
    expect((await p as Error).message).toBe('out of memory')
    expect(last().dead).toBe(true)
  })

  it('GPU-feil: ny tråd med WASM fullfører samme kjøring, og feilen huskes til neste gang', async () => {
    localStorage.clear()
    const s = new AiSegmenter()
    const p = s.removeBackground('fast', src, () => undefined, () => undefined)
    await tick()
    const first = last()
    expect(first.sent[0]).toMatchObject({ op: 'bg', wasmOnly: false })
    first.say({ id: 1, type: 'error', name: 'GpuError', message: 'device lost' })
    await tick()
    expect(first.dead).toBe(true)
    expect(last()).not.toBe(first)
    expect(last().sent[0]).toMatchObject({ op: 'bg', wasmOnly: true })
    const mask = new Uint8ClampedArray([1])
    last().say({ id: 2, type: 'done', mask })
    expect(await p).toBe(mask)
    s.dispose()
    const t = new AiSegmenter()
    void t.removeBackground('fast', src, () => undefined, () => undefined).catch(() => undefined)
    await tick()
    expect(last().sent[0]).toMatchObject({ wasmOnly: true })
    t.dispose()
    localStorage.clear()
  })

  it('avbrutt nedlasting som fortsatt har fremdrift, stoppes ikke av tidsgrensen for ubrukt tråd', async () => {
    const s = new AiSegmenter()
    const p = start(s).catch((e: unknown) => e)
    await tick()
    last().say({ id: 1, type: 'phase', phase: 'model' })
    last().say({ id: 1, type: 'pct', pct: 10 })
    s.cancel()
    await p
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(IDLE_MS / 2)
      last().say({ id: 1, type: 'pct', pct: 20 + i })
    }
    expect(last().dead).toBe(false)
    await vi.advanceTimersByTimeAsync(IDLE_MS + 1)
    expect(last().dead).toBe(true)
  })
})
