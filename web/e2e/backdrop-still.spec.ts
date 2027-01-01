import { expect, test, type Page } from '@playwright/test'

/** Den uskarpe bakgrunnen bak panelene står helt stille: den følger verken avspilling eller endringer i bildet. */

const open: [string, (page: Page) => Promise<void>, ((page: Page) => Promise<void>)?][] = [
  ['Motion Design', async (page) => { await page.goto('/app/motion-design'); await page.getByRole('button', { name: 'Nytt prosjekt' }).click(); await page.locator('[data-format="wide"]').click(); await page.locator('[data-tpl]:not([data-tpl="blank"])').first().click(); await page.locator('[data-md-canvas]').waitFor() }, async (page) => { await page.keyboard.press('Space') }],
  ['Thumbnail Studio', async (page) => { await page.goto('/app/thumbnail-studio'); await page.getByRole('button', { name: /Søndagsmøte/ }).click(); await page.getByRole('button', { name: /Ny mal/ }).click(); await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="base:main"]').click(); await page.locator('[data-ts-view="edit"]').waitFor() }],
  ['Mockups', async (page) => { await page.goto('/app/mockups?mockup=tv-wall') }],
  ['Loop Studio', async (page) => { await page.goto('/app/loop-studio?mal=week&demo=1'); await page.locator('[data-loop-canvas]').waitFor() }],
]

for (const [k, go, act] of open) {
  test(`${k}: bakgrunnen bak panelene står stille`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobil', 'den uskarpe bakgrunnen finnes bare på PC')
    await go(page)
    const back = page.locator('[data-ml-still]')
    await expect(back).toHaveAttribute('data-ready', '', { timeout: 30_000 })
    const look = () => back.evaluate((e: HTMLCanvasElement) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, e.toDataURL()].join() })
    const art = () => page.locator('[data-ml-artboard]').evaluate((e: HTMLCanvasElement) => e.toDataURL())
    const before = await look()
    const first = await art()
    await act?.(page)
    // et helt annet bilde på lerretet skal heller ikke synes i bakgrunnen
    if (!act) await page.locator('[data-ml-artboard]').evaluate((e: HTMLCanvasElement) => { const g = e.getContext('2d')!; g.fillStyle = '#f0f'; g.fillRect(0, 0, e.width, e.height) })
    if (act) await expect.poll(art, { timeout: 10_000 }).not.toBe(first)
    await page.waitForTimeout(900)
    expect(await look()).toBe(before)
  })
}
