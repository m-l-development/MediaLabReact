import { expect, test, type Locator, type Page } from '@playwright/test'

/** Småting som ga lang vei: knappene man trenger, skal synes uten å rulle. */

const inWindow = async (page: Page, l: Locator) => {
  await expect(l).toBeVisible()
  const box = await l.boundingBox()
  const size = page.viewportSize()!
  expect(box && box.x >= 0 && box.x + box.width <= size.width && box.y >= 0 && box.y + box.height <= size.height, 'knappen er helt inne i vinduet').toBe(true)
}

test('Photo Design: «Eksporter» synes uten å rulle, og listen åpnes inne i vinduet', async ({ page }) => {
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  await page.locator('[data-tpl="photo"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  const exp = page.getByRole('button', { name: 'Eksporter', exact: true }).first()
  await inWindow(page, exp)
  await exp.click()
  await inWindow(page, page.getByRole('button', { name: /PNG/ }).first())
})

test('Thumbnail Studio: «Ny mal» står over grunnoppsettene, og «Eksporter» synes i editoren', async ({ page }) => {
  await page.goto('/app/thumbnail-studio?cat=sunday')
  const ny = page.getByRole('button', { name: /Ny mal/ }).first()
  await inWindow(page, ny)
  const base = await page.getByRole('button', { name: 'Rediger grunnoppsett' }).boundingBox()
  expect((await ny.boundingBox())!.y).toBeLessThan(base!.y)
  await ny.click()
  await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout]').nth(1).click()
  await inWindow(page, page.getByRole('button', { name: 'Eksporter', exact: true }).first())
})

test('Loop Studio på mobil: «Verktøy» i editoren går rett til et annet verktøy og til forsiden', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'på PC står menyen i topplinjen')
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/app/loop-studio?mal=week&demo=1')
  const menu = page.getByRole('button', { name: 'Verktøy', exact: true })
  await inWindow(page, menu)
  await inWindow(page, page.getByRole('button', { name: 'Eksporter', exact: true }).first())
  await menu.click()
  const list = page.locator('#ml-tools')
  await inWindow(page, list)
  await expect(list.getByText('Media Lab', { exact: true })).toBeVisible()
  await list.getByText('Mockups', { exact: true }).click()
  await expect(page).toHaveURL(/\/app\/mockups$/)
})

test('Dine medier: «Last opp hit» i en tom mappe legger filen i mappen', async ({ page }) => {
  await page.goto('/app/medier')
  await page.getByRole('button', { name: 'Ny mappe' }).click()
  await page.getByRole('textbox', { name: /mappe|navn/i }).last().fill('Prøve')
  await page.keyboard.press('Enter')
  const up = page.locator('[data-media-upload-here]')
  if (!(await up.isVisible().catch(() => false))) await page.getByText('Prøve', { exact: true }).first().click()
  await inWindow(page, up)
  const chooser = page.waitForEvent('filechooser')
  await up.click()
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  await (await chooser).setFiles({ name: 'prove.png', mimeType: 'image/png', buffer: png })
  await expect(up).toHaveCount(0)
  await expect(page.getByText('prove', { exact: false }).first()).toBeVisible()
})
