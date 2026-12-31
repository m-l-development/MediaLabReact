import { expect, test, type Page } from '@playwright/test'
import { csNew, photoNew, photoOpenFirst, tsNewBlank, tsOpenCat, tsSave } from './datatap-lib'

/**
 * ST-03: bilder som ikke ligger på denne enheten, listes opp i Campaign, Photo og Thumbnail, og kan legges inn igjen uten
 * at prosjektet endres. Innholdet fjernes fra IndexedDB (som på en annen enhet), og kontrolleres etter omlasting.
 */
const errorsOf = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

/** To ulike bilder laget i nettleseren. */
const makePng = (page: Page, color: string) => page.evaluate(async (c) => {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 64
  const g = cv.getContext('2d') as CanvasRenderingContext2D
  g.fillStyle = c
  g.fillRect(0, 0, 64, 64)
  return cv.toDataURL('image/png').split(',')[1] as string
}, color).then((b) => Buffer.from(b, 'base64'))

/** Legger inn et bilde med knappen «Bilde», som brukeren gjør. */
async function addImage(page: Page, name: string, buffer: Buffer) {
  const add = page.locator('[data-dock-tab="add"]')
  if ((await add.isVisible()) && !(await page.getByRole('button', { name: 'Bilde', exact: true }).isVisible())) await add.click()
  const choose = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).click()
  await (await choose).setFiles({ name, mimeType: 'image/png', buffer })
  // laglisten ligger bak «Lag» på mobil
  if (await add.isVisible()) await page.waitForTimeout(800)
  else await expect(page.getByText(name.replace('.png', '')).first()).toBeVisible()
}

/** Fjerner bildeinnholdet på enheten; postene om bildene beholdes. Gir antallet som ble fjernet. */
const dropContent = (page: Page) => page.evaluate(async () => {
  let n = 0
  for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d.name as string); r.onsuccess = () => res(r.result) })
    if (db.objectStoreNames.contains('blobs')) {
      await new Promise<void>((res) => {
        const tx = db.transaction('blobs', 'readwrite')
        const s = tx.objectStore('blobs')
        s.count().onsuccess = (e) => { n += (e.target as IDBRequest<number>).result }
        s.clear()
        tx.oncomplete = () => res()
      })
    }
    db.close()
  }
  return n
})
const docs = (page: Page, tool: string) => page.evaluate(async (t) => {
  const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
  const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
  const all = await new Promise<{ tool: string; doc: unknown }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result as never) })
  db.close()
  return JSON.stringify(all.filter((x) => x.tool === t).map((x) => x.doc))
}, tool)

test('Campaign: bildene listes, legges inn igjen, og prosjektet er uendret', async ({ page }, info) => {
  test.setTimeout(150_000)
  const errors = errorsOf(page)
  await csNew(page, 'Mangler')
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)
  await expect(page.locator('[data-missing-media]')).toHaveCount(0)
  const red = await makePng(page, '#c02020')
  const blue = await makePng(page, '#2040c0')
  await page.locator('[data-cs-page]').first().locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await addImage(page, 'raud.png', red)
  await addImage(page, 'blaa.png', blue)
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect.poll(() => docs(page, 'campaign-studio').then((d) => new Set(d.match(/m:[0-9a-f-]{36}/g)).size), { timeout: 20_000 }).toBe(2)
  if (await page.locator('[data-cs-pages]').isVisible()) await page.locator('[data-cs-pages]').click()
  await page.waitForTimeout(1200)
  const before = (await docs(page, 'campaign-studio')).match(/m:[0-9a-f-]{36}/g)
  await page.goto('/app/')
  expect(await dropContent(page)).toBeGreaterThan(0)

  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-campaign="Mangler"] button').first().click()
  await expect(page.locator('[data-missing-media="2"]')).toContainText('2 bilder mangler på denne enheten.')
  await page.locator('[data-missing-open]').click()
  const dlg = page.locator('[data-missing-dialog]')
  await expect(dlg).toContainText('raud.png')
  await expect(dlg).toContainText('blaa.png')
  await dlg.screenshot({ path: info.outputPath('liste.png') })
  // flere filer: bare nøyaktig like bilder kobles
  await dlg.locator('[data-missing-files]').setInputFiles([{ name: 'kopi.png', mimeType: 'image/png', buffer: blue }, { name: 'raud.png', mimeType: 'image/png', buffer: await makePng(page, '#20c020') }])
  await expect(dlg.locator('[data-missing-msg]')).toHaveText('Bildet er på plass.')
  await expect(dlg.locator('[data-missing-item]')).toHaveCount(1)
  // en annen fil enn den som mangler: appen spør først, og «Avbryt» endrer ingenting
  const wrong = page.waitForEvent('filechooser')
  await dlg.locator('[data-missing-pick]').click()
  await (await wrong).setFiles({ name: 'feil.png', mimeType: 'image/png', buffer: await makePng(page, '#20c020') })
  await expect(dlg.locator('[data-missing-msg]')).toContainText('Dette er ikke samme fil som «raud.png»')
  await dlg.locator('[data-missing-keep]').click()
  await expect(dlg.locator('[data-missing-item]')).toHaveCount(1)
  // det siste velges for hånd
  const choose = page.waitForEvent('filechooser')
  await dlg.locator('[data-missing-pick]').click()
  await (await choose).setFiles({ name: 'ny.png', mimeType: 'image/png', buffer: red })
  await expect(page.locator('[data-missing-media]')).toHaveCount(0)
  await page.reload()
  await page.locator('[data-cs-campaign="Mangler"] button').first().click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)
  await page.waitForTimeout(600)
  await expect(page.locator('[data-missing-media]')).toHaveCount(0)
  expect((await docs(page, 'campaign-studio')).match(/m:[0-9a-f-]{36}/g)).toEqual(before)
  expect(errors).toEqual([])
})

test('Photo: bildet vises igjen på lerretet uten at prosjektet blir merket som endret', async ({ page }, info) => {
  test.setTimeout(120_000)
  const errors = errorsOf(page)
  await photoNew(page, 'Tittel')
  const green = await makePng(page, '#00ff00')
  await addImage(page, 'gront.png', green)
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect.poll(() => docs(page, 'photo-design').then((d) => /m:[0-9a-f-]{36}/.test(d)), { timeout: 20_000 }).toBe(true)
  await page.waitForTimeout(800)
  expect(await dropContent(page)).toBeGreaterThan(0)
  await photoOpenFirst(page)
  await expect(page.locator('[data-missing-media="1"]')).toBeVisible()
  await page.screenshot({ path: info.outputPath('photo-linje.png') })
  const hasGreen = () => page.evaluate(() => [...document.querySelectorAll('canvas')].some((c) => {
    const g = c.width > 60 && c.height > 60 ? c.getContext('2d') : null
    if (!g) return false
    const d = g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data
    return (d[1] as number) > 240 && (d[0] as number) < 20
  }))
  expect(await hasGreen()).toBe(false)
  const strip = (d: string) => d.replace(/"thumb":"[^"]*"/g, '')
  const before = strip(await docs(page, 'photo-design'))
  await page.locator('[data-missing-open]').click()
  const choose = page.waitForEvent('filechooser')
  await page.locator('[data-missing-pick]').click()
  await (await choose).setFiles({ name: 'gront.png', mimeType: 'image/png', buffer: green })
  await expect(page.locator('[data-missing-media]')).toHaveCount(0)
  await expect.poll(hasGreen).toBe(true)
  await page.waitForTimeout(1200)
  expect(strip(await docs(page, 'photo-design'))).toBe(before)
  expect(errors).toEqual([])
})

test('Thumbnail: bildet som mangler, kan legges inn igjen', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'samme varsel og vindu som i Photo')
  test.setTimeout(120_000)
  const errors = errorsOf(page)
  await tsOpenCat(page)
  await tsNewBlank(page)
  const blue = await makePng(page, '#2040c0')
  const choose = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).first().click()
  await (await choose).setFiles({ name: 'blaa.png', mimeType: 'image/png', buffer: blue })
  await expect.poll(async () => page.locator('[data-ts-view="edit"]').textContent()).toContain('Bilde')
  await page.waitForTimeout(600)
  await tsSave(page, 'Mangler')
  await expect.poll(() => docs(page, 'thumbnail-studio').then((d) => /m:[0-9a-f-]{36}/.test(d)), { timeout: 20_000 }).toBe(true)
  await page.goto('/app/')
  expect(await dropContent(page)).toBeGreaterThan(0)
  await tsOpenCat(page)
  await page.getByRole('button', { name: 'Mangler', exact: true }).first().click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-missing-media="1"]')).toBeVisible({ timeout: 20_000 })
  await page.locator('[data-missing-open]').click()
  const again = page.waitForEvent('filechooser')
  await page.locator('[data-missing-pick]').click()
  await (await again).setFiles({ name: 'blaa.png', mimeType: 'image/png', buffer: blue })
  await expect(page.locator('[data-missing-media]')).toHaveCount(0)
  expect(errors).toEqual([])
})
