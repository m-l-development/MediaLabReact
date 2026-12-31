import fs from 'node:fs'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { dock } from './dock'
import { png } from './png'
import { oldTemplates } from './gamle-maler'

/**
 * Kritisk feil 2026-12-03: den valgte Photo-malen skal bli den samme siden i Campaign Studio. For ti maler som dekker
 * maltypene (tre bilder på rad, stort + små bilder, tekst på bilde, tekst ved siden av bilde, tekst over og under,
 * asymmetrisk, overlappende grafikk, mange tekstfelt, bakgrunn/pynt/bilde, kombinasjon): originalen eksporteres fra
 * Photo Design, siden lages i Campaign Studio fra malen og eksporteres, og bildene sammenlignes piksel for piksel.
 * Antall lag og lagtypene i editoren sammenlignes også. Eksportene lagres i testens utdata (visuell kontroll).
 */
const CASES: [string, string][] = [
  ['001', 'tre bilder på én rad'],
  ['003', 'stort bilde og flere små, tekst på bilde'],
  ['005', 'tekst oppå bilde'],
  ['011', 'tekst ved siden av bilde'],
  ['044', 'tekst over og under bilderad'],
  ['009', 'asymmetrisk (diagonal)'],
  ['028', 'overlappende grafiske elementer'],
  ['008', 'mange separate tekstfelt'],
  ['004', 'bakgrunn, pynt og bilde'],
  ['057', 'kombinasjon'],
  ['F-001', 'fotomal: tittelen bak motivet'],
  ['F-012', 'fotomal: liggende'],
  ['F-100', 'fotomal: program'],
]

async function save(page: Page, info: TestInfo, name: string, click: () => Promise<void>) {
  const dl = page.waitForEvent('download', { timeout: 120_000 })
  await click()
  const file = info.outputPath(name)
  await (await dl).saveAs(file)
  return file
}

/** Gjennomsnittlig avvik (0–255) mellom to bilder, nedskalert til 270 px bredde, og målene. */
async function diff(page: Page, a: string, b: string) {
  return page.evaluate(async ({ x, y }) => {
    const load = async (s: string) => createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob())
    const [A, B] = [await load(x), await load(y)]
    const w = 270
    const h = Math.round((A.height / A.width) * w)
    const px = (bm: ImageBitmap) => {
      const c = new OffscreenCanvas(w, h)
      const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D
      g.drawImage(bm, 0, 0, w, h)
      return g.getImageData(0, 0, w, h).data
    }
    const [p, q] = [px(A), px(B)]
    let s = 0
    for (let i = 0; i < p.length; i += 4) s += (Math.abs(p[i]! - q[i]!) + Math.abs(p[i + 1]! - q[i + 1]!) + Math.abs(p[i + 2]! - q[i + 2]!)) / 3
    return { a: [A.width, A.height], b: [B.width, B.height], mean: s / (p.length / 4) }
  }, { x: fs.readFileSync(a).toString('base64'), y: fs.readFileSync(b).toString('base64') })
}

const layerTypes = (page: Page) => page.locator('[data-layer]').evaluateAll((els) => els.map((e) => e.getAttribute('data-layer-type') ?? e.textContent?.trim().slice(0, 30) ?? ''))

for (const [id, what] of CASES) {
  test(`malen blir siden: ${id} (${what})`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobil', 'PC')
    test.setTimeout(240_000)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    if (!id.startsWith('F-')) await oldTemplates(page)

    // originalen: Photo Design åpner malen og eksporterer den
    await page.goto('/app/photo-design')
    await page.locator('[data-pd-lib-open]').click()
    await expect(page.locator('[data-tpl-picker]')).toBeVisible()
    await page.locator(`[data-tpl-picker] [data-tpl="${id}"]`).scrollIntoViewIfNeeded()
    await page.locator(`[data-tpl-picker] [data-tpl="${id}"]`).click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
    await dock(page, 'layers')
    const photoLayers = await page.locator('[data-layer]').count()
    await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
    const orig = await save(page, info, `${id}-photo.png`, () => page.getByRole('button', { name: 'Last ned', exact: true }).click())

    // Campaign Studio: ny kampanje fra malen (1 side), formatet følger malen
    await page.goto('/app/campaign-studio')
    await page.locator('[data-cs-new]').click()
    const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
    await dlg.locator('[data-cs-name]').fill(`Mal ${id}`)
    await dlg.locator('[data-cs-gal-search]').fill(id)
    await dlg.locator(`[data-cs-gal="library:${id}"]`).click()
    await dlg.locator('[data-cs-count="1"]').click()
    // forhåndsvisningen er malens egen komposisjon i malens format
    await expect(dlg.locator('[data-cs-plan-row="0"] [data-cs-plan-cur]')).toHaveAttribute('data-cs-plan-cur', '@mal')
    await expect(dlg.locator('[data-cs-fmt-warn]')).toHaveCount(0)
    await dlg.locator('[data-cs-create-pages]').click()
    await expect(page.locator('[data-cs-page]')).toHaveCount(1)

    // eksport av siden (én side = én PNG)
    await page.locator('[data-cs-export]').click()
    const camp = await save(page, info, `${id}-kampanje.png`, () => page.getByRole('dialog', { name: 'Eksporter kampanjen' }).locator('[data-cs-exp-run]').click())
    const d = await diff(page, orig, camp)
    expect(d.b, 'samme format').toEqual(d.a)
    // samme bilde (små avvik fra kantutjevning er tillatt; en annen komposisjon gir langt over 10)
    expect(d.mean, `${id}: gjennomsnittlig avvik ${d.mean.toFixed(2)}`).toBeLessThan(2)
    console.log(`FID ${id} ${what}: ${d.a.join('x')} avvik ${d.mean.toFixed(3)}`)
    if (process.env.FID_DIR) for (const f of [orig, camp]) fs.copyFileSync(f, `${process.env.FID_DIR}/${f.split(/[\\/]/).pop()}`)

    // editoren: de samme lagene, redigerbare
    await page.locator('[data-cs-page] [data-cs-edit]').click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
    await dock(page, 'layers')
    await expect(page.locator('[data-layer]')).toHaveCount(photoLayers)
    expect((await layerTypes(page)).length).toBe(photoLayers)
    expect(errors).toEqual([])
  })
}

test('mal 001 i Campaign Studio: bytt bilde og tekst, lagre, åpne igjen og eksporter', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  await oldTemplates(page)
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-name]').fill('Tre felt')
  await dlg.locator('[data-cs-gal-search]').fill('001')
  await dlg.locator('[data-cs-gal="library:001"]').click()
  await dlg.locator('[data-cs-count="1"]').click()
  await dlg.locator('[data-cs-create-pages]').click()
  await page.locator('[data-cs-page] [data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  // tre separate bildeplasser (lag «Bilde»): hver får sitt eget bilde
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'Bilde' })).toHaveCount(3)
  const colors: [number, number, number][] = [[220, 30, 30], [30, 200, 40], [30, 60, 220]]
  for (const [i, c] of colors.entries()) {
    await dock(page, 'layers')
    await page.locator('[data-layer]').filter({ hasText: 'Bilde' }).first().click()
    await dock(page, 'edit')
    const ch = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Bytt bilde' }).click()
    await (await ch).setFiles({ name: `farge${i}.png`, mimeType: 'image/png', buffer: png(200, 300, () => [...c, 255]) })
    await dock(page, 'layers')
    await expect(page.locator('[data-layer]').filter({ hasText: `farge${i}` })).toHaveCount(1)
  }
  // tekst
  await dock(page, 'layers')
  await page.locator('[data-layer]').filter({ hasText: 'SØNDAG' }).first().click()
  await dock(page, 'edit')
  await page.locator('textarea[data-pd-text]').fill('LØRDAG')
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'LØRDAG' })).toHaveCount(1)
  await page.locator('[data-cs-pages]').click()
  // åpne igjen etter omlasting
  await page.waitForTimeout(1200)
  await page.reload()
  await page.locator('[data-cs-campaign="Tre felt"] button').first().click()
  await page.locator('[data-cs-page] [data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'LØRDAG' })).toHaveCount(1)
  for (const i of [0, 1, 2]) await expect(page.locator('[data-layer]').filter({ hasText: `farge${i}` })).toHaveCount(1)
  await page.locator('[data-cs-pages]').click()
  // eksporten har de tre bildene side om side (rød, grønn, blå fra venstre mot høyre)
  await page.locator('[data-cs-export]').click()
  const file = await save(page, info, '001-redigert.png', () => page.getByRole('dialog', { name: 'Eksporter kampanjen' }).locator('[data-cs-exp-run]').click())
  const xs = await page.evaluate(async (b64) => {
    const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob())
    const c = new OffscreenCanvas(bm.width, bm.height)
    const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D
    g.drawImage(bm, 0, 0)
    const d = g.getImageData(0, 0, bm.width, bm.height).data
    const sum = [[0, 0], [0, 0], [0, 0]]
    for (let y = 0; y < bm.height; y += 4) for (let x = 0; x < bm.width; x += 4) {
      const i = (y * bm.width + x) * 4
      const r = d[i]!, gg = d[i + 1]!, bb = d[i + 2]!
      const k = r > 180 && gg < 80 && bb < 80 ? 0 : gg > 160 && r < 80 && bb < 90 ? 1 : bb > 180 && r < 80 && gg < 100 ? 2 : -1
      if (k >= 0) { sum[k]![0]! += x; sum[k]![1]! += 1 }
    }
    return sum.map(([s, n]) => (n ? s / n : -1))
  }, fs.readFileSync(file).toString('base64'))
  expect(xs.every((x) => x > 0)).toBe(true)
  // hver farge i sin egen bildeplass, på malens tre posisjoner på raden (x ≈ 190, 540, 890)
  expect([...xs].sort((x, y) => x - y).map((x) => Math.round(x / 50))).toEqual([190, 540, 890].map((x) => Math.round(x / 50)))
  if (process.env.FID_DIR) fs.copyFileSync(file, `${process.env.FID_DIR}/001-redigert.png`)
})
