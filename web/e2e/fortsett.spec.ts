import { expect, test } from '@playwright/test'

/* «Fortsett» på forsiden skal åpne selve prosjektet, ikke bare verktøyet. */
test('forsiden: «Fortsett» åpner prosjektet i Photo Design', async ({ page }) => {
  // før brukeren har laget noe, er det ingen hovedknapp: verktøyene nederst er veien inn
  await page.goto('/app/')
  await expect(page.locator('[data-ml-hub]').getByText('Mockups')).toBeVisible()
  await expect(page.locator('[data-hub-continue], [data-hub-recent]')).toHaveCount(0)
  await expect(page.getByText('Lag en video')).toHaveCount(0)
  await page.goto('/app/photo-design')
  await page.locator('[data-tpl="blank"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Ikke lagret')).toHaveCount(0)
  await page.goto('/app/')
  await page.locator('[data-hub-continue]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 20_000 }) // editoren hentes først ved åpning
  // adressen er ryddet, så en omlasting ikke åpner prosjektet over nytt arbeid
  expect(new URL(page.url()).searchParams.get('p')).toBeNull()
})
