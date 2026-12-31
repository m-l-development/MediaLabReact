import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { oldTemplates } from './gamle-maler'

/**
 * Malprofil og «Bruk malens originale design» (2026-12): malene vises og brukes med sitt originale design som standard.
 * Et tidligere lagret fellesfargevalg i Photo (som farget om alle malene, f.eks. mørkt) nullstilles én gang; knappen
 * «Bruk malens originale design» tar bort et fargevalg i ett klikk, i Photo og i Thumbnail. Det originale designet
 * eksporteres, lagres og åpnes igjen uendret. (Menighetsprofilen krever innlogging og testes i vitest.)
 */
const DARK = JSON.stringify({ k: 'custom', c: ['#111111', '#eeeeee', '#555555'], r: [0, 1, 2] })

/** Gjennomsnittlig lyshet og andel mettede piksler i en PNG. */
async function look(page: Page, file: string) {
  return page.evaluate(async (b64) => {
    const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob())
    const c = new OffscreenCanvas(270, Math.round((bm.height / bm.width) * 270))
    const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D
    g.drawImage(bm, 0, 0, c.width, c.height)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let y = 0, sat = 0
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]!, gg = d[i + 1]!, b = d[i + 2]!
      y += 0.299 * r + 0.587 * gg + 0.114 * b
      if (Math.max(r, gg, b) - Math.min(r, gg, b) > 60) sat++
    }
    return { y: y / (d.length / 4), sat: sat / (d.length / 4) }
  }, fs.readFileSync(file).toString('base64'))
}

async function exportPng(page: Page, file: string) {
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Last ned', exact: true }).click()
  await (await dl).saveAs(file)
  await page.keyboard.press('Escape')
}

test('Photo: et lagret mørkt fargevalg nullstilles; «Bruk malens originale design» er standard og virker; eksport, lagring og gjenåpning beholder originalen', async ({ page }, info) => {
  await oldTemplates(page)
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  // en bruker som tidligere har valgt et mørkt fellesfargevalg (før 2026-12)
  await page.addInitScript((v) => {
    if (!sessionStorage.getItem('seeded')) {
      for (const k of Object.keys(localStorage)) if (k.includes('photodesign.scheme')) localStorage.removeItem(k)
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('photodesign.scheme', v)
    }
  }, DARK)
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  const pick = page.locator('[data-tpl-picker]')
  await expect(pick).toBeVisible()
  // nullstilt: originalt design er aktivt, ingen farger valgt
  await expect(pick.locator('[data-tpl-original]')).toHaveAttribute('data-tpl-original', 'on')
  await expect(pick.locator('[data-theme-name]').first()).toHaveText('Standard (malens farger)')
  // et fargevalg slår knappen av; ett klikk gir originalen tilbake
  await pick.locator('[data-theme-btn]').first().click()
  await pick.locator('[data-theme-opt]:not([data-theme-opt="std"]):not([data-theme-opt="custom"])').first().click()
  await expect(pick.locator('[data-tpl-original]')).toHaveAttribute('data-tpl-original', 'off')
  await pick.locator('[data-tpl-original]').click()
  await expect(pick.locator('[data-tpl-original]')).toHaveAttribute('data-tpl-original', 'on')
  await expect(pick.locator('[data-theme-name]').first()).toHaveText('Standard (malens farger)')

  // en lys, fargerik julemal (P2-03 Lucia) åpnes i sitt originale design
  await pick.locator('[data-tpl="P2-03"]').scrollIntoViewIfNeeded()
  await pick.locator('[data-tpl="P2-03"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  // lagre, eksporter, last inn på nytt og eksporter igjen: samme bilde
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  const a = info.outputPath('P2-03-original.png')
  await exportPng(page, a)
  const la = await look(page, a)
  expect(la.y, 'lys mal forblir lys').toBeGreaterThan(200)
  await page.reload()
  await page.locator('[data-project] button').first().click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  const b = info.outputPath('P2-03-gjenapnet.png')
  await exportPng(page, b)
  const lb = await look(page, b)
  expect(Math.abs(lb.y - la.y)).toBeLessThan(0.5)
  expect(Math.abs(lb.sat - la.sat)).toBeLessThan(0.005)
})

test('Thumbnail: «Bruk malens originale design» er standard, og ett klikk tar bort et fargevalg', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  const dlg = page.getByRole('dialog', { name: 'Ny mal' })
  await expect(dlg.locator('[data-tpl-original]')).toHaveAttribute('data-tpl-original', 'on')
  await dlg.locator('[data-theme-btn]').click()
  await dlg.locator('[data-theme-opt]:not([data-theme-opt="std"]):not([data-theme-opt="custom"])').first().click()
  await expect(dlg.locator('[data-tpl-original]')).toHaveAttribute('data-tpl-original', 'off')
  await dlg.locator('[data-tpl-original]').click()
  await expect(dlg.locator('[data-tpl-original]')).toHaveAttribute('data-tpl-original', 'on')
  await expect(dlg.locator('[data-theme-name]')).toHaveText('Standard (malens farger)')
})
