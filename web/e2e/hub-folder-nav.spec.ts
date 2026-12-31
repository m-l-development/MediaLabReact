import { expect, test, type Page } from '@playwright/test'

/** Alle, SoMe og Tools på forsiden: ett trykk mellom dem, uansett hvordan fanen ble åpnet. */

const tab = (page: Page, id: 'all' | 'some' | 'tools') => page.locator(`[data-hub-tab="${id}"]`)
const shows = async (page: Page, id: 'all' | 'some' | 'tools') => {
  await expect(tab(page, id)).toHaveAttribute('aria-pressed', 'true')
  const link = (name: RegExp) => page.locator('[data-ml-hub]').getByRole('link', { name })
  await expect(link(/^Motion design/)).toHaveCount(id === 'tools' ? 0 : 1)
  await expect(link(/^Mockups/)).toHaveCount(id === 'some' ? 0 : 1)
  await expect(link(/^Loop Studio/)).toHaveCount(id === 'all' ? 1 : 0)
}

test('ett trykk mellom fanene, og nettleserens tilbake går til «Alle»', async ({ page }) => {
  await page.goto('/app/')
  await shows(page, 'all')
  await tab(page, 'some').click()
  await expect(page).toHaveURL(/\/app\/#some$/)
  await shows(page, 'some')
  await tab(page, 'tools').click()
  await expect(page).toHaveURL(/\/app\/#tools$/)
  await shows(page, 'tools')
  // ett steg i historikken, uansett hvor mange faner brukeren har vært innom
  await page.goBack()
  await expect(page).toHaveURL(/\/app\/$/)
  await shows(page, 'all')
  await page.goForward()
  await shows(page, 'tools')
  await tab(page, 'all').click()
  await expect(page).toHaveURL(/\/app\/$/)
  await shows(page, 'all')
})

test('fra et verktøy via SoMe-mappen: «Alle» går til hele forsiden, ikke inn i verktøyet igjen', async ({ page }) => {
  for (const tool of ['motion-design', 'photo-design']) {
    await page.goto(`/app/${tool}`)
    await page.locator('[data-ml-tools] button').click()
    await page.locator('[data-ml-back="some"]').click()
    await expect(page).toHaveURL(/\/app\/#some$/)
    await shows(page, 'some')
    await tab(page, 'all').click()
    await expect(page).toHaveURL(/\/app\/$/)
    await shows(page, 'all')
  }
})

test('direkte på #some (og etter oppdatering): «Alle» går til hele forsiden', async ({ page }) => {
  await page.goto('/app/#some')
  await shows(page, 'some')
  await page.reload()
  await shows(page, 'some')
  await tab(page, 'all').click()
  await expect(page).toHaveURL(/\/app\/$/)
  await shows(page, 'all')
})
