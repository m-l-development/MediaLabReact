import fs from 'node:fs'
import { test } from '@playwright/test'
const DIR = process.env.ML_BILDER ?? ''
test('probe', async ({ page }) => {
  test.setTimeout(1_500_000)
  page.on('pageerror', (e) => console.log('FEIL', e.message))
  await page.goto('/app/isolate-subject')
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.jpg'))) {
    const b64 = fs.readFileSync(`${DIR}/${f}`).toString('base64')
    const r = await page.evaluate(async (b) => {
      const at = '/app/src/features/isolate-subject/engine/'
      const { Segmenter } = await import(/* @vite-ignore */ at + 'segmenter.ts')
      const { loadTransformers } = await import(/* @vite-ignore */ '/app/src/services/ai/transformers.ts')
      const w = window as any
      const seg = (w.seg ??= new Segmenter())
      const T = await loadTransformers()
      const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b)).blob())
      const k = 1024 / Math.max(bmp.width, bmp.height)
      const src = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) })
      const W = src.width, H = src.height
      const sg = src.getContext('2d')!; sg.imageSmoothingQuality = 'high'; sg.drawImage(bmp, 0, 0, W, H)
      const nop = () => undefined
      const png = (a: Uint8ClampedArray) => {
        const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d')!, d = g.createImageData(W, H)
        for (let i = 0; i < a.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = a[i]!; d.data[i * 4 + 3] = 255 }
        g.putImageData(d, 0, 0)
        return c.toDataURL('image/webp', 0.8).split(',')[1]
      }
      const out: Record<string, string> = {}, tid: Record<string, number> = {}
      const time = async (n: string, f: () => Promise<Uint8ClampedArray | null>) => { const t = performance.now(); const a = await f(); tid[n] = Math.round(performance.now() - t); if (a) out[n] = png(a); return a }
      const o = (await time('ormbg', () => seg.removeBackground('fine', src, nop, nop, src, true)))!
      await time('modnet', () => seg.removeBackground('fast', src, nop, nop, src, true))
      await time('folk', () => seg.people(T, src, W, H, nop))
      // folk i ruter: 3 x 2 halve ruter
      await time('folkruter', async () => {
        const a = new Uint8ClampedArray(W * H), s = Math.round(Math.min(W, H) / 2)
        for (let y = 0; y < H; y += s / 2) for (let x = 0; x < W; x += s / 2) {
          const X = Math.round(Math.min(x, W - s)), Y = Math.round(Math.min(y, H - s))
          const c = Object.assign(document.createElement('canvas'), { width: s, height: s }); c.getContext('2d')!.drawImage(src, -X, -Y)
          const q = await seg.people(T, c, s, s, nop)
          for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) a[(Y + j) * W + X + i] = Math.max(a[(Y + j) * W + X + i]!, q[j * s + i])
          if (x + s >= W) break
        }
        return a
      })
      const u = (await time('sluttmaske', () => seg.cutout('subject', src, nop, nop)))!
      // SAM: punkter inni det modellen er sikrest på, spredt
      const pts: { x: number; y: number; label: 0 | 1 }[] = []
      const cand: [number, number, number][] = []
      const R = 10
      for (let y = R; y < H - R; y += 6) for (let x = R; x < W - R; x += 6) {
        let m = 255
        for (const [dx, dy] of [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]]) m = Math.min(m, o[(y + dy!) * W + x + dx!]!)
        if (m > 200) cand.push([x, y, m])
      }
      while (pts.length < 6 && cand.length) {
        let best = cand[0]!, bd = -1
        for (const c of cand) { const d = pts.length ? Math.min(...pts.map((p) => Math.hypot(p.x * W - c[0], p.y * H - c[1]))) : 1e4 - Math.hypot(c[0] - W / 2, c[1] - H / 2); if (d > bd) { bd = d; best = c } }
        pts.push({ x: best[0] / W, y: best[1] / H, label: 1 })
      }
      if (pts.length) {
        await time('sam1', () => seg.samMask(src, { points: pts.slice(0, 1) }, [], nop, nop, true))
        await time('sam3', () => seg.samMask(src, { points: pts.slice(0, 3) }, [], nop, nop, true))
        await time('sam6', () => seg.samMask(src, { points: pts }, [], nop, nop, true))
      }
      await time('kant', async () => seg.edge(src, u, nop, nop))
      return { out, tid, pts }
    }, b64)
    console.log(`TID ${f} ${JSON.stringify(r.tid)} ${JSON.stringify(r.pts)}`)
    for (const [n, v] of Object.entries(r.out)) console.log(`MASKE ${f.slice(0, -4)}_${n} ${v}`)
  }
})
