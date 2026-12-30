import { expect, test, type Page } from '@playwright/test'
import { dock } from './dock'

/**
 * F-05: egenskapene malene bruker, kan lages fra tomt lerret og redigeres – forløp fra malene med egne farger, egne
 * hjørner, tykkelse på skriften, former og klippform – og de finnes igjen etter lagring og omlasting.
 */
interface Lay { type: string; kind?: string; w: number; h: number; radius?: number; radii?: number[] | null; poly?: number[] | null; path?: { d: string } | null; weight?: number; textStyle?: { weight?: number | null }; paint?: { k: string; x1?: number; x2?: number; cx?: number; rx?: number; st: [number, string][] }[] | null }

async function stored(page: Page): Promise<Lay[]> {
  await page.keyboard.press('Control+s')
  await page.waitForTimeout(500)
  return page.evaluate(async () => {
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      const all = db.objectStoreNames.contains('projects') ? await new Promise<{ tool: string; doc: { doc: { layers: Lay[] } } }[]>((res) => {
        const r = db.transaction('projects').objectStore('projects').getAll()
        r.onsuccess = () => res(r.result as never)
      }) : []
      db.close()
      const p = all.find((x) => x.tool === 'photo-design')
      if (p) return p.doc.doc.layers
    }
    return []
  })
}
const slide = (page: Page, name: string, v: number) => page.getByRole('slider', { name, exact: true }).fill(String(v))
const field = async (page: Page, label: string, v: number) => {
  const f = page.locator('[data-pd-transform] div', { has: page.getByText(label, { exact: true }) }).getByRole('button', { name: new RegExp(`^${label}: `) })
  await f.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type(String(v))
  await page.keyboard.press('Enter')
}

test('forløp, hjørner, former, klipp og skrifttykkelse fra tomt lerret, lagret og åpnet igjen', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(60_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/app/photo-design')
  await page.locator('[data-tpl="blank"]').click()
  await page.locator('[data-adv-toggle]').click()
  await page.getByRole('button', { name: 'Rektangel' }).first().click()

  // forløp fra malene: det første radiale med flere farger, skalert til formen
  await page.locator('[data-pd-presets="grad"] summary').click()
  const grads = page.locator('[data-pd-presets="grad"] button')
  await expect.poll(() => grads.count()).toBeGreaterThan(30)
  await grads.first().click()
  const cols = page.locator('[data-pd-gradcolors] input')
  await cols.first().fill('#ff00aa')
  let L = (await stored(page))[0] as Lay
  expect(JSON.stringify(L.paint)).toMatch(/ff00aa|255,\s*0,\s*170/)

  // bredden dobles: forløpet følger formen
  const w0 = L.w
  const p0 = L.paint?.[0]
  await field(page, 'B', w0 * 2)
  L = (await stored(page))[0] as Lay
  expect(L.w).toBeCloseTo(w0 * 2, 0)
  if (p0?.k === 'lin') expect(L.paint?.[0]?.x1).toBeCloseTo((p0.x1 ?? 0) * 2, 0)
  else expect(L.paint?.[0]?.cx).toBeCloseTo((p0?.cx ?? 0) * 2, 0)
  await page.screenshot({ path: info.outputPath('forlop.png') })

  // egne hjørner; hjørneradius og formtype vinner etterpå, og Angre gir hjørnene tilbake
  await page.locator('[data-pd-corners]').click()
  await slide(page, 'Øverst til høyre', 120)
  L = (await stored(page))[0] as Lay
  expect(L.radii).toEqual([0, 0, 120, 120, 0, 0, 0, 0])
  await slide(page, 'Hjørneradius', 20)
  L = (await stored(page))[0] as Lay
  expect([L.radii ?? null, L.radius]).toEqual([null, 20])
  await page.getByRole('button', { name: 'Angre', exact: true }).click()
  L = (await stored(page))[0] as Lay
  expect(L.radii?.[2]).toBe(120)

  // klippform og fri form
  await page.locator('[data-pd-presets="clip"] summary').click()
  await page.locator('[data-pd-presets="clip"] button').first().click()
  L = (await stored(page))[0] as Lay
  expect((L.poly ?? []).length).toBeGreaterThanOrEqual(6)
  await page.locator('[data-pd-clip-off]').click()
  await page.locator('[data-pd-presets="shape"] summary').click()
  await page.locator('[data-pd-presets="shape"] button').nth(3).click()
  L = (await stored(page))[0] as Lay
  expect([L.kind, !!L.path?.d, L.poly ?? null]).toEqual(['path', true, null])
  await page.screenshot({ path: info.outputPath('former.png') })

  // tekst med tykkelse 600
  await page.getByRole('button', { name: 'Tekst', exact: true }).first().click()
  await page.locator('[data-pd-weight] select').selectOption('600')
  const all = await stored(page)
  const T = all.find((x) => x.type === 'text') as Lay
  expect([T.weight, T.textStyle?.weight]).toEqual([600, 600])
  await page.screenshot({ path: info.outputPath('tekst.png') })

  // omlasting: det samme ligger lagret, og prosjektet åpnes
  await page.reload()
  await page.waitForTimeout(800)
  expect(await stored(page)).toEqual(all)
  expect(errors).toEqual([])
})

test('forløp kan byttes og fjernes, og egne hjørner vises bare der de virker', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('/app/photo-design')
  await page.locator('[data-tpl="blank"]').click()
  await page.locator('[data-adv-toggle]').click()
  await dock(page, 'add')
  await page.getByRole('button', { name: 'Rektangel' }).first().click()
  await dock(page, 'edit')
  await page.locator('[data-pd-presets="grad"] summary').click()
  await page.getByRole('button', { name: 'Forløp 7', exact: true }).click()
  await expect(page.locator('[data-pd-gradcolors] input').first()).toBeAttached()
  await page.getByRole('button', { name: 'Forløp 24', exact: true }).click()
  const cols = page.locator('[data-pd-gradcolors] input')
  const n = await cols.count()
  for (let i = 0; i < n; i++) {
    await cols.nth(i).fill(`#1${i}a0c${i}`)
    expect(JSON.stringify((await stored(page))[0]?.paint)).toMatch(new RegExp(`#1${i}a0c${i}|${16 + i},\\s*160,\\s*${192 + i}`))
  }
  await page.locator('[data-pd-grad-off]').click()
  expect((await stored(page))[0]?.paint ?? null).toBeNull()
  await expect(page.locator('[data-pd-gradcolors]')).toHaveCount(0)
  await expect(page.locator('[data-pd-corners]')).toHaveCount(1)
  await page.locator('button[aria-pressed]', { hasText: /^Sirkel$/ }).first().click()
  await expect(page.locator('[data-pd-corners]')).toHaveCount(0)
})
