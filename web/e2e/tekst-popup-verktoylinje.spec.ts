import { expect, test, type Page } from '@playwright/test'
import { canvasUrl, diff, expectOnTop, pop, settled, watchErrors } from './fontpopup-kit'
import { dock } from './dock'

/**
 * TEKST-tillegget (2026-12-03), Thumbnail Studio:
 * - 2A: fontpopupen ligger i <body> (aldri inni det rullbare panelet), er innholdstilpasset (ingen tom flate, ingen
 *   klipping), står innenfor vinduet, og rulling i listen ruller verken panelet eller siden. PC og smalt.
 * - 2B/2C: størrelse, fet, kursiv, understrek og gjennomstreking i panelet uten popupen; samme verdi begge steder.
 * - lagre, last inn på nytt: verdiene er bevart.
 */
const CV = '[data-ts-canvas]'

async function openSpeaker(page: Page) {
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="speaker"]').click()
  await expect(page.locator(CV)).toBeVisible()
  await dock(page, 'layers')
  await page.locator('[data-layer]').first().click()
  await dock(page, 'edit')
  await expect(page.locator('[data-fontpop] .fp-trigger')).toBeVisible()
}

async function openPop(page: Page) {
  if (!(await pop(page).count())) await page.locator('[data-fontpop] .fp-trigger').click()
  await expect(pop(page)).toBeVisible()
  await page.waitForTimeout(300) // plasseringen etter målt høyde (ResizeObserver)
}

/** Popupens geometri: i <body>, innenfor vinduet, og innholdet fyller den (ingen tom flate, ingenting klippet). */
const geom = (page: Page) => page.evaluate(() => {
  const p = document.querySelector('.fp-pop') as HTMLElement
  const r = p.getBoundingClientRect()
  const kids = [...p.children] as HTMLElement[]
  const last = kids[kids.length - 1]!.getBoundingClientRect()
  const list = p.querySelector('.fp-list')?.getBoundingClientRect()
  const rows = list ? [...p.querySelectorAll('.fp-list .fp-row')].filter((e) => { const b = e.getBoundingClientRect(); return b.top >= list.top - 1 && b.bottom <= list.bottom + 1 }).length : null
  return {
    inBody: p.parentElement?.classList.contains('fp-portal') && p.parentElement.parentElement === document.body,
    inAside: !!p.closest('aside'),
    top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight,
    gapBelow: r.bottom - 1 - last.bottom, // tom flate under siste del
    clipped: p.scrollHeight > p.clientHeight + 1,
    rows,
  }
})

const PC: [number, number][] = [[1440, 900], [1280, 640], [768, 1024]]

for (const [w, h] of PC) {
  test(`2A: popupen i ${w}×${h} – innholdstilpasset, innenfor vinduet, alle faner, intern rulling`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobil', 'PC-størrelser; mobil testes under')
    test.setTimeout(240_000)
    const errors = watchErrors(page)
    await page.setViewportSize({ width: w, height: h })
    await openSpeaker(page)
    await check(page)
    expect(errors).toEqual([])
  })
}

test('2A: popupen på mobil (Pixel 7) og i 390×844', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobil', 'mobil')
  test.setTimeout(240_000)
  for (const vp of [null, { width: 390, height: 844 }]) {
    if (vp) await page.setViewportSize(vp)
    await openSpeaker(page)
    await check(page)
    await page.keyboard.press('Escape')
  }
})

async function check(page: Page) {
  const P = pop(page)
  await openPop(page)
  await P.getByRole('tab', { name: 'Alle' }).click()
  await P.getByPlaceholder(/Søk/).fill('')
  await page.waitForTimeout(300)
  const g = await geom(page)
  expect(g.inBody, 'popupen ligger i <body>').toBe(true)
  expect(g.inAside).toBe(false)
  expect(g.top).toBeGreaterThanOrEqual(0)
  expect(g.left).toBeGreaterThanOrEqual(0)
  expect(g.bottom).toBeLessThanOrEqual(g.vh + 1)
  expect(g.right).toBeLessThanOrEqual(g.vw + 1)
  expect(g.clipped, 'ingenting klippet i popupen').toBe(false)
  expect(g.gapBelow, 'ingen tom flate').toBeLessThanOrEqual(2)
  // listen bruker plassen som finnes: flere enn tre fonter når vinduet er høyt nok
  if (g.vh >= 800) expect(g.rows!).toBeGreaterThan(3)
  else expect(g.rows!).toBeGreaterThanOrEqual(1)
  await expectOnTop(page)
  // rulling i listen ruller verken panelet eller siden
  const sc = () => page.evaluate(() => ({ doc: document.scrollingElement!.scrollTop, panel: [...document.querySelectorAll('aside')].map((a) => a.scrollTop + ',' + a.scrollLeft).join('|') }))
  const s0 = await sc()
  const lb = (await page.locator('.fp-pop .fp-list').boundingBox())!
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2)
  await page.mouse.wheel(0, 3000)
  await page.waitForTimeout(400)
  expect(await page.locator('.fp-pop .fp-list').evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  expect(await sc()).toEqual(s0)
  // søk, kategorier, Anbefalt/Favoritter
  await P.getByPlaceholder(/Søk/).fill('bebas')
  await expect(P.locator('.fp-row', { hasText: /Bebas/i }).first()).toBeVisible()
  const few = await geom(page)
  expect(few.gapBelow, 'få treff: lavere popup, ingen tom flate').toBeLessThanOrEqual(2)
  expect(few.bottom - few.top).toBeLessThan(g.bottom - g.top + 1)
  await P.getByPlaceholder(/Søk/).fill('')
  await P.locator('.fp-cats button', { hasText: /^Skilt/ }).click()
  await expect(P.locator('.fp-cats button.on', { hasText: /^Skilt/ })).toBeVisible()
  await P.locator('.fp-cats button', { hasText: /^Skilt/ }).click()
  await P.getByRole('tab', { name: 'Anbefalt' }).click()
  await expect(P.locator('.fp-row').first()).toBeVisible()
  await P.locator('.fp-row').first().locator('.fp-star').click()
  await P.getByRole('tab', { name: '★ Favoritter' }).click()
  await expect(P.locator('.fp-row')).toHaveCount(1)
  await P.locator('.fp-row').first().locator('.fp-star').click()
  await P.getByRole('tab', { name: 'Anbefalt' }).click()
  // fanene Stil og Effekter: innenfor vinduet, ingen klipping, ingen tom flate
  for (const t of ['Stil', 'Effekter'] as const) {
    await P.getByRole('tab', { name: t, exact: true }).click()
    await page.waitForTimeout(300)
    const gt = await geom(page)
    expect(gt.bottom, t).toBeLessThanOrEqual(gt.vh + 1)
    expect(gt.top, t).toBeGreaterThanOrEqual(0)
    expect(gt.clipped, t).toBe(false)
    expect(gt.gapBelow, t).toBeLessThanOrEqual(2)
    await expect(page.locator('.fp-pop .fp-pane')).toBeVisible()
  }
  await P.getByRole('tab', { name: 'Font', exact: true }).click()
}

const tq = (page: Page, k: string) => page.locator(`[data-fontpop] [data-tq="${k}"]`)
const popSize = (page: Page) => pop(page).getByLabel('Tekststørrelse')

test('2B/2C: verktøylinjen og popupen viser og endrer samme verdier; lagret og lastet inn på nytt', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = watchErrors(page)
  await openSpeaker(page)
  const n0 = Number(await tq(page, 'size').inputValue())
  expect(n0).toBeGreaterThan(10)
  // størrelse i verktøylinjen (uten popupen) → lerretet endres
  const c0 = await settled(page, CV)
  await tq(page, 'plus').click()
  const n1 = n0 + (n0 >= 40 ? 4 : 1)
  await expect(tq(page, 'size')).toHaveValue(String(n1))
  const c1 = await settled(page, CV, c0)
  expect(await diff(page, c0, c1, 12)).toBeGreaterThan(0.00005)
  // åpne popupen: samme verdi
  await openPop(page)
  await expect(popSize(page)).toHaveValue(String(n1))
  // endre i popupen → lukk → verktøylinjen viser den nye verdien
  await pop(page).getByRole('button', { name: 'Større tekst' }).click()
  const n2 = n1 + (n1 >= 40 ? 4 : 1)
  await expect(popSize(page)).toHaveValue(String(n2))
  await expect(tq(page, 'size')).toHaveValue(String(n2)) // også mens popupen er åpen
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  await expect(tq(page, 'size')).toHaveValue(String(n2))
  // skrive inn størrelse
  await tq(page, 'size').fill('120')
  await tq(page, 'size').press('Enter')
  await expect(tq(page, 'size')).toHaveValue('120')
  // fet, kursiv, understrek, gjennomstreking uten popupen; popupen viser det samme
  for (const k of ['bold', 'italic', 'underline', 'strike'] as const) {
    const was = await tq(page, k).getAttribute('aria-pressed')
    if (await tq(page, k).getAttribute('aria-disabled')) continue
    const b = await canvasUrl(page, CV)
    await tq(page, k).click()
    await expect(tq(page, k)).toHaveAttribute('aria-pressed', was === 'true' ? 'false' : 'true')
    await settled(page, CV, b)
  }
  const want = { bold: await tq(page, 'bold').getAttribute('aria-pressed'), italic: await tq(page, 'italic').getAttribute('aria-pressed'), underline: await tq(page, 'underline').getAttribute('aria-pressed'), strike: await tq(page, 'strike').getAttribute('aria-pressed') }
  await openPop(page)
  const top = pop(page).locator('.fp-top')
  await expect(popSize(page)).toHaveValue('120')
  expect(String(await top.getByTitle('Fet', { exact: true }).evaluate((e) => e.classList.contains('on')))).toBe(want.bold)
  expect(String(await top.getByTitle('Kursiv', { exact: true }).evaluate((e) => e.classList.contains('on')))).toBe(want.italic)
  expect(String(await top.getByTitle('Understrek', { exact: true }).evaluate((e) => e.classList.contains('on')))).toBe(want.underline)
  expect(String(await top.getByTitle('Gjennomstreking', { exact: true }).evaluate((e) => e.classList.contains('on')))).toBe(want.strike)
  // fontbytte til Anton (ingen fet/kursiv): forklaring begge steder, størrelse og understrek beholdt
  await pop(page).getByRole('tab', { name: 'Alle' }).click()
  await pop(page).getByPlaceholder(/Søk/).fill('anton')
  await pop(page).locator('.fp-row', { hasText: 'Anton' }).first().click()
  await expect(tq(page, 'size')).toHaveValue('120')
  await expect(tq(page, 'underline')).toHaveAttribute('aria-pressed', want.underline!)
  if (want.bold !== 'true') {
    await expect(tq(page, 'bold')).toHaveAttribute('aria-disabled', 'true')
    await expect(tq(page, 'bold')).toHaveAttribute('title', 'Denne fonten støtter ikke Bold')
  }
  if (want.italic !== 'true') await expect(tq(page, 'italic')).toHaveAttribute('title', 'Denne fonten støtter ikke Italic')
  await openPop(page)
  if (want.bold !== 'true') {
    await expect(pop(page).locator('.fp-top').getByTitle('Denne fonten støtter ikke Bold')).toHaveAttribute('aria-disabled', 'true')
    // klikk gjør ingenting (ingen simulering)
    await pop(page).locator('.fp-top').getByTitle('Denne fonten støtter ikke Bold').click({ force: true })
    await expect(tq(page, 'bold')).toHaveAttribute('aria-pressed', 'false')
  }
  await page.keyboard.press('Escape')
  const before = await settled(page, CV)
  // lagre, last inn på nytt: alt bevart
  await page.getByRole('button', { name: 'Lagre mal' }).click()
  await page.getByRole('dialog', { name: 'Lagre mal' }).getByRole('button', { name: 'Lagre som ny mal' }).click()
  await expect(page.getByText('Malen er lagret.')).toBeVisible()
  await page.reload()
  await expect(page.locator(CV)).toBeVisible({ timeout: 90_000 })
  const re = await settled(page, CV)
  expect(await diff(page, before, re)).toBeLessThan(0.002)
  await dock(page, 'layers')
  await page.locator('[data-layer]').first().click()
  await dock(page, 'edit')
  await expect(tq(page, 'size')).toHaveValue('120')
  await expect(page.locator('[data-fontpop] .fp-trigger')).toContainText('Anton')
  await expect(tq(page, 'underline')).toHaveAttribute('aria-pressed', want.underline!)
  await expect(tq(page, 'strike')).toHaveAttribute('aria-pressed', want.strike!)
  expect(errors).toEqual([])
})
