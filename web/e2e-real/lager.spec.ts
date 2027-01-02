import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, expect, test, webkit } from '@playwright/test'

test.use({ channel: undefined, launchOptions: {} })

test('probe lager', async () => {
  test.setTimeout(1_200_000)
  const W = process.env.ML_MOTOR === 'webkit'
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-'))
  const img = fs.readFileSync(path.join(import.meta.dirname, '../../media-lab/public/images/mockups/iphone-hand.jpg')).toString('base64')
  for (const round of ['første', 'andre', 'ny nettleser']) {
    const ctx = await (W ? webkit.launchPersistentContext(dir, { channel: undefined }) : chromium.launchPersistentContext(dir, { channel: 'chrome' }))
    const page = await ctx.newPage()
    const urls: string[] = []
    ctx.on('request', (r) => { if (/huggingface|hf\.co|\/ai\//.test(r.url())) urls.push(r.url().replace(/\?.*/, '').slice(-90)) })
    page.on('console', (m) => /warn|error/.test(m.type()) && console.log('KONSOLL', m.text().slice(0, 300)))
    await page.goto('http://localhost:5182/app/isolate-subject')
    const r = await page.evaluate(async (b) => {
      const { AiSegmenter } = await import(/* @vite-ignore */ '/app/src/features/isolate-subject/engine/segment-client.ts' as string)
      const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b)).blob())
      const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height })
      c.getContext('2d')!.drawImage(bmp, 0, 0)
      const out: string[] = []
      for (let i = 0; i < 2; i++) {
        const seg = new AiSegmenter(), ph: string[] = []
        const t = performance.now()
        try {
          await seg.removeBackground('people', c, (p: string) => ph.push(p), (n: number) => { if (!ph.at(-1)?.includes('%') || n === 100) ph.push(n + '%') })
        } catch (e) { ph.push('FEIL ' + String(e)) }
        seg.dispose()
        out.push(`${Math.round(performance.now() - t)} ms ${ph.join(' ')}`)
      }
      const keys: string[] = []
      for (const n of await caches.keys()) for (const q of await (await caches.open(n)).keys()) {
        const v = await (await caches.open(n)).match(q)
        keys.push(`${n} ${q.url.slice(-70)} ${v ? (await v.arrayBuffer()).byteLength : 'mangler'} vary=${v?.headers.get('vary')}`)
      }
      const est = await navigator.storage?.estimate?.()
      return { out, keys, est: `${est?.usage} av ${est?.quota}`, persisted: await navigator.storage?.persisted?.() }
    }, img)
    console.log(`LAGER ${round}\n  ${r.out.join('\n  ')}\n  nett ${urls.length}:\n    ${urls.join('\n    ')}\n  lager:\n    ${r.keys.join('\n    ')}\n  plass ${r.est} varig=${r.persisted}`)
    await ctx.close()
  }
  expect(true).toBe(true)
})
