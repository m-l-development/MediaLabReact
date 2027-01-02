import { expect, test } from '@playwright/test'
import { discardUnsaved } from './ask'
import { png } from './png'

/** Bildevelgeren med mange bilder: miniatyrer etter hvert som de vises, hvert bilde lastes ned høyst én gang. Falsk filliste, ingen ekte kall. */
test.setTimeout(60000)
test('Fellesmappe: bare synlige bilder lastes ned, og ingen på nytt neste gang', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'samme velger; knappen ligger i eget panel på mobil')
  discardUnsaved(page)
  const got: string[] = []
  let n = 0
  await page.route('**/src/app/services.ts*', async (route) => {
    const r = await route.fetch()
    const src = await r.text()
    const out = src
      .replace(/files: createFilesService\(data, \(\) => auth\.accessToken\(\)\)/, `files: createFilesService({ select: async (_t, o) => o.eq?.folder === 'bilder' ? Array.from({ length: 120 }, (_, i) => ({ id: 'f' + i, church_id: 'c1', file_name: 'bilde' + i + '.png', mime_type: 'image/png', file_size: 1, folder: 'bilder', visibility: 'church', created_at: '2026-01-01' })) : [] }, async () => 'test')`)
      .replace(/return \{\s*auth,/, `const me = { status: 'ready', me: { id: 'u1', email: 'test@example.invalid', full_name: 'Test Bruker', first_name: 'Test', last_name: 'Bruker', name: 'Test Bruker', roles: [], churches: [{ id: 'c1', name: 'Test' }] } }
        return { auth: { ...auth, state: { ...auth.state, get: () => me, subscribe: () => () => undefined } },`)
    expect(out).not.toBe(src)
    await route.fulfill({ response: r, body: out })
  })
  await page.route('**/api/ch?a=file.urls', (route) => {
    const { ids } = route.request().postDataJSON() as { ids: string[] }
    n++
    return route.fulfill({ json: { ok: true, urls: Object.fromEntries(ids.map((id) => [id, `https://filer.invalid/${id}?t=${n}`])) } }) // ny lenke hver gang, som i lagringen
  })
  await page.route('https://filer.invalid/**', (route) => {
    got.push(new URL(route.request().url()).pathname)
    return route.fulfill({ body: png(64, 36, () => [90, 120, 200, 255]), contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } })
  })
  const open = async () => {
    await page.goto('/app/photo-design')
    await page.locator('[data-tpl="blank"]').click()
    await page.getByRole('button', { name: 'Fellesmappe', exact: true }).first().click()
    await page.locator('[data-ch-picker]').getByRole('tab', { name: 'Fellesmappe' }).click()
    await expect(page.getByTitle('bilde0.png')).toBeVisible()
    await expect(page.getByTitle('bilde0.png').locator('span[style*="blob:"]')).toBeVisible()
  }
  await open()
  await page.waitForTimeout(1500)
  const first = got.length
  expect(first).toBeGreaterThan(0)
  expect(first).toBeLessThan(80)
  await open()
  await page.waitForTimeout(1500)
  expect(got.length).toBe(first)
  await page.getByTitle('bilde0.png').click()
  await expect(page.locator('[data-ch-picker]')).toHaveCount(0)
  expect(got.length - first).toBeLessThanOrEqual(1)
})
