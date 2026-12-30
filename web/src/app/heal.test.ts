import { afterEach, describe, expect, it, vi } from 'vitest'
import { appStarted, HEAL_KEY, HEAL_TOOL_KEY, healChunk } from './heal'

afterEach(() => sessionStorage.clear())

const err = new Error('Failed to fetch dynamically imported module: https://x.no/app/assets/Mockups-abc.js')

describe('selvreparasjon ved feil i lasting av et verktøy (PLT-05)', () => {
  it('henter filene forbi hurtigbufferen og laster siden én gang', async () => {
    const refetch = vi.fn(async (_u: string) => ({ status: 404 })), reload = vi.fn()
    expect(await healChunk(err, { urls: () => ['https://x.no/app/assets/index-1.js'], refetch, reload })).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
    expect(refetch.mock.calls.map((c) => c[0])).toEqual(['https://x.no/app/assets/Mockups-abc.js', 'https://x.no/app/assets/index-1.js'])
    expect(Number(sessionStorage.getItem(HEAL_TOOL_KEY))).toBeGreaterThan(0)
    // andre gang i samme økt: ingen løkke
    expect(await healChunk(err, { urls: () => [], refetch, reload })).toBe(false)
  })
  it('uten nett lastes siden ikke på nytt (ville gitt en tom side), og det kan prøves igjen', async () => {
    const reload = vi.fn()
    expect(await healChunk(err, { urls: () => ['https://x.no/a.js'], refetch: async () => undefined, reload })).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(HEAL_TOOL_KEY)).toBeNull()
  })
  it('andre feil repareres ikke', async () => {
    const reload = vi.fn()
    expect(await healChunk(new Error('TypeError: x is undefined'), { urls: () => [], refetch: async () => ({}), reload })).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('det innebygde skriptet når appen kjører', () => {
  it('er slått av til siden forlates, og en feilet del gir en vanlig feil i stedet for omlasting', () => {
    const inline = vi.fn((e: Event) => e.preventDefault())
    window.addEventListener('vite:preloadError', inline)
    const org = window.dispatchEvent
    appStarted()
    expect(sessionStorage.getItem(HEAL_KEY)).toBe('1')
    const e = new Event('vite:preloadError', { cancelable: true })
    window.dispatchEvent(e)
    window.removeEventListener('vite:preloadError', inline)
    expect(e.defaultPrevented).toBe(false)
    expect(inline).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('pagehide'))
    expect(sessionStorage.getItem(HEAL_KEY)).toBeNull()
    window.dispatchEvent = org
  })
})
