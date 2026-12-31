import { describe, expect, it, vi } from 'vitest'
import viteConfig from '../../../vite.config.ts?raw'
import { hasWebGpu, ISOLATED, isIos, progressTracker } from './transformers'

describe('hasWebGpu: bare en WebGPU som faktisk starter, regnes med', () => {
  it('ingen WebGPU, ingen adapter, eller adapter som ikke gir enhet → nei', async () => {
    expect(await hasWebGpu(undefined)).toBe(false)
    expect(await hasWebGpu({ requestAdapter: async () => null })).toBe(false)
    expect(await hasWebGpu({ requestAdapter: async () => ({ requestDevice: async () => { throw new Error('GPU-feil') } }) })).toBe(false)
    expect(await hasWebGpu({ requestAdapter: async () => { throw new Error('blokkert') } })).toBe(false)
  })
  it('programvare-GPU regnes ikke med (tregere enn WASM)', async () => {
    const requestDevice = async () => ({})
    expect(await hasWebGpu({ requestAdapter: async () => ({ isFallbackAdapter: true, requestDevice }) })).toBe(false)
    expect(await hasWebGpu({ requestAdapter: async () => ({ info: { isFallbackAdapter: true }, requestDevice }) })).toBe(false)
  })
  it('adapter og enhet → ja, og testenheten frigjøres', async () => {
    const destroy = vi.fn()
    expect(await hasWebGpu({ requestAdapter: async () => ({ requestDevice: async () => ({ destroy }) }) })).toBe(true)
    expect(destroy).toHaveBeenCalledOnce()
  })
})

describe('progressTracker', () => {
  it('samler fremdrift for alle filene i prosent', () => {
    const seen: number[] = []
    const cb = progressTracker((p) => seen.push(p))
    cb({ status: 'progress', file: 'a', loaded: 50, total: 100 })
    cb({ status: 'progress', file: 'b', loaded: 0, total: 100 })
    cb({ status: 'progress', file: 'b', loaded: 100, total: 100 })
    cb({ status: 'done', file: 'a' })
    expect(seen).toEqual([50, 25, 75])
  })
})

describe('flere tråder (COEP)', () => {
  it('trådskriptene har egne adresser, så en fil lagret i nettleseren før COEP aldri brukes', () => {
    expect(ISOLATED).toMatch(/^\?.+/)
    expect(viteConfig).toContain("worker: { rolldownOptions: { output: { entryFileNames: 'assets/coep-[name]-[hash].js' } } }")
  })
  it('alle nettlesere på iPhone/iPad får én tråd; Safari på Mac, Chrome, Edge og Firefox får flere', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
    expect(isIos(mac + ' Version/18.0 Safari/605.1.15')).toBe(false)
    expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1')).toBe(true)
    expect(isIos(mac + ' Version/18.0 Safari/605.1.15', 5)).toBe(true) // iPad
    expect(isIos('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0')).toBe(false)
    expect(isIos('Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe(false)
  })
})
