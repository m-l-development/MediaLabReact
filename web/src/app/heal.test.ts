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
  it('er slått av i denne siden, uten at noe blir liggende til neste, og en feilet del gir en vanlig feil i stedet for omlasting', () => {
    const data = new Map([[HEAL_KEY, '1'], ['annet', 'x']]) // flagget fra en reparasjon like før
    class Store { getItem(k: string) { return data.get(k) ?? null } removeItem(k: string) { data.delete(k) } }
    const win = Object.assign(new EventTarget(), { sessionStorage: new Store() })
    const inline = vi.fn((e: Event) => e.preventDefault())
    win.addEventListener('vite:preloadError', inline)
    appStarted(win as unknown as Window)
    expect(win.sessionStorage.getItem(HEAL_KEY)).toBe('1')
    expect(win.sessionStorage.getItem('annet')).toBe('x')
    expect(data.has(HEAL_KEY)).toBe(false)
    const e = new Event('vite:preloadError', { cancelable: true })
    win.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
    expect(inline).not.toHaveBeenCalled()
  })

  it('forhåndsvisningen har lagring i et vanlig objekt: prototypen alle objekter deler røres ikke', () => {
    const store = { getItem: () => null, removeItem: () => {} }
    const win = Object.assign(new EventTarget(), { sessionStorage: store })
    appStarted(win as unknown as Window)
    expect((store as unknown as Storage).getItem(HEAL_KEY)).toBe('1')
    expect('getItem' in {}).toBe(false)
  })
})
