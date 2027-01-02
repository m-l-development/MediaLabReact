import { answered, onceAsk } from './ask'
import { expect, test, type Page } from '@playwright/test'

/** Mapper i «Dine medier» og brukerens Dropbox samme sted. Dropbox er en falsk, liten filliste i minnet – ingen ekte kall. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** Ett bilde per farge, så filene er ulike (like filer lagres én gang). */
const other = (name: string, n: number) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from([n])]) })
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
      const p = `${b.folder}/${b.name ?? b.path?.slice(b.path.lastIndexOf('/') + 1)}`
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

const cards = (page: Page) => page.locator('[data-media-card]')
const nameIt = async (page: Page, name: string, button: string) => {
  const d = page.locator('[data-name-dialog]')
  await d.getByRole('textbox').fill(name)
  await d.getByRole('button', { name: button, exact: true }).click()
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

test('mapper: opprett, last opp i mappen, nytt navn, tilbakeknappen, og alt står der etter omlasting', async ({ page }) => {
  await page.goto('/app/medier')
  await expect(page.locator('[data-media-dropbox]')).toHaveCount(0)   // ikke satt opp på serveren
  await page.getByRole('button', { name: 'Ny mappe' }).click()
  await nameIt(page, 'Påske', 'Opprett')
  await expect(page.locator('[data-name-dialog]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Ny mappe' }).click()
  await nameIt(page, 'påske', 'Opprett')
  await expect(page.locator('[data-name-dialog]').getByRole('alert')).toContainText('finnes allerede')
  await page.keyboard.press('Escape')

  await page.locator('[data-media-folder-open="Påske"]').click()
  await page.locator('input[type=file]').setInputFiles(file('a.png'))
  await expect(cards(page)).toHaveCount(1)
  await page.goBack()
  await expect(page.locator('[data-media-folder-open="Påske"]')).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  await page.goForward()
  await expect(cards(page)).toHaveCount(1)
  await page.locator('[data-media-folder] + button').click()
  await nameIt(page, 'Påske 2027', 'Lagre')
  await expect(page.locator('[data-media-folder]')).toHaveText('Påske 2027')

  await page.reload()
  await expect(page.locator('[data-media-folder]')).toHaveText('Påske 2027')
  await expect(cards(page)).toHaveCount(1)
  // fjerning av mappen beholder filen
  onceAsk(page, (d) => void d.accept())
  await page.getByRole('button', { name: 'Fjern mappen' }).click()
  await answered(page)
  await expect(page.locator('[data-media-folder-open]')).toHaveCount(0)
  await expect(cards(page)).toHaveCount(1)
  await page.reload()
  await expect(cards(page)).toHaveCount(1)
})

test('to like filer: meldingen stemmer med det som vises', async ({ page }) => {
  await page.goto('/app/medier')
  const input = page.locator('input[type=file]')
  await input.setInputFiles([file('a.png'), file('b.png')])
  await expect(page.getByText('1 fil(er) lagt til. 1 fil(er) er like')).toBeVisible()
  await expect(cards(page)).toHaveCount(1)
  await input.setInputFiles(file('a.png'))
  await expect(page.getByText(/^1 fil\(er\) er like/)).toBeVisible()
  await expect(cards(page)).toHaveCount(1)
})

test('flere valgt: flytt, last ned som ZIP og fjern; nytt navn beholder filendelsen; stor visning', async ({ page }) => {
  await page.goto('/app/medier')
  await page.locator('input[type=file]').setInputFiles([other('a.png', 1), other('b.png', 2), other('c.png', 3)])
  await expect(cards(page)).toHaveCount(3)
  await page.getByRole('button', { name: 'Ny mappe' }).click()
  await nameIt(page, 'Jul', 'Opprett')

  await page.getByRole('button', { name: 'Velg flere' }).click()
  const bar = page.locator('[data-selection]')
  await page.getByRole('button', { name: 'Velg: a.png' }).click()
  await page.getByRole('button', { name: 'Velg: b.png' }).click()
  await expect(bar).toContainText('2 valgt')
  expect(await fits(page)).toBe(true)
  const zip = page.waitForEvent('download')
  await bar.getByRole('button', { name: 'Last ned' }).click()
  expect((await zip).suggestedFilename()).toBe('Dine medier.zip')
  await bar.getByRole('button', { name: 'Flytt til mappe' }).click()
  await page.locator('[data-media-folder-open="Jul"]').click()
  await page.getByRole('button', { name: 'Flytt hit' }).click()
  await expect(cards(page)).toHaveCount(2)
  await page.goBack()
  await expect(cards(page)).toHaveCount(1)

  await cards(page).getByRole('button', { name: 'Gi nytt navn' }).click()
  await expect(page.locator('[data-name-dialog]').getByRole('textbox')).toHaveValue('c')
  await nameIt(page, 'Plakat', 'Lagre')
  await expect(cards(page)).toContainText('Plakat.png')

  await page.locator('[data-media-folder-open="Jul"]').click()
  await page.locator('[data-media-open]').first().click()
  const big = page.locator('[data-preview]')
  await expect(big.getByRole('img')).toBeVisible()
  const first = await big.getAttribute('aria-label')
  await page.keyboard.press('ArrowRight')
  await expect(big).not.toHaveAttribute('aria-label', first as string)
  await expect(big.getByRole('img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(big).toHaveCount(0)

  await page.getByRole('button', { name: 'Velg flere' }).click()
  await bar.getByRole('button', { name: 'Velg alle' }).click()
  onceAsk(page, (d) => void d.accept())
  await bar.getByRole('button', { name: 'Fjern fra mediene' }).click()
  await answered(page)
  await expect(cards(page)).toHaveCount(0)
  await page.reload()
  await page.goto('/app/medier')
  await expect(cards(page)).toHaveCount(1)
  await expect(cards(page)).toContainText('Plakat.png')
})

test('lim inn et bilde, og dra et kort til en mappe', async ({ page }, info) => {
  await page.goto('/app/medier')
  await page.getByRole('button', { name: 'Ny mappe' }).click()
  await nameIt(page, 'Jul', 'Opprett')
  await expect(page.locator('[data-media-folder-open="Jul"]')).toBeVisible()
  const paste = (selector: string) => page.evaluate(([b64, sel]) => {
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(b64 as string), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }))
    document.querySelector(sel as string)?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, [PNG.toString('base64'), selector])
  await paste('input[type=search]')   // i et tekstfelt: ikke et nytt bilde
  await paste('body')
  await expect(cards(page)).toHaveCount(1)
  await expect(cards(page)).toContainText(/Innlimt bilde \d{4}-\d\d-\d\d/)
  if (info.project.name === 'mobil') return
  await cards(page).locator('strong').dragTo(page.locator('[data-media-folder-open="Jul"]'))
  await expect(cards(page)).toHaveCount(0)
  await expect(page.locator('[data-media-folder-open="Jul"]')).toContainText('1 fil(er)')
})

test('Dropbox i Dine medier: mappe, nytt navn, flytt, konflikt, slett med bekreftelse og kopi begge veier', async ({ page }) => {
  const db = await fakeDropbox(page)
  await page.goto('/app/medier')
  await page.locator('[data-media-dropbox]').click()
  const files = page.locator('[data-dbx-files]')
  await expect(files.locator('[data-dbx-row]')).toHaveCount(3)
  expect(await fits(page)).toBe(true)

  await files.getByRole('button', { name: 'Ny mappe' }).click()
  await nameIt(page, 'Bilder', 'Opprett')
  await expect(page.locator('[data-name-dialog]').getByRole('alert')).toContainText('Det finnes allerede')
  await nameIt(page, 'Jul', 'Opprett')
  await expect.poll(() => db.get('/Jul')).toBe('folder')
  await files.getByRole('button', { name: 'Gi nytt navn: plakat.png' }).click()
  await nameIt(page, 'forside', 'Lagre')
  await expect.poll(() => db.has('/forside.png') && !db.has('/plakat.png')).toBe(true)

  await files.getByRole('button', { name: 'forside.png', exact: true }).click()
  await expect(page.locator('[data-preview]').getByRole('img')).toBeVisible()
  await page.keyboard.press('Escape')
  const got = page.waitForEvent('download')
  await files.getByRole('button', { name: 'Last ned: forside.png' }).click()
  expect((await got).suggestedFilename()).toBe('forside.png')
  await files.getByRole('button', { name: 'Kopier til Dine medier: forside.png' }).click()
  await expect(page.locator('[data-note="ok"]')).toContainText('er kopiert til Dine medier')

  await files.getByRole('button', { name: 'Flytt til mappe: forside.png' }).click()
  await files.locator('[data-dbx-row="folder"]', { hasText: 'Jul' }).locator('button').first().click()
  await expect(files.locator('[data-dbx-path]')).toHaveText('MediaLab-mappen/Jul')
  await page.getByRole('button', { name: 'Flytt hit' }).click()
  await expect.poll(() => db.has('/Jul/forside.png') && !db.has('/forside.png')).toBe(true)

  // nettleserens tilbakeknapp går ut av mappen, ikke bort fra siden
  await page.goBack()
  await expect(files.locator('[data-dbx-path]')).toHaveText('MediaLab-mappen')
  await files.locator('[data-dbx-row="folder"]', { hasText: 'Bilder' }).locator('button').first().click()
  await expect(files.getByText('Mappen er tom.')).toBeVisible()
  await files.getByRole('button', { name: 'Legg til fra Dine medier' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /forside/ }).click()
  await expect.poll(() => db.get('/Bilder/forside.png')).toBe('file')
  await expect(files.locator('[data-dbx-row="file"]')).toHaveCount(1)

  onceAsk(page, (d) => void d.dismiss())
  await files.getByRole('button', { name: 'Slett fra Dropbox: forside.png' }).click()
  await answered(page)
  expect(db.has('/Bilder/forside.png')).toBe(true)
  onceAsk(page, (d) => void d.accept())
  await files.getByRole('button', { name: 'Slett fra Dropbox: forside.png' }).click()
  await answered(page)
  await expect.poll(() => db.has('/Bilder/forside.png')).toBe(false)

  // samme mappe etter omlasting, og kopien ligger i nettleseren
  await page.reload()
  await expect(files.locator('[data-dbx-path]')).toHaveText('MediaLab-mappen/Bilder')
  await page.getByRole('button', { name: 'I nettleseren' }).click()
  await expect(cards(page)).toHaveCount(1)
})
