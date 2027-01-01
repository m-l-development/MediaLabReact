import { expect, test } from '@playwright/test'

/** Thumbnail Studio: rett fra startsiden til en ny mal eller en lagret mal, uten å gå om kategorien. */
test('«Ny mal» og lagrede maler åpnes med ett trykk fra startsiden, og tilbake går om kategorien', async ({ page }) => {
  await page.goto('/app/thumbnail-studio')
  await expect(page.locator('[data-ts-all]')).toHaveCount(0)
  await page.locator('[data-ts-home-new="sunday"]').click()
  await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout]').nth(1).click()
  await expect(page).toHaveURL(/cat=sunday&tpl=new/)
  await page.getByRole('button', { name: /^Lagre mal/ }).first().click()
  const save = page.getByRole('dialog').getByRole('button', { name: /^Lagre/ })
  if (await save.first().isVisible().catch(() => false)) await save.first().click()
  await expect(page).not.toHaveURL(/tpl=new/)

  await page.goto('/app/thumbnail-studio')
  await page.locator('[data-ts-all] [data-file-focus]').first().click()
  await expect(page).toHaveURL(/cat=sunday&tpl=/)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: 'Thumbnail Studio' })).toBeVisible()
})
