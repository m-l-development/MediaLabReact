import { describe, expect, it } from 'vitest'
import { drainEncoder, ENCODER_STALLED, flushEncoder } from './encoder-wait'

const watch = (o: { aborted?: () => boolean; error?: () => unknown; done?: () => number } = {}) => ({ aborted: () => false, error: () => null, done: () => 0, stallMs: 60, ...o })
const stuck = { encodeQueueSize: 7, flush: () => new Promise<void>(() => undefined) }

describe('venting på videokoderen', () => {
  it('går videre når køen er kort nok', async () => {
    const enc = { encodeQueueSize: 9, flush: () => Promise.resolve() }
    const t = setInterval(() => { enc.encodeQueueSize-- }, 3)
    await drainEncoder(enc, 6, watch())
    clearInterval(t)
    expect(enc.encodeQueueSize).toBeLessThanOrEqual(6)
  })

  it('gir opp med en forklaring når koderen ikke svarer', async () => {
    await expect(drainEncoder(stuck, 6, watch())).rejects.toThrow(ENCODER_STALLED)
    await expect(flushEncoder(stuck, watch())).rejects.toThrow(ENCODER_STALLED)
  })

  it('kan avbrytes mens koderen står', async () => {
    let stop = false
    setTimeout(() => { stop = true }, 15)
    await expect(drainEncoder(stuck, 6, { ...watch({ aborted: () => stop }), stallMs: 5000 })).rejects.toThrow('abort')
    await expect(flushEncoder(stuck, { ...watch({ aborted: () => true }), stallMs: 5000 })).rejects.toThrow('abort')
  })

  it('melder feilen fra koderen', async () => {
    await expect(drainEncoder(stuck, 6, watch({ error: () => new Error('koderfeil') }))).rejects.toThrow('koderfeil')
    await expect(flushEncoder({ encodeQueueSize: 0, flush: () => Promise.reject(new Error('lukket')) }, watch())).rejects.toThrow('lukket')
  })

  it('en treg koder som leverer, blir ikke stoppet', async () => {
    let out = 0
    const t = setInterval(() => { out++ }, 15)
    const enc = { encodeQueueSize: 0, flush: () => new Promise<void>((r) => { setTimeout(r, 200) }) }
    await flushEncoder(enc, watch({ done: () => out }))
    clearInterval(t)
  })
})
