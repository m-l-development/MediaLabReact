import { expect, test, type Page } from '@playwright/test'
import { copyFile } from 'node:fs/promises'

/** Hefte og lysbilder i Campaign: laget fra start, eksport til én fil, og visning på skjerm og i eget vindu. */
async function start(page: Page, mode: string, name: string) {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  await page.locator(`[data-cs-mode="${mode}"]`).click()
  await page.locator('[data-cs-name]').fill(name)
}
const pages = (page: Page) => page.locator('[data-cs-page]')
async function exportAs(page: Page, k: string) {
  await page.locator('[data-cs-export]').click()
  await page.locator(`[data-cs-exp="${k}"]`).click()
  const dl = page.waitForEvent('download')
  await page.locator('[data-cs-exp-run]').click()
  const d = await dl
  // egne kontroller av filene (LibreOffice/pdftoppm) når mappen er satt
  if (process.env.ML_KEEP) await copyFile(await d.path(), `${process.env.ML_KEEP}/${d.suggestedFilename()}`)
  return d.suggestedFilename()
}

test('hefte: nytt hefte, samlet PDF og hefte til bretting', async ({ page }) => {
  test.setTimeout(120_000)
  await start(page, 'booklet', 'Påskeprogram')
  await page.locator('[data-cs-booklet-n="8"]').click()
  await page.locator('[data-cs-booklet-make]').click()
  await expect(pages(page)).toHaveCount(8)
  expect(await exportAs(page, 'booklet')).toBe('paskeprogram-hefte.pdf')
  await expect(pages(page)).toHaveCount(8)
  expect(await exportAs(page, 'pdf1')).toBe('paskeprogram.pdf')
})

test('lysbilder: sangtekst, visning, eget vindu og PowerPoint', async ({ page }, info) => {
  test.setTimeout(120_000)
  await start(page, 'slides', 'Møte')
  await page.locator('[data-cs-slides-title]').fill('Testsang')
  await page.locator('[data-cs-slides-text]').fill('Vers 1\nførste linje\nandre linje\n\nRefreng\nsyng med\n\nVers 2\ntredje linje\n\nRefreng')
  await page.locator('[data-cs-slides-make]').click()
  await expect(pages(page)).toHaveCount(4)
  expect(await exportAs(page, 'pptx')).toBe('mote.pptx')
  // sidene er lagret
  await expect(pages(page)).toHaveCount(4)

  await page.locator('[data-cs-show-open]').click()
  const at = page.locator('[data-cs-show-at]')
  await expect(at).toHaveText('(1/4)')
  await page.keyboard.press('ArrowRight')
  await expect(at).toHaveText('(2/4)')
  await page.keyboard.press('ArrowLeft')

  if (info.project.name !== 'mobil') {
    const pop = page.waitForEvent('popup')
    await page.locator('[data-cs-show-window]').click()
    const w = await pop
    const img = w.locator('img')
    await expect(img).toHaveCount(1)
    const first = await img.getAttribute('src')
    await page.locator('[data-cs-show-next]').click()
    await expect(img).not.toHaveAttribute('src', first ?? '')
    // tastene virker også når projektorvinduet er aktivt
    await w.keyboard.press('ArrowRight')
    await expect(at).toHaveText('(3/4)')
    await w.keyboard.press('b')
    await expect(img).toHaveCount(0)
    await w.keyboard.press('ArrowRight')
    await expect(at).toHaveText('(4/4)')
    await expect(img).toHaveCount(1)
    await page.locator('[data-cs-show-go="1"]').click()
    const closed = w.waitForEvent('close')
    await page.locator('[data-cs-show-here]').click()
    await expect(page.locator('[data-cs-stage] img')).toHaveCount(1)
    // mellomrom rett etter start blar, og trykker ikke på knappen en gang til
    await page.keyboard.press(' ')
    await expect(at).toHaveText('(2/4)')
    await page.keyboard.press('ArrowLeft')
    await page.locator('[data-cs-stage]').click({ position: { x: 600, y: 200 } })
    await expect(at).toHaveText('(2/4)')
    await page.evaluate(() => document.exitFullscreen())
    await expect(page.locator('[data-cs-stage]')).toBeHidden()
    await page.locator('[data-cs-show-end]').click()
    await closed
  } else {
    await page.locator('[data-cs-show-here]').click()
    await expect(page.locator('[data-cs-stage] img')).toHaveCount(1)
    await page.waitForFunction(() => !!document.fullscreenElement)
    await page.evaluate(() => document.exitFullscreen())
    await expect(page.locator('[data-cs-stage]')).toBeHidden()
    // iPhone har ikke fullskjerm for sider: visningen fyller vinduet og lukkes med krysset
    await page.evaluate(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error('nei')) })
    await page.locator('[data-cs-show-here]').click()
    await page.locator('[data-cs-stage-exit]').click()
    await expect(page.locator('[data-cs-stage]')).toBeHidden()
    await page.locator('[data-cs-show-end]').click()
  }
  await expect(page.locator('[data-cs-show]')).toHaveCount(0)

  // samme utseende som en side som finnes, og lagret etter omlasting
  await page.locator('[data-cs-slides-open]').click()
  await page.locator('[data-cs-slides-text]').fill('en ny\n\nto nye')
  await page.locator('[data-cs-slides-look]').selectOption({ index: 2 })
  await page.locator('[data-cs-slides-make]').click()
  await expect(pages(page)).toHaveCount(6)
  await page.locator('[data-cs-back]').click()
  await expect(page.locator('[data-cs-campaign="Møte"]')).toContainText('6 sider')
  await page.reload()
  await page.locator('[data-cs-campaign="Møte"] button').first().click()
  await expect(pages(page)).toHaveCount(6)
})
