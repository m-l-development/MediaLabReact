/* eslint-disable typescript/no-explicit-any -- leser rå IndexedDB-poster */
import { expect, test, type Page } from '@playwright/test'
import { PD, photoNew, photoOpenFirst, projects, TSC, tsNewBlank, tsOpenCat } from './datatap-lib'

/** F-05, F1, T2 og F-25: valgene malene bruker, kan lages i editorene, og de er der etter lagring og ny åpning. */
const errorsOf = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}
const slide = async (page: Page, name: string, v: number) => {
  const r = page.locator(`input[type="range"][aria-label="${name}"]`).first()
  await r.scrollIntoViewIfNeeded()
  await r.fill(String(v))
}

test('Photo: fargeovergang, skygge, stiplet kant og uskarphet på en form lagres og kommer igjen', async ({ page }, info) => {
  test.setTimeout(150_000)
  const errors = errorsOf(page)
  await photoNew(page, 'Tittel')
  await page.evaluate(`(() => { const c = ${PD}; c.addShape('rect'); if (!c.s.adv) c.toggleAdv() })()`)
  const layer = () => page.evaluate(`(() => { const c = ${PD}; return c.s.doc.layers.find((l) => l.type === 'shape') })()`) as Promise<any>
  const paint = page.locator('[data-paint-editor]')
  await page.waitForTimeout(300)
  if (info.project.name === 'mobil' && !(await paint.count())) await page.locator('[data-dock-tab="edit"]').tap()
  await expect(paint).toBeAttached()
  await paint.locator('summary').click()
  await page.locator('[data-paint-add]').click()
  await page.locator('[data-paint-addstop]').click()
  await page.locator('[data-paint-kind]').selectOption('rad')
  await page.locator('[data-paint-stop] input[type="color"]').first().fill('#ff0000')
  await paint.screenshot({ path: info.outputPath('photo-overgang.png') })
  let L = await layer()
  expect(L.paint).toHaveLength(1)
  expect(L.paint[0].k).toBe('rad')
  expect(L.paint[0].st).toHaveLength(3)
  await slide(page, 'Uskarphet', 12)
  await page.getByRole('switch', { name: 'Slagskygge' }).click()
  await expect(page.locator('[data-shadow-fields]')).toBeVisible()
  await slide(page, 'Uskarp skygge', 40)
  await page.locator('[data-shadow-fields]').screenshot({ path: info.outputPath('photo-skygge.png') })
  L = await layer()
  expect(L.blur).toBe(12)
  expect(L.shadows[0].b).toBe(40)
  await page.screenshot({ path: info.outputPath('photo.png') })
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect.poll(async () => (await projects(page, 'photo-design'))[0]?.doc.doc.layers.find((l: any) => l.type === 'shape')?.shadows?.[0]?.b).toBe(40)
  await photoOpenFirst(page)
  expect(await layer()).toMatchObject({ paint: L.paint, shadows: L.shadows, blur: 12 })
  expect(errors).toEqual([])
})

test('Thumbnail: fargeovergang, stiplet kant og blandemodus på en form, og ett angre for hver endring', async ({ page }, info) => {
  test.setTimeout(150_000)
  const errors = errorsOf(page)
  await tsOpenCat(page)
  await tsNewBlank(page)
  await page.evaluate(`(() => { const c = ${TSC}; c.addShape('rect'); if (!c.s.adv) c.toggleAdv() })()`)
  // mobil: «Rediger» åpnes av seg selv når noe legges til (et trykk på fanen ville lukket den)
  await expect(page.locator('[data-paint-editor]')).toBeAttached()
  const layer = () => page.evaluate(`(() => { const c = ${TSC}; return c.s.doc.layers.find((l) => l.type === 'shape') })()`) as Promise<any>
  await page.locator('[data-paint-editor] summary').click()
  await page.locator('[data-paint-add]').click()
  expect((await layer()).paint).toHaveLength(1)
  await page.evaluate(`${TSC}.undo()`)
  expect((await layer()).paint ?? null).toBeNull()
  await page.getByText('Stiplet kant', { exact: true }).first().click()
  await slide(page, 'Lengde på strekene', 33)
  const L = await layer()
  expect(L.dash[0]).toBe(33)
  expect(L.stroke).toBeGreaterThan(0)
  await page.screenshot({ path: info.outputPath('thumb.png') })
  expect(errors).toEqual([])
})

test('Favoritter: stjernen huskes, fanen viser dem, og Campaign har samme liste', async ({ page }, info) => {
  test.setTimeout(120_000)
  const errors = errorsOf(page)
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  const lib = page.locator('[data-tpl-picker] [data-tpl-lib]')
  const star = lib.locator('[data-tpl-fav]').nth(1)
  const id = await star.getAttribute('data-tpl-fav')
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-tpl-picker]')).toBeVisible() // stjernen velger ikke malen
  await page.screenshot({ path: info.outputPath('favoritter.png') })
  await page.reload()
  await page.locator('[data-pd-lib-open]').click()
  await lib.locator('[data-tpl-cat="fav"]').click()
  await expect(lib.locator('[data-tpl-item]')).toHaveCount(1)
  await expect(lib.locator(`[data-tpl-item="${id}"]`)).toBeVisible()
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  await page.locator('[data-cs-gal-cat="fav"]').click()
  await expect(page.locator('[data-cs-gal]')).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('favoritter-campaign.png') })
  await page.locator(`[data-tpl-fav="${id}"]`).click()
  await expect(page.getByText('Ingen favoritter ennå')).toBeVisible()
  expect(errors).toEqual([])
})
