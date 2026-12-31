import { expect, test, type Page } from '@playwright/test'

/**
 * Loop og Campaign: «Lagre i Dine medier» og «Bruk i …» (SHR-02) – resultatet åpnes i et annet studio uten nedlasting og ny
 * opplasting, og arbeidet i studioet man kom fra, er lagret. De andre studioene: share.spec.ts.
 */
const assetId = (page: Page) => new URL(page.url()).searchParams.get('asset')

async function campaign(page: Page) {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill('Send videre')
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)
}

test('Campaign: alle sider til Dine medier, og én side rett inn i Mockups', async ({ page }) => {
  test.slow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const downloads: string[] = []
  page.on('download', (d) => downloads.push(d.suggestedFilename()))
  await campaign(page)
  const dlg = page.getByRole('dialog', { name: 'Eksporter kampanjen' })
  await page.locator('[data-cs-export]').click()
  // flere sider: bare Dine medier (et studio åpner én fil om gangen); PDF kan bare lastes ned
  await expect(dlg.locator('[data-cs-send-to]')).toHaveCount(1)
  await dlg.locator('[data-cs-exp="pdf"]').click()
  await expect(dlg.locator('[data-cs-send-to]')).toHaveCount(0)
  await dlg.locator('[data-cs-exp="png"]').click()
  await dlg.locator('[data-cs-send-to="media"]').click()
  await expect(page.locator('[data-cs-toast]')).toHaveText('Lagret i Dine medier: 2 sider.', { timeout: 60_000 })
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()

  await page.locator('[data-cs-export]').click()
  await dlg.getByRole('checkbox').nth(1).uncheck()
  await expect(dlg.locator('[data-cs-send-to="campaign-studio"]')).toHaveCount(0)
  await dlg.locator('[data-cs-send-to="mockups"]').click()
  await expect(page).toHaveURL(/\/app\/mockups\?asset=/, { timeout: 60_000 })
  await expect(page.getByRole('button', { name: /Bytt design/ }).first()).toBeVisible({ timeout: 20_000 })
  expect(downloads).toEqual([])

  // kampanjen er der fortsatt
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-campaign="Send videre"] button').first().click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)
  // fra editoren: Campaign foreslår ikke seg selv
  await page.locator('[data-cs-page] button').first().click()
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Bruk i Mockups' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bruk i Campaign Studio' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Campaign: går man ut av editoren mens sidene lagres, stopper det uten feil bilder i Dine medier', async ({ page }) => {
  test.slow()
  await campaign(page)
  for (const n of [4, 8]) {
    await page.locator('[data-cs-all]').check()
    await page.locator('[data-cs-bulk-dup]').click()
    await expect(page.locator('[data-cs-page]')).toHaveCount(n)
  }
  await page.locator('[data-cs-all]').check()
  await page.locator('[data-cs-export]').click()
  await page.locator('[data-cs-send-to="media"]').click()
  await page.locator('[data-cs-pages]').click()
  await expect(page.locator('[data-cs-toast]')).toHaveText('Eksporten ble avbrutt.', { timeout: 20_000 })
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  await expect(page.locator('[data-cs-page]')).toHaveCount(8)
  await expect(page.locator('[data-cs-export]')).toBeEnabled()
})

test('Loop: stillbildet rett inn i Isolate Subject, og videoen rett inn i Motion design', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'Videoeksporten testes på PC')
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const open = async () => {
    await page.goto('/app/loop-studio?mal=week')
    await expect(page.locator('[data-loop-canvas]')).toBeVisible()
  }
  await open()
  await page.getByPlaceholder('Tirsdag 25. aug kl 19:00 Kveldsmat i kafeen').fill('Tirsdag kl 19:00 Kveldsmat')
  await page.getByRole('button', { name: 'Oppdater videoen' }).click()
  await expect(page.locator('[data-loop-card]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Eksport', exact: true }).click()
  const card = page.locator('[data-loop-send-card]')
  // ingen video ennå
  await expect(card.locator('[data-loop-send^="video"]')).toHaveCount(0)
  await card.locator('[data-loop-send="image"]').click()
  await expect(page.getByText('Stillbildet er lagret i Dine medier.')).toBeVisible({ timeout: 20_000 })
  await card.locator('[data-loop-send="image-isolate-subject"]').click()
  await expect(page).toHaveURL(/\/app\/isolate-subject\?asset=/)
  await expect(page.getByText('Beskjær bildet', { exact: true })).toBeVisible({ timeout: 20_000 })
  expect(assetId(page)).toBeTruthy()

  // programmet er lagret, og videoen kan sendes når den er laget
  await open()
  await expect(page.locator('[data-loop-card]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Eksport', exact: true }).click()
  const dl = page.waitForEvent('download', { timeout: 180_000 })
  await page.getByRole('button', { name: '1080p', exact: true }).click()
  const file = (await dl).suggestedFilename()
  await expect(card.getByText(file)).toBeVisible()
  await expect(card.locator('[data-loop-send-stale]')).toHaveCount(0)
  // endres loopen etterpå, sier kortet fra (videoen kan fortsatt sendes)
  await page.getByRole('button', { name: 'Stående', exact: true }).click()
  await expect(card.locator('[data-loop-send-stale]')).toBeVisible()
  await card.locator('[data-loop-send="video-motion-design"]').click()
  await expect(page).toHaveURL(/\/app\/motion-design\?/, { timeout: 20_000 })
  await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').click()
  await expect(page.locator('[data-md-canvas]')).toBeVisible()
  await expect(page.getByText(file.replace(/\.mp4$/, '')).first()).toBeVisible({ timeout: 20_000 })
  expect(errors).toEqual([])
})
