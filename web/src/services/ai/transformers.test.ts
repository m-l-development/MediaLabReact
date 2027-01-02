import { describe, expect, it, vi } from 'vitest'
import viteConfig from '../../../vite.config.ts?raw'
import { hasWebGpu, ISOLATED, isIos, keepStored, modelStore, progressTracker } from './transformers'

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

describe('modellene i nettleseren', () => {
  const memory = (full = false) => {
    const files = new Map<string, Response>()
    const open = vi.fn(async (_name: string) => ({
      match: async (u: string) => files.get(u)?.clone(),
      put: async (u: string, r: Response) => { if (full) throw new DOMException('fullt', 'QuotaExceededError'); files.set(u, r) },
    }) as unknown as Cache)
    return { open, files }
  }
  const url = (id: string, f: string) => `https://huggingface.co/${id}/resolve/main/${f}`

  it('en fil som er lagret, vises ikke som en nedlasting; en ny fil gjør det', async () => {
    const all = memory()
    const s = modelStore(all)
    expect(await s.match(url('x/a', 'onnx/model.onnx'))).toBeUndefined()
    const seen: number[] = []
    const first = progressTracker((p) => seen.push(p))
    first({ status: 'progress', name: 'x/a', file: 'onnx/model.onnx', loaded: 50, total: 100 })
    await s.put(url('x/a', 'onnx/model.onnx'), new Response('modell'))
    expect(seen).toEqual([50])
    // samme navn som transformers.js selv brukte: det som alt er lastet ned, gjelder fortsatt
    expect(all.open).toHaveBeenCalledWith('transformers-cache')

    expect(await (await s.match(url('x/a', 'onnx/model.onnx')))?.text()).toBe('modell')
    await s.match(url('x/b', 'onnx/model.onnx'))
    const again: number[] = []
    const cb = progressTracker((p) => again.push(p))
    cb({ status: 'progress', name: 'x/a', file: 'onnx/model.onnx', loaded: 50, total: 100 })
    cb({ status: 'progress', name: 'x/a', file: 'onnx/model.onnx', loaded: 100, total: 100 })
    expect(again).toEqual([0])
    // en annen modell med samme filnavn er ikke lagret
    cb({ status: 'progress', name: 'x/b', file: 'onnx/model.onnx', loaded: 30, total: 100 })
    expect(again).toEqual([0, 30])
    // vår egen modellfil ligger uten undermappe, og navnet kommer da med skråstrek foran
    await s.put('https://app.test/app/ai/personer-1.onnx', new Response('p'))
    await s.match('https://app.test/app/ai/personer-1.onnx')
    const own: number[] = []
    progressTracker((p) => own.push(p))({ status: 'progress', name: 'ai', file: '/personer-1.onnx', loaded: 100, total: 100 })
    expect(own).toEqual([0])
  })
  it('full disk eller stengt lager stopper ikke AI-en, men meldes i konsollen', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(modelStore(memory(true)).put(url('x/c', 'm.onnx'), new Response('a'))).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
    const closed = { open: async () => { throw new DOMException('stengt', 'SecurityError') } }
    expect(await modelStore(closed).match(url('x/c', 'm.onnx'))).toBeUndefined()
    expect(await modelStore(undefined).match(url('x/c', 'm.onnx'))).toBeUndefined()
    warn.mockRestore()
  })
  it('ber nettleseren beholde det lagrede én gang, og bare når det trengs', async () => {
    const persist = vi.fn(async () => true)
    keepStored({ persisted: async () => false, persist })
    keepStored({ persisted: async () => false, persist })
    await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce())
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
