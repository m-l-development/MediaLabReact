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
      select() { return Promise.resolve(null) }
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
const behind = (page: Page) => page.locator('[data-pd-behind]')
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
  await behind(page).click()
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
