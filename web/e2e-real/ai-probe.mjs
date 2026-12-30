/** Prøver presisjon og antall tråder for Objekt og Merk på denne maskinen: node e2e-real/ai-probe.mjs webkit http://localhost:5192 */
import { chromium, devices, webkit } from '@playwright/test'

const [engine, url] = process.argv.slice(2)
const browser = await (engine === 'webkit' ? webkit : chromium).launch()
const LIMIT = 150_000

for (const [model, dtype, threads] of [
  ['ormbg', 'uint8', 1], ['ormbg', 'uint8', 2], ['ormbg', 'uint8', 3],
  ['ormbg', 'fp16', 1], ['ormbg', 'fp32', 1], ['ormbg', 'fp32', 2],
  ['sam', 'std', 1], ['sam', 'std', 2],
]) {
  const ctx = await browser.newContext(engine === 'webkit' ? devices['iPhone 13'] : {})
  const page = await ctx.newPage()
  await page.goto(`${url}/app/isolate-subject`, { timeout: 180_000 })
  const job = page.evaluate(async ([name, type, n]) => {
    const { loadTransformers } = await import('/app/src/services/ai/transformers.ts')
    const T = await loadTransformers()
    T.env.backends.onnx.wasm.numThreads = n
    const img = new T.RawImage(new Uint8ClampedArray(1024 * 1024 * 4).map((_, i) => (i * 7919) % 251), 1024, 1024, 4)
    let run
    const t0 = performance.now()
    if (name === 'ormbg') {
      const p = await T.pipeline('background-removal', 'onnx-community/ormbg-ONNX', { device: 'wasm', dtype: type })
      run = () => p(img)
    } else {
      const m = await T.SamModel.from_pretrained('Xenova/slimsam-77-uniform', {})
      const proc = await T.AutoProcessor.from_pretrained('Xenova/slimsam-77-uniform', {})
      run = async () => m.get_image_embeddings(await proc(img))
    }
    const ut = [((performance.now() - t0) / 1000).toFixed(1)]
    for (let i = 0; i < 3; i++) { const t = performance.now(); await run(); ut.push(((performance.now() - t) / 1000).toFixed(1)) }
    return `lasting ${ut[0]} s, kjøringer ${ut.slice(1).join(' / ')} s, kjerner ${navigator.hardwareConcurrency}, isolert ${crossOriginIsolated}`
  }, [model, dtype, threads]).catch((e) => `FEIL ${String(e).slice(0, 200)}`)
  const res = await Promise.race([job, new Promise((r) => setTimeout(() => r(`HENGER (over ${LIMIT / 1000} s)`), LIMIT))])
  console.log('PROBE', engine, model, dtype, `${threads} tråd(er):`, res)
  await ctx.close().catch(() => undefined)
}
await browser.close()
