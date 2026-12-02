import { expect, test, type Page } from '@playwright/test'

/**
 * Campaign Studio: kampanje med flere sider og formater på Photo-editoren. Oppstart (tom og fra mal), sider (legg til,
 * kopier, flytt, slett), nytt format, arrangementsinformasjon med valgfri oppdatering, redigering i den innebygde editoren,
 * versjoner, eksport (ZIP), lagring etter omlasting – og at Photo Design fortsatt har sine egne prosjekter.
 */
const pages = (page: Page) => page.locator('[data-cs-page]')

async function newBlank(page: Page, name: string) {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill(name)
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
}

test('kampanje: sider, formater, arrangement, redigering, versjoner, eksport og lagring', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC (mobil: egen test)')
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await newBlank(page, 'Påskekonsert 2027')
  await expect(page.locator('[data-cs-title]')).toHaveText('Påskekonsert 2027')
  // standard: Instagram 1:1 og Story
  await expect(pages(page)).toHaveCount(2)

  // side fra en ferdig mal
  await page.locator('[data-cs-add]').click()
  await page.getByRole('dialog', { name: 'Legg til side' }).locator('[data-cs-add-tpl]').click()
  await page.locator('[data-cs-tpl]').first().click()
  await expect(pages(page)).toHaveCount(3)

  // arrangementsinformasjon: malsiden får tittelen (koblet automatisk ved oppdatering)
  await page.locator('[data-cs-event-open]').click()
  const ev = page.getByRole('dialog', { name: 'Arrangementsinformasjon' })
  await ev.getByLabel('Arrangement').fill('Påskekonsert')
  await ev.getByLabel('Dato', { exact: true }).fill('Søndag 12. april')
  await ev.getByLabel('Klokkeslett').fill('19:00')
  await ev.locator('[data-cs-event-save]').click()

  // nytt format: kopi av malsiden, tilpasset Story; originalen beholdes
  await pages(page).nth(2).locator('[data-cs-format]').click()
  await page.getByRole('dialog', { name: 'Nytt format' }).locator('[data-cs-to="story"]').click()
  await expect(pages(page)).toHaveCount(4)
  await expect(pages(page).nth(3)).toContainText('1080 × 1920')

  // redigere en side i den innebygde Photo-editoren, bytte side i sidelisten og gå tilbake
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-cs-rail]').nth(2).click()
  await expect(page.locator('[data-cs-rail]').nth(2)).toHaveAttribute('aria-current', 'true')
  await page.locator('[data-cs-pages]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()

  // kopiere og flytte og slette sider (flervalg)
  await pages(page).nth(0).locator('input[type=checkbox]').check()
  await page.locator('[data-cs-bulk-dup]').click()
  await expect(pages(page)).toHaveCount(5)
  page.once('dialog', (d) => void d.accept())
  await page.locator('[data-cs-bulk-del]').click()
  await expect(pages(page)).toHaveCount(4)

  // endre arrangementet: oppdateringsdialogen viser sidene som påvirkes; brukeren velger
  await page.locator('[data-cs-event-open]').click()
  await page.getByRole('dialog', { name: 'Arrangementsinformasjon' }).getByLabel('Arrangement').fill('Påskekonsert 2027')
  await page.getByRole('dialog', { name: 'Arrangementsinformasjon' }).locator('[data-cs-event-save]').click()
  const up = page.getByRole('dialog', { name: 'Oppdatere sidene?' })
  if (await up.isVisible().catch(() => false)) {
    await expect(up.locator('[data-cs-updates] li').first()).toBeVisible()
    await up.locator('[data-cs-upd-apply]').click()
  }

  // versjoner: lagre manuell versjon og gjenopprette
  await page.locator('[data-cs-versions-open]').click()
  const vd = page.getByRole('dialog', { name: 'Versjoner' })
  await vd.locator('[data-cs-ver-name]').fill('Før trykk')
  await vd.locator('[data-cs-ver-save]').click()
  await expect(vd.locator('[data-cs-ver-restore="Før trykk"]')).toBeVisible()
  await vd.locator('[data-cs-ver-restore="Før trykk"]').click()
  await expect(pages(page)).toHaveCount(4)

  // eksport: alle sider som PNG i én ZIP
  await page.locator('[data-cs-export]').click()
  const dl = page.waitForEvent('download', { timeout: 120_000 })
  await page.getByRole('dialog', { name: 'Eksporter kampanjen' }).locator('[data-cs-exp-run]').click()
  expect((await dl).suggestedFilename()).toMatch(/\.zip$/)

  // lagret: etter omlasting finnes kampanjen med fire sider
  await page.waitForTimeout(1200)
  await page.reload()
  await expect(page.locator('[data-cs-campaign="Påskekonsert 2027"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-cs-campaign="Påskekonsert 2027"] button').first().click()
  await expect(pages(page)).toHaveCount(4)
  expect(errors).toEqual([])
})

test('Photo Design: egne prosjekter er urørt av kampanjesidene', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await newBlank(page, 'Skilt')
  await page.goto('/app/photo-design')
  await expect(page.locator('[data-pd-view="home"]')).toBeVisible({ timeout: 30_000 })
  // kampanjesidene vises ikke som Photo-prosjekter
  await expect(page.getByText('Skilt', { exact: true })).toHaveCount(0)
})

test('mobil: kampanjeoversikten og sidene uten sideveis rulling', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobil', 'mobil')
  await newBlank(page, 'Mobilkampanje')
  await expect(pages(page)).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
})
