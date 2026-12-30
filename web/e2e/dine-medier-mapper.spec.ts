import { expect, test, type Page } from '@playwright/test'

/** Mapper i «Dine medier» og brukerens Dropbox samme sted. Dropbox er en falsk, liten filliste i minnet – ingen ekte kall. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const file = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG })

async function fakeDropbox(page: Page) {
  const db = new Map<string, 'file' | 'folder'>([['/Bilder', 'folder'], ['/plakat.png', 'file'], ['/notat.pdf', 'file']])
  await page.route('**/src/app/services.ts*', async (route) => {
    const r = await route.fetch()
    const src = await r.text()
    const out = src.replace(/client \? \{ dropbox: createDropboxService\(.*?\) \} : \{\}/s, '{ dropbox: createDropboxService(async () => "test") }')
    expect(out).not.toBe(src)
    await route.fulfill({ response: r, body: out })
  })
  const cors = { 'access-control-allow-origin': '*' }
  let uploading = ''
  await page.route('**/api/ch?a=dropbox.*', async (route) => {
    const a = new URL(route.request().url()).searchParams.get('a')
    const b = (route.request().postDataJSON() ?? {}) as Record<string, string>
    const ok = (body: object = {}) => route.fulfill({ json: { ok: true, ...body } })
    const conflict = () => route.fulfill({ status: 409, json: { ok: false, error: 'dropbox_conflict' } })
    if (a === 'dropbox.status') return ok({ configured: true, connected: true, allowed: true, account_name: 'Test' })
    if (a === 'dropbox.list') {
      const dir = `${b.path ?? ''}/`
      return ok({ entries: [...db].filter(([p]) => p.startsWith(dir) && !p.slice(dir.length).includes('/')).map(([path, tag]) => ({ tag, path, name: path.slice(dir.length), size: tag === 'file' ? PNG.length : null, modified: null })), cursor: null, has_more: false })
    }
    if (a === 'dropbox.thumbs') return ok({ thumbs: {} })
    if (a === 'dropbox.link') return ok({ url: 'https://test.dl.dropboxusercontent.com/x' })
    if (a === 'dropbox.uploadLink') return ok({ url: 'https://content.dropboxapi.com/apitul/1/x', path: (uploading = `${b.folder}/${b.name}`) })
    if (a === 'dropbox.createFolder') {
      const p = `${b.folder}/${b.name}`
      if (db.has(p)) return conflict()
      db.set(p, 'folder')
      return ok({ path: p })
    }
    if (a === 'dropbox.move') {
      const p = `${b.folder}${b.path?.slice(b.path.lastIndexOf('/'))}`
      if (db.has(p)) return conflict()
      db.set(p, db.get(b.path as string) ?? 'file')
      db.delete(b.path as string)
      return ok({ path: p })
    }
    db.delete(b.path as string)
    return ok()
  })
  await page.route('https://test.dl.dropboxusercontent.com/**', (route) => route.fulfill({ body: PNG, contentType: 'application/binary', headers: cors }))
  await page.route('https://content.dropboxapi.com/**', (route) => {
    db.set(uploading, 'file')
    return route.fulfill({ json: { path_display: uploading }, headers: cors })
  })
  return db
}

test('mapper: opprett, last opp i mappen, flytt ut, gi nytt navn, og alt står der etter omlasting', async ({ page }) => {
  await page.goto('/app/medier')
  await expect(page.locator('[data-media-dropbox]')).toHaveCount(0)   // ikke satt opp på serveren
  await page.getByRole('button', { name: 'Ny mappe' }).click()
  await page.getByLabel('Navn på mappen').fill('Påske')
  await page.getByRole('button', { name: 'Opprett' }).click()
  await page.locator('[data-media-folder-open="Påske"]').click()
  await page.locator('input[type=file]').setInputFiles(file('a.png'))
  await expect(page.locator('[data-media-card]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Gi nytt navn' }).click()
  await page.getByLabel('Navn på mappen').fill('Påske 2027')
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.locator('[data-media-folder]')).toHaveText('Påske 2027')

  await page.reload()
  await expect(page.locator('[data-media-folder-open]')).toHaveCount(1)
  await expect(page.locator('[data-media-card]')).toHaveCount(0)
  await page.locator('[data-media-folder-open="Påske 2027"]').click()
  await expect(page.locator('[data-media-card]')).toHaveCount(1)

  // fjerning av mappen beholder filen
  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: 'Fjern mappen' }).click()
  await expect(page.locator('[data-media-card]')).toHaveCount(1)
  await expect(page.locator('[data-media-folder-open]')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('[data-media-card]')).toHaveCount(1)
})

test('to like filer: meldingen stemmer med det som vises', async ({ page }) => {
  await page.goto('/app/medier')
  const input = page.locator('input[type=file]')
  await input.setInputFiles([file('a.png'), file('b.png')])
  await expect(page.getByText('1 fil(er) lagt til. 1 fil(er) er like')).toBeVisible()
  await expect(page.locator('[data-media-card]')).toHaveCount(1)
  await input.setInputFiles(file('a.png'))
  await expect(page.getByText(/^1 fil\(er\) er like/)).toBeVisible()
  await expect(page.locator('[data-media-card]')).toHaveCount(1)
})

test('Dropbox i Dine medier: mappe, flytt, konflikt, slett med bekreftelse og kopi begge veier', async ({ page }) => {
  const db = await fakeDropbox(page)
  await page.goto('/app/medier')
  await page.locator('[data-media-dropbox]').click()
  const files = page.locator('[data-dbx-files]')
  await expect(files.locator('[data-dbx-row]')).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await files.getByRole('button', { name: 'Ny mappe' }).click()
  await files.getByLabel('Navn på mappen').fill('Bilder')
  await files.getByRole('button', { name: 'Opprett' }).click()
  await expect(files.getByRole('alert')).toContainText('Det finnes allerede')
  await files.getByLabel('Navn på mappen').fill('Jul')
  await files.getByRole('button', { name: 'Opprett' }).click()
  await expect.poll(() => db.get('/Jul')).toBe('folder')

  const got = page.waitForEvent('download')
  await files.getByRole('button', { name: 'Last ned: plakat.png' }).click()
  expect((await got).suggestedFilename()).toBe('plakat.png')

  await files.getByRole('button', { name: 'Kopier til Dine medier: plakat.png' }).click()
  await expect(files.getByRole('status')).toContainText('er kopiert til Dine medier')
  await files.getByRole('button', { name: 'Flytt til mappe: plakat.png' }).click()
  await files.getByRole('button', { name: 'Jul', exact: true }).click()
  await files.getByRole('button', { name: 'Flytt hit' }).click()
  await expect.poll(() => db.has('/Jul/plakat.png') && !db.has('/plakat.png')).toBe(true)

  // fra Dine medier til mappen som er åpen
  await files.getByRole('button', { name: 'Opp en mappe' }).click()
  await files.getByRole('button', { name: 'Bilder', exact: true }).click()
  await expect(files.getByText('Mappen er tom.')).toBeVisible()
  await files.getByRole('button', { name: 'Legg til fra Dine medier' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /plakat/ }).click()
  await expect.poll(() => db.get('/Bilder/plakat.png')).toBe('file')
  await expect(files.locator('[data-dbx-row="file"]')).toHaveCount(1)

  page.once('dialog', (d) => void d.dismiss())
  await files.getByRole('button', { name: 'Slett fra Dropbox: plakat.png' }).click()
  expect(db.has('/Bilder/plakat.png')).toBe(true)
  page.once('dialog', (d) => void d.accept())
  await files.getByRole('button', { name: 'Slett fra Dropbox: plakat.png' }).click()
  await expect.poll(() => db.has('/Bilder/plakat.png')).toBe(false)

  // samme visning etter omlasting, og kopien ligger i nettleseren
  await page.reload()
  await expect(files).toBeVisible()
  await page.getByRole('button', { name: 'I nettleseren' }).click()
  await expect(page.locator('[data-media-card]')).toHaveCount(1)
})
