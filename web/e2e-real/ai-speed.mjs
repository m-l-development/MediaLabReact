/**
 * Måler AI-verktøyene med ekte modeller: tid til resultat, lengste frys i siden og masken som kom ut.
 * Sammenligner to kjørende utgaver av appen (f.eks. main og en gren) på samme maskin, nettleser og bilde.
 *   node e2e-real/ai-speed.mjs chromium for=http://localhost:5191 etter=http://localhost:5192
 */
import fs from 'node:fs'
import path from 'node:path'
import { chromium, devices, webkit } from '@playwright/test'

const [engine, ...targets] = process.argv.slice(2)
const PHOTO = path.join(import.meta.dirname, '..', '..', 'media-lab', 'public', 'images', 'fredag.jpeg')
const RUN_MS = 240_000

const browser = await (engine === 'webkit' ? webkit : chromium).launch()

async function bigPhoto() {
  // et bilde fra en telefon er rundt 11–12 megapiksler
  const page = await browser.newPage()
  const b64 = await page.evaluate(async (data) => {
    const img = new Image()
    img.src = `data:image/jpeg;base64,${data}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = 3000
    c.height = 3750
    const g = c.getContext('2d')
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]
  }, fs.readFileSync(PHOTO).toString('base64'))
  await page.close()
  return Buffer.from(b64, 'base64')
}

async function run(page) {
  return page.evaluate(async (max) => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    const t0 = performance.now()
    document.querySelector('[data-run]').click()
    await wait(50)
    while (document.querySelector('[data-run-status]') && performance.now() - t0 < max) await wait(20)
    const t1 = performance.now()
    await wait(1500)
    const gaps = window.mlGaps.filter((x) => x[0] > t0).map((x) => x[1])
    const c = document.querySelector('main canvas')
    const s = document.createElement('canvas')
    s.width = 300
    s.height = 375
    const g = s.getContext('2d')
    g.drawImage(c, 0, 0, 300, 375)
    const d = g.getImageData(0, 0, 300, 375).data
    const alpha = []
    for (let i = 3; i < d.length; i += 4) alpha.push(d[i])
    return { sek: +((t1 - t0) / 1000).toFixed(1), frysMs: Math.round(Math.max(0, ...gaps)), feil: document.querySelector('[role=alert]')?.textContent ?? '', alpha }
  }, RUN_MS)
}

const photo = await bigPhoto()
const masks = {}
for (const t of targets) {
  const [name, url] = t.split('=')
  for (const kind of ['person', 'object']) {
    const ctx = await browser.newContext(engine === 'webkit' ? devices['Desktop Safari'] : { viewport: { width: 1440, height: 950 } })
    const page = await ctx.newPage()
    await page.addInitScript(() => {
      window.mlGaps = []
      let last = performance.now()
      const f = () => { const n = performance.now(); if (n - last > 50) window.mlGaps.push([n, n - last]); last = n; requestAnimationFrame(f) }
      requestAnimationFrame(f)
    })
    await page.goto(`${url}/app/isolate-subject`, { timeout: 180_000 })
    await page.locator('input[type=file]').first().setInputFiles({ name: 'bilde.jpg', mimeType: 'image/jpeg', buffer: photo })
    await page.getByRole('button', { name: 'Hopp over' }).click()
    await page.locator(`[data-target="${kind}"]`).click()
    for (const n of [1, 2, 3]) {
      const { alpha, ...r } = await run(page)
      masks[`${name}-${kind}`] = alpha
      console.log(engine, name, kind, n === 1 ? 'første gang (med nedlasting)' : `gang ${n}`, JSON.stringify(r))
    }
    await ctx.close()
  }
}
const names = targets.map((t) => t.split('=')[0])
if (names.length === 2) {
  for (const kind of ['person', 'object']) {
    const [a, b] = names.map((n) => masks[`${n}-${kind}`])
    const diff = a.map((v, i) => Math.abs(v - b[i]))
    console.log(engine, 'forskjell i masken', kind, `snitt ${(diff.reduce((x, y) => x + y, 0) / diff.length).toFixed(2)} av 255, tydelig ulike piksler ${((100 * diff.filter((v) => v > 64).length) / diff.length).toFixed(2)} %`)
  }
}

// hvor mye flere tråder hjelper på denne maskinen (standard i ONNX Runtime er halvparten av kjernene, høyst 4)
if (engine !== 'webkit') {
  const url = targets.at(-1).split('=')[1]
  for (const threads of [1, 2, 4]) {
    const page = await browser.newPage()
    await page.goto(`${url}/app/isolate-subject`)
    console.log(engine, 'tråder', threads, await page.evaluate(async (n) => {
      const { loadTransformers } = await import('/app/src/services/ai/transformers.ts')
      const T = await loadTransformers()
      T.env.backends.onnx.wasm.numThreads = n
      const p = await T.pipeline('background-removal', 'onnx-community/ormbg-ONNX', { device: 'wasm', dtype: 'uint8' })
      const img = new T.RawImage(new Uint8ClampedArray(1024 * 1024 * 4).fill(90), 1024, 1024, 4)
      await p(img)
      const t = performance.now()
      await p(img)
      return `${((performance.now() - t) / 1000).toFixed(1)} s, kjerner ${navigator.hardwareConcurrency}, isolert ${crossOriginIsolated}`
    }, threads))
    await page.close()
  }
}
await browser.close()
