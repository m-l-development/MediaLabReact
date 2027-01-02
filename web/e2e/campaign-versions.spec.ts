import { answered, onceAsk } from './ask'
import { expect, test, type Page } from '@playwright/test'

/**
 * F-08 i nettleseren: en eksisterende kampanje i det gamle formatet (fulle kopier av alle sider og masker i hver
 * versjon) åpnes, gamle versjoner kan gjenopprettes, og ved neste lagring flyttes versjonene til versjonslageret.
 * Faktisk størrelse i IndexedDB måles før og etter (skrives til testloggen).
 */
const pages = (page: Page) => page.locator('[data-cs-page]')

/** Størrelsen på kampanjens post og på versjonslageret (tegn i JSON / data-URL). */
async function sizes(page: Page, name: string) {
  return page.evaluate(async (nm) => {
    const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
    const all = await new Promise<{ tool: string; doc: { name: string; versions: { pages: unknown[]; refs?: string[] }[] } }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
    const rec = all.find((e) => e.tool === 'campaign-studio' && e.doc.name === nm)!
    const st = db.transaction('settings').objectStore('settings')
    const chunks = await new Promise<string[]>((res) => { const r = st.getAll(IDBKeyRange.bound('chunk:', 'chunk:￿')); r.onsuccess = () => res(r.result as string[]) })
    db.close()
    return { post: JSON.stringify(rec).length, lager: chunks.reduce((n, c) => n + c.length, 0), deler: chunks.length, inline: rec.doc.versions.filter((v) => v.pages.length > 0).length, iLager: rec.doc.versions.filter((v) => v.refs).length, versjoner: rec.doc.versions.length }
  }, name)
}

test('gammel kampanje med fulle versjonskopier: åpnes, gjenopprettes, flyttes til versjonslageret (størrelse før/etter)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const name = 'Versjoner gammel'
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill(name)
  await dlg.locator('[data-cs-create]').click()
  await expect(pages(page)).toHaveCount(2)
  await page.waitForTimeout(800)
  await page.locator('[data-cs-back]').click()

  // det gamle formatet, laget direkte i lageret: 40 sider (12 med to masker av støy, 150 × 150 PNG) og 20 versjoner
  // (10 manuelle, 10 automatiske) som fulle kopier
  await page.evaluate(async (nm) => {
    const png = (seed: number) => {
      const cv = document.createElement('canvas')
      cv.width = 150
      cv.height = 150
      const ctx = cv.getContext('2d')!
      const img = ctx.createImageData(150, 150)
      let x = seed
      for (let i = 0; i < img.data.length; i++) {
        x = (x * 1664525 + 1013904223) >>> 0
        img.data[i] = i % 4 === 3 ? 255 : x >>> 24
      }
      ctx.putImageData(img, 0, 0)
      return cv.toDataURL('image/png')
    }
    const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
    type P = { id: string; name: string; stored: { doc: { id: string }; masks: Record<string, string> } }
    const all = await new Promise<{ tool: string; doc: { name: string; pages: P[]; versions: unknown[] } }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
    const rec = all.find((e) => e.tool === 'campaign-studio' && e.doc.name === nm)!
    const first = rec.doc.pages[0]!
    const ps: P[] = Array.from({ length: 40 }, (_, i) => {
      const p = structuredClone(first)
      p.id = `s-gammel-${i}`
      p.name = `Side ${i + 1}`
      p.stored.doc.id = `p-gammel-${i}`
      p.stored.masks = i < 12 ? { a: png(i + 1), b: png(1000 + i) } : {}
      return p
    })
    const versions: unknown[] = []
    for (let i = 0; i < 20; i++) {
      ps[i % 40]!.name = `Side ${(i % 40) + 1} v${i}`
      versions.push({ id: `v-gammel-${i}`, at: Date.now() - (20 - i) * 3_600_000, name: i % 2 === 0 ? `M${i}` : null, kind: i % 2 === 0 ? 'manual' : 'auto', event: { title: '', date: '', time: '', place: '', desc: '', contact: '' }, pages: structuredClone(ps) })
    }
    rec.doc.pages = ps
    rec.doc.versions = versions
    const tx = db.transaction('projects', 'readwrite')
    tx.objectStore('projects').put(rec)
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error) })
    db.close()
  }, name)
  const before = await sizes(page, name)
  expect(before.inline).toBe(20)

  await page.reload()
  await page.locator(`[data-cs-campaign="${name}"] button`).first().click()
  await expect(pages(page)).toHaveCount(40)
  // åpning skriver ingenting (versjonene ligger fortsatt i dokumentet)
  await page.waitForTimeout(1500)
  expect((await sizes(page, name)).inline).toBe(20)

  // gjenoppretting av en gammel versjon (fra dokumentet)
  await page.locator('[data-cs-versions-open]').click()
  const vd = page.getByRole('dialog', { name: 'Versjoner' })
  await expect(vd.locator('[data-cs-ver]')).toHaveCount(20)
  await vd.locator('[data-cs-ver-restore="M2"]').click()
  await expect(page.locator('[data-cs-page="Side 3 v2"]')).toHaveCount(1)
  await expect(page.locator('[data-cs-page="Side 4"]')).toHaveCount(1)
  await expect.poll(async () => (await sizes(page, name)).inline, { timeout: 20_000 }).toBe(0)
  const after = await sizes(page, name)
  console.log('F08-NETTLESER', JSON.stringify({ før: before, etter: after }))
  await info.attach('f08-storrelse.json', { body: JSON.stringify({ før: before, etter: after }, null, 1), contentType: 'application/json' })
  // «Før gjenoppretting» kom i tillegg, ingen versjon forsvant (en automatisk versjon av økten kan også komme med)
  expect(after.versjoner).toBeGreaterThanOrEqual(21)
  expect(after.iLager).toBe(after.versjoner)
  expect(after.post).toBeLessThan(before.post / 5)

  // gjenoppretting fra lageret etter omlasting: masker og sider er med
  await page.reload()
  await page.locator(`[data-cs-campaign="${name}"] button`).first().click()
  await page.locator('[data-cs-versions-open]').click()
  await page.getByRole('dialog', { name: 'Versjoner' }).locator('[data-cs-ver-restore="Før gjenoppretting"]').click()
  await expect(page.locator('[data-cs-page="Side 20 v19"]')).toHaveCount(1)
  await expect(pages(page)).toHaveCount(40)
  // sletting av en versjon skjer bare på brukerens valg (bekreftelse)
  await page.locator('[data-cs-versions-open]').click()
  const vd2 = page.getByRole('dialog', { name: 'Versjoner' })
  onceAsk(page, (d) => void d.accept())
  await vd2.locator('[data-cs-ver-del="M0"]').click()
  await answered(page)
  await expect(vd2.locator('[data-cs-ver-del="M0"]')).toHaveCount(0)
  expect(errors).toEqual([])
})
