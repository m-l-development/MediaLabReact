import { expect, test, type Page } from '@playwright/test'
import { discardUnsaved } from './ask'

/** Små telefoner og telefon på siden: ikonlinjen er hel, delene i editoren ligger ikke oppå hverandre, og siden kan rulles. */
const box = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox()
  if (!b) throw new Error(`${sel} vises ikke`)
  return b
}

test.skip(({ isMobile }) => !isMobile, 'mobil')

test('Photo på siden: hele ikonlinjen ligger inne i editoren', async ({ page }) => {
  discardUnsaved(page)
  for (const width of [734, 852]) {
    await page.setViewportSize({ width, height: 343 })
    await page.goto('/app/photo-design')
    await page.locator('[data-tpl="blank"]').first().click()
    const tab = page.locator('[data-dock-tab="add"]')
    if (!(await tab.count())) continue // bred nok til PC-oppsettet
    await expect(tab).toBeVisible()
    const editor = await box(page, '[data-ml-workspace]')
    const t = await box(page, '[data-dock-tab="add"]')
    expect(t.y + t.height).toBeLessThanOrEqual(editor.y + editor.height)
    await tab.scrollIntoViewIfNeeded()
    await expect(tab).toBeInViewport({ ratio: 1 })
  }
})

test('Motion: avspillingsknappene og tidslinjen ligger ikke oppå hverandre på lave skjermer', async ({ page }) => {
  for (const [width, height] of [[320, 568], [734, 343]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto('/app/motion-design')
    await page.locator('[data-md-new]').click()
    await page.locator('[data-format]').first().click()
    await page.locator('[data-tpl="blank"]').first().click()
    await expect(page.locator('[data-md-canvas]')).toBeVisible()
    const last = await page.getByRole('button', { name: 'Markør', exact: true }).first().boundingBox()
    const zoom = await page.getByRole('button', { name: 'Zoom inn', exact: true }).first().boundingBox()
    expect(last && zoom && last.y + last.height <= zoom.y).toBe(true)
    const upload = page.getByRole('button', { name: /Last opp video/ }).first()
    await upload.scrollIntoViewIfNeeded()
    await expect(upload).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  }
})

test('Mockups på liten telefon: navnet dekkes ikke av pilene, og skrivefelt er minst 16 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/app/mockups?mockup=tv-wall')
  const name = await box(page, '[data-ml-workspace] header > span')
  for (const n of ['Forrige (←)', 'Neste (→)']) {
    const b = await page.getByRole('button', { name: n }).boundingBox()
    if (!b) throw new Error(n)
    expect(b.y).toBeGreaterThanOrEqual(name.y + name.height - 1)
  }
  // under 16 px zoomer Safari på iPhone inn når feltet får fokus
  await page.goto('/app/medier')
  const field = page.locator('input[type="search"], input[type="text"], input:not([type])').first()
  await expect(field).toBeVisible()
  expect(await field.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16)
})

test('Motion fra mal: stor video med lukket panel, en fane åpner det, og alt er synlig på siden', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 720 })
  await page.goto('/app/motion-design')
  await page.locator('[data-md-new]').click()
  await page.locator('[data-format="story"], [data-format="reel"]').first().click()
  await page.locator('[data-tpl="meet"]').first().click()
  const canvas = page.locator('[data-md-canvas]')
  await expect(canvas).toBeVisible()
  await expect.poll(async () => (await canvas.boundingBox())?.height ?? 0).toBeGreaterThan(180)
  // sporets handlinger ligger i menyen, så navnet får plass
  await page.locator('[data-md-trackmenu]').first().click()
  await expect(page.getByRole('menuitem', { name: 'Lås sporet' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('[data-md-tab="media"]').click()
  await expect(page.getByRole('button', { name: /Last opp video/ }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Legg til', exact: true }).first().click()
  await expect(page.getByRole('button', { name: /Last opp video/ }).first()).toBeHidden()
  // telefon på siden: video, avspilling, tidslinje og «Eksporter» uten å rulle siden
  await page.setViewportSize({ width: 750, height: 330 })
  for (const l of [canvas, page.getByRole('button', { name: 'Spill av' }).first(), page.getByRole('button', { name: 'Zoom inn', exact: true }), page.getByRole('button', { name: 'Eksporter', exact: true })]) await expect(l).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0)
})
