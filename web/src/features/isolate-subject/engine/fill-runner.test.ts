import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FillRunner, SILENT_MS } from './fill'
import { CancelledError } from './segment-client'

class FakeWorker extends EventTarget {
  static all: FakeWorker[] = []
  sent: { id: number; device: string | null }[] = []
  dead = false
  constructor() {
    super()
    FakeWorker.all.push(this)
  }
  postMessage(m: { id: number; device: string | null }) { this.sent.push(m) }
  terminate() { this.dead = true }
  done() { this.dispatchEvent(new MessageEvent('message', { data: { id: this.sent.at(-1)?.id, type: 'done', method: 'patch', rgba: new ArrayBuffer(4) } })) }
}
const last = () => FakeWorker.all.at(-1) as FakeWorker
const start = (f: FillRunner) => f.fill(new Uint8ClampedArray(4), 1, 1, new Uint8ClampedArray(1), { grow: 0, seed: 1, ai: true }, () => undefined)
const tick = () => vi.advanceTimersByTimeAsync(0)

describe('FillRunner: rask utfylling og avbryt', () => {
  beforeEach(() => {
    FakeWorker.all = []
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    vi.stubGlobal('navigator', { userAgent: 'Chrome/140', deviceMemory: 8 })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('to trykk på «Bruk rask utfylling» gir ett resultat, ikke en feil', async () => {
    const f = new FillRunner()
    const p = start(f)
    expect(f.waitingForAi).toBe(true)
    f.quick()
    f.quick()
    await tick()
    f.quick()
    await tick()
    expect(FakeWorker.all).toHaveLength(2)
    expect(last().sent.map((m) => m.device)).toEqual([null])
    expect(f.waitingForAi).toBe(false)
    last().done()
    expect(await p).toMatchObject({ method: 'patch', why: 'quick' })
  })

  it('verktøyet lukkes under utfyllingen: ingen ny tråd startes senere', async () => {
    const f = new FillRunner()
    const p = start(f).catch((e: unknown) => e)
    f.dispose()
    expect(await p).toBeInstanceOf(CancelledError)
    await vi.advanceTimersByTimeAsync(SILENT_MS * 2)
    expect(FakeWorker.all).toHaveLength(1)
    expect(last().dead).toBe(true)
  })
})
