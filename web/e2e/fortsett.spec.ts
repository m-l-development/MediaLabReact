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

test('forsiden: kveldsbildet er standard, lys/mørk-knappen gir nattbildet, og valget huskes', async ({ page }) => {
  await page.goto('/app/')
  const hub = page.locator('[data-ml-hub]')
  const html = page.locator('html')
  await expect(hub).toHaveAttribute('data-look', 'light')
  await expect(html).toHaveAttribute('data-theme', 'light') // menyene på forsiden er lyse
  await page.getByRole('button', { name: 'Bytt mellom lys og mørk' }).click()
  await expect(hub).toHaveAttribute('data-look', 'dark')
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(hub).toHaveAttribute('data-look', 'dark')
})

test('uten valgt visning er verktøyene mørke som før, også etter et besøk på forsiden', async ({ page }) => {
  await page.goto('/app/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.locator('[data-ml-hub]').getByText('Mockups').click()
  await expect(page.locator('[data-ml-hub]')).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('valgt mørk følger med inn i verktøyene: startsidene får nattbildet, uten valg står kveldsbildet', async ({ page }) => {
  const bg = () => page.locator('[data-ml-start] > [data-ml-backdrop]').evaluate((e) => getComputedStyle(e).backgroundImage)
  await page.goto('/app/motion-design')
  await expect.poll(bg).toContain('fjord')
  await page.goto('/app/')
  await page.getByRole('button', { name: 'Bytt mellom lys og mørk' }).click()
  await page.locator('[data-ml-hub]').getByText('Motion Design').click()
  await expect.poll(bg).toContain('natt-a')
})
