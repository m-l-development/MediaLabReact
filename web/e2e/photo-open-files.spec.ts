import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { png } from './png'

/** Photo – åpne HEIC, PDF og Photoshop-filer (PSD). */
const at = (n: string) => join(import.meta.dirname, 'fixtures', n)
const editor = (page: Page) => page.locator('[data-pd-view="edit"]')
const layers = (page: Page) => page.locator('[data-layer]')

async function openHome(page: Page, name: string) {
  await page.goto('/app/photo-design')
  const ch = page.waitForEvent('filechooser')
  await page.locator('[data-pd-open-file]').click()
  await (await ch).setFiles(at(name))
}
/** Fargen midt i lerretet ved andelene (x, y). */
async function color(page: Page, x: number, y: number): Promise<number[]> {
  return page.locator('[data-pd-wrap] canvas').first().evaluate((el, [u, v]) => {
    const c = el as HTMLCanvasElement
    return [...c.getContext('2d')!.getImageData(Math.round(c.width * u!), Math.round(c.height * v!), 1, 1).data].slice(0, 3)
  }, [x, y])
}
const near = (a: number[], b: number[], d = 12) => a.every((v, i) => Math.abs(v - b[i]!) <= d)
async function hasColor(page: Page, x: number, y: number, c: number[]) {
  await expect.poll(async () => near(await color(page, x, y), c), { message: `${x},${y} skulle vært ${c}` }).toBe(true)
}

test('PSD fra startsiden: nytt prosjekt med lagene på plass, og de er der etter omlasting', async ({ page }) => {
  await openHome(page, 'lag.psd')
  await expect(editor(page)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Noen effekter fra Photoshop følger ikke med', { exact: false })).toBeVisible()
  const check = async () => {
    await hasColor(page, 0.9, 0.9, [240, 240, 240])
    await hasColor(page, 0.08, 0.2, [248, 120, 120]) // rød i halvt gjennomsiktig gruppe
    await hasColor(page, 0.25, 0.2, [124, 60, 187]) // blå klippet til den røde
    await hasColor(page, 0.4, 0.2, [240, 240, 240]) // utenfor klippemasken
    await hasColor(page, 0.55, 0.65, [0, 240, 0]) // multiplisert, innenfor masken
    await hasColor(page, 0.7, 0.65, [240, 240, 240]) // maskert bort
  }
  await check()
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-open-project]').first().click()
  await expect(editor(page)).toBeVisible()
  await check()
})

test('PDF med flere sider: velg side; siden blir et eget prosjekt i A4', async ({ page }) => {
  await openHome(page, 'to-sider.pdf')
  await page.locator('[data-pd-pdf-page="2"]').click()
  await expect(page.locator('[data-pd-pdf-page="2"] img')).toBeVisible()
  await page.locator('[data-pd-open-ok]').click()
  await expect(editor(page)).toBeVisible()
  await hasColor(page, 0.9, 0.9, [230, 179, 26])
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.goto('/app/photo-design')
  await expect(page.locator('[data-project]').getByText('2480 × 3508')).toBeVisible()
})

test('i et åpent prosjekt: HEIC, PDF-sider og PSD settes inn, og «Avbryt» endrer ingenting', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'laglisten ligger i et panel som lukkes')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/app/photo-design')
  await page.locator('input[data-pd-file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png(60, 40, () => [10, 20, 30, 255]) })
  await expect(editor(page)).toBeVisible()
  await expect(layers(page)).toHaveCount(1)
  const n0 = 1
  const input = page.locator('input[data-pd-file]')
  await input.setInputFiles(at('bilde.heic'))
  await expect(layers(page)).toHaveCount(n0 + 1, { timeout: 20_000 })
  await hasColor(page, 0.3, 0.5, [200, 30, 30])
  await hasColor(page, 0.7, 0.5, [30, 60, 200])
  await input.setInputFiles(at('to-sider.pdf'))
  await expect(page.locator('[data-pd-open-dialog]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-pd-open-dialog]')).toHaveCount(0)
  await expect(layers(page)).toHaveCount(n0 + 1)
  await input.setInputFiles(at('to-sider.pdf'))
  await page.locator('[data-pd-pdf-page="2"]').click()
  await page.locator('[data-pd-open-ok]').click()
  await expect(layers(page)).toHaveCount(n0 + 3)
  await input.setInputFiles(at('lag.psd'))
  await page.locator('[data-pd-psd-image]').click()
  await expect(layers(page)).toHaveCount(n0 + 4)
  await hasColor(page, 0.5, 0.5, [12, 34, 56])
  // en ødelagt fil gir en forklaring, ikke et tomt lag
  await input.setInputFiles({ name: 'feil.pdf', mimeType: 'application/pdf', buffer: Buffer.from('ikke en pdf') })
  await expect(page.getByText('Filen kunne ikke leses.')).toBeVisible()
  await expect(layers(page)).toHaveCount(n0 + 4)
  expect(errors).toEqual([])
})

test('endringer mens en PSD åpnes, blir med i det gamle prosjektet, og Delete virker ikke bak dialogen', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'laglisten ligger i et panel som lukkes')
  await page.goto('/app/photo-design')
  const input = page.locator('input[data-pd-file]')
  await input.setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png(60, 40, () => [10, 20, 30, 255]) })
  await expect(layers(page)).toHaveCount(1)
  await layers(page).first().click()
  await input.setInputFiles(at('lag.psd'))
  await expect(page.locator('[data-pd-open-dialog]')).toBeVisible()
  await page.keyboard.press('Delete')
  await expect(layers(page)).toHaveCount(1)
  // en stor fil: hvert lag bruker tid
  await page.evaluate(() => {
    const f = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...a) { setTimeout(() => f.apply(this, a), 500) }
  })
  await page.locator('[data-pd-psd-layers]').click()
  await page.getByRole('button', { name: 'Tekst', exact: true }).first().click()
  await expect(layers(page)).toHaveCount(2)
  await expect(page.getByText('Noen effekter fra Photoshop følger ikke med', { exact: false })).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.goto('/app/photo-design')
  await expect(page.locator('[data-pd-open-project]')).toHaveCount(2)
  await page.locator('[data-pd-open-project]').nth(1).click()
  await expect(layers(page)).toHaveCount(2)
})
