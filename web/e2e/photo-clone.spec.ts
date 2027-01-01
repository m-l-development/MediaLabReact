import { expect, test, type Page } from '@playwright/test'
import { dock } from './dock'
import { png } from './png'

/** Photo – klonepensel: kopier fra ett sted i bildet til et annet, angre strøk, bruk, og angre i editoren. */
const dot = (page: Page, sel: string, u: number, v: number) => page.locator(sel).first().evaluate((el, [x, y]) => {
  const c = el as HTMLCanvasElement
  return [...c.getContext('2d')!.getImageData(Math.round(c.width * x!), Math.round(c.height * y!), 1, 1).data].slice(0, 3)
}, [u, v])
const red = (c: number[]) => c[0]! > 180 && c[1]! < 80
const CV = '[data-pd-clone-canvas] canvas'

test('dekker en flekk med piksler fra et annet sted', async ({ page }, info) => {
  // grønt bilde med en rød flekk til høyre
  await page.goto('/app/photo-design')
  await page.locator('input[data-pd-file]').setInputFiles({ name: 'flekk.png', mimeType: 'image/png', buffer: png(800, 800, (x, y) => (Math.hypot(x - 600, y - 400) < 50 ? [220, 20, 20, 255] : [30, 140, 60 + (x >> 4), 255])) })
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  const spot = () => dot(page, '[data-pd-wrap] canvas', 0.7, 0.5).then(red)
  await expect.poll(spot).toBe(true)
  await page.waitForTimeout(300)
  await dock(page, 'edit')
  await page.getByRole('button', { name: 'Motiv', exact: true }).click()
  await page.locator('[data-pd-clone-open]').click()
  const b = (await page.locator('[data-pd-clone-canvas]').boundingBox())!
  const at = (u: number, v: number): [number, number] => [b.x + b.width * u, b.y + b.height * v]
  expect(red(await dot(page, CV, 0.75, 0.5))).toBe(true)
  await page.mouse.click(...at(0.25, 0.5)) // kilden
  const stroke = async () => {
    await page.mouse.move(...at(0.68, 0.5))
    await page.mouse.down()
    for (const [u, v] of [[0.82, 0.46], [0.68, 0.5], [0.82, 0.54]] as const) await page.mouse.move(...at(u, v), { steps: 8 })
    await page.mouse.up()
  }
  await page.locator('[data-pd-clone] input[type="range"]').first().fill('160')
  await stroke()
  await page.screenshot({ path: `/tmp/clone-${info.project.name}.png` })
  expect(red(await dot(page, CV, 0.75, 0.5))).toBe(false)
  expect(await dot(page, CV, 0.75, 0.9)).toEqual([30, 140, 97]) // resten er urørt
  await page.locator('[data-pd-clone-undo]').click()
  expect(red(await dot(page, CV, 0.75, 0.5))).toBe(true)
  await stroke()
  await page.locator('[data-pd-clone-apply]').click()
  await expect(page.locator('[data-pd-clone]')).toHaveCount(0)
  // bildet fyller 80 % av lerretet midtstilt: flekken lå ved 0,1 + 0,75 · 0,8
  await expect.poll(spot).toBe(false)
  if (info.project.name === 'mobil') return
  await page.keyboard.press('Control+z')
  await expect.poll(spot).toBe(true)
})
