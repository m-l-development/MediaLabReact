import { expect, test, type Page } from '@playwright/test'

/**
 * F-04: sidene får malens egen grafikk (sol, åser, korn …) bak layoutens innhold, og den følger riktig med når layouten
 * eller malen byttes, når rød tråd slås av og på, og etter omlasting.
 */
interface Layer { id: string; type: string; text?: string; x: number; y: number }
interface SPage { stored: { doc: { bg: string; layers: Layer[] } }; layout: { layoutId: string; under?: string; slots: Record<string, string> } }
async function stored(page: Page): Promise<SPage[]> {
  await page.waitForTimeout(900)
  return page.evaluate(async () => {
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      const all = db.objectStoreNames.contains('projects') ? await new Promise<{ tool: string; doc: { name: string; pages: SPage[] } }[]>((res) => {
        const r = db.transaction('projects').objectStore('projects').getAll()
        r.onsuccess = () => res(r.result as never)
      }) : []
      db.close()
      const env = all.find((e) => e.tool === 'campaign-studio' && e.doc.name === 'Malgrafikk')
      if (env) return env.doc.pages
    }
    throw new Error('ikke funnet')
  })
}
const art = (p?: SPage) => (p?.stored.doc.layers ?? []).filter((L) => p?.layout.slots[L.id]?.startsWith('deco:mal:')).map(({ id: _id, ...L }) => L)
const texts = (p?: SPage) => (p?.stored.doc.layers ?? []).filter((L) => L.type === 'text' && !p?.layout.slots[L.id]?.startsWith('deco:')).map((L) => L.text)

test('malens grafikk følger med ved layoutbytte, malbytte og rød tråd, og er lagret', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const pages = page.locator('[data-cs-page]')
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-name]').fill('Malgrafikk')
  await dlg.locator('[data-cs-gal="library:047"]').click()
  await dlg.locator('[data-cs-count="3"]').click()
  await dlg.locator('[data-cs-plan-row="1"] [data-cs-row-opt="program"]').click()
  await dlg.locator('[data-cs-plan-row="2"] [data-cs-row-opt="tekstside"]').click()
  await dlg.locator('[data-cs-create-pages]').click()
  await expect(pages).toHaveCount(3)
  const a = await stored(page)
  expect([a[1]?.layout.under, a[2]?.layout.under]).toEqual(['own', 'own'])
  expect(art(a[1]).length).toBeGreaterThan(1)
  expect(a[1]?.stored.doc.bg).toBe(a[0]?.stored.doc.bg)
  await page.screenshot({ path: info.outputPath('ny.png') })

  // ny layout: samme grafikk, ikke doblet
  await pages.nth(2).locator('[data-cs-layout]').click()
  const ld = page.getByRole('dialog', { name: 'Endre layout' })
  await ld.locator('[data-cs-opt="sitat"] [data-cs-opt-pick]').click()
  await ld.locator('[data-cs-pick-ok]').click()
  const b = await stored(page)
  expect([b[2]?.layout.layoutId, b[2]?.layout.under]).toEqual(['sitat', 'own'])
  expect(art(b[2]).length).toBeGreaterThanOrEqual(art(a[1]).length - 2)
  expect(b[1]).toEqual(a[1])

  // ny mal på én side: den nye malens grafikk, samme tekster
  await pages.nth(1).locator('[data-cs-more]').click()
  await pages.nth(1).locator('[data-cs-theme]').click()
  const td = page.getByRole('dialog', { name: 'Bytt mal' })
  await td.locator('[data-cs-gal="library:P2-06"]').click()
  await td.locator('[data-cs-theme-ok]').click()
  const c = await stored(page)
  expect(c[1]?.layout.under).toBe('own')
  expect(art(c[1])).not.toEqual(art(b[1]))
  expect(texts(c[1])).toEqual(texts(b[1]))
  expect(c[2]).toEqual(b[2])

  // rød tråd på og av: grafikken og plasseringen er som før
  await page.locator('[data-cs-thread-open]').click()
  await page.locator('[data-cs-thread-ok]').click()
  const d = await stored(page)
  expect(art(d[1])).toEqual(art(c[1]))
  expect(texts(d[1])).toEqual(texts(c[1]))
  await page.screenshot({ path: info.outputPath('trad.png') })
  await page.locator('[data-cs-thread-open]').click()
  await page.locator('[data-cs-thread-off]').click()
  const e = await stored(page)
  const round = (p?: SPage) => p?.stored.doc.layers.map((L) => [L.id, Math.round(L.x), Math.round(L.y)])
  expect(round(e[1])).toEqual(round(c[1]))

  await page.reload()
  await page.locator('[data-cs-campaign="Malgrafikk"] button').first().click()
  await expect(pages).toHaveCount(3)
  expect(await stored(page)).toEqual(e)
  expect(errors).toEqual([])
})
