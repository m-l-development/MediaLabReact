import { expect, test, type Page } from '@playwright/test'

/**
 * Dropbox i bildevelgeren (Photo Design og Thumbnail Studio) med falske svar fra serveren og Dropbox – ingen ekte kall.
 * Testserveren har ingen backend, så tjenesten slås på ved å endre modulen `services.ts` i det den lastes.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function fakeDropbox(page: Page): Promise<{ on: boolean }> {
  const state = { on: true }
  await page.route('**/src/app/services.ts*', async (route) => {
    const r = await route.fetch()
    const src = await r.text()
    const out = src.replace(/client \? \{ dropbox: createDropboxService\(.*?\) \} : \{\}/s, '{ dropbox: createDropboxService(async () => "test") }')
    expect(out).not.toBe(src)
    await route.fulfill({ response: r, body: out })
  })
  await page.route('**/api/ch?a=dropbox.*', async (route) => {
    const a = new URL(route.request().url()).searchParams.get('a')
    if (!state.on) return route.fulfill({ status: 503, json: { ok: false, error: 'dropbox_not_configured' } })
    const reply: Record<string, object> = {
      'dropbox.status': { configured: true, connected: true, allowed: true, account_name: 'Test' },
      'dropbox.list': { entries: [{ tag: 'file', name: 'plakat.png', path: '/plakat.png', size: PNG.length, modified: null }], cursor: null, has_more: false },
      'dropbox.thumbs': { thumbs: {} },
      'dropbox.link': { url: 'https://test.dl.dropboxusercontent.com/plakat' },
    }
    return route.fulfill({ json: { ok: true, ...reply[a ?? ''] } })
  })
  // uten bildetype, slik nedlastingslenker kan svare
  await page.route('https://test.dl.dropboxusercontent.com/**', (route) => route.fulfill({ body: PNG, contentType: 'application/binary', headers: { 'access-control-allow-origin': '*' } }))
  return state
}

/** Bildelagene (src) i det lagrede arbeidet til verktøyet. */
const savedSrcs = (page: Page, tool: string) => page.evaluate(async (tl) => {
  const out: string[] = []
  for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(d.name as string)
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
    if (db.objectStoreNames.contains('projects')) {
      const rows = await new Promise<{ tool: string }[]>((res) => { db.transaction('projects').objectStore('projects').getAll().onsuccess = (e) => res((e.target as IDBRequest).result) })
      for (const r of rows.filter((x) => x.tool === tl)) out.push(...[...JSON.stringify(r).matchAll(/"src":"([^"]+)"/g)].map((m) => m[1] as string))
    }
    db.close()
  }
  return out
}, tool)

async function pickFromDropbox(page: Page) {
  const dialog = page.getByRole('dialog').filter({ has: page.locator('[data-dbx-tab]') })
  await dialog.locator('[data-dbx-tab]').click()
  await dialog.locator('[data-dbx-entry="file"]').click()
  await expect(dialog).toHaveCount(0)
}

for (const tool of ['photo-design', 'thumbnail-studio'] as const) {
  test(`${tool}: bilde fra Dropbox kopieres inn, lagres og virker etter omlasting uten Dropbox`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobil', 'samme velger; knappene ligger i egne paneler på mobil')
    const dbx = await fakeDropbox(page)
    await page.addInitScript(() => { localStorage.setItem('thumbstudio.autosave', '1'); localStorage.setItem('photodesign.autosave', '1') })
    await page.goto(`/app/${tool}`)
    if (tool === 'photo-design') {
      await page.locator('[data-tpl="blank"]').click()
      await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
    } else {
      await page.getByRole('button', { name: /Ungdomsmøte/ }).click()
      await page.getByRole('button', { name: /Ny mal/ }).click()
      await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="blank"]').click()
      await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
    }
    await page.getByRole('button', { name: 'Fellesmappe', exact: true }).first().click()
    await pickFromDropbox(page)
    await expect.poll(async () => (await savedSrcs(page, tool)).length, { timeout: 15000 }).toBeGreaterThan(0)

    dbx.on = false
    await page.reload()
    await expect(page.locator('[data-pd-view], [data-ts-view]').first()).toBeVisible()
    const srcs = await savedSrcs(page, tool)
    expect(srcs.length).toBeGreaterThan(0)
    // bare lokale kopier, aldri en referanse som krever at Dropbox er koblet til
    for (const s of srcs) expect(s).toMatch(/^m:/)
    const missing = await page.evaluate(async (refs) => {
      const found = new Set<string>()
      for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
        const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(d.name as string); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        const get = <T,>(store: string, key: string) => new Promise<T | undefined>((res) => { const r = db.transaction(store).objectStore(store).get(key); r.onsuccess = () => res(r.result as T); r.onerror = () => res(undefined) })
        if (db.objectStoreNames.contains('assets')) for (const ref of refs) {
          const a = await get<{ content: { hash: string } }>('assets', ref.slice(2))
          if (a && await get('blobs', a.content.hash)) found.add(ref)
        }
        db.close()
      }
      return refs.filter((r) => !found.has(r))
    }, srcs)
    expect(missing).toEqual([])
  })
}

test('uten oppsett på serveren vises ingen Dropbox-fane', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'samme velger')
  const dbx = await fakeDropbox(page)
  dbx.on = false
  await page.goto('/app/photo-design')
  await page.locator('[data-tpl="blank"]').click()
  await page.getByRole('button', { name: 'Fellesmappe', exact: true }).first().click()
  await expect(page.getByRole('dialog').getByRole('tab', { name: 'Faste bilder' }).or(page.getByRole('dialog').getByRole('status')).first()).toBeVisible()
  await expect(page.locator('[data-dbx-tab]')).toHaveCount(0)
})
