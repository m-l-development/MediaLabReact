import { expect, test, type Page } from '@playwright/test'

/** «← Media Lab» og «Verktøy» øverst i verktøyene: rett til et annet verktøy uten å gå om forsiden. */

const menu = (page: Page) => page.locator('[data-ml-tools] button')
const inMenu = (page: Page, name: string) => page.locator('#ml-tools').getByRole('link', { name, exact: true })
const ALL = ['Motion design', 'Photo design', 'Campaign Studio', 'Loop Studio', 'Thumbnail Studio', 'Isolate Subject', 'Mockups']

test('menyen har alle verktøyene og filene, og får plass i vinduet', async ({ page }) => {
  for (const at of ['photo-design', 'mockups', 'medier']) {
    await page.goto(`/app/${at}`)
    await menu(page).click()
    await expect(menu(page)).toHaveAttribute('aria-expanded', 'true')
    for (const name of [...ALL, 'Dine medier']) await expect(inMenu(page, name)).toBeVisible()
    await expect(page.locator('[data-ml-back="some"]')).toHaveAttribute('href', '/app/#some')
    const box = await page.locator('#ml-tools').boundingBox()
    const size = page.viewportSize()
    expect(box && size && box.x >= 0 && box.x + box.width <= size.width, 'menyen er innenfor vinduet').toBe(true)
    const lab = await page.getByRole('link', { name: 'Media Lab' }).boundingBox()
    const own = await menu(page).boundingBox()
    expect(lab && own && lab.x + lab.width <= own.x, 'knappene overlapper ikke').toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.locator('#ml-tools')).toHaveCount(0)
  }
})

test('fra editoren i Photo Design rett til Mockups', async ({ page }) => {
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  await page.locator('[data-tpl="photo"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  await menu(page).click()
  await inMenu(page, 'Mockups').click()
  await expect(page).toHaveURL(/\/app\/mockups$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Mockups' })).toBeVisible()
  await expect(page.locator('#ml-tools')).toHaveCount(0)
  await page.getByRole('link', { name: 'Media Lab' }).click()
  await expect(page).toHaveURL(/\/app\/$/)
})

test('med mus åpnes menyen når pekeren er over den, og trykket lukker den ikke', async ({ page, isMobile }) => {
  test.skip(isMobile, 'berøring har ingen peker')
  await page.goto('/app/mockups')
  await menu(page).hover()
  await expect(page.locator('#ml-tools')).toBeVisible()
  await menu(page).click()
  await expect(page.locator('#ml-tools')).toBeVisible()
  await inMenu(page, 'Isolate Subject').click()
  await expect(page).toHaveURL(/\/app\/isolate-subject$/)
  await menu(page).hover()
  await expect(page.locator('#ml-tools')).toBeVisible()
  await page.mouse.move(700, 600)
  await expect(page.locator('#ml-tools')).toHaveCount(0)
})
