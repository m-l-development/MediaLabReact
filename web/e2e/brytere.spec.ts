import { expect, test, type Page } from '@playwright/test'

/**
 * Brytere (av/på) skal synes i lys og mørk visning: knotten mot sporet, i begge stillinger. En fargeendring gjorde begge
 * hvite, så det så ut som bryteren var borte når den sto på.
 */
test.beforeEach(() => test.skip(test.info().project.name === 'mobil', 'samme stiler på mobil'))

const open: Record<string, (page: Page) => Promise<void>> = {
  'photo-design': async (page) => {
    await page.goto('/app/photo-design')
    await page.locator('[data-tpl="blank"]').click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  },
  'thumbnail-studio': async (page) => {
    await page.goto('/app/thumbnail-studio')
    await page.getByRole('button', { name: /Ungdomsmøte/ }).click()
    await page.getByRole('button', { name: /Ny mal/ }).click()
    await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="blank"]').click()
  },
  'motion-design': async (page) => {
    await page.goto('/app/motion-design')
    await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
    await page.locator('[data-format="wide"]').click()
    await page.locator('[data-tpl="blank"]').click()
  },
  'loop-studio': async (page) => {
    await page.goto('/app/loop-studio?mal=blank')
    await expect(page.locator('[data-loop-canvas]')).toBeVisible({ timeout: 60_000 })
  },
}

/** Kontrasten mellom knott og spor i alle synlige brytere. Sporet er den første avrundede flaten, knotten er i eller etter den. */
const switches = (page: Page) => page.evaluate(() => {
  const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
  const lum = (c: string) => {
    const [r = 0, g = 0, b = 0] = rgb(c).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const seen = (c: string) => (rgb(c)[3] ?? 1) > 0.5
  return [...document.querySelectorAll<HTMLElement>('[role="switch"]')].filter((e) => e.offsetWidth).map((e) => {
    const track = [...e.querySelectorAll<HTMLElement>('*')].find((x) => x.offsetWidth >= 20 && x.offsetWidth <= 40 && x.offsetHeight <= 24 && seen(getComputedStyle(x).backgroundColor))
    if (!track) return { name: e.textContent.trim(), on: e.getAttribute('aria-checked'), ratio: 0 }
    const knob = track.firstElementChild ? getComputedStyle(track.firstElementChild) : getComputedStyle(track, '::after')
    const [a, b] = [lum(getComputedStyle(track).backgroundColor), lum(knob.backgroundColor)].sort((x, y) => y - x) as [number, number]
    return { name: e.textContent.trim(), on: e.getAttribute('aria-checked'), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 10) / 10 }
  })
})

for (const theme of ['light', 'dark']) {
  for (const [tool, go] of Object.entries(open)) {
    test(`${tool}, ${theme === 'light' ? 'lys' : 'mørk'} visning: bryterne synes både av og på`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('medialab.theme', t), theme)
      await go(page)
      const adv = page.locator('[data-adv-toggle]').first()
      await expect(adv).toBeVisible()
      for (let i = 0; i < 2; i++) {
        await page.waitForTimeout(400) // fargeovergangen er ferdig
        const all = await switches(page)
        expect(all.length).toBeGreaterThan(1)
        for (const s of all) expect(s.ratio, `${s.name} (${s.on === 'true' ? 'på' : 'av'})`).toBeGreaterThan(2.5)
        await adv.click()
      }
      if (process.env.ML_SHOT) { await page.mouse.move(700, 500); await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.ML_SHOT}-${tool}-${theme}.png` }) }
    })
  }
}
