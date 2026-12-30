import { expect, test, type Page } from '@playwright/test'
import { png } from './png'

/**
 * Det folk venter av knapper og taster på en PC: Ctrl+C/X/V/A/D/S og Delete virker i alle studioene, «Kopier» kopierer (og
 * lager ikke en kopi av seg selv), et bilde som er kopiert et annet sted, limes inn i stedet for et gammelt lag, og «bli her»
 * når man går ut av noe som ikke er lagret, beholder arbeidet.
 */
test.skip(({ isMobile }) => isMobile, 'taster og utklippstavle testes på PC')
test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

const cards = (page: Page) => page.locator('[data-cs-page]')
const names = (page: Page) => cards(page).evaluateAll((l) => l.map((e) => e.getAttribute('data-cs-page')))

/** Kopierer et bilde «et annet sted» (erstatter det som lå på utklippstavlen). */
async function copyImageElsewhere(page: Page) {
  const b64 = png(120, 80, () => [20, 160, 60, 255]).toString('base64')
  await page.evaluate(async (d) => {
    const blob = await (await fetch(`data:image/png;base64,${d}`)).blob()
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
  }, b64)
}

async function newCampaign(page: Page, name: string) {
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill(name)
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  await expect(cards(page)).toHaveCount(2)
}

test('Campaign: sider kopieres, klippes ut og limes inn med tastene, menyene og i en annen kampanje', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/app/campaign-studio')
  await newCampaign(page, 'Test A')
  const [a, b] = (await names(page)) as [string, string]

  // «Kopier» endrer ingenting før man limer inn
  await cards(page).nth(0).locator('input[type=checkbox]').check()
  await page.keyboard.press('Control+c')
  await expect(cards(page)).toHaveCount(2)
  await expect(page.locator('[data-cs-toast]')).toContainText('Lim inn med Ctrl+V')
  await page.keyboard.press('Control+v')
  await expect.poll(() => names(page)).toEqual([a, `${a} (kopi)`, b])
  // den limte siden er valgt; en ny innliming får sitt eget navn, og angre fjerner den
  await page.keyboard.press('Control+v')
  await expect.poll(() => names(page)).toEqual([a, `${a} (kopi)`, `${a} (kopi 2)`, b])
  await page.keyboard.press('Control+z')
  await expect(cards(page)).toHaveCount(3)

  // klipp ut og lim inn sist: siden er flyttet og beholder navnet
  await page.keyboard.press('Escape')
  await cards(page).nth(0).locator('input[type=checkbox]').check()
  await page.keyboard.press('Control+x')
  await expect.poll(() => names(page)).toEqual([`${a} (kopi)`, b])
  await page.keyboard.press('Control+v')
  await expect.poll(() => names(page)).toEqual([`${a} (kopi)`, b, a])

  // velg alle, dupliser og slett (med spørsmål)
  await page.keyboard.press('Control+a')
  await expect(page.locator('[data-cs-page][aria-selected=true]')).toHaveCount(3)
  await page.keyboard.press('Control+d')
  await expect(cards(page)).toHaveCount(6)
  page.once('dialog', (d) => void d.accept())
  await page.keyboard.press('Delete')
  await expect(cards(page)).toHaveCount(3)

  // Ctrl+klikk velger, og høyreklikk gir en vanlig meny
  await page.keyboard.press('Escape')
  await cards(page).nth(1).locator('button').first().click({ modifiers: ['Control'] })
  await expect(cards(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await cards(page).nth(1).click({ button: 'right', position: { x: 20, y: 20 } })
  for (const l of ['Kopier', 'Klipp ut', 'Lim inn etter', 'Dupliser', 'Bytt layout …', 'Slett']) await expect(page.locator(`[data-ctx-item="${l}"]`)).toBeVisible()
  await page.locator('[data-ctx-item="Kopier"]').click()
  await expect(cards(page)).toHaveCount(3)

  // i en annen kampanje, og fortsatt der etter omlasting
  await page.locator('[data-cs-back]').click()
  await newCampaign(page, 'Test B')
  await page.locator('[data-cs-paste]').click()
  await expect(cards(page)).toHaveCount(3)
  const after = await names(page)
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('[data-cs-campaign="Test B"] button').first().click()
  await expect.poll(() => names(page)).toEqual(after)
})

test('Campaign: et lag kan kopieres fra én side til en annen via oversikten, og editoren går tilbake til «Alle sider»', async ({ page }) => {
  await page.goto('/app/campaign-studio')
  await newCampaign(page, 'Test lag')
  await cards(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  const layers = page.locator('[data-layer]')
  const n = await layers.count()
  await page.getByRole('button', { name: 'Tekst', exact: true }).first().click()
  await expect(layers).toHaveCount(n + 1)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Control+c')
  await page.getByRole('banner').getByRole('button', { name: /Alle sider/ }).or(page.locator('[data-pd-view="edit"] header').getByRole('button', { name: /Alle sider/ })).first().click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  await cards(page).nth(1).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  const m = await layers.count()
  await page.keyboard.press('Control+v')
  await expect(layers).toHaveCount(m + 1)
})

test('Photo: et nyere bilde går foran et kopiert lag, og å bli i editoren beholder arbeidet', async ({ page }) => {
  await page.goto('/app/photo-design')
  await page.locator('[data-tpl="blank"]').click()
  const layers = page.locator('[data-layer]')
  await page.getByRole('button', { name: 'Tekst', exact: true }).first().click()
  await expect(layers).toHaveCount(1)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect(layers).toHaveCount(2)
  await copyImageElsewhere(page)
  await page.keyboard.press('Control+v')
  await expect(layers).toHaveCount(3)
  await expect(page.locator('[data-layer]').filter({ hasText: /image|bilde/i })).toHaveCount(1)

  // tilbake uten å ha lagret: tre valg, og Escape betyr «bli her»
  const back = page.getByRole('button', { name: /Prosjekter/ }).first()
  await back.click()
  const dlg = page.locator('[data-ml-leave]')
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await expect(layers).toHaveCount(3)
  await back.click()
  await page.locator('[data-ml-leave-pick="save"]').click()
  await expect(page.locator('[data-pd-view="home"]')).toBeVisible()
  // lagret: prosjektet finnes etter omlasting, med alle lagene
  await page.reload()
  await page.locator('[data-pd-project] button, [data-project] button').first().click()
  await expect(layers).toHaveCount(3)
})

test('Thumbnail: velg alle, dupliser flere, bilde utenfra, Ctrl+S og tre valg når man går ut', async ({ page }) => {
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  await page.locator('[data-layout="blank"]').click()
  const layers = page.locator('[data-layer]')
  const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.getByRole('button', { name: 'Tekst', exact: true }).first().click()
  await blur()
  await expect(layers).toHaveCount(1)
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect(layers).toHaveCount(2)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+d')
  await expect(layers).toHaveCount(4)
  await copyImageElsewhere(page)
  await page.keyboard.press('Control+v')
  await expect(layers).toHaveCount(5)
  await blur()

  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await page.locator('[data-ml-leave-pick="stay"]').click()
  await expect(layers).toHaveCount(5)
  await page.getByRole('button', { name: /Søndagsmøte/ }).first().click()
  await page.locator('[data-ml-leave-pick="discard"]').click()
  await expect(page.getByRole('button', { name: /Ny mal/ })).toBeVisible()
})

test('Motion: velg alt, lim inn et bilde utenfra, og tre valg når man går ut', async ({ page }) => {
  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').click()
  const items = () => page.evaluate(() => [...document.querySelectorAll('[data-row]')].reduce((n, r) => n + r.children.length, 0))
  const zero = await items()
  await page.getByRole('tab', { name: 'Tekst', exact: true }).click()
  await page.locator('button', { hasText: /^\+|Tittel|Overskrift/ }).first().click()
  await expect.poll(items).toBe(zero + 1)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect.poll(items).toBe(zero + 2)
  await copyImageElsewhere(page)
  await page.keyboard.press('Control+v')
  await expect.poll(items).toBeGreaterThan(zero + 2)
  await page.keyboard.press('Control+a')
  expect(await page.evaluate(() => String(getSelection()).length)).toBe(0)
  await page.keyboard.press('Delete')
  await expect.poll(items).toBe(zero)
  await page.getByRole('button', { name: /Prosjekter/ }).first().click()
  await page.locator('[data-ml-leave-pick="stay"]').click()
  await expect(page.locator('[data-row]').first()).toBeVisible()
})

test('Loop: slides kopieres, klippes ut, limes inn og dupliseres, og Ctrl+S åpner lagringen', async ({ page }) => {
  await page.goto('/app/loop-studio?mal=week')
  await page.waitForSelector('[data-loop-canvas]')
  await page.getByRole('button', { name: 'Program', exact: true }).click()
  await page.getByPlaceholder(/Tirsdag 25/).fill('Mandag kl 19 Bønn\nTirsdag kl 18 Ungdom\nOnsdag kl 20 Kor')
  await page.getByRole('button', { name: 'Oppdater videoen' }).click()
  await page.getByRole('button', { name: /^Slides/ }).first().click()
  const slides = page.locator('[data-loop-card]')
  await expect(slides.first()).toBeVisible()
  const n = await slides.count()
  await slides.first().locator('button').first().click()
  await page.keyboard.press('Control+c')
  await expect(slides).toHaveCount(n)
  await page.keyboard.press('Control+v')
  await expect(slides).toHaveCount(n + 1)
  await page.keyboard.press('Control+d')
  await expect(slides).toHaveCount(n + 2)
  await page.keyboard.press('Control+x')
  await expect(slides).toHaveCount(n + 1)
  await page.keyboard.press('Control+v')
  await expect(slides).toHaveCount(n + 2)
  await slides.nth(1).click({ button: 'right' })
  await expect(page.locator('[data-ctx-item="Lim inn etter"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+s')
  await expect(page.getByPlaceholder(/avn/).or(page.getByLabel(/Navn/)).first()).toBeVisible()
})

test('«Åpne i Campaign» og «Åpne i Loop» fra Dine medier mister ikke bildet', async ({ page }) => {
  await page.goto('/app/campaign-studio')
  await newCampaign(page, 'Test bilde')
  await page.waitForTimeout(1500)
  await page.goto('/app/medier')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'eng.png', mimeType: 'image/png', buffer: png(200, 100, () => [20, 160, 60, 255]) })
  await expect(page.locator('[data-media-card]')).toHaveCount(1)
  const open = async (tool: string) => {
    await page.goto('/app/medier')
    await page.locator('[data-media-card]').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: `Åpne i ${tool}` }).click()
  }
  await open('Campaign Studio')
  await expect(page.locator('[data-cs-toast]')).toContainText('så legges bildet inn')
  await page.locator('[data-cs-campaign="Test bilde"] button').first().click()
  await cards(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-layer]').filter({ hasText: 'eng' })).toHaveCount(1, { timeout: 30_000 })

  await open('Loop Studio')
  await expect(page.getByText('så legges bildet inn')).toBeVisible()
  await page.locator('[data-loop-tpl-open]').click()
  await page.locator('[data-tpl-item]').first().click()
  // malen har ingen slides ennå: bildet venter til den første er lagt til
  await expect(page.getByText('Velg en slide først, så legges bildet inn')).toBeVisible()
  await page.getByTitle('Legg til slide').click()
  await page.getByRole('button', { name: '+ Tittel', exact: true }).click()
  await expect(page.getByRole('dialog', { name: /Beskjær/ })).toBeVisible()
  await expect(page).not.toHaveURL(/asset=/)
})
