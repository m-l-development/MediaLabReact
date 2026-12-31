import { expect, test, type Page } from '@playwright/test'
import { campaigns, csNew, PD, photoNew } from './datatap-lib'

/** F-11 og F-12: Mockups som popup fra Photo og Campaign, og designforslag i en kampanje. */
const errorsOf = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}
const layers = (page: Page) => page.evaluate(`${PD}.s.doc.layers.map((l) => l.type)`) as Promise<string[]>

test('Photo: designet vises i en mockup over editoren, og kan settes inn; Lukk endrer ingenting', async ({ page }, info) => {
  test.setTimeout(150_000)
  const errors = errorsOf(page)
  await photoNew(page, 'Påskekonsert')
  const before = await layers(page)
  const open = async () => {
    await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
    await page.locator('[data-pd-mockup]').click()
  }
  await open()
  const pop = page.locator('[data-ml-popup]')
  await expect(pop).toBeVisible({ timeout: 30_000 })
  // tastene gjelder popupen, ikke laget i editoren bak
  await page.keyboard.press('Delete')
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  expect(await layers(page)).toEqual(before)
  await open()
  await pop.locator('li button').filter({ has: page.locator('canvas') }).first().click()
  await expect(pop.locator('[data-mk-insert]')).toBeEnabled({ timeout: 30_000 })
  // et bilde som slippes i mockupen, skal ikke også havne i designet bak
  await pop.locator('[data-mk-insert]').evaluate(async (el) => {
    const cv = Object.assign(document.createElement('canvas'), { width: 40, height: 40 })
    const b = await new Promise<Blob>((r) => cv.toBlob((x) => r(x as Blob)))
    const dt = new DataTransfer()
    dt.items.add(new File([b], 'slipp.png', { type: 'image/png' }))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  await page.waitForTimeout(800)
  await page.screenshot({ path: info.outputPath('mockup.png') })
  expect(await layers(page)).toEqual(before)
  await pop.locator('[data-mk-insert]').click()
  await expect(pop).toHaveCount(0)
  await expect.poll(() => layers(page)).toEqual([...before, 'image'])
  expect(page.url()).not.toContain('mockup')
  expect(errors).toEqual([])
})

test('Campaign: en side vises i mockup fra menyen, og et designforslag blir en ny side', async ({ page }, info) => {
  test.setTimeout(150_000)
  const errors = errorsOf(page)
  await csNew(page, 'Forslag')
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)
  await page.locator('[data-cs-page]').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Vis i mockup …' }).click()
  const pop = page.locator('[data-ml-popup]')
  await expect(pop).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-cs-view="campaign"]')).toBeAttached()
  await pop.locator('[data-mk-close]').click()
  await expect(pop).toHaveCount(0)
  await page.locator('[data-cs-suggest-open]').click()
  await expect(page.locator('[data-suggest-card]').first()).toBeVisible({ timeout: 30_000 })
  await page.screenshot({ path: info.outputPath('forslag.png') })
  await page.locator('[data-suggest-use]').first().click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(3)
  await expect.poll(async () => (await campaigns(page))[0]?.pages.length).toBe(3)
  await page.reload()
  await page.locator('[data-cs-campaign="Forslag"] button').first().click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(3)
  // samme forslag når kampanjen lages
  await page.locator('[data-cs-back]').click()
  await page.locator('[data-cs-new]').click()
  await page.locator('[data-cs-mode="tpl"]').click()
  await page.locator('[data-cs-suggest]').click()
  await expect(page.locator('[data-suggest-card]').first()).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-suggest-use]').first().click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(1)
  expect(errors).toEqual([])
})
