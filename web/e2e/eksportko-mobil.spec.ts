import { expect, test, type Page } from '@playwright/test'

/** Eksportkøen på mobil: står over ikonlinjen og dekker ingen knapper, heller ikke på lave telefoner eller med åpent panel. */
async function noneCovered(page: Page): Promise<void> {
  const queue = page.locator('[data-export-queue]')
  await expect(queue).toBeVisible()
  const bad = await page.evaluate(() => {
    const out: string[] = []
    const q = (document.querySelector('[data-export-queue]') as HTMLElement).getBoundingClientRect()
    if (q.bottom > window.innerHeight) out.push('køen er utenfor skjermen')
    for (const b of document.querySelectorAll('[data-dock-tab], [data-dock-sheet] button[aria-label], [data-dock-bar] button')) {
      const r = b.getBoundingClientRect()
      const x = r.x + r.width / 2
      if (x < 0 || x > window.innerWidth) continue
      const top = document.elementFromPoint(x, r.y + r.height / 2)
      if (b.closest('[data-dock]') ? !top || !b.contains(top) : !!top?.closest('[data-export-queue]')) out.push(`${b.getAttribute('aria-label') ?? b.textContent} < ${top?.className} ${top?.textContent?.slice(0, 40)}`)
    }
    return out
  })
  expect(bad, JSON.stringify(page.viewportSize())).toEqual([])
}

async function check(page: Page, shot: string): Promise<void> {
  await page.screenshot({ path: shot.replace('.png', '-start.png') })
  // hold jobben i listen (ferdige jobber ryddes etter 8 s)
  await page.clock.pauseAt(Date.now() + 1000)
  for (const [width, height] of [[412, 839], [375, 667], [320, 568]] as const) {
    await page.setViewportSize({ width, height })
    await page.clock.runFor(50)
    await noneCovered(page)
    await page.locator('[data-dock-tab="add"]').click()
    await expect(page.locator('[data-dock-sheet="add"]')).toBeVisible()
    await noneCovered(page)
    await page.screenshot({ path: shot.replace('.png', `-panel-${height}.png`) })
    await page.locator('[data-dock-tab="add"]').click()
    if (height === 839) await page.screenshot({ path: shot })
  }
}

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobil', 'mobil')
  test.setTimeout(120_000)
  await page.clock.install()
})

test('Photo: eksportkøen dekker ikke knappene', async ({ page }, info) => {
  await page.goto('/app/photo-design')
  await page.getByRole('button', { name: 'Tomt', exact: true }).click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  await page.getByRole('button', { name: 'Last ned', exact: true }).click()
  await expect(page.locator('[data-export-job="done"]')).toBeVisible({ timeout: 30_000 })
  await check(page, info.outputPath('photo.png'))
})

test('Thumbnail: eksportkøen dekker ikke knappene', async ({ page }, info) => {
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  const nd = page.getByRole('dialog', { name: 'Ny mal' })
  await nd.locator('[data-tpl-cats] button', { hasText: 'Trailer' }).click()
  await nd.locator('[data-tpl-item="trl-22"]').click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Last ned/ }).first().click()
  await expect(page.locator('[data-export-job="done"]')).toBeVisible({ timeout: 30_000 })
  await check(page, info.outputPath('thumb.png'))
})
