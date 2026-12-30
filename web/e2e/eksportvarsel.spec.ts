import { expect, test, type Page } from '@playwright/test'

/**
 * F-10: eksportpanelene i Campaign, Photo og Thumbnail sier fra om tomme bildeplasser, bilder som ikke kan hentes, og
 * fonter som ikke lar seg laste – og eksporten fungerer likevel.
 */
const NAME = 'Eksportvarsel'

/** Endrer den lagrede kampanjen: side 1 får en tom bildeplass og en font som ikke lastes, side 2 et bilde som ikke finnes. */
async function patch(page: Page, font: string): Promise<void> {
  await page.waitForTimeout(900)
  const ok = await page.evaluate(async ({ nm, fam }) => {
    interface L { id: string; type: string; name: string; [k: string]: unknown }
    interface C { name: string; pages: { stored: { doc: { w: number; h: number; layers: L[] } } }[] }
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      if (!db.objectStoreNames.contains('projects')) { db.close(); continue }
      const hit = await new Promise<boolean>((res) => {
        const tx = db.transaction('projects', 'readwrite')
        let found = false
        tx.oncomplete = () => res(found)
        tx.objectStore('projects').openCursor().onsuccess = (e) => {
          const cur = (e.target as IDBRequest<IDBCursorWithValue | null>).result
          if (!cur) return
          const v = cur.value as { tool: string; doc: C }
          if (v.tool === 'campaign-studio' && v.doc.name === nm) {
            found = true
            const base = { x: 400, y: 400, w: 300, h: 300, rot: 0, op: 1, blend: 'source-over', hidden: false, locked: false }
            const img = { ...base, type: 'image', flipX: false, flipY: false, cz: 1, cx: 0, cy: 0, adj: {}, look: 'none', mask: null }
            const text = { ...base, type: 'text', text: 'Hei', font: fam, weight: 400, size: 80, color: '#ffffff', align: 'center', lh: 1.1, ls: 0, upper: false, strokeC: '#000000', strokeW: 0, shadow: 0 }
            v.doc.pages[0]?.stored.doc.layers.push({ ...img, id: 'qa-tom', name: 'Tom plass', src: null }, { ...text, id: 'qa-font', name: 'Fonttekst' })
            v.doc.pages[1]?.stored.doc.layers.push({ ...img, id: 'qa-borte', name: 'Borte', src: 'm:finnes-ikke' })
            cur.update(v)
          }
          cur.continue()
        }
      })
      db.close()
      if (hit) return true
    }
    return false
  }, { nm: NAME, fam: font })
  expect(ok).toBe(true)
}

test('F-10 Campaign og Photo: varsel per side, følger utvalget, og stopper ikke eksporten', async ({ page }, info) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(/\/fonts\/.*pacifico/i, (r) => r.abort())
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-mode="blank"]').click()
  await nd.locator('[data-cs-name]').fill(NAME)
  await nd.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)

  // ingenting mangler: ikke noe varsel
  await page.locator('[data-cs-export]').click()
  const dlg = page.getByRole('dialog', { name: 'Eksporter kampanjen' })
  await expect(dlg.locator('[data-export-missing]')).toHaveText('')
  await page.keyboard.press('Escape')

  await patch(page, 'Pacifico')
  await page.reload()
  await page.locator(`[data-cs-campaign="${NAME}"] button`).first().click()
  await page.locator('[data-cs-export]').click()
  await expect(dlg.locator('[data-export-empty]')).toContainText('Tom plass')
  await expect(dlg.locator('[data-export-lost]')).toContainText('Borte')
  await expect(dlg.locator('[data-export-fonts]')).toContainText('Pacifico')
  await dlg.screenshot({ path: info.outputPath('campaign.png') })
  // bare side 2 valgt: bare det som mangler på den
  await dlg.getByRole('checkbox').first().uncheck()
  await expect(dlg.locator('[data-export-empty]')).toHaveCount(0)
  await expect(dlg.locator('[data-export-fonts]')).toHaveCount(0)
  await expect(dlg.locator('[data-export-lost]')).toContainText('Borte')
  const dl = page.waitForEvent('download', { timeout: 60_000 })
  await dlg.locator('[data-cs-exp-run]').click()
  expect((await dl).suggestedFilename()).toMatch(/\.png$/)
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()

  // samme side i Photo-editoren
  await page.locator('[data-cs-page]').first().locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Fjern ferdige' }).click()
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  await expect(page.locator('[data-export-empty]')).toContainText('Tom plass')
  await expect(page.locator('[data-export-fonts]')).toContainText('Pacifico')
  await expect(page.locator('[data-export-lost]')).toHaveCount(0)
  // mobil: verktøylinjen klippet bort hele eksportmenyen
  await expect(page.locator('[data-export-empty]')).toBeInViewport({ timeout: 3000 })
  await expect(page.locator('[data-pd-exp-fmt="png"]')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('photo.png') })
  // menyen holder seg i vinduet også med varsel, og den nederste knappen nås ved å rulle i menyen (uten automatisk rulling)
  // meldingen «Eksportert: 1 sider.» ligger over skjermen en kort stund
  await expect(page.locator('[data-cs-toast]')).toHaveCount(0, { timeout: 15_000 })
  const sizes = info.project.name === 'mobil' ? [[412, 839], [375, 667], [320, 568]] : [[1366, 768], [1280, 720], [1366, 650], [981, 800]]
  for (const [width, height] of sizes as [number, number][]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(200)
    const r = await page.evaluate(async () => {
      const menu = document.querySelector('[data-pd-exp-fmt="png"]')?.closest('[class*="expMenu"]') as HTMLElement
      const b = menu.getBoundingClientRect()
      menu.scrollTop = 1e5
      // svært lav skjerm: resten av siden rulles videre når menyen er rullet helt ned
      if (b.bottom > window.innerHeight) window.scrollTo(0, 1e5)
      await new Promise((ok) => requestAnimationFrame(ok))
      const last = [...menu.querySelectorAll('button')].at(-1) as HTMLElement
      const q = last.getBoundingClientRect()
      const top = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)
      const out = { bottom: b.bottom, h: window.innerHeight, hit: !!top && last.contains(top), name: last.textContent, over: top?.className }
      menu.scrollTop = 0
      return out
    })
    if (height > 600) expect(r.bottom, `${width}×${height}`).toBeLessThanOrEqual(r.h)
    expect(r.hit, `${width}×${height}: ${JSON.stringify(r)}`).toBe(true)
  }
  const dl2 = page.waitForEvent('download', { timeout: 60_000 })
  await page.getByRole('button', { name: 'Last ned', exact: true }).click()
  await dl2
  expect(errors).toEqual([])
})

test('F-10 Thumbnail: tomme bildefelt meldes, og eksporten fungerer', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  const nd = page.getByRole('dialog', { name: 'Ny mal' })
  await nd.locator('[data-tpl-cats] button', { hasText: 'Trailer' }).click()
  await nd.locator('[data-tpl-item="trl-22"]').click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const exp = page.getByRole('dialog', { name: 'Eksporter' })
  await expect(exp.locator('[data-export-empty]')).toContainText('Tomme bildeplasser')
  await expect(exp.getByText(/Filstørrelse:/)).toBeVisible({ timeout: 60_000 })
  await expect(exp.locator('[data-export-lost]')).toHaveCount(0)
  await expect(exp.locator('[data-export-fonts]')).toHaveCount(0)
  await exp.screenshot({ path: info.outputPath('thumb.png') })
  const dl = page.waitForEvent('download')
  await exp.getByRole('button', { name: /^Last ned/ }).click()
  await dl
})
