import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { dock } from './dock'

/**
 * Fotomalene: brukeren bytter til sitt eget bilde, motivet klippes ut, og tittelen legger seg bak det. AI-modellen er byttet
 * ut med et ferdig utklipp her (ingen nedlasting i testene); resten er den ekte flyten. Teksten skal være lett å lese
 * etterpå, byttet er ett angresteg, og prosjektet ser likt ut når det åpnes igjen.
 */
const IMG = (n: string) => fs.readFileSync(new URL(`../public/maler/${n}.webp`, import.meta.url))
const CUTS = fs.readdirSync(new URL('../public/maler/', import.meta.url)).filter((f) => f.endsWith('-f.webp')).map((f) => f.slice(0, -7))

async function open(page: Page, id: string, cut: string | null) {
  await page.route('**/photo-design/engine/cutout.ts*', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: `export class PhotoCutout {
      async run(src) {
        window.__cutRuns = (window.__cutRuns || 0) + 1
        const n = window.__cut === undefined ? ${JSON.stringify(cut)} : window.__cut
        if (!n) return null
        const b = await createImageBitmap(await (await fetch('/app/maler/' + n + '-f.webp')).blob())
        const c = document.createElement('canvas'); c.width = src.width; c.height = src.height
        c.getContext('2d').drawImage(b, 0, 0, c.width, c.height)
        return c
      }
      // «Velg objekt»: en firkant rundt punktet
      select(image, x, y) {
        const m = new Uint8ClampedArray(image.width * image.height), r = image.width * 0.2
        for (let b = 0; b < image.height; b++) for (let a = 0; a < image.width; a++) if (Math.abs(a - x) < r && Math.abs(b - y) < r) m[b * image.width + a] = 255
        return Promise.resolve(m)
      }
      edge(image, mask) { return Promise.resolve(mask) }
      cancel() {}
      dispose() {}
    }`,
  }))
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  const it = page.locator(`[data-tpl-picker] [data-tpl-item="${id}"]`)
  await it.scrollIntoViewIfNeeded()
  await it.click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  await expect(page.locator('[data-layer]').filter({ hasText: 'Motiv foran teksten' })).toHaveCount(1)
}
async function swap(page: Page, name: string) {
  await dock(page, 'layers')
  await page.locator('[data-layer]').filter({ hasText: 'Bilde' }).last().click()
  const ch = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bytt bilde' }).click()
  const n = await page.evaluate(() => (window as unknown as { __cutRuns?: number }).__cutRuns ?? 0)
  await (await ch).setFiles({ name: 'eget.webp', mimeType: 'image/webp', buffer: IMG(name) })
  // knappen står på fra malens eget utklipp; det nye er først i gang når modellen er spurt på nytt
  await expect.poll(() => page.evaluate(() => (window as unknown as { __cutRuns?: number }).__cutRuns ?? 0)).toBe(n + 1)
}
const shot = (page: Page) => page.locator('[data-pd-wrap] canvas').first().evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'))
/** Valgene for tittelen (den største teksten) i lista på bildet. */
const depth = (page: Page, k: 'front' | 'behind' | 'off', text = 'Kaffe') => page.locator('[data-pd-depths] [data-pd-depth]').filter({ hasText: new RegExp(text, 'i') }).locator(`[data-pd-depth-set="${k}"]`)
/** Andelen bildepunkter som er tydelig forskjellige. */
const differs = (page: Page, a: string, b: string) => page.evaluate(async ([p, q]) => {
  const px = async (u: string) => {
    const i = await createImageBitmap(await (await fetch(u)).blob())
    const g = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d')!
    g.drawImage(i, 0, 0)
    return g.getImageData(0, 0, i.width, i.height).data
  }
  const [x, y] = [await px(p!), await px(q!)]
  let n = 0
  for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i]! - y[i]!) + Math.abs(x[i + 1]! - y[i + 1]!) + Math.abs(x[i + 2]! - y[i + 2]!) > 60) n++
  return n / (x.length / 4)
}, [a, b])
const behind = (page: Page) => depth(page, 'behind')
/** Står på, og blir stående etter at teksten er målt mot utklippet. */
async function stays(page: Page) {
  await expect(behind(page)).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(400)
  await expect(behind(page)).toHaveAttribute('aria-pressed', 'true')
}

test('eget bilde i en fotomal: tittelen står bak motivet, ett angresteg, av og på, lagres og åpnes likt', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.slow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const own = 'middag-5419303'
  await open(page, 'F-001', own)
  const first = await shot(page)
  await swap(page, own)
  await stays(page)
  await expect.poll(() => shot(page)).not.toBe(first)
  // foran, og bak igjen
  await depth(page, 'front').click()
  await expect(behind(page)).toHaveAttribute('aria-pressed', 'false')
  await behind(page).click()
  await stays(page)
  // lagret og åpnet igjen: samme bilde
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.waitForTimeout(500)
  await page.locator('[data-layer]').filter({ hasText: 'Etter gudstjenesten' }).first().click()
  const a = await shot(page)
  await page.reload()
  await page.locator('[data-project] button').first().click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-layer]').filter({ hasText: 'Etter gudstjenesten' }).first().click()
  await expect.poll(() => shot(page)).toBe(a)
  expect(errors).toEqual([])
})

test('byttet angres i ett steg, også når utklippet kom etterpå', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  const own = 'middag-5419303'
  await open(page, 'F-001', own)
  await page.locator('[data-layer]').filter({ hasText: 'Bilde' }).last().click()
  await page.waitForTimeout(400)
  const first = await shot(page)
  await swap(page, own)
  await stays(page)
  await page.locator('body').press('Control+z')
  await expect.poll(() => shot(page)).toBe(first)
})

test('uten tydelig motiv står teksten foran, med en kort beskjed', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await open(page, 'F-001', null)
  await swap(page, CUTS[2] as string)
  await expect(page.getByText('Fant ikke noe tydelig motiv i bildet. Teksten står foran.')).toBeVisible()
  await expect(behind(page)).toHaveAttribute('aria-pressed', 'false')
})

test('hver tekst har sitt eget valg: velg objekt, av, og det samme etter omlasting', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.slow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await open(page, 'F-001', 'middag-5419303')
  await page.locator('[data-layer]').filter({ hasText: 'Etter gudstjenesten' }).first().click()
  const own = page.locator('[data-pd-right] [data-pd-depth], [data-pd-depth]').first()
  await expect(own.locator('[data-pd-depth-set="front"]')).toHaveAttribute('aria-pressed', 'true')
  const a = await shot(page)
  // velg objektet selv: trykk i bildet, Bruk
  await own.locator('[data-pd-depth-pick]').click()
  const dlg = page.locator('[data-pd-mask="behind"]')
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('[data-mask-tool="select"]')).toHaveAttribute('aria-pressed', 'true')
  const cv = dlg.locator('[data-mask-canvas]')
  const b = (await cv.boundingBox())!
  await cv.click({ position: { x: b.width / 2, y: b.height * 0.8 } })
  await expect(dlg.locator('[data-mask-undo]')).toBeEnabled()
  await page.screenshot({ path: info.outputPath('velg.png') })
  await dlg.locator('[data-pd-mask-apply]').click()
  await expect(own.locator('[data-pd-depth-set="behind"]')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => shot(page)).not.toBe(a)
  await page.screenshot({ path: info.outputPath('valgt.png') })
  // merket i laglisten, og tittelen har fortsatt sitt eget valg
  await expect(page.locator('[data-pd-depth-tag="behind"]')).toHaveCount(2)
  // ett angresteg
  await page.locator('body').press('Control+z')
  await expect.poll(() => shot(page)).toBe(a)
  await page.locator('body').press('Control+Shift+z')
  await expect(page.locator('[data-pd-depth-tag="behind"]')).toHaveCount(2)
  // av
  await own.locator('[data-pd-depth-set="off"]').click()
  await expect(page.locator('[data-pd-depth-tag="off"]')).toHaveCount(1)
  // tittelen ser lik ut som før (motivet er nå bildets egne bildepunkter, ikke malens lagrede utklipp)
  await expect.poll(async () => differs(page, a, await shot(page))).toBeLessThan(0.002)
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.waitForTimeout(500)
  await page.reload()
  await page.locator('[data-project] button').first().click()
  await expect(page.locator('[data-pd-depth-tag="off"]')).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator('[data-pd-depth-tag="behind"]')).toHaveCount(1)
  expect(errors).toEqual([])
})
