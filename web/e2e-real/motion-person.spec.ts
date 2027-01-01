import { expect, test } from '@playwright/test'

/**
 * Motion Design → tekst bak personen med ekte modell (MODNet) og ekte video: en mann som snakker, hentet når testen
 * kjøres (eksempelvideoen til Remotions undertekstmal). Ordet «Bak personen»-stilen skriver skal være dekket av hodet og
 * synlig på begge sider.
 */
const CLIP = 'https://raw.githubusercontent.com/remotion-dev/remotion/main/packages/template-tiktok/public/sample-video.mp4'
const SECS = 3

test('Motion design: undertekst bak en ekte person i video', async ({ page }, info) => {
  test.setTimeout(900_000)
  const res = await fetch(CLIP)
  expect(res.ok, 'eksempelvideoen').toBe(true)
  const clip = Buffer.from(await res.arrayBuffer())
  await page.route('**/__klipp.mp4', (r) => r.fulfill({ status: 200, contentType: 'video/mp4', body: clip }))
  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
  await page.locator('[data-format="story"]').click()
  await page.locator('[data-tpl="blank"]').click()
  await expect(page.locator('[data-md-canvas]')).toBeVisible()
  await page.evaluate(async () => {
    const dt = new DataTransfer()
    dt.items.add(new File([await (await fetch('/__klipp.mp4')).blob()], 'klipp.mp4', { type: 'video/mp4' }))
    for (const k of ['dragover', 'drop']) document.querySelector('[data-md-editor]')?.dispatchEvent(new DragEvent(k, { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('[data-block="clip"]')).toHaveCount(1, { timeout: 60_000 })
  await page.locator('[data-md-tab="subs"]').click()
  const ch = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Importer .srt' }).click()
  await (await ch).setFiles({ name: 't.srt', mimeType: 'text/plain', buffer: Buffer.from(`1\n00:00:00,000 --> 00:00:0${SECS},000\nENGAGING\n`) })
  await page.locator('[data-md-subview="style"]').click()
  const t0 = Date.now()
  await page.locator('[data-md-sublook="bak"]').click()
  const st = page.locator('[data-md-person]').first()
  await expect(st).toHaveAttribute('data-md-person', 'run', { timeout: 180_000 })
  const t1 = Date.now()
  await expect(st).toHaveAttribute('data-md-person', /ok|err/, { timeout: 600_000 })
  expect(await st.getAttribute('data-md-person')).toBe('ok')
  const gpu = await page.evaluate(async () => !!(await (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu?.requestAdapter()))
  console.log(`Modellen lastet på ${((t1 - t0) / 1000).toFixed(1)} s, ${SECS} s video på ${((Date.now() - t1) / 1000).toFixed(1)} s (WebGPU: ${String(gpu)})`)
  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowRight')
  await page.waitForTimeout(1500)
  await info.attach('bilde', { body: await page.locator('[data-md-canvas]').screenshot(), contentType: 'image/png' })
  // hvite piksler i tekstens høyde: midt over hodet og ute på sidene
  const w = await page.locator('[data-md-canvas]').evaluate((c: HTMLCanvasElement) => {
    const part = (x0: number, x1: number, y0: number, y1: number) => {
      const X = Math.round(x0 * c.width), Y = Math.round(y0 * c.height), W = Math.round((x1 - x0) * c.width), H = Math.round((y1 - y0) * c.height)
      const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(X, Y, W, H).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (Math.min(d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0) > 225) n++
      return n / (W * H)
    }
    return { left: part(0.06, 0.3, 0.34, 0.44), head: part(0.45, 0.6, 0.4, 0.44), right: part(0.72, 0.94, 0.34, 0.44) }
  })
  console.log(JSON.stringify(w))
  expect(w.left).toBeGreaterThan(0.3)
  expect(w.right).toBeGreaterThan(0.3)
  expect(w.head).toBeLessThan(0.02)
})
