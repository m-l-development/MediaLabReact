import fs from 'node:fs'
import { test } from '@playwright/test'

test('probe', async ({ page }) => {
  test.setTimeout(1_500_000)
  page.on('console', (m) => m.type() === 'error' && console.log('KONSOLL', m.text().slice(0, 300)))
  await page.goto('/app/isolate-subject')
  for (const f of fs.readdirSync('/tmp/hi')) {
    const b64 = fs.readFileSync('/tmp/hi/' + f).toString('base64')
    const r = await page.evaluate(async (b) => {
      const at = '/app/src/features/'
      const { AiSegmenter } = await import(/* @vite-ignore */ at + 'isolate-subject/engine/segment-client.ts')
      const w = window as any
      const seg = (w.seg ??= new AiSegmenter())
      const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b)).blob())
      const mk = (W: number, H: number) => Object.assign(document.createElement('canvas'), { width: W, height: H })
      const src = mk(bmp.width, bmp.height)
      src.getContext('2d')!.drawImage(bmp, 0, 0)
      const nop = () => undefined
      const S = 1024 / Math.max(src.width, src.height), sw = Math.round(src.width * S), sh = Math.round(src.height * S)
      const gray = (a: ArrayLike<number>, W: number, H: number, sw: number, sh: number) => {
        const c = mk(W, H), g = c.getContext('2d')!, d = g.createImageData(W, H)
        for (let i = 0; i < W * H; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = a[i]!; d.data[i * 4 + 3] = 255 }
        g.putImageData(d, 0, 0)
        const s = mk(sw, sh)
        s.getContext('2d')!.drawImage(c, 0, 0, sw, sh)
        return s
      }
      const o = await seg.removeBackground('fine', src, nop, nop)
      const t1 = performance.now()
      const n = await seg.removeBackground('subject', src, nop, nop)
      const t2 = performance.now()
      const O = gray(o, src.width, src.height, sw, sh), N = gray(n, src.width, src.height, sw, sh)
      const out: Record<string, string> = { o: O.toDataURL(), n: N.toDataURL() }
      const info: string[] = [`${src.width}x${src.height}`, `sammen ${Math.round(t2 - t1)} ms`]
      for (const [R, long] of [[12, 1024], [20, 1024], [32, 1024], [20, 704]] as const) try {
        const repo = 'Xenova/vitmatte-small-composition-1k'
        const S = long / Math.max(src.width, src.height), sw = Math.round(src.width * S), sh = Math.round(src.height * S)
        const N = gray(n, src.width, src.height, sw, sh)
        const T = w.T ??= await import(/* @vite-ignore */ '/vendor/transformers-3.5.1/transformers.min.js')
        T.env.allowLocalModels = false
        const m = (w[repo] ??= { p: await T.AutoProcessor.from_pretrained(repo), m: await T.VitMatteForImageMatting.from_pretrained(repo, { dtype: 'q8' }) })
        const small = mk(sw, sh), sg = small.getContext('2d')!
        sg.drawImage(src, 0, 0, sw, sh)
        const rgb = sg.getImageData(0, 0, sw, sh).data
        // usikkert felt: 12 px rundt kanten
        const a = N.getContext('2d')!.getImageData(0, 0, sw, sh).data, tri = new Uint8ClampedArray(sw * sh)
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
          let lo = 255, hi = 0
          for (let v = -R; v <= R; v += R / 4) for (let u = -R; u <= R; u += R / 4) {
            const q = a[(Math.max(0, Math.min(sh - 1, y + v)) * sw + Math.max(0, Math.min(sw - 1, x + u))) * 4]!
            if (q < lo) lo = q
            if (q > hi) hi = q
          }
          tri[y * sw + x] = lo > 230 ? 255 : hi < 25 ? 0 : 128
        }
        const img = new T.RawImage(new Uint8ClampedArray(rgb), sw, sh, 4).rgb()
        const tr = new T.RawImage(tri, sw, sh, 1)
        const t = performance.now()
        const inp = await m.p(img, tr)
        const { alphas } = await m.m(inp)
        const [, , ah, aw] = alphas.dims, al = alphas.data as Float32Array, A = new Uint8ClampedArray(sw * sh)
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) A[y * sw + x] = Math.round(255 * al[y * aw + x]!)
        info.push(`${R} ${long} ${Math.round(performance.now() - t)} ms ${aw}x${ah}`)
        out[`r${R}_${long}`] = gray(A, sw, sh, sw, sh).toDataURL()
      } catch (e) { info.push(R + ' FEIL ' + String(e).slice(0, 200)) }
      const big = Math.min(1, 1800 / Math.max(src.width, src.height)), B = mk(Math.round(src.width * big), Math.round(src.height * big))
      B.getContext('2d')!.drawImage(src, 0, 0, B.width, B.height)
      return { info, out, img: B.toDataURL('image/jpeg', 0.88) }
    }, b64)
    const id = f.replace('.jpg', '')
    console.log(`PROBE ${id} ${r.info.join(' | ')}`)
    console.log(`BILDE ${id} ${r.img}`)
    for (const [k, v] of Object.entries(r.out)) console.log(`RAA ${k} ${id} ${v.split(',')[1]}`)
  }
})
