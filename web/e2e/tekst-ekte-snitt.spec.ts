import { expect, test, type Page } from '@playwright/test'
import { oldTemplates } from './gamle-maler'
import { diff, pop, settled, watchErrors } from './fontpopup-kit'
import { dock } from './dock'

/**
 * Q2T-03: Photo og Campaign tegner aldri falsk fet eller kursiv. Et eldre tekstlag (mal 001, «BLI MED», fet) får kursiv
 * og byttes til Anton (bare regular): B og I er av og ikke tilgjengelige (forklaring i verktøytipset), og lerretet er
 * det samme om B/I trykkes – i verktøylinjen og i popupen. Bevart etter lagring og innlasting.
 */
const CV = '[data-pd-view="edit"] canvas'
const tq = (page: Page, k: string) => page.locator(`[data-fontpop] [data-tq="${k}"]`)

async function selectBliMed(page: Page) {
  await dock(page, 'layers')
  await page.locator('[data-layer]', { hasText: /BLI MED/ }).first().click()
  await dock(page, 'edit')
  await expect(page.locator('[data-fontpop] .fp-trigger')).toBeVisible()
}

/** Kursiv på, bytt til Anton, og sjekk at B/I er av, utilgjengelige og ikke endrer lerretet. Gir lerretet. */
async function check(page: Page): Promise<string> {
  await selectBliMed(page)
  await expect(tq(page, 'bold')).toHaveAttribute('aria-pressed', 'true')
  if ((await tq(page, 'italic').getAttribute('aria-pressed')) !== 'true') await tq(page, 'italic').click()
  await expect(tq(page, 'italic')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('[data-fontpop] .fp-trigger').click()
  await pop(page).getByRole('tab', { name: 'Alle' }).click()
  await pop(page).getByPlaceholder(/Søk/).fill('anton')
  await pop(page).locator('.fp-row', { hasText: 'Anton' }).first().click()
  await expect(page.locator('[data-fontpop] .fp-trigger')).toContainText('Anton')
  for (const k of ['bold', 'italic'] as const) {
    await expect(tq(page, k)).toHaveAttribute('aria-pressed', 'false')
    await expect(tq(page, k)).toHaveAttribute('aria-disabled', 'true')
  }
  await expect(tq(page, 'bold')).toHaveAttribute('title', 'Denne fonten har ikke fet skrift')
  await expect(tq(page, 'italic')).toHaveAttribute('title', 'Denne fonten har ikke kursiv skrift')
  const c0 = await settled(page, CV)
  // trykk på B og I (verktøylinjen og popupen): ingen endring på lerretet
  await tq(page, 'bold').click({ force: true })
  await tq(page, 'italic').click({ force: true })
  await page.locator('[data-fontpop] .fp-trigger').click()
  await pop(page).locator('.fp-top').getByTitle('Denne fonten har ikke fet skrift').click({ force: true })
  await pop(page).locator('.fp-top').getByTitle('Denne fonten har ikke kursiv skrift').click({ force: true })
  await page.keyboard.press('Escape')
  await expect(tq(page, 'bold')).toHaveAttribute('aria-pressed', 'false')
  await expect(tq(page, 'italic')).toHaveAttribute('aria-pressed', 'false')
  const c1 = await settled(page, CV)
  expect(await diff(page, c0, c1, 0), 'B/I på en font uten snittene endret lerretet').toBe(0)
  return c0
}

test('Photo: ingen falsk fet/kursiv etter fontbytte; lagret og lastet inn på nytt', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  const errors = watchErrors(page)
  await oldTemplates(page)
  await page.goto('/app/photo-design')
  await page.getByRole('button', { name: /Instagram 4:5/ }).first().click()
  if (!(await page.locator('[data-tpl*="001"]:visible').count())) await page.locator('[data-pd-lib-open]').click()
  await page.locator('[data-tpl*="001"]:visible').first().click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 60_000 })
  const c0 = await check(page)
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.reload()
  if (!(await page.locator('[data-pd-view="edit"]').count())) await page.locator('[data-project]').first().click()
  await expect(page.locator(CV).first()).toBeVisible()
  await selectBliMed(page)
  expect(await diff(page, c0, await settled(page, CV))).toBeLessThan(0.002)
  await expect(page.locator('[data-fontpop] .fp-trigger')).toContainText('Anton')
  for (const k of ['bold', 'italic'] as const) await expect(tq(page, k)).toHaveAttribute('aria-disabled', 'true')
  expect(errors).toEqual([])
})

test('Campaign: ingen falsk fet/kursiv etter fontbytte; lukket og åpnet igjen', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  const errors = watchErrors(page)
  await oldTemplates(page)
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill('Snittkampanje')
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  await page.locator('[data-cs-add]').click()
  await page.getByRole('dialog', { name: 'Legg til side' }).locator('[data-cs-add-tpl]').click()
  await page.locator('[data-cs-gal-src="library"]').click()
  await page.locator('[data-cs-gal^="library:"]').first().click()
  await page.locator('[data-cs-opt="@mal"] [data-cs-opt-pick]').click()
  await page.locator('[data-cs-pick-ok]').click()
  await page.locator('[data-cs-page]').nth(2).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 60_000 })
  await check(page)
  // referansen tas fra den lagrede siden åpnet på nytt: statusen «Ikke lagret» kan gi verktøylinjen to rader (Linux-fonter),
  // og da har lerretet en annen størrelse
  await page.locator('[data-cs-pages]').click()
  await page.locator('[data-cs-page]').nth(2).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 60_000 })
  await selectBliMed(page)
  await expect(page.locator('[data-fontpop] .fp-trigger')).toContainText('Anton')
  const c0 = await settled(page, CV)
  // lukk kampanjen, last inn på nytt, åpne siden igjen. Oversikten vises først når lagringen er ferdig; lastes siden på
  // nytt før det, tilbyr appen endringene tilbake i en dialog (nødlageret), som Playwright svarer nei på
  await page.locator('[data-cs-pages]').click()
  await page.locator('[data-cs-back]').click()
  await expect(page.locator('[data-cs-campaign="Snittkampanje"]')).toBeVisible()
  await page.reload()
  await page.locator('[data-cs-campaign="Snittkampanje"] button').first().click()
  await page.locator('[data-cs-page]').nth(2).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 60_000 })
  await selectBliMed(page)
  expect(await diff(page, c0, await settled(page, CV))).toBeLessThan(0.002)
  await expect(page.locator('[data-fontpop] .fp-trigger')).toContainText('Anton')
  for (const k of ['bold', 'italic'] as const) await expect(tq(page, k)).toHaveAttribute('aria-disabled', 'true')
  expect(errors).toEqual([])
})
