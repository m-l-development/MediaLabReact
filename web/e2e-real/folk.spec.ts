import fs from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * Hovedmotivet i bilder av folk, med ekte modeller. Bildene hentes når testen kjøres (COCO, ligger ikke i repoet):
 * ML_FOLK = mappen med jpg-filene. For hvert bilde skrives tiden og et lite før/etter-bilde i loggen: bildet, Objekt-modellen
 * alene med hard kant (slik det var) og modellene sammen med kant etter bildet, foran en ensfarget flate.
 */
const DIR = process.env.ML_FOLK ?? ''
const IDS = (process.env.ML_FOLK_ID ?? '000036 000110 000165 000241 000294 000326 000328 000389 000395 000436 000446 000459 000474 000510 000529 000536').split(' ').map((id) => `000000${id}`)
/** Skarpe bilder i full størrelse (skarp-*.jpg), der kantene synes best. */
const SHARP = DIR ? fs.readdirSync(DIR).filter((f) => f.startsWith('skarp-')).map((f) => f.slice(0, -4)) : []

test('folk klippes ut helt', async ({ page }) => {
  test.skip(!DIR, 'ML_FOLK er ikke satt')
  test.setTimeout(1_500_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto('/app/isolate-subject')
  const share: number[] = []
  for (const id of [...IDS, ...SHARP]) {
    const b64 = fs.readFileSync(`${DIR}/${id}.jpg`).toString('base64')
    const r = await page.evaluate(async (b) => {
      const at = '/app/src/features/'
      const { AiSegmenter } = await import(/* @vite-ignore */ at + 'isolate-subject/engine/segment-client.ts')
      const { cutWith } = await import(/* @vite-ignore */ at + 'photo-design/engine/front.ts')
      const { matted } = await import(/* @vite-ignore */ at + 'isolate-subject/engine/matte.ts')
      const w = window as unknown as { seg?: InstanceType<typeof AiSegmenter> }
      const seg = (w.seg ??= new AiSegmenter())
      const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b)).blob())
      const mk = (W: number, H: number) => Object.assign(document.createElement('canvas'), { width: W, height: H })
      const src = mk(bmp.width, bmp.height)
      src.getContext('2d')!.drawImage(bmp, 0, 0)
      const nop = () => undefined
      const t0 = performance.now()
      const old: Uint8ClampedArray = await seg.removeBackground('fine', src, nop, nop)
      const t1 = performance.now()
      const neu: Uint8ClampedArray = await seg.removeBackground('subject', src, nop, nop)
      const t2 = performance.now()
      const fine = matted.has(neu)
      const mask = (a: Uint8ClampedArray, f: (v: number) => number) => {
        const c = mk(src.width, src.height), g = c.getContext('2d')!, d = g.createImageData(c.width, c.height)
        for (let i = 0; i < a.length; i++) d.data[i * 4 + 3] = f(a[i]!)
        g.putImageData(d, 0, 0)
        return c
      }
      const hard = (v: number) => { const t = Math.max(0, Math.min(1, (v / 255 - 0.4) / 0.35)); return Math.round(255 * t * t * (3 - 2 * t)) }
      const on = (m: HTMLCanvasElement) => {
        const c = mk(src.width, src.height), g = c.getContext('2d')!
        g.drawImage(src, 0, 0)
        g.globalCompositeOperation = 'destination-in'
        g.drawImage(m, 0, 0, c.width, c.height)
        g.globalCompositeOperation = 'destination-over'
        g.fillStyle = '#e8503a'
        g.fillRect(0, 0, c.width, c.height)
        return c
      }
      const over = (m: HTMLCanvasElement) => {
        const c = mk(src.width, src.height), g = c.getContext('2d')!
        g.fillStyle = '#e8503a'
        g.fillRect(0, 0, c.width, c.height)
        g.drawImage(m, 0, 0)
        return c
      }
      const nm = mask(neu, (v) => v)
      if (fine) matted.add(nm)
      const clean: HTMLCanvasElement = cutWith(src, nm)
      const S = mk(src.width * 3, src.height), g = S.getContext('2d')!
      ;[src, on(mask(old, hard)), over(clean)].forEach((c, i) => g.drawImage(c, i * src.width, 0))
      let a = 0, n = 0
      for (let i = 0; i < neu.length; i++) { if (old[i]! > 127) a++; if (neu[i]! > 127) n++ }
      return { s: [t1 - t0, t2 - t1].map((v) => +(v / 1000).toFixed(1)), old: a / old.length, neu: n / neu.length, img: S.toDataURL('image/jpeg', 0.8), fine, masks: [mask(old, hard).toDataURL('image/webp', 0.8), clean.toDataURL('image/webp', 0.92)] }
    }, b64)
    share.push(r.neu)
    expect(r.fine, `${id}: kantmodellen ble brukt`).toBe(true)
    console.log(`FOLK ${id} objekt ${r.s[0]} s ${(r.old * 100).toFixed(1)} %, sammen ${r.s[1]} s ${(r.neu * 100).toFixed(1)} %\nBILDE folk_${id} ${r.img}`)
    r.masks.forEach((m, i) => console.log(`MASKE ${i ? 'ny' : 'gammel'} ${id} ${m.split(',')[1]}`))
  }
  expect(share.every((v) => v > 0.02 && v < 0.98)).toBe(true)
  expect(errors).toEqual([])
})
