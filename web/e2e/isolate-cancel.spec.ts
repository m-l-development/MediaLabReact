import { expect, test } from '@playwright/test'
import { logoPng } from './png'

/** AI-en skal aldri låse verktøyet: Avbryt virker mens modellen lastes ned, og en feil kan prøves på nytt. */
test('Avbryt mens AI-modellen lastes ned: verktøyet kan brukes med en gang; feil gir «Prøv igjen»', async ({ page, context }) => {
  let hang = true
  await context.route(/https:\/\/([a-z0-9.-]+\.)?(huggingface\.co|hf\.co)\//, async (r) => {
    if (!hang) await r.abort()
    // ellers: aldri svar (en nedlasting som har stoppet)
  })
  await page.goto('/app/isolate-subject')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'bilde.png', mimeType: 'image/png', buffer: logoPng() })
  await page.getByRole('button', { name: 'Hopp over' }).click()
  await page.locator('[data-target="object"]').click()
  await page.locator('[data-run]').click()
  await expect(page.locator('[data-run-status]')).toBeVisible()
  await page.locator('[data-run-cancel]').click()
  await expect(page.locator('[data-run-status]')).toHaveCount(0)
  await expect(page.locator('[data-run-note]')).toHaveText('Avbrutt. Bildet er som før.')
  await expect(page.locator('[data-run]')).toBeEnabled()

  // nytt forsøk uten nett: tydelig feil og «Prøv igjen», ikke en evig venting
  hang = false
  await page.locator('[data-run]').click()
  await expect(page.locator('[data-run-retry]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-run-retry]').click()
  await expect(page.locator('[data-run-retry]')).toBeVisible({ timeout: 30_000 })
})

test('AI-utfyllingen kan avbrytes (merkene blir stående) eller byttes med rask utfylling', async ({ page, context }) => {
  test.setTimeout(90_000)
  await context.route(/https:\/\/([a-z0-9.-]+\.)?(huggingface\.co|hf\.co)\//, () => undefined)
  await page.goto('/app/isolate-subject')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'bilde.png', mimeType: 'image/png', buffer: logoPng() })
  await page.getByRole('button', { name: 'Hopp over' }).click()
  await page.locator('[data-tab="remove"]').click()
  await page.locator('[data-target="logo"]').click()
  await page.locator('[data-run]').click()
  await page.locator('[data-run-cancel]').click()
  await expect(page.locator('[data-run-status]')).toHaveCount(0)
  await expect(page.locator('[data-effect]')).toHaveCount(0)
  await expect(page.locator('[data-target="logo"]')).toHaveAttribute('aria-pressed', 'true')

  await page.locator('[data-run]').click()
  await page.locator('[data-run-quick]').click()
  await expect(page.locator('[data-effect="fill"]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-run-status]')).toHaveCount(0)
})
