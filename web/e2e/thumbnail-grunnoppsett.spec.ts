import fs from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { dock } from './dock'

/**
 * Grunnoppsettet under «Start fra» i «Ny mal» (Thumbnail Studio, eierkrav 2026-12-03). Hele brukerflyten med testdata
 * (ingen backend): endre og lagre grunnoppsettet → skissen oppdateres uten omlasting, etter navigering og etter
 * omlasting; ny mal arver siste versjon; en ferdig mal laget før endringene er byte-lik etterpå.
 *
 * Skissen måles: andel hvite piksler (navnet «Fornavn Etternavn») og gule (de to lysene). Første lagring skjuler
 * navnet, andre lagring skjuler i tillegg lysene.
 */

type Shares = { white: number; yellow: number }

async function shares(img: Locator): Promise<Shares> {
  await expect(img).toBeVisible({ timeout: 60_000 })
  return img.evaluate(async (el: HTMLImageElement) => {
    if (!el.complete) await new Promise((ok) => el.addEventListener('load', ok, { once: true }))
    const c = document.createElement('canvas')
    c.width = el.naturalWidth
    c.height = el.naturalHeight
    const g = c.getContext('2d') as CanvasRenderingContext2D
    g.drawImage(el, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let w = 0
    let y = 0
    let n = 0
    for (let i = 0; i < d.length; i += 16) {
      const r = d[i] ?? 0
      const gg = d[i + 1] ?? 0
      const b = d[i + 2] ?? 0
      n++
      if (r > 225 && gg > 225 && b > 225) w++
      if (r > 50 && r - b > 35 && gg - b > 20) y++
    }
    return { white: w / n, yellow: y / n }
  })
}

const card = (page: Page) => page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="base:main"]')

async function openNew(page: Page) {
  await page.getByRole('button', { name: /Ny mal/ }).first().click()
  await expect(page.getByRole('dialog', { name: 'Ny mal' })).toBeVisible()
}

async function closeNew(page: Page) {
  await page.getByRole('dialog', { name: 'Ny mal' }).getByRole('button', { name: 'Avbryt' }).click()
  await expect(page.getByRole('dialog', { name: 'Ny mal' })).toHaveCount(0)
}

/** «Rediger grunnoppsett», skjul lagene (indeks i laglisten, øverst først) og «Lagre grunnoppsett». */
async function hideAndSave(page: Page, rows: number[]) {
  await page.getByRole('button', { name: 'Rediger grunnoppsett' }).click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  await dock(page, 'layers')
  for (const i of rows) {
    const btn = page.getByRole('button', { name: /^(Skjul|Vis) laget$/ }).nth(i)
    if ((await btn.getAttribute('aria-label')) === 'Skjul laget') await btn.click()
    await expect(page.getByRole('button', { name: /^(Skjul|Vis) laget$/ }).nth(i)).toHaveAttribute('aria-label', 'Vis laget')
  }
  await page.getByRole('button', { name: 'Lagre grunnoppsett' }).click()
  await expect(page.getByText('Grunnoppsettet er lagret. Nye maler starter herfra.')).toBeVisible()
  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
}

async function backupJson(page: Page, info: { outputPath: (n: string) => string }, name: string) {
  await page.getByRole('button', { name: /Kategorier/ }).first().click()
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Last ned sikkerhetskopi' }).click()
  const file = info.outputPath(name)
  await (await dl).saveAs(file)
  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
  return JSON.parse(fs.readFileSync(file, 'utf8')) as { cats: { id: string; baseDoc: { layers: { hidden?: boolean }[] } | null }[]; tpls: { id: string; name: string }[] }
}

const shot = async (page: Page, info: { outputPath: (n: string) => string }, name: string) => {
  const dir = process.env.GRUNN_SHOTS
  const path = dir ? `${dir}/${name}.png` : info.outputPath(name + '.png')
  await page.getByRole('dialog', { name: 'Ny mal' }).screenshot({ path })
}

test('grunnoppsettet: skissen under «Start fra» og ny mal følger siste lagrede versjon', async ({ page }, info) => {
  test.slow()
  test.skip(info.project.name === 'mobil', 'samme kode på mobil; laglisten åpnes der via ikonlinjen – flyten testes på PC')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()

  // En ferdig mal fra det opprinnelige grunnoppsettet (skal ikke endres av senere endringer i grunnoppsettet)
  await openNew(page)
  const s0 = await shares(card(page).locator('img'))
  await shot(page, info, '1-for-endring')
  expect(s0.white).toBeGreaterThan(0.02)
  expect(s0.yellow).toBeGreaterThan(0.05)
  await card(page).click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  await page.getByRole('button', { name: 'Lagre mal' }).click()
  await page.getByRole('dialog', { name: 'Lagre mal' }).getByRole('button', { name: 'Lagre som ny mal' }).click()
  await expect(page.getByText('Malen er lagret.')).toBeVisible()
  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await expect(page.getByText('1 av 5 maler')).toBeVisible()
  // slik malen ligger lagret (lest inn på nytt fra lagringen; innlesingen fyller ut manglende felt som bg.orig)
  await page.reload()
  await expect(page.getByText('1 av 5 maler')).toBeVisible()
  const b0 = await backupJson(page, info, 'for.json')
  expect(b0.tpls).toHaveLength(1)
  const oldTpl = JSON.stringify(b0.tpls[0])

  // Lagring 1: navnet skjules. Skissen oppdateres uten omlasting (før: den gamle skissen ble stående).
  await hideAndSave(page, [0])
  await openNew(page)
  await expect.poll(async () => (await shares(card(page).locator('img'))).white, { timeout: 30_000 }).toBeLessThan(s0.white * 0.5)
  const s1 = await shares(card(page).locator('img'))
  expect(s1.yellow).toBeGreaterThan(s0.yellow * 0.7)
  await shot(page, info, '2-etter-lagring-1')
  await closeNew(page)

  // Lagring 2 rett etter: lysene skjules også
  await hideAndSave(page, [0, 3, 4])
  await openNew(page)
  await expect.poll(async () => (await shares(card(page).locator('img'))).yellow, { timeout: 30_000 }).toBeLessThan(s1.yellow * 0.3)
  const s2 = await shares(card(page).locator('img'))
  await shot(page, info, '3-etter-lagring-2')
  await closeNew(page)

  // Naviger bort fra verktøyet og tilbake
  await page.goto('/app/')
  await page.goto('/app/thumbnail-studio?cat=sunday')
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
  await openNew(page)
  const s3 = await shares(card(page).locator('img'))
  expect(s3.yellow).toBeLessThan(s1.yellow * 0.3)
  expect(s3.white).toBeLessThan(s0.white * 0.5)
  await closeNew(page)

  // Last siden på nytt
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
  await openNew(page)
  const s4 = await shares(card(page).locator('img'))
  expect(Math.abs(s4.yellow - s2.yellow)).toBeLessThan(0.01)
  expect(Math.abs(s4.white - s2.white)).toBeLessThan(0.01)
  await shot(page, info, '4-etter-omlasting')

  // Ny mal fra grunnoppsettet arver siste versjon: tre skjulte lag
  await card(page).click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  await dock(page, 'layers')
  await expect(page.getByRole('button', { name: 'Vis laget' })).toHaveCount(3)
  await page.getByRole('button', { name: 'Lagre mal' }).click()
  await page.getByRole('dialog', { name: 'Lagre mal' }).getByRole('button', { name: 'Lagre som ny mal' }).click()
  await expect(page.getByText('Malen er lagret.')).toBeVisible()
  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await expect(page.getByText('2 av 5 maler')).toBeVisible()

  // Den gamle malen er byte-lik; grunnoppsettet har de tre skjulte lagene
  const b1 = await backupJson(page, info, 'etter.json')
  expect(JSON.stringify(b1.tpls.find((t) => t.id === b0.tpls[0]?.id))).toBe(oldTpl)
  const sunday = b1.cats.find((c) => c.id === 'sunday')
  expect(sunday?.baseDoc?.layers.filter((l) => l.hidden)).toHaveLength(3)
  expect(errors).toEqual([])
})

test('grunnoppsettet: to faner, omlasting og navigering rett etter lagring', async ({ page, context }, info) => {
  test.slow()
  test.skip(info.project.name === 'mobil', 'samme kode på mobil – flyten testes på PC')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/app/thumbnail-studio?cat=sunday')
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
  await openNew(page)
  const s0 = await shares(card(page).locator('img'))
  await closeNew(page)

  // Fane B har «Ny mal» åpen med skissen av det opprinnelige grunnoppsettet
  const b = await context.newPage()
  b.on('pageerror', (e) => errors.push(e.message))
  await b.goto('/app/thumbnail-studio?cat=sunday')
  await expect(b.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
  await openNew(b)
  expect(Math.abs((await shares(card(b).locator('img'))).white - s0.white)).toBeLessThan(0.01)

  // Fane A lagrer (navnet skjules) og laster siden på nytt med en gang
  await page.bringToFront()
  await page.getByRole('button', { name: 'Rediger grunnoppsett' }).click()
  await dock(page, 'layers')
  await page.getByRole('button', { name: 'Skjul laget' }).first().click()
  await page.getByRole('button', { name: 'Lagre grunnoppsett' }).click()
  await expect(page.getByText('Grunnoppsettet er lagret. Nye maler starter herfra.')).toBeVisible()
  await page.reload()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await openNew(page)
  const sa = await shares(card(page).locator('img'))
  expect(sa.white).toBeLessThan(s0.white * 0.5)
  await closeNew(page)

  // Fane B: skissen oppdateres uten omlasting, og ny mal starter fra A sin versjon
  await b.bringToFront()
  await expect.poll(async () => (await shares(card(b).locator('img'))).white, { timeout: 30_000 }).toBeLessThan(s0.white * 0.5)
  await card(b).click()
  await expect(b.locator('[data-ts-view="edit"]')).toBeVisible()
  await dock(b, 'layers')
  await expect(b.getByRole('button', { name: 'Vis laget' })).toHaveCount(1)
  await b.close()

  // Fane A: ny lagring (lysene også) og navigering bort straks etter, så tilbake
  await page.getByRole('button', { name: 'Rediger grunnoppsett' }).click()
  await dock(page, 'layers')
  await page.getByRole('button', { name: /^(Skjul|Vis) laget$/ }).nth(3).click()
  await page.getByRole('button', { name: /^(Skjul|Vis) laget$/ }).nth(4).click()
  await page.getByRole('button', { name: 'Lagre grunnoppsett' }).click()
  await expect(page.getByText('Grunnoppsettet er lagret. Nye maler starter herfra.')).toBeVisible()
  await page.goto('/app/')
  await page.goto('/app/thumbnail-studio?cat=sunday')
  await expect(page.getByRole('heading', { level: 1, name: 'Søndagsmøte' })).toBeVisible()
  await openNew(page)
  const sc = await shares(card(page).locator('img'))
  expect(sc.yellow).toBeLessThan(sa.yellow * 0.3)
  await shot(page, info, '5-to-faner-og-navigering')
  expect(errors).toEqual([])
})
