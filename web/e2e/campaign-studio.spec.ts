import { expect, test, type Page } from '@playwright/test'
import { dock } from './dock'
import { png } from './png'

/**
 * Campaign Studio: kampanje med flere sider og formater på Photo-editoren. Oppstart (tom og fra mal), sider (legg til,
 * kopier, flytt, slett), nytt format, arrangementsinformasjon med valgfri oppdatering, redigering i den innebygde editoren,
 * versjoner, eksport (ZIP), lagring etter omlasting – og at Photo Design fortsatt har sine egne prosjekter.
 */
const pages = (page: Page) => page.locator('[data-cs-page]')

async function newBlank(page: Page, name: string) {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill(name)
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
}

test('kampanje: sider, formater, arrangement, redigering, versjoner, eksport og lagring', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC (mobil: egen test)')
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await newBlank(page, 'Påskekonsert 2027')
  await expect(page.locator('[data-cs-title]')).toHaveText('Påskekonsert 2027')
  // standard: Instagram 1:1 og Story
  await expect(pages(page)).toHaveCount(2)

  // side fra en ferdig mal
  await page.locator('[data-cs-add]').click()
  await page.getByRole('dialog', { name: 'Legg til side' }).locator('[data-cs-add-tpl]').click()
  await page.locator('[data-cs-tpl]').first().click()
  // layoutvelgeren: valget forhåndsvises, siden lages først ved bekreftelse
  await expect(pages(page)).toHaveCount(2)
  await page.locator('[data-cs-pick-ok]').click()
  await expect(pages(page)).toHaveCount(3)

  // arrangementsinformasjon: malsiden får tittelen (koblet automatisk ved oppdatering)
  await page.locator('[data-cs-event-open]').click()
  const ev = page.getByRole('dialog', { name: 'Arrangementsinformasjon' })
  await ev.getByLabel('Arrangement').fill('Påskekonsert')
  await ev.getByLabel('Dato', { exact: true }).fill('Søndag 12. april')
  await ev.getByLabel('Klokkeslett').fill('19:00')
  await ev.locator('[data-cs-event-save]').click()

  // nytt format: kopi av malsiden, tilpasset Story; originalen beholdes
  await pages(page).nth(2).locator('[data-cs-format]').click()
  await page.getByRole('dialog', { name: 'Nytt format' }).locator('[data-cs-to="story"]').click()
  await expect(pages(page)).toHaveCount(4)
  await expect(pages(page).nth(3)).toContainText('1080 × 1920')

  // redigere en side i den innebygde Photo-editoren, bytte side i sidelisten og gå tilbake
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-cs-rail]').nth(2).click()
  await expect(page.locator('[data-cs-rail]').nth(2)).toHaveAttribute('aria-current', 'true')
  await page.locator('[data-cs-pages]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()

  // kopiere og flytte og slette sider (flervalg)
  await pages(page).nth(0).locator('input[type=checkbox]').check()
  await page.locator('[data-cs-bulk-dup]').click()
  await expect(pages(page)).toHaveCount(5)
  page.once('dialog', (d) => void d.accept())
  await page.locator('[data-cs-bulk-del]').click()
  await expect(pages(page)).toHaveCount(4)

  // endre arrangementet: oppdateringsdialogen viser sidene som påvirkes; brukeren velger
  await page.locator('[data-cs-event-open]').click()
  await page.getByRole('dialog', { name: 'Arrangementsinformasjon' }).getByLabel('Arrangement').fill('Påskekonsert 2027')
  await page.getByRole('dialog', { name: 'Arrangementsinformasjon' }).locator('[data-cs-event-save]').click()
  const up = page.getByRole('dialog', { name: 'Oppdatere sidene?' })
  if (await up.isVisible().catch(() => false)) {
    await expect(up.locator('[data-cs-updates] li').first()).toBeVisible()
    await up.locator('[data-cs-upd-apply]').click()
  }

  // versjoner: lagre manuell versjon og gjenopprette
  await page.locator('[data-cs-versions-open]').click()
  const vd = page.getByRole('dialog', { name: 'Versjoner' })
  await vd.locator('[data-cs-ver-name]').fill('Før trykk')
  await vd.locator('[data-cs-ver-save]').click()
  await expect(vd.locator('[data-cs-ver-restore="Før trykk"]')).toBeVisible()
  await vd.locator('[data-cs-ver-restore="Før trykk"]').click()
  await expect(pages(page)).toHaveCount(4)

  // eksport: alle sider som PNG i én ZIP
  await page.locator('[data-cs-export]').click()
  const dl = page.waitForEvent('download', { timeout: 120_000 })
  await page.getByRole('dialog', { name: 'Eksporter kampanjen' }).locator('[data-cs-exp-run]').click()
  expect((await dl).suggestedFilename()).toMatch(/\.zip$/)

  // lagret: etter omlasting finnes kampanjen med fire sider
  await page.waitForTimeout(1200)
  await page.reload()
  await expect(page.locator('[data-cs-campaign="Påskekonsert 2027"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-cs-campaign="Påskekonsert 2027"] button').first().click()
  await expect(pages(page)).toHaveCount(4)
  expect(errors).toEqual([])
})

test('Photo Design: egne prosjekter er urørt av kampanjesidene', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await newBlank(page, 'Skilt')
  await page.goto('/app/photo-design')
  await expect(page.locator('[data-pd-view="home"]')).toBeVisible({ timeout: 30_000 })
  // kampanjesidene vises ikke som Photo-prosjekter
  await expect(page.getByText('Skilt', { exact: true })).toHaveCount(0)
})

test('mobil: kampanjeoversikten og sidene uten sideveis rulling', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobil', 'mobil')
  await newBlank(page, 'Mobilkampanje')
  await expect(pages(page)).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
})

// ---------- temaer, layouter, grupper (plan-videreutvikling-2026-12, Campaign Studio flersidesystem) ----------

interface Row { src?: string; count?: number; mode?: 'same' | 'varied' | 'choose'; layout?: string }

/** Skjermbilder til visuell kontroll (bare når CS_SHOTS er satt til en mappe). */
async function shot(page: Page, name: string) {
  if (process.env.CS_SHOTS) await page.screenshot({ path: `${process.env.CS_SHOTS}/${name}.png`, fullPage: false })
}

/** Ny kampanje i fanen «Sider og temaer»: antall sider og fordeling på grupper. */
async function newThemed(page: Page, name: string, total: number, rows: Row[] = [{}]) {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-name]').fill(name)
  if ([1, 3, 5, 10].includes(total)) await dlg.locator(`[data-cs-count="${total}"]`).click()
  else {
    await dlg.locator('[data-cs-count="custom"]').click()
    await dlg.locator('[data-cs-count-input]').fill(String(total))
  }
  for (let i = 1; i < rows.length; i++) await dlg.locator('[data-cs-row-add]').click()
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] as Row
    const box = dlg.locator(`[data-cs-row="${i}"]`)
    if (r.src) await box.locator('[data-cs-row-src]').selectOption(r.src)
    if (r.count != null) await box.locator('[data-cs-row-count]').fill(String(r.count))
    if (r.mode) await box.locator('[data-cs-row-mode]').selectOption(r.mode)
    if (r.layout) await box.locator('[data-cs-row-layout]').selectOption(r.layout)
  }
  await expect(dlg.locator('[data-cs-sum]')).toHaveAttribute('data-cs-sum', String(total))
  // forhåndsvisningen viser alle sidene som lages
  await expect(dlg.locator('[data-cs-plan]')).toHaveAttribute('data-cs-plan', String(total))
  await expect(dlg.locator('[data-cs-plan] canvas')).toHaveCount(total)
  await dlg.locator('[data-cs-create-pages]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  await expect(pages(page)).toHaveCount(total)
}

const kinds = async (page: Page) => page.locator('[data-cs-page] [data-cs-page-kind]').allInnerTexts()
const groupPages = (page: Page, g: string) => page.locator(`[data-cs-group="${g}"] [data-cs-page]`)

async function box(page: Page, sel: string, i: number) {
  const b = await page.locator(sel).nth(i).boundingBox()
  expect(b).not.toBeNull()
  return b as { x: number; y: number; width: number; height: number }
}

test('tema: 1, 3 og 10 sider, og 10 sider som to grupper à 5', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await newThemed(page, 'En side', 1)
  await newThemed(page, 'Tre sider', 3)
  expect(await kinds(page)).toEqual(['Klassisk kirke · Forside med bilde', 'Klassisk kirke · Bilde og tekst', 'Klassisk kirke · Velkommen og oppfordring'])
  await newThemed(page, 'Ti sider', 10)
  await newThemed(page, 'To grupper', 10, [{ src: 'klassisk', count: 5 }, { src: 'natt', count: 5 }])
  await expect(page.locator('[data-cs-group]')).toHaveCount(2)
  await expect(groupPages(page, 'Klassisk kirke')).toHaveCount(5)
  await expect(groupPages(page, 'Natt og lys')).toHaveCount(5)
  await expect(page.locator('[data-cs-group="Natt og lys"] [data-cs-group-info]')).toContainText('Natt og lys · 5 sider')
  await shot(page, 'oversikt-grupper')
  expect(errors).toEqual([])
})

test('tema: samme layout ×3, varierte layouter ×3 og blanding av blank og tema', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await newThemed(page, 'Samme layout', 3, [{ src: 'sommer', mode: 'same', layout: 'info' }])
  expect(await kinds(page)).toEqual(Array(3).fill('Sommerkonsert · Praktisk info'))
  await newThemed(page, 'Varierte', 3, [{ src: 'natur', mode: 'varied' }])
  const k = await kinds(page)
  expect(new Set(k).size).toBe(3)
  expect(k.every((x) => x.startsWith('Natur · '))).toBe(true)
  await newThemed(page, 'Blanding', 5, [{ src: 'gull', count: 3 }, { src: 'blank', count: 2 }])
  await expect(groupPages(page, 'Elegant gull')).toHaveCount(3)
  await expect(groupPages(page, 'Blanke sider')).toHaveCount(2)
  await expect(page.locator('[data-cs-group="Blanke sider"] [data-cs-group-info]')).toContainText('Uten tema')
})

test('«+»-flisen har samme størrelse som sidekortene, med få og mange sider', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  for (const n of [1, 10]) {
    await newThemed(page, `Flis ${n}`, n)
    const plus = page.locator('[data-cs-plus]')
    await expect(plus).toHaveCount(1)
    // flisen er det siste elementet i rutenettet
    expect(await page.locator('[data-cs-group] ol > li').last().getAttribute('data-cs-plus')).not.toBeNull()
    const card = await box(page, '[data-cs-page]', n - 1)
    const p = await box(page, '[data-cs-plus]', 0)
    expect(Math.abs(p.width - card.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(p.height - card.height)).toBeLessThanOrEqual(1)
    await plus.locator('button').click()
    await expect(page.getByRole('dialog', { name: 'Legg til side' })).toBeVisible()
    await page.getByRole('dialog', { name: 'Legg til side' }).getByRole('button', { name: 'Avbryt' }).click()
  }
})

test('layoutvelgeren: mange ekte forhåndsvisninger, større visning, sammenligning, ingenting lages før bekreftelse', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await newThemed(page, 'Velger', 3)
  await page.locator('[data-cs-plus] button').click()
  const dlg = page.getByRole('dialog', { name: 'Legg til side' })
  const opts = dlg.locator('[data-cs-opt]')
  await expect(opts.first()).toBeVisible()
  expect(await opts.count()).toBeGreaterThanOrEqual(10)
  // forhåndsvisningene er tegnet i målformatet (1:1) av Photo-motoren
  await expect(dlg.locator('[data-cs-opt] canvas[data-cs-preview="1080x1080"]')).toHaveCount(await opts.count())
  const c0 = await dlg.locator('[data-cs-opt] canvas').first().boundingBox()
  expect(Math.abs((c0?.width ?? 0) - (c0?.height ?? 1))).toBeLessThanOrEqual(1)
  // annet format: forhåndsvisningene følger formatet
  await dlg.locator('[data-cs-pick-fmt]').selectOption('story')
  await expect(dlg.locator('[data-cs-opt] canvas[data-cs-preview="1080x1920"]').first()).toBeVisible()
  // alle temaer: tema → layouter
  await dlg.locator('[data-cs-tab="all"]').click()
  await dlg.locator('[data-cs-theme-chip="ungdom"]').click()
  await expect(dlg.locator('[data-cs-opt^="theme:ungdom:"]').first()).toBeVisible()
  // velg, større forhåndsvisning, sammenlign tre
  await dlg.locator('[data-cs-opt="theme:ungdom:program"] [data-cs-opt-pick]').click()
  await expect(dlg.locator('[data-cs-opt="theme:ungdom:program"]')).toHaveAttribute('aria-selected', 'true')
  await expect(dlg.locator('[data-cs-detail] canvas')).toBeVisible()
  await dlg.locator('[data-cs-opt="theme:ungdom:program"] [data-cs-opt-big]').click()
  await expect(page.locator('[data-cs-big] canvas')).toBeVisible()
  await page.locator('[data-cs-big-close]').click()
  for (const id of ['program', 'info', 'sitat']) await dlg.locator(`[data-cs-opt="theme:ungdom:${id}"] [data-cs-opt-cmp]`).check()
  await expect(dlg.locator('[data-cs-opt="theme:ungdom:galleri"] [data-cs-opt-cmp]')).toBeDisabled()
  await dlg.locator('[data-cs-cmp-open]').click()
  await expect(page.locator('[data-cs-compare] canvas')).toHaveCount(3)
  await shot(page, 'layoutvelger-sammenlign')
  await page.locator('[data-cs-compare] [data-cs-cmp-pick]').nth(1).click()
  await expect(dlg.locator('[data-cs-opt="theme:ungdom:info"]')).toHaveAttribute('aria-selected', 'true')
  await shot(page, 'layoutvelger')
  // ingenting er laget ennå
  await dlg.getByRole('button', { name: 'Avbryt' }).click()
  await expect(pages(page)).toHaveCount(3)
  // bekreft: siden kommer i gruppen, i valgt format og layout
  await page.locator('[data-cs-plus] button').click()
  await dlg.locator('[data-cs-tab="all"]').click()
  await dlg.locator('[data-cs-theme-chip="ungdom"]').click()
  await dlg.locator('[data-cs-opt="theme:ungdom:sitat"] [data-cs-opt-pick]').click()
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page)).toHaveCount(4)
  await expect(pages(page).nth(3).locator('[data-cs-page-kind]')).toHaveText('Ungdom · Sitat eller bibelvers')
  // samme som side (kopi med innhold) og blank
  await page.locator('[data-cs-plus] button').click()
  await dlg.locator('[data-cs-tab="same"]').click()
  await expect(dlg.locator('[data-cs-opt^="copy:"]')).toHaveCount(4)
  await dlg.locator('[data-cs-opt^="copy:"] [data-cs-opt-pick]').first().click()
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page)).toHaveCount(5)
})

test('endre layout: tekster og bilder beholdes, det som ikke får plass meldes; angre', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-name]').fill('Layoutbytte')
  await nd.locator('[data-cs-event-box] summary').click()
  await nd.locator('[data-cs-event] input').first().fill('Sommerfest')
  await nd.locator('[data-cs-count="3"]').click()
  await expect(nd.locator('[data-cs-plan]')).toHaveAttribute('data-cs-plan', '3')
  await nd.locator('[data-cs-create-pages]').click()
  await expect(pages(page)).toHaveCount(3)

  // et bilde i første side (forside med bilde) via editoren
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'add')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).first().click()
  await (await chooser).setFiles({ name: 'rod.png', mimeType: 'image/png', buffer: png(400, 300, () => [210, 30, 40, 255]) })
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'rod' })).toBeVisible()
  await page.waitForTimeout(1200)
  await page.locator('[data-cs-pages]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()

  // endre layout til tekstside (ingen bildeplass): bildet beholdes og meldes
  await pages(page).nth(0).locator('[data-cs-layout]').click()
  const dlg = page.getByRole('dialog', { name: 'Endre layout' })
  await dlg.locator('[data-cs-opt="theme:klassisk:tekstside"] [data-cs-opt-pick]').click()
  await expect(dlg.locator('[data-cs-before-after] canvas')).toHaveCount(2)
  await expect(dlg.locator('[data-cs-unplaced] li')).not.toHaveCount(0)
  await expect(dlg.locator('[data-cs-unplaced]')).toContainText('Bilde')
  await shot(page, 'endre-layout-for-etter')
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Tekstside')

  // i editoren: bildet og tittelen fra arrangementet er der fortsatt
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'rod' })).toBeVisible()
  await expect(page.locator('[data-layer]').filter({ hasText: 'Sommerfest' })).toBeVisible()
  await page.locator('[data-cs-pages]').click()

  // tilbake til bildelayout: bildet går inn i bildeplassen igjen (ingenting å justere)
  await pages(page).nth(0).locator('[data-cs-layout]').click()
  await dlg.locator('[data-cs-opt="theme:klassisk:bilde-over"] [data-cs-opt-pick]').click()
  await expect(dlg.locator('[data-cs-report]')).toContainText('Alt innholdet får plass')
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Bilde og tekst')

  // angre to ganger: tilbake til forsiden med bilde; gjør om
  await page.locator('[data-cs-undo]').click()
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Tekstside')
  await page.keyboard.press('Control+z')
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Forside med bilde')
  await page.keyboard.press('Control+Shift+z')
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Tekstside')
  expect(errors).toEqual([])
})

test('tema for én side endrer ikke de andre; flytt til gruppe; angre; lagring og gjenåpning', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  await newThemed(page, 'Temabytte', 5, [{ src: 'klassisk', count: 3 }, { src: 'hav', count: 2 }])
  const before = await kinds(page)
  const thumbs = async () => Promise.all([0, 1, 2, 3, 4].map((i) => pages(page).nth(i).locator('canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL())))
  const t0 = await thumbs()

  // tema bare for side 2
  await pages(page).nth(1).locator('[data-cs-more]').click()
  await pages(page).nth(1).locator('[data-cs-theme]').click()
  const td = page.getByRole('dialog', { name: 'Endre tema' })
  await expect(td.locator('[data-cs-scope="page"]')).toBeChecked()
  await td.locator('[data-cs-theme-opt="ungdom"]').click()
  await td.locator('[data-cs-theme-ok]').click()
  const after = await kinds(page)
  expect(after[1]).toMatch(/^Ungdom · /)
  for (const i of [0, 2, 3, 4]) expect(after[i]).toBe(before[i])
  await expect(page.locator('[data-cs-group="Klassisk kirke"] [data-cs-group-info]')).toContainText('Klassisk kirke')
  const t1 = await thumbs()
  for (const i of [0, 2, 3, 4]) expect(t1[i]).toBe(t0[i])
  expect(t1[1]).not.toBe(t0[1])

  // flytt side 1 til den andre gruppen (får gruppens tema)
  await pages(page).nth(0).locator('[data-cs-more]').click()
  await pages(page).nth(0).locator('[data-cs-movegroup]').click()
  const md = page.getByRole('dialog', { name: 'Flytt til gruppe' })
  await md.locator('[data-cs-move-to="Rolig blå"]').check()
  await expect(md.locator('[data-cs-move-adopt]')).toBeChecked()
  await md.locator('[data-cs-move-ok]').click()
  await expect(groupPages(page, 'Klassisk kirke')).toHaveCount(2)
  await expect(groupPages(page, 'Rolig blå')).toHaveCount(3)
  await expect(groupPages(page, 'Rolig blå').last().locator('[data-cs-page-kind]')).toContainText('Rolig blå · ')

  // angre/gjør om flyttingen
  await page.locator('[data-cs-undo]').click()
  await expect(groupPages(page, 'Klassisk kirke')).toHaveCount(3)
  await page.locator('[data-cs-redo]').click()
  await expect(groupPages(page, 'Rolig blå')).toHaveCount(3)

  // slett og angre
  page.once('dialog', (d) => void d.accept())
  await pages(page).nth(0).locator('[data-cs-more]').click()
  await pages(page).nth(0).locator('[data-cs-del]').click()
  await expect(pages(page)).toHaveCount(4)
  await page.keyboard.press('Control+z')
  await expect(pages(page)).toHaveCount(5)

  // lagret: etter omlasting er grupper, rekkefølge, temaer og layouter de samme
  const final = await kinds(page)
  const names = await page.locator('[data-cs-group] h2').allInnerTexts()
  await page.waitForTimeout(1200)
  await page.reload()
  await page.locator('[data-cs-campaign="Temabytte"] button').first().click()
  await expect(pages(page)).toHaveCount(5)
  expect(await kinds(page)).toEqual(final)
  expect(await page.locator('[data-cs-group] h2').allInnerTexts()).toEqual(names)
})

test('eldre kampanje (uten grupper og layoutinformasjon) åpnes og kan få layout og tema', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await newBlank(page, 'Gammel kampanje')
  await page.waitForTimeout(1200)
  // gjør den om til dagens lagrede form før grupper og layouter fantes
  const n = await page.evaluate(async () => {
    const dbs = (await indexedDB.databases()).filter((d) => d.name?.startsWith('medialab@'))
    let changed = 0
    for (const d of dbs) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      if (!db.objectStoreNames.contains('projects')) continue
      const all = await new Promise<Record<string, unknown>[]>((res) => {
        const r = db.transaction('projects').objectStore('projects').getAll()
        r.onsuccess = () => res(r.result as Record<string, unknown>[])
      })
      for (const env of all) {
        const doc = env.doc as { name?: string; groups?: unknown; pages?: Record<string, unknown>[] }
        if (env.tool !== 'campaign-studio' || doc?.name !== 'Gammel kampanje') continue
        delete doc.groups
        for (const p of doc.pages ?? []) {
          delete p.groupId
          delete p.layout
        }
        await new Promise((res) => {
          const tx = db.transaction('projects', 'readwrite')
          tx.objectStore('projects').put(env)
          tx.oncomplete = res
        })
        changed++
      }
      db.close()
    }
    return changed
  })
  expect(n).toBe(1)
  await page.reload()
  await page.locator('[data-cs-campaign="Gammel kampanje"] button').first().click()
  await expect(pages(page)).toHaveCount(2)
  await expect(page.locator('[data-cs-group]')).toHaveCount(1)
  await expect(page.locator('[data-cs-group] [data-cs-group-info]')).toContainText('Uten tema · 2 sider')
  // eldre side får en layout fra et tema
  await pages(page).nth(0).locator('[data-cs-layout]').click()
  const dlg = page.getByRole('dialog', { name: 'Endre layout' })
  await dlg.locator('[data-cs-tab="all"]').click()
  await dlg.locator('[data-cs-opt="theme:klassisk:forside-typo"] [data-cs-opt-pick]').click()
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Typografisk forside')
})
