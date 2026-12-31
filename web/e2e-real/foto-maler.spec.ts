import fs from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * Eget bilde i en fotomal med den ekte AI-modellen (ormbg): motivet blir funnet og klippet ut, og tittelen legger seg bak
 * det. Bildene er de samme som følger med malene, brukt som om de var brukerens egne.
 */
for (const [own, tpl] of [['middag-5419303', 'F-001'], ['vaar-6958012', 'F-004'], ['kaffe-1727123', 'F-006']] as const) {
  test(`ekte utklipp: ${own} i ${tpl}`, async ({ page }, info) => {
    test.setTimeout(420_000)
    await page.goto('/app/photo-design')
    await page.locator('[data-pd-lib-open]').click()
    await page.locator(`[data-tpl-picker] [data-tpl-item="${tpl}"]`).click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
    await page.locator('[data-layer]').filter({ hasText: 'Bilde' }).last().click()
    const ch = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Bytt bilde' }).click()
    await (await ch).setFiles({ name: 'eget.webp', mimeType: 'image/webp', buffer: fs.readFileSync(new URL(`../public/maler/${own}.webp`, import.meta.url)) })
    await expect(page.locator('[data-pd-behind]')).toHaveAttribute('aria-pressed', 'true', { timeout: 400_000 })
    await page.screenshot({ path: info.outputPath(`foto-maler-${own}.png`) })
  })
}
