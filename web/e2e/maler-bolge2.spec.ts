import { expect, test } from '@playwright/test'
import { dock } from './dock'

/**
 * Malbølge 2 (tools/maler/bolge2-maler.mjs): høytider, kirkeåret, kirkelige handlinger og menighetsliv. De nye
 * kategoriene vises som faner i malbibliotekene (hver studio for seg), og søk på anledningen finner malene.
 * Åpning, redigering, lagring og eksport er kontrollert for alle malene (se docs, malbølge 2); her en enkel røyktest.
 */
test('Photo: anledningskategoriene er faner, og søk på høytiden finner malene', async ({ page }, info) => {
  if (info.project.name !== 'mobil') await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  const lib = page.locator('[data-tpl-picker] [data-tpl-lib]')
  for (const [cat, n] of [['Advent og jul', 17], ['Faste og påske', 13], ['Kirkeårets merkedager', 4], ['Kirkelige handlinger', 11]] as const) {
    await lib.locator(`[data-tpl-cat="${cat}"]`).click()
    await expect(lib.locator('[data-tpl-item]'), cat).toHaveCount(n)
  }
  await lib.locator('[data-tpl-cat="*"]').click()
  for (const [q, id] of [['Lysmesse', 'F-161'], ['Langfredag', 'F-172'], ['Høsttakkefest', 'F-200'], ['Bryllup', 'F-186'], ['Konfirmant', 'F-190'], ['Sankthans', 'F-196']] as const) {
    await lib.locator('[data-tpl-search]').fill(q)
    await expect(lib.locator(`[data-tpl-item="${id}"]`), q).toHaveCount(1)
  }
  await lib.locator('[data-tpl-search]').fill('Langfredag')
  await lib.locator('[data-tpl-item="F-172"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  // laglisten (på mobil i en egen fane i dokken)
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: /Langfredag/i }).first()).toBeVisible()
})

test('Thumbnail: anledningskategoriene er faner, og søk på høytiden finner malene', async ({ page }, info) => {
  if (info.project.name !== 'mobil') await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  const dlg = page.getByRole('dialog', { name: 'Ny mal' })
  for (const [cat, n] of [['Faste og påske', 8], ['Kirkeårets merkedager', 5], ['Kirkelige handlinger', 3], ['Jul', 26]] as const) {
    await dlg.locator(`[data-tpl-cat="${cat}"]`).click()
    await expect(dlg.locator('[data-tpl-item]'), cat).toHaveCount(n)
  }
  await dlg.locator('[data-tpl-cat="*"]').click()
  for (const [q, code] of [['Lucia', 'B2-02'], ['Askeonsdag', 'B2-08'], ['Prekenserie', 'B2-23'], ['Gravferd', 'B2-22'], ['Konferanse', 'B2-25']] as const) {
    await dlg.locator('[data-tpl-search]').fill(q)
    await expect(dlg.locator(`[data-tpl-item="${code}"]`), q).toHaveCount(1)
  }
  await dlg.locator('[data-tpl-item="B2-25"]').click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
})
