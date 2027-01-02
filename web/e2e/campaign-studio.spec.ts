import { answered, onceAsk } from './ask'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { dock } from './dock'
import { png } from './png'

/**
 * Campaign Studio: kampanje med flere sider og formater på Photo-editoren. Oppstart (tom og fra mal), sider (legg til,
 * kopier, flytt, slett), nytt format, arrangementsinformasjon med valgfri oppdatering, redigering i den innebygde editoren,
 * versjoner, eksport (ZIP), lagring etter omlasting – og at Photo Design fortsatt har sine egne prosjekter.
 */
const pages = (page: Page) => page.locator('[data-cs-page]')

/** Velger en mal i galleriet; de enkle grunnoppsettene (builtin:…) ligger i en egen fane (Photo-malene er standard). */
async function gal(scope: Locator | Page, key: string) {
  if (key.startsWith('builtin:')) await scope.locator('[data-cs-gal-src="builtin"]').click()
  await scope.locator(`[data-cs-gal="${key}"]`).click()
}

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
  await page.locator('[data-cs-gal-src="library"]').click()
  await page.locator('[data-cs-gal-shape]').selectOption('kvadrat')
  await page.locator('[data-cs-gal^="library:"]').first().click()
  await page.locator('[data-cs-opt="@mal"] [data-cs-opt-pick]').click()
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
  onceAsk(page, (d) => void d.accept())
  await page.locator('[data-cs-bulk-del]').click()
  await answered(page)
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

// ---------- maler, identitet og layouter (malen bestemmer temaet; layout per side) ----------

/** Skjermbilder til visuell kontroll (bare når CS_SHOTS er satt til en mappe). */
async function shot(page: Page, name: string) {
  if (process.env.CS_SHOTS) await page.screenshot({ path: `${process.env.CS_SHOTS}/${name}.png`, fullPage: false })
}

/**
 * Ny kampanje i fanen «Sider og temaer»: velg mal (`tpl` = «builtin:klassisk» eller «library» = første Photo-mal),
 * antall sider og eventuelt layout per side. Gir malens nøkkel («library:001» …).
 */
async function newFromTemplate(page: Page, name: string, total: number, tpl = 'builtin:klassisk', layouts: (string | null)[] = []): Promise<string> {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-name]').fill(name)
  if (tpl === 'library') {
    await dlg.locator('[data-cs-gal-src="library"]').click()
    // en kvadratisk Photo-mal (formatfilteret), så malens egen komposisjon passer forsiden
    await dlg.locator('[data-cs-gal-shape]').selectOption('kvadrat')
    await dlg.locator('[data-cs-gal^="library:"]').nth(1).click()
  } else await gal(dlg, tpl)
  const key = (await dlg.locator('[data-cs-chosen-tpl]').getAttribute('data-cs-chosen-tpl')) as string
  if ([1, 3, 5, 10].includes(total)) await dlg.locator(`[data-cs-count="${total}"]`).click()
  else {
    await dlg.locator('[data-cs-count="custom"]').click()
    await dlg.locator('[data-cs-count-input]').fill(String(total))
  }
  await expect(dlg.locator('[data-cs-plan]')).toHaveAttribute('data-cs-plan', String(total))
  for (const [i, id] of layouts.entries()) if (id) await dlg.locator(`[data-cs-plan-row="${i}"] [data-cs-row-opt="${id}"]`).click()
  await dlg.locator('[data-cs-create-pages]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  await expect(pages(page)).toHaveCount(total)
  return key
}

const kinds = async (page: Page) => page.locator('[data-cs-page] [data-cs-page-kind]').allInnerTexts()
const groupPages = (page: Page, g: string) => page.locator(`[data-cs-group="${g}"] [data-cs-page]`)
/** Oversikten «Etter mal» (gruppene); standard er «Forløp» (kampanjens rekkefølge). */
async function byTemplate(page: Page) {
  const b = page.locator('[data-cs-view-groups]')
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click()
}

interface SLayer { id: string; type: string; font?: string; color?: string; text?: string; src?: string | null; x: number; y: number }
interface SPage { id: string; name: string; groupId: string; stored: { doc: { bg: string; layers: SLayer[] } }; layout?: { themeId: string | null; layoutId: string | null; source: string; slots: Record<string, string> } }
interface SCampaign { groups: { id: string; name: string; tpl?: { kind: string; id: string }; theme?: { fonts: { heading: string; body: string }; colors: string[] } }[]; pages: SPage[] }

/** Kampanjen slik den er lagret (IndexedDB), etter at den samlede lagringen er gjort. */
async function stored(page: Page, name: string): Promise<SCampaign> {
  await page.waitForTimeout(900)
  return page.evaluate(async (nm) => {
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      if (!db.objectStoreNames.contains('projects')) continue
      const all = await new Promise<{ tool: string; doc: { name: string } }[]>((res) => {
        const r = db.transaction('projects').objectStore('projects').getAll()
        r.onsuccess = () => res(r.result as { tool: string; doc: { name: string } }[])
      })
      db.close()
      const env = all.find((e) => e.tool === 'campaign-studio' && e.doc.name === nm)
      if (env) return env.doc as unknown as SCampaign
    }
    throw new Error('ikke funnet')
  }, name)
}

/** Malen fra Photo-biblioteket (via appens egen modul): største tekst og bakgrunn. */
async function libTemplate(page: Page, id: string) {
  return page.evaluate(async (k) => {
    const lib = (await import('/app/src/features/photo-design/engine/templates/foto.json' as string)).default as { id: string; doc: { bg: string; layers: { type: string; size: number; font: string; hidden: boolean; text: string; w: number; h: number; x: number; y: number; fill: string }[] } }[]
    const t = lib.find((x) => x.id === k)!
    const texts = t.doc.layers.filter((L) => L.type === 'text' && !L.hidden && L.text.trim()).sort((a, b) => b.size - a.size)
    const full = t.doc.layers.find((L) => L.type === 'shape' && L.w >= 1070 && L.h >= 1070)
    return { headFont: texts[0]?.font, bg: (full?.fill ?? t.doc.bg).toLowerCase(), fonts: [...new Set(texts.map((L) => L.font))] }
  }, id)
}

test('mal → 3 sider: identiteten følger malen, ulike komposisjoner, valgt layout per side, editor, lagring', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  // ingen egen temavelger: bare malgalleriet
  await expect(dlg.locator('[data-cs-row-src], [data-cs-theme-chip]')).toHaveCount(0)
  // Photo-biblioteket er standard: hele biblioteket (alle kategorier), søk og formatfilter; grunnoppsettene i egen fane
  await expect(dlg.locator('[data-cs-gal-src="library"]')).toHaveAttribute('aria-selected', 'true')
  await expect(dlg.locator('[data-cs-gal^="library:"]').first()).toBeVisible()
  expect(await dlg.locator('[data-cs-gal^="library:"]').count()).toBeGreaterThanOrEqual(150)
  await dlg.locator('[data-cs-gal-search]').fill('påske')
  const easter = await dlg.locator('[data-cs-gal^="library:"]').count()
  expect(easter).toBeGreaterThan(0)
  expect(easter).toBeLessThan(60)
  await dlg.locator('[data-cs-gal-search]').fill('')
  await dlg.locator('[data-cs-gal-src="builtin"]').click()
  await expect(dlg.locator('[data-cs-gal^="builtin:"]')).toHaveCount(10)
  await dlg.locator('[data-cs-gal-src="library"]').click()
  await shot(page, 'malgalleri')
  await page.keyboard.press('Escape')

  // (1)+(3): tre sider fra én Photo-mal, med valgt layout på hver side
  const key = await newFromTemplate(page, 'Malkampanje', 3, 'library', [null, 'tidslinje', 'pamelding'])
  const id = key.split(':')[1] as string
  const c = await stored(page, 'Malkampanje')
  expect(c.groups).toHaveLength(1)
  expect(c.groups[0]!.tpl).toEqual({ kind: 'library', id, name: expect.any(String) })
  expect(c.pages.map((p) => p.layout?.layoutId)).toEqual([`library:${id}`, 'tidslinje', 'pamelding'])
  // (2)+(4): samme identitet (malens fonter og bakgrunn), ulik komposisjon
  const t = await libTemplate(page, id)
  for (const p of c.pages.slice(1)) {
    expect(p.stored.doc.bg.toLowerCase()).toBe(t.bg)
    const fonts = new Set(p.stored.doc.layers.filter((L) => L.type === 'text').map((L) => L.font))
    expect(fonts.has(t.headFont as string)).toBe(true)
    for (const f of fonts) expect([c.groups[0]!.theme!.fonts.heading, c.groups[0]!.theme!.fonts.body]).toContain(f)
  }
  const structure = (p: SPage) => Object.values(p.layout?.slots ?? {}).filter((k) => !k.startsWith('deco')).sort().join(',')
  expect(new Set(c.pages.map(structure)).size).toBe(3)
  await shot(page, 'oversikt')

  // (5): hver side åpnes i editoren
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  for (const i of [1, 2]) {
    await page.locator('[data-cs-rail]').nth(i).click()
    await expect(page.locator('[data-cs-rail]').nth(i)).toHaveAttribute('aria-current', 'true')
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  }
  await page.locator('[data-cs-pages]').click()

  // (8): lagret, lukket og åpnet igjen: samme rekkefølge, gruppe, mal og layouter
  const before = await kinds(page)
  await page.locator('[data-cs-back]').click()
  await page.reload()
  await page.locator('[data-cs-campaign="Malkampanje"] button').first().click()
  expect(await kinds(page)).toEqual(before)
  expect(errors).toEqual([])
})

test('layoutvalg per side i oppstarten: standard er ulike komposisjoner; større visning og sammenligning', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await gal(dlg, 'builtin:natt')
  await dlg.locator('[data-cs-count="5"]').click()
  const cur = await dlg.locator('[data-cs-plan-cur]').evaluateAll((els) => els.map((e) => e.getAttribute('data-cs-plan-cur')))
  expect(cur).toEqual(['forside-bilde', 'dato-program', 'info', 'kontakt', 'pamelding'])
  await dlg.locator('[data-cs-count="3"]').click()
  // mange alternativer per side med ekte forhåndsvisninger i riktig format
  const row = dlg.locator('[data-cs-plan-row="1"]')
  expect(await row.locator('[data-cs-row-opt]').count()).toBeGreaterThanOrEqual(20)
  await expect(row.locator('canvas[data-cs-preview="1080x1080"]').first()).toBeVisible()
  await row.locator('[data-cs-row-fn]').selectOption('program')
  expect(await row.locator('[data-cs-row-opt]').count()).toBeGreaterThanOrEqual(3)
  await row.locator('[data-cs-row-opt="tidslinje"]').click()
  await expect(row.locator('[data-cs-row-opt="tidslinje"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(row.locator('[data-cs-plan-cur]')).toHaveAttribute('data-cs-plan-cur', 'tidslinje')
  for (const idv of ['tidslinje', 'program', 'dato-program']) await row.locator(`[data-cs-row-cmp="${idv}"]`).check()
  await dlg.locator('[data-cs-cmp-open]').click()
  await expect(page.locator('[data-cs-compare] canvas')).toHaveCount(3)
  await page.locator('[data-cs-compare]').getByRole('button', { name: 'Lukk' }).click()
  await row.locator('[data-cs-plan-big]').click()
  await expect(page.locator('[data-cs-big] canvas')).toBeVisible()
  await page.locator('[data-cs-big-close]').click()
  await dlg.locator('[data-cs-new-fmt]').selectOption('story')
  await expect(row.locator('canvas[data-cs-preview="1080x1920"]').first()).toBeVisible()
  await shot(page, 'layout-per-side')
  // ingenting er laget før «Opprett»
  await dlg.getByRole('button', { name: 'Avbryt' }).click()
  await expect(page.locator('[data-cs-campaign]')).toHaveCount(0)
})

test('«+»-flisen har samme størrelse som sidekortene, med få og mange sider', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  for (const n of [1, 10]) {
    await newFromTemplate(page, `Flis ${n}`, n)
    await byTemplate(page)
    const plus = page.locator('[data-cs-plus]')
    await expect(plus).toHaveCount(1)
    expect(await page.locator('[data-cs-group] ol > li').last().getAttribute('data-cs-plus')).not.toBeNull()
    const card = await page.locator('[data-cs-page]').nth(n - 1).boundingBox()
    const p = await plus.boundingBox()
    expect(Math.abs((p?.width ?? 0) - (card?.width ?? 1))).toBeLessThanOrEqual(1)
    expect(Math.abs((p?.height ?? 0) - (card?.height ?? 1))).toBeLessThanOrEqual(1)
  }
})

test('legg til side: gruppens mal som standard, annen mal gir egen gruppe; ingenting lages før bekreftelse', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await newFromTemplate(page, 'Velger', 3)
  await byTemplate(page)
  await page.locator('[data-cs-plus] button').click()
  const dlg = page.getByRole('dialog', { name: 'Legg til side' })
  await expect(dlg.locator('[data-cs-tab="group"]')).toHaveAttribute('aria-selected', 'true')
  expect(await dlg.locator('[data-cs-opt]').count()).toBeGreaterThanOrEqual(20)
  await expect(dlg.locator('[data-cs-theme-chip]')).toHaveCount(0)
  await dlg.locator('[data-cs-fn="galleri"]').click()
  await dlg.locator('[data-cs-opt="mosaikk"] [data-cs-opt-pick]').click()
  await expect(dlg.locator('[data-cs-detail] canvas')).toBeVisible()
  await shot(page, 'legg-til-side')
  await dlg.getByRole('button', { name: 'Avbryt' }).click()
  await expect(pages(page)).toHaveCount(3)
  // annen mal: siden får den malens identitet i en egen gruppe
  await page.locator('[data-cs-plus] button').click()
  await dlg.locator('[data-cs-tab="other"]').click()
  await gal(dlg, 'builtin:ungdom')
  await dlg.locator('[data-cs-opt="sitat"] [data-cs-opt-pick]').click()
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page)).toHaveCount(4)
  await expect(groupPages(page, 'Ungdom')).toHaveCount(1)
  await expect(groupPages(page, 'Ungdom').locator('[data-cs-page-kind]')).toHaveText('Ungdom · Sitat eller bibelvers')
})

test('endre layout på én side: tekst og bilder beholdes, det som ikke får plass meldes, andre sider urørt, angre/gjør om', async ({ page }, info) => {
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
  await gal(nd, 'builtin:klassisk')
  await nd.locator('[data-cs-count="3"]').click()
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
  await page.locator('[data-cs-pages]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  const before = await stored(page, 'Layoutbytte')

  // (6): ny layout uten bildeplass: bildet beholdes og meldes; før/etter vises
  await pages(page).nth(0).locator('[data-cs-layout]').click()
  const dlg = page.getByRole('dialog', { name: 'Endre layout' })
  await dlg.locator('[data-cs-opt="tekstside"] [data-cs-opt-pick]').click()
  await expect(dlg.locator('[data-cs-before-after] canvas')).toHaveCount(2)
  await expect(dlg.locator('[data-cs-unplaced]')).toContainText('Bilde')
  await shot(page, 'endre-layout-for-etter')
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Tekstside')
  const after = await stored(page, 'Layoutbytte')
  const p0 = after.pages[0]!
  expect(p0.layout?.themeId).toBe('klassisk')
  expect(p0.stored.doc.layers.some((L) => L.type === 'image' && L.src)).toBe(true)
  expect(p0.stored.doc.layers.some((L) => L.type === 'text' && L.text === 'Sommerfest')).toBe(true)
  // (7): de andre sidene er helt urørt
  expect(after.pages.slice(1)).toEqual(before.pages.slice(1))

  // (9): angre og gjør om
  await page.locator('[data-cs-undo]').click()
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Forside med bilde')
  await page.keyboard.press('Control+Shift+z')
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Tekstside')
  await page.keyboard.press('Control+z')
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Forside med bilde')
  expect((await stored(page, 'Layoutbytte')).pages[0]).toEqual(before.pages[0])
  expect(errors).toEqual([])
})

test('ulike layouter fungerer i editoren og etter gjenåpning', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  const sample = ['asymmetrisk', 'redaksjonell', 'tidslinje', 'kontakt', 'mosaikk']
  await newFromTemplate(page, 'Utvalg', 5, 'builtin:paske', sample)
  expect((await kinds(page)).map((k) => k.split(' · ')[0])).toEqual(Array(5).fill('Påskemorgen'))
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  for (let i = 0; i < 5; i++) {
    await page.locator('[data-cs-rail]').nth(i).click()
    await expect(page.locator('[data-cs-rail]').nth(i)).toHaveAttribute('aria-current', 'true')
    await dock(page, 'layers')
    expect(await page.locator('[data-layer]').count()).toBeGreaterThan(3)
  }
  await page.locator('[data-cs-pages]').click()
  const c = await stored(page, 'Utvalg')
  expect(c.pages.map((p) => p.layout?.layoutId)).toEqual(sample)
  await page.reload()
  await page.locator('[data-cs-campaign="Utvalg"] button').first().click()
  expect((await stored(page, 'Utvalg')).pages.map((p) => p.layout?.layoutId)).toEqual(sample)
})

test('bytt mal for én side endrer ikke de andre; flytt til gruppe; angre', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  await newFromTemplate(page, 'Malbytte', 3)
  // en gruppe til med en annen mal, og en side i den
  await page.locator('[data-cs-group-new]').click()
  const gd = page.getByRole('dialog', { name: 'Ny gruppe' })
  await gal(gd, 'builtin:hav')
  await gd.locator('[data-cs-group-ok]').click()
  await byTemplate(page)
  await page.locator('[data-cs-plus="Rolig blå"] button').click()
  const ld = page.getByRole('dialog', { name: 'Legg til side' })
  await ld.locator('[data-cs-opt="info"] [data-cs-opt-pick]').click()
  await ld.locator('[data-cs-pick-ok]').click()
  await expect(pages(page)).toHaveCount(4)
  const before = await stored(page, 'Malbytte')

  await pages(page).nth(1).locator('[data-cs-more]').click()
  await pages(page).nth(1).locator('[data-cs-theme]').click()
  const td = page.getByRole('dialog', { name: 'Bytt mal' })
  await expect(td.locator('[data-cs-scope="page"]')).toBeChecked()
  await gal(td, 'builtin:ungdom')
  await td.locator('[data-cs-theme-ok]').click()
  await expect(pages(page).nth(1).locator('[data-cs-page-kind]')).toContainText('Ungdom · ')
  const after = await stored(page, 'Malbytte')
  for (const i of [0, 2, 3]) expect(after.pages[i]).toEqual(before.pages[i])
  expect(after.groups).toEqual(before.groups)

  await pages(page).nth(0).locator('[data-cs-more]').click()
  await pages(page).nth(0).locator('[data-cs-movegroup]').click()
  const md = page.getByRole('dialog', { name: 'Flytt til gruppe' })
  await md.locator('[data-cs-move-to="Rolig blå"]').check()
  await md.locator('[data-cs-move-ok]').click()
  await expect(groupPages(page, 'Rolig blå')).toHaveCount(2)
  await expect(groupPages(page, 'Rolig blå').last().locator('[data-cs-page-kind]')).toContainText('Rolig blå · ')
  await page.locator('[data-cs-undo]').click()
  await expect(groupPages(page, 'Klassisk kirke')).toHaveCount(3)
})

test('eldre kampanje (uten grupper og layoutinformasjon) åpnes og kan få layout fra en mal', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(120_000)
  await newBlank(page, 'Gammel kampanje')
  await page.waitForTimeout(1200)
  const n = await page.evaluate(async () => {
    let changed = 0
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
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
  await byTemplate(page)
  await expect(page.locator('[data-cs-group] [data-cs-group-info]')).toContainText('Uten mal · 2 sider')
  await pages(page).nth(0).locator('[data-cs-layout]').click()
  const dlg = page.getByRole('dialog', { name: 'Endre layout' })
  await gal(dlg, 'builtin:klassisk')
  await dlg.locator('[data-cs-opt="forside-typo"] [data-cs-opt-pick]').click()
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Typografisk forside')
})

// ---------- slidepanelet i editoren: «+» nederst og høyreklikk for å bytte layout (2026-12-03) ----------

const railPlus = (page: Page) => page.locator('[data-cs-rail-plus]')
const railLast = (page: Page) => page.locator('aside ol > li').last()

test('slidepanelet: «+» nederst med én og mange sider, åpner layoutvelgeren og blir nederst etter ny side', async ({ page }, info) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  // (1) én side
  await newFromTemplate(page, 'Panel 1', 1, 'library')
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await expect(railPlus(page)).toBeVisible()
  await expect(railLast(page).locator('[data-cs-rail-plus]')).toHaveCount(1)
  const pb = (await railPlus(page).boundingBox())!
  expect(Math.abs(pb.width - pb.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(pb.width - 96)).toBeLessThanOrEqual(2)
  await shot(page, `slidepanel-plus-${info.project.name}`)
  // (3) klikk åpner den vanlige opprettelsesflyten (layoutvelgeren med alle kildene)
  await railPlus(page).click()
  const dlg = page.getByRole('dialog', { name: 'Legg til side' })
  await expect(dlg).toBeVisible()
  for (const k of ['group', 'other', 'same', 'blank']) await expect(dlg.locator(`[data-cs-tab="${k}"]`)).toHaveCount(1)
  expect(await dlg.locator('[data-cs-opt]').count()).toBeGreaterThanOrEqual(24)
  await dlg.locator('[data-cs-opt="tekstside"] [data-cs-opt-pick]').click()
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(page.locator('[data-cs-rail]')).toHaveCount(2)
  await expect(railLast(page).locator('[data-cs-rail-plus]')).toHaveCount(1)
  // editoren er fortsatt åpen
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()

  // (2) mange sider: «+» kan nås ved rulling og ligger etter siste side
  await newFromTemplate(page, 'Panel 10', 10, 'library')
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-cs-rail]')).toHaveCount(10)
  await railPlus(page).scrollIntoViewIfNeeded()
  await expect(railPlus(page)).toBeInViewport()
  const last = (await page.locator('[data-cs-rail]').last().boundingBox())!
  const p2 = (await railPlus(page).boundingBox())!
  if (info.project.name === 'mobil') expect(p2.x).toBeGreaterThan(last.x)
  else expect(p2.y).toBeGreaterThan(last.y)
  await railPlus(page).click()
  await expect(page.getByRole('dialog', { name: 'Legg til side' })).toBeVisible()
  expect(errors).toEqual([])
})

test('høyreklikk på en side: ekte layouter, aktiv layout, søk, hover viser eget innhold uten å lagre, klikk bytter, angre/gjør om, lagring', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'høyreklikk og pekerhover på PC (mobil: knappen «Layout»)')
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-name]').fill('Hoyreklikk')
  await nd.locator('[data-cs-event-box] summary').click()
  await nd.locator('[data-cs-event] input').first().fill('Sommerfest')
  await gal(nd, 'builtin:klassisk')
  await nd.locator('[data-cs-count="3"]').click()
  await nd.locator('[data-cs-create-pages]').click()
  await expect(pages(page)).toHaveCount(3)

  // høyreklikk i oversikten: vanlig meny, med layoutbyttet som et valg
  await pages(page).nth(1).click({ button: 'right', position: { x: 20, y: 20 } })
  await page.locator('[data-ctx-item="Bytt layout …"]').click()
  await expect(page.getByRole('dialog', { name: 'Endre layout' })).toBeVisible()
  await page.keyboard.press('Escape')

  // et rødt bilde i første side via editoren
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'add')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).first().click()
  await (await chooser).setFiles({ name: 'rod.png', mimeType: 'image/png', buffer: png(400, 300, () => [210, 30, 40, 255]) })
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'rod' })).toBeVisible()

  // (4) høyreklikk på siden i slidepanelet (editoren lagres først)
  await page.locator('[data-cs-rail]').nth(0).click({ button: 'right' })
  await page.locator('[data-ctx-item="Bytt layout …"]').click()
  const dlg = page.getByRole('dialog', { name: 'Endre layout' })
  await expect(dlg).toBeVisible()
  const before = await stored(page, 'Hoyreklikk')
  const p0 = before.pages[0]!
  expect(p0.stored.doc.layers.some((L) => L.type === 'image' && L.src)).toBe(true)
  // (5) de faktiske layoutene, med forhåndsvisninger, og den aktive er merket
  expect(await dlg.locator('[data-cs-opt]').count()).toBeGreaterThanOrEqual(24)
  await expect(dlg.locator('[data-cs-opt] canvas').first()).toBeVisible()
  await expect(dlg.locator('[data-cs-opt-active]')).toHaveCount(1)
  await expect(dlg.locator('[data-cs-opt-active]')).toHaveAttribute('data-cs-opt', p0.layout!.layoutId!)
  // søk
  const all = await dlg.locator('[data-cs-opt]').count()
  await dlg.locator('[data-cs-opt-search]').fill('tekst')
  await expect(dlg.locator('[data-cs-opt="tekstside"]')).toHaveCount(1)
  expect(await dlg.locator('[data-cs-opt]').count()).toBeLessThan(all)
  await dlg.locator('[data-cs-opt-search]').fill('')

  // (6, 7) hover: sidepanelet viser siden min (det røde bildet) i layouten, og følger pekeren
  const redShare = () => dlg.locator('[data-cs-live-doc] canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let n = 0, hit = 0
    for (let i = 0; i < d.length; i += 16) { n++; if (Math.abs(d[i]! - 210) < 30 && d[i + 1]! < 70 && d[i + 2]! < 80) hit++ }
    return hit / n
  })
  for (const id of ['asymmetrisk', 'redaksjonell', 'tekstside']) {
    await dlg.locator(`[data-cs-opt="${id}"]`).hover()
    await expect(dlg.locator('[data-cs-live]')).toHaveAttribute('data-cs-live', id)
    await expect(dlg.locator('[data-cs-live-doc] canvas')).toBeVisible()
    if (id !== 'tekstside') await expect.poll(redShare, { timeout: 15_000 }).toBeGreaterThan(0.01)
  }
  await shot(page, 'hoyreklikk-hover')
  // tekstside har ikke bildeplass: det meldes, og bildet beholdes
  await expect(dlg.locator('[data-cs-unplaced]')).toContainText('Bilde')
  // (8) hover endrer ingenting lagret
  expect((await stored(page, 'Hoyreklikk')).pages).toEqual(before.pages)

  // (9, 10) klikk bruker layouten; innholdet beholdes; de andre sidene er urørt; editoren viser den nye siden
  await dlg.locator('[data-cs-opt="tekstside"] [data-cs-opt-pick]').click()
  await expect(dlg).toHaveCount(0)
  await expect(page.locator('[data-cs-toast]')).toContainText(/Ny layout/)
  const after = await stored(page, 'Hoyreklikk')
  expect(after.pages[0]!.layout?.layoutId).toBe('tekstside')
  expect(after.pages[0]!.stored.doc.layers.some((L) => L.type === 'image' && L.src)).toBe(true)
  expect(after.pages[0]!.stored.doc.layers.some((L) => L.type === 'text' && L.text === 'Sommerfest')).toBe(true)
  expect(after.pages.slice(1)).toEqual(before.pages.slice(1))
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'rod' })).toBeVisible()
  await expect(page.locator('[data-layer]').filter({ hasText: 'Sommerfest' }).first()).toBeVisible()

  // (11) angre og gjør om (knappene i slidepanelet); editoren følger med
  await page.locator('[data-cs-rail-undo]').click()
  await expect.poll(async () => (await stored(page, 'Hoyreklikk')).pages[0]!.layout?.layoutId).toBe(p0.layout!.layoutId)
  await page.locator('[data-cs-rail-redo]').click()
  await expect.poll(async () => (await stored(page, 'Hoyreklikk')).pages[0]!.layout?.layoutId).toBe('tekstside')

  // knappen «Layout» (uten høyreklikk) åpner det samme
  await page.locator('[data-cs-rail-layout]').nth(1).click()
  await expect(page.getByRole('dialog', { name: 'Endre layout' })).toBeVisible()
  await page.keyboard.press('Escape')

  // (12) lagre, lukke og åpne igjen
  await page.locator('[data-cs-pages]').click()
  await page.reload()
  await page.locator('[data-cs-campaign="Hoyreklikk"] button').first().click()
  const again = await stored(page, 'Hoyreklikk')
  expect(again.pages[0]!.layout?.layoutId).toBe('tekstside')
  expect(again.pages[0]!.stored.doc.layers.some((L) => L.type === 'image' && L.src)).toBe(true)
  await expect(pages(page).nth(0).locator('[data-cs-page-kind]')).toHaveText('Klassisk kirke · Tekstside')
  expect(errors).toEqual([])
})

test('mobil: «Layout»-knappen i slidepanelet åpner layoutbyttet (uten høyreklikk)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobil', 'mobil')
  test.setTimeout(180_000)
  await newFromTemplate(page, 'Mobil layout', 3)
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-cs-rail-layout]').first()).toBeVisible()
  await page.locator('[data-cs-rail-layout]').first().click()
  const dlg = page.getByRole('dialog', { name: 'Endre layout' })
  await expect(dlg).toBeVisible()
  await dlg.locator('[data-cs-opt="tekstside"] [data-cs-opt-pick]').click()
  await expect(dlg).toHaveCount(0)
  expect((await stored(page, 'Mobil layout')).pages[0]!.layout?.layoutId).toBe('tekstside')
})

test('Photo-mal som kampanjegrunnlag: 1, 3, 5 og 10 sider i malens identitet', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  for (const n of [1, 3, 5, 10]) {
    const key = await newFromTemplate(page, `Photo ${n}`, n, 'library')
    expect(key).toMatch(/^library:/)
    const c = await stored(page, `Photo ${n}`)
    expect(c.pages).toHaveLength(n)
    expect(new Set(c.pages.map((p) => p.groupId)).size).toBe(1)
    expect(c.groups[0]?.tpl?.kind).toBe('library')
    if (n >= 3) expect(new Set(c.pages.map((p) => p.layout?.layoutId ?? p.layout?.source)).size).toBeGreaterThan(1)
  }
})

// ---------- fri rekkefølge, egne sider og rød tråd (2026-12) ----------

/** Legger til en side fra layoutvelgeren (åpnet av `open`): «Annen mal» (innebygd mal) eller «Egen side». */
async function addFrom(page: Page, open: () => Promise<void>, what: { tpl?: string; custom?: boolean }) {
  await open()
  const dlg = page.getByRole('dialog', { name: 'Legg til side' })
  if (what.custom) {
    await dlg.locator('[data-cs-tab="custom"]').click()
    await dlg.locator('[data-cs-opt="egen"] [data-cs-opt-pick]').click()
  } else {
    await dlg.locator('[data-cs-tab="other"]').click()
    await gal(dlg, what.tpl as string)
    await dlg.locator('[data-cs-opt="tekstside"] [data-cs-opt-pick]').click()
  }
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(dlg).toHaveCount(0)
}

test('forløp: Mal A → egen side → Mal C → Mal B → egen side; rød tråd over alle; lagring, gjenåpning og angre', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await newFromTemplate(page, 'Forløp', 1, 'builtin:klassisk')
  await expect(page.locator('[data-cs-view-seq]')).toHaveAttribute('aria-pressed', 'true')
  const plusEnd = () => page.locator('[data-cs-seq-plus] button').click()
  // Mal B og Mal C sist, deretter en egen side sist og en egen side rett etter Mal A
  await addFrom(page, plusEnd, { tpl: 'builtin:hav' })
  await addFrom(page, plusEnd, { tpl: 'builtin:ungdom' })
  await addFrom(page, plusEnd, { custom: true })
  await addFrom(page, () => pages(page).nth(0).locator('[data-cs-insert]').click(), { custom: true })
  // Mal C før Mal B: flytt Ungdom (nå nr. 4) én plass fram
  await pages(page).nth(3).locator('[data-cs-up]').click()
  const k = (await kinds(page)).map((x) => x.split(' · ')[0])
  expect(k[0]).toBe('Klassisk kirke')
  expect((await kinds(page))[1]).toContain('Egen side')
  expect(k[2]).toBe('Ungdom')
  expect(k[3]).toBe('Rolig blå')
  expect((await kinds(page))[4]).toContain('Egen side')
  await shot(page, 'forlop-uten-trad')

  // rød tråd med Klassisk kirke som hovedmal: forhåndsvisningen, så bruk
  await page.locator('[data-cs-thread-open]').click()
  const td = page.getByRole('dialog', { name: 'Rød tråd' })
  await expect(td.locator('[data-cs-thread-preview] canvas')).toHaveCount(10)
  await shot(page, 'rod-trad-dialog')
  await td.locator('[data-cs-thread-ok]').click()
  await expect(page.locator('[data-cs-thread-open]')).toHaveAttribute('data-cs-thread-open', 'on')
  const c = await stored(page, 'Forløp')
  const lead = c.groups.find((g) => g.tpl?.id === 'klassisk')!
  expect((c as unknown as { thread: { lead: string } }).thread.lead).toBe(lead.id)
  // alle tekstene i alle sidene (også fra andre maler) har hovedmalens skrift
  const leadFonts = new Set(c.pages[0]!.stored.doc.layers.filter((L) => L.type === 'text').map((L) => L.font))
  for (const p of c.pages) for (const L of p.stored.doc.layers.filter((x) => x.type === 'text')) expect(leadFonts.has(L.font!), `${p.name}: ${L.font}`).toBe(true)
  // sidene beholder sin egen layout og bakgrunn (ikke like): Ungdom og Rolig blå har fortsatt hver sin bakgrunn
  expect(new Set(c.pages.map((p) => p.stored.doc.bg)).size).toBeGreaterThan(1)
  await shot(page, 'forlop-med-trad')

  // lagret: samme rekkefølge og tråd etter omlasting
  await page.reload()
  await page.locator('[data-cs-campaign="Forløp"] button').first().click()
  expect((await kinds(page)).map((x) => x.split(' · ')[0])).toEqual(k.map((x, i) => (i === 0 ? x : x)))
  await expect(page.locator('[data-cs-thread-open]')).toHaveAttribute('data-cs-thread-open', 'on')
  // av igjen (kan angres)
  await page.locator('[data-cs-thread-open]').click()
  await page.getByRole('dialog', { name: 'Rød tråd' }).locator('[data-cs-thread-off]').click()
  await expect(page.locator('[data-cs-thread-open]')).toHaveAttribute('data-cs-thread-open', 'off')
  await page.locator('[data-cs-undo]').click()
  await expect(page.locator('[data-cs-thread-open]')).toHaveAttribute('data-cs-thread-open', 'on')
  // editoren: sidene i forløpets rekkefølge
  await pages(page).nth(1).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-cs-rail]').nth(1)).toHaveAttribute('aria-current', 'true')
  expect(errors).toEqual([])
})
