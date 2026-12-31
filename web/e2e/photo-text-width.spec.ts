import { expect, test, type Page } from '@playwright/test'

/** Photo – fast tekstbredde: teksten brytes av seg selv, og siden av boksen endrer bredden uten å strekke bokstavene. */
/** Rammen rundt tekstens piksler i lerretet, som andel av lerretet. */
const ink = (page: Page) => page.locator('[data-pd-wrap] canvas').first().evaluate((el) => {
  const c = el as HTMLCanvasElement
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1
  const bg = [d[0]!, d[1]!, d[2]!]
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const i = (y * c.width + x) * 4
    if (Math.abs(d[i]! - bg[0]!) + Math.abs(d[i + 1]! - bg[1]!) + Math.abs(d[i + 2]! - bg[2]!) > 120) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  }
  return { w: (x1 - x0) / c.width, h: (y1 - y0) / c.height, x0: x0 / c.width, x1: x1 / c.width }
})

test('teksten brytes til bredden, dra i siden bryter på nytt, og bredden er lagret', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  await page.locator('[data-tpl-picker] [data-tpl="blank"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  await page.getByRole('button', { name: 'Tekst', exact: true }).first().click()
  await page.locator('[data-pd-text]').fill('Velkommen til gudstjeneste og kirkekaffe hver eneste søndag klokken elleve')
  await expect.poll(async () => (await ink(page)).w).toBeGreaterThan(0.95) // går utenfor lerretet
  await page.getByText('Fast tekstbredde').click()
  await expect.poll(async () => (await ink(page)).w).toBeLessThan(0.92)
  const a = await ink(page)
  expect(a.h).toBeGreaterThan(0.15)
  // dra høyre side innover: smalere boks, flere linjer, samme bokstavhøyde
  const h = page.locator('[data-pd-handle="edgeX10"]')
  const r = (await h.boundingBox())!
  const cv = (await page.locator('[data-pd-wrap]').boundingBox())!
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  await page.mouse.down()
  await page.mouse.move(r.x - cv.width * 0.4, r.y + r.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await ink(page)).w).toBeLessThan(0.55)
  const b = await ink(page)
  expect(b.h).toBeGreaterThan(a.h * 1.4)
  expect(Math.abs(b.x0 - a.x0)).toBeLessThan(0.08) // venstre side står
  await page.screenshot({ path: '/tmp/w.png' })
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-open-project]').first().click()
  await expect.poll(async () => Math.abs((await ink(page)).h - b.h)).toBeLessThan(0.02)
})
