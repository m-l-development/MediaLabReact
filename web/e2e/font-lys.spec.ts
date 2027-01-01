import { expect, test } from '@playwright/test'

/** Skriftvalget og tekstverktøylinjen følger lys og mørk visning, og teksten på det som er valgt kan leses. */
for (const theme of ['light', 'dark'] as const) {
  test(`skriftvalget i ${theme === 'light' ? 'lys' : 'mørk'} visning`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'samme stiler; på mobil ligger feltene i egne faner')
    await page.addInitScript((t) => localStorage.setItem('medialab.theme', t), theme)
    await page.goto('/app/photo-design')
    await page.locator('[data-pd-lib-open]').click()
    await page.locator('[data-tpl="photo"]').click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
    await page.locator('[data-pd-add="text"], [data-pd-add-text]').or(page.getByRole('button', { name: 'Tekst', exact: true })).first().click()
    const light = (sel: string, prop: 'color' | 'backgroundColor') => page.locator(sel).first().evaluate((el, p) => {
      const [r = 0, g = 0, b = 0] = (getComputedStyle(el)[p].match(/[\d.]+/g) ?? []).map(Number)
      return (r + g + b) / 765
    }, prop)
    const panel = async (sel: string) => (await light(sel, 'backgroundColor')) > 0.5
    expect(await panel('.fp-trigger')).toBe(theme === 'light')
    expect(await panel('.fp-quick .fp-size')).toBe(theme === 'light')
    const under = '[data-tq="underline"]'
    await page.locator(under).click()
    await expect(page.locator(under)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => Math.abs((await light(under, 'color')) - (await light(under, 'backgroundColor')))).toBeGreaterThan(0.6)
    await page.locator('.fp-trigger').first().click()
    expect(await panel('.fp-pop')).toBe(theme === 'light')
    expect(Math.abs((await light('.fp-tabs button.on', 'color')) - (await light('.fp-tabs button.on', 'backgroundColor')))).toBeGreaterThan(0.6)
  })
}

test('Loop Studio i lys visning: skriftnavnet, krysset og stjernene synes', async ({ page, isMobile }) => {
  test.skip(isMobile, 'samme stiler')
  await page.addInitScript(() => localStorage.setItem('medialab.theme', 'light'))
  await page.goto('/app/loop-studio?mal=blank')
  await page.getByRole('button', { name: /Stor tittel/ }).first().click()
  await page.getByRole('button', { name: 'Stil', exact: true }).first().click()
  await page.locator('.fp-trigger').first().click()
  for (const sel of ['.fp-trigger', '.fp-x', '.fp-star', '.fp-tool > button:not(.on)']) {
    const sum = await page.locator(sel).first().evaluate((el) => (getComputedStyle(el).color.match(/[\d.]+/g) ?? []).slice(0, 3).reduce((a, v) => a + Number(v), 0))
    expect(sum, sel).toBeLessThan(330)
  }
})
