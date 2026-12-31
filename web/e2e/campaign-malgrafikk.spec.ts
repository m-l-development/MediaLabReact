import { expect, test, type Page } from '@playwright/test'
import { oldTemplates } from './gamle-maler'

/**
 * F-04: sidene får malens egen grafikk (sol, åser, korn …) bak layoutens innhold, og den følger riktig med når layouten
 * eller malen byttes, når rød tråd slås av og på, og etter omlasting.
 */
interface Layer { id: string; type: string; name?: string; text?: string; fill?: string; color?: string; hidden?: boolean; x: number; y: number; w?: number; h?: number }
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

test.beforeEach(({ page }) => oldTemplates(page))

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

/** Kampanje med én side av malen `tpl` i layouten `layout`; laget `pick` velger, endres i editoren med `change`. */
async function withEdit(page: Page, tpl: string, layout: string, pick: (L: Layer, key: string | undefined, p: SPage) => boolean, change: (page: Page) => Promise<void>): Promise<Layer> {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-name]').fill('Malgrafikk')
  await dlg.locator(`[data-cs-gal="library:${tpl}"]`).click()
  await dlg.locator('[data-cs-count="1"]').click()
  await dlg.locator(`[data-cs-plan-row="0"] [data-cs-row-opt="${layout}"]`).click()
  await dlg.locator('[data-cs-create-pages]').click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(1)
  const p = (await stored(page))[0] as SPage
  const L = p.stored.doc.layers.find((q) => pick(q, p.layout.slots[q.id], p))
  if (!L) throw new Error('fant ikke laget')
  await page.locator('[data-cs-page]').first().locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await page.locator(`[data-layer="${L.id}"]`).click()
  await change(page)
  await page.locator('[data-cs-pages]').click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(1)
  return L
}
async function toLayout(page: Page, id: string): Promise<void> {
  await page.locator('[data-cs-page]').first().locator('[data-cs-layout]').click()
  const d = page.getByRole('dialog', { name: 'Endre layout' })
  await d.locator(`[data-cs-opt="${id}"] [data-cs-opt-pick]`).click()
  await d.locator('[data-cs-pick-ok]').click()
  await expect(d).toBeHidden()
}
async function toTpl(page: Page, id: string): Promise<void> {
  await page.locator('[data-cs-page]').first().locator('[data-cs-more]').click()
  await page.locator('[data-cs-page]').first().locator('[data-cs-theme]').click()
  const d = page.getByRole('dialog', { name: 'Bytt mal' })
  await d.locator(`[data-cs-gal="library:${id}"]`).click()
  await d.locator('[data-cs-theme-ok]').click()
  await expect(d).toBeHidden()
}
/** Det som er lagret etter omlasting. */
async function reopened(page: Page): Promise<SPage> {
  const before = await stored(page)
  await page.reload()
  await page.locator('[data-cs-campaign="Malgrafikk"] button').first().click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(1)
  const after = await stored(page)
  expect(after).toEqual(before)
  return after[0] as SPage
}
const firstField = (p: SPage) => p.stored.doc.layers.findIndex((L) => !!p.layout.slots[L.id] && !p.layout.slots[L.id]?.startsWith('deco:'))
const setFill = (hex: string) => async (page: Page) => {
  await page.locator('input[type=color][aria-label="Fyllfarge"]').first().fill(hex)
}

test('et omfarget kort dekker ikke teksten etter layoutbytte og malbytte', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await withEdit(page, '047', 'delt', (_L, k) => k === 'deco:kort', setFill('#224466'))
  for (const [n, go] of [['layout', () => toLayout(page, 'program')], ['mal', () => toTpl(page, 'P2-06')]] as const) {
    await go()
    const p = await reopened(page)
    const cards = p.stored.doc.layers.flatMap((L, i) => (L.fill === '#224466' ? [i] : []))
    expect(cards, n).toHaveLength(1)
    expect(cards[0], n).toBeLessThan(firstField(p))
    await page.screenshot({ path: info.outputPath(`kort-${n}.png`) })
  }
})

test('en omfarget malbakgrunn ligger under innholdet etter malbytte', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  const L = await withEdit(page, '067', 'tekstside', (q, k) => !!k?.startsWith('deco:mal:') && q.type === 'shape' && (q.w ?? 0) >= 1000 && (q.h ?? 0) >= 1000, setFill('#ffe08a'))
  await toTpl(page, '047')
  const p = await reopened(page)
  const i = p.stored.doc.layers.findIndex((q) => q.id === L.id)
  expect(p.stored.doc.layers[i]?.fill).toBe('#ffe08a')
  expect(i).toBeLessThan(firstField(p))
  await page.screenshot({ path: info.outputPath('bakgrunn.png') })
})

test('tekst skrevet i et tekstlag fra malen forsvinner ikke ved layoutbytte og malbytte', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await withEdit(page, '013', 'tekstside', (q, k) => !!k?.startsWith('deco:mal:') && q.type === 'text', async (pg) => {
    await pg.locator('[data-pd-text]').first().fill('MIN 2027')
  })
  for (const go of [() => toLayout(page, 'program'), () => toTpl(page, '047')]) {
    await go()
    const p = await reopened(page)
    expect(p.stored.doc.layers.filter((q) => q.text === 'MIN 2027' && !q.hidden)).toHaveLength(1)
  }
  await page.screenshot({ path: info.outputPath('tekst.png') })
})
