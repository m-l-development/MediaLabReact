import fs from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * Eget bilde i en fotomal med den ekte AI-modellen (ormbg): motivet blir funnet og klippet ut, og tittelen legger seg bak
 * det. Bildene følger med appen, men brukes som om de var brukerens egne. Utfallet og et lite bilde av resultatet skrives i
 * loggen, så det kan ses uten å laste ned noe.
 */
const NO_CUT = /Fant ikke noe tydelig motiv|Motivet dekker for mye|Motivet kunne ikke klippes ut/
test('ekte utklipp av egne bilder i fotomaler', async ({ page }) => {
  test.setTimeout(900_000)
  // den øverste teksten på bildet i lista er tittelen
  const behind = page.locator('[data-pd-depths] [data-pd-depth]').first().locator('[data-pd-depth-set="behind"]')
  const out: string[] = []
  for (const [tpl, owns] of [['F-001', ['middag-6073811', 'kaffe-30546464', 'daap-10629783']], ['F-012', ['vaar-1713953', 'musikk-64057', 'jul-14683182']]] as const) {
    await page.goto('/app/photo-design')
    await page.locator('[data-pd-lib-open]').click()
    await page.locator(`[data-tpl-picker] [data-tpl-item="${tpl}"]`).click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
    for (const own of owns) {
      await page.locator('[data-layer]').filter({ hasText: 'Bilde' }).last().click()
      if ((await behind.getAttribute('aria-pressed')) !== 'true') await behind.click()
      await expect(behind).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 }).catch(() => undefined)
      const ch = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: 'Bytt bilde' }).click()
      const t0 = Date.now()
      await (await ch).setFiles({ name: 'eget.webp', mimeType: 'image/webp', buffer: fs.readFileSync(new URL(`../public/maler/${own}.webp`, import.meta.url)) })
      // malens eget utklipp tømmes straks; deretter ventes det på det nye fra modellen
      await expect(behind).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 })
      let how = ''
      await expect.poll(async () => {
        if ((await behind.getAttribute('aria-pressed')) === 'true') how = 'bak'
        else if (await page.getByText(NO_CUT).count()) how = 'foran: ' + (await page.getByText(NO_CUT).first().textContent())
        return how
      }, { timeout: 300_000, intervals: [200] }).not.toBe('')
      await page.waitForTimeout(500)
      if (how === 'bak' && (await behind.getAttribute('aria-pressed')) !== 'true') how = 'foran etter måling'
      out.push(how)
      const img = await page.locator('[data-pd-wrap] canvas').first().evaluate((c: HTMLCanvasElement) => {
        const k = document.createElement('canvas')
        k.width = 420
        k.height = Math.round((420 * c.height) / c.width)
        k.getContext('2d')!.drawImage(c, 0, 0, k.width, k.height)
        return k.toDataURL('image/jpeg', 0.7)
      })
      console.log(`UTFALL ${tpl} ${own} ${((Date.now() - t0) / 1000).toFixed(1)} s ${how}\nBILDE ${tpl}_${own} ${img}`)
    }
  }
  // modellen skal finne motivet i de fleste av disse bildene
  expect(out.filter((x) => x === 'bak').length).toBeGreaterThanOrEqual(4)
})
