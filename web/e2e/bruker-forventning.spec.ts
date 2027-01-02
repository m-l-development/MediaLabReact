import { expect, test, type Page } from '@playwright/test'

/**
 * Det en vanlig bruker venter av knapper og taster (gjennomgangen 2027-01-01): ny tekst kan skrives i med en gang, Escape
 * tar ikke bort det som er skrevet, lagredialogene lukkes og lagrer med tastaturet, og knappene er synlige og lesbare.
 */
const pc = () => test.skip(test.info().project.name === 'mobil', 'bare PC')
const mob = () => test.skip(test.info().project.name !== 'mobil', 'bare mobil')
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first()
const FOTO = { name: 'foto.png', mimeType: 'image/png' }

async function thumbEditor(page: Page): Promise<void> {
  await page.goto('/app/thumbnail-studio')
  await page.getByText('Søndagsmøte').first().click()
  await page.getByText('Velg grunnoppsett, standard').click()
  await page.getByText('Felles grunnoppsett for kategorien').click()
  await expect(page.locator('[data-ts-canvas]')).toBeVisible()
}

test('Photo: ny tekst skrives med en gang, mellomrom lager ikke et lag til, og Escape beholder teksten', async ({ page }) => {
  pc()
  await page.goto('/app/photo-design')
  await page.getByText('Helt tom side').click()
  await btn(page, 'Tekst').click()
  await expect(page.locator('[data-inline-text]')).toBeFocused()
  await page.keyboard.type('Hei kjære sommer')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-inline-text]')).toHaveCount(0)
  await expect(page.locator('[data-layer]')).toHaveCount(1)
  await expect(page.locator('[data-layer]')).toContainText('Hei kjære sommer')
  // laget er fortsatt valgt: Ctrl+D og Delete gjelder det
  await page.keyboard.press('Control+d')
  await expect(page.locator('[data-layer]')).toHaveCount(2)
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-layer]')).toHaveCount(1)
})

test('Photo: «Effekter» har en knapp som slår på Avansert modus', async ({ page }) => {
  pc()
  await page.goto('/app/photo-design')
  await page.getByText('Helt tom side').click()
  await btn(page, 'Effekter').click()
  await page.locator('[data-pd-adv-on]').click()
  await expect(page.locator('[data-pd-fx-open]')).toBeVisible()
})

test('Motion: ny tekst skrives med en gang og er synlig der spillehodet står', async ({ page }) => {
  pc()
  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).first().click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').click()
  await page.locator('[data-md-tab="text"]').click()
  await page.getByRole('button', { name: /^Tittel/ }).first().click()
  await expect(page.locator('[data-inline-text]')).toBeFocused()
  await page.keyboard.type('Velkommen')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-block="text"]')).toContainText('Velkommen')
  // teksten (ikke bare markeringsrammen) er tegnet: mange helt hvite piksler
  await expect.poll(() => page.locator('[data-md-canvas]').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i]! > 240 && d[i + 1]! > 240 && d[i + 2]! > 240) n++
    return n / (c.width * c.height)
  })).toBeGreaterThan(0.005)
})

test('Thumbnail: «Lagre mal» lukkes med Escape, og navnet kan skrives og lagres med Enter', async ({ page }) => {
  await thumbEditor(page)
  await btn(page, 'Lagre mal').click()
  const dlg = page.getByRole('dialog', { name: 'Lagre mal' })
  await expect(dlg.locator('input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await btn(page, 'Lagre mal').click()
  await page.keyboard.type('Min egen mal')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Malen er lagret.')).toBeVisible()
  await expect(page.getByLabel('Navn på malen').first()).toHaveValue('Min egen mal')
})

test('Thumbnail på mobil: «Lagre mal» ligger ikke bak «Eksporter», og ny tekst åpner «Rediger»', async ({ page }) => {
  mob()
  await thumbEditor(page)
  const a = (await btn(page, 'Lagre mal').boundingBox())!
  const b = (await btn(page, 'Eksporter').boundingBox())!
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1)
  await btn(page, 'Legg til').click()
  await btn(page, 'Tekst').click()
  await expect(page.locator('[data-text-mode] textarea').first()).toBeVisible()
})

test('Loop: «Oppdater videoen» er lesbar når musen er over', async ({ page }) => {
  pc()
  await page.goto('/app/loop-studio')
  await page.getByRole('link', { name: /Ukeprogram/ }).first().click()
  const b = btn(page, 'Oppdater videoen')
  await b.hover()
  await expect(b).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect.poll(() => b.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgb(255, 255, 255)')
})

test('Isolate: «Nytt bilde» kan trykkes i beskjæringen (lå bak menylinjen)', async ({ page }) => {
  await page.goto('/app/isolate-subject')
  const png = await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 400
    c.height = 300
    c.getContext('2d')!.fillRect(50, 50, 200, 200)
    return c.toDataURL('image/png').split(',')[1]!
  })
  await page.locator('input[type=file]').first().setInputFiles({ ...FOTO, buffer: Buffer.from(png, 'base64') })
  await expect(page.getByRole('button', { name: 'Hopp over' })).toBeVisible()
  await btn(page, 'Nytt bilde').click({ timeout: 5000 })
  await expect(page.getByRole('button', { name: 'Hopp over' })).toHaveCount(0)
})

test('Campaign: et hefte foreslår «Hefte til bretting», og «Eksporter» står øverst', async ({ page }) => {
  await page.goto('/app/campaign-studio')
  await btn(page, '+ Ny kampanje').click()
  const dlg = page.getByRole('dialog')
  await dlg.getByText('Hefte', { exact: true }).click()
  await dlg.locator('input').first().fill('Sommerhefte')
  await page.locator('[data-cs-booklet-make]').click()
  await page.locator('header [data-cs-export]').click()
  await expect(page.locator('[data-cs-exp="booklet"]').first()).toHaveAttribute('aria-pressed', 'true')
})

test('Thumbnail: «Enter» to ganger i «Lagre mal» gir én mal', async ({ page }) => {
  pc()
  await thumbEditor(page)
  await btn(page, 'Lagre mal').click()
  await page.keyboard.type('Bare en')
  await page.locator('[role=dialog] input').evaluate((el) => {
    for (let i = 0; i < 3; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await expect(page.getByText('Malen er lagret.')).toBeVisible()
  await btn(page, 'Lagre mal').click()
  await expect(page.getByRole('dialog', { name: 'Lagre mal' })).toContainText('1 av 5 maler brukt')
})

test('Thumbnail på mobil: «Angre» etter sletting åpner ikke «Rediger»', async ({ page }) => {
  mob()
  await thumbEditor(page)
  await btn(page, 'Legg til').click()
  await btn(page, 'Tekst').click()
  const mode = page.locator('[data-text-mode] textarea').first()
  await expect(mode).toBeVisible()
  await btn(page, 'Slett').click()
  await btn(page, 'Lag').click()
  await expect(mode).toHaveCount(0)
  await page.getByRole('button', { name: 'Angre' }).first().click()
  await page.waitForTimeout(300)
  await expect(mode).toHaveCount(0)
})

test('Ctrl+S mens man skriver, lagrer (ikke nettleserens «Lagre siden»)', async ({ page }) => {
  pc()
  await page.goto('/app/photo-design')
  await page.getByText('Helt tom side').click()
  await btn(page, 'Tekst').click()
  await page.keyboard.type('Høstfest')
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await expect(page.locator('[data-layer]')).toContainText('Høstfest')

  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).first().click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').click()
  await page.locator('[data-md-tab="text"]').click()
  await page.getByRole('button', { name: /^Tittel/ }).first().click()
  await expect(page.locator('[data-inline-text]')).toBeFocused()
  await page.keyboard.type('Vårfest')
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()

  await page.goto('/app/campaign-studio')
  await btn(page, '+ Ny kampanje').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill('Lagres')
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Kampanjen er lagret.')).toBeVisible()
})

for (const T of [
  { name: 'Photo', open: async (page: Page) => { await page.goto('/app/photo-design'); await page.getByText('Helt tom side').click(); await btn(page, 'Tekst').click() } },
  { name: 'Thumbnail', open: async (page: Page) => { await thumbEditor(page); await btn(page, 'Tekst').click() } },
  {
    name: 'Motion',
    open: async (page: Page) => {
      await page.goto('/app/motion-design')
      await page.getByRole('button', { name: 'Nytt prosjekt' }).first().click()
      await page.locator('[data-format="wide"]').click()
      await page.locator('[data-tpl="blank"]').click()
      await page.locator('[data-md-tab="text"]').click()
      await page.getByRole('button', { name: /^Tittel/ }).first().click()
    },
  },
]) {
  test(`${T.name}: ny tekst kan dras på plass med en gang, og skrives i etterpå med dobbeltklikk`, async ({ page }) => {
    pc()
    await T.open(page)
    const ed = page.locator('[data-inline-text]')
    await expect(ed).toBeFocused()
    const a = (await ed.boundingBox())!
    const x = a.x + a.width / 2
    const y = a.y + a.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 60, y + 50, { steps: 4 })
    await page.mouse.move(x + 90, y + 80, { steps: 4 })
    await page.mouse.up()
    await expect(ed).toHaveCount(0)
    await page.mouse.dblclick(x + 90, y + 80)
    await expect(ed).toBeFocused()
    const b = (await ed.boundingBox())!
    expect(b.x - a.x).toBeGreaterThan(40)
    expect(b.y - a.y).toBeGreaterThan(40)
  })
}

test('Startsidene: den lille tittelen i menylinjen er ikke kuttet', async ({ page }) => {
  await page.goto('/app/photo-design')
  await expect(page.getByText('Helt tom side')).toBeVisible()
  await page.evaluate(() => scrollTo(0, 400))
  const t = page.locator('[data-ml-small-title]')
  await expect(t).toHaveCSS('opacity', '1')
  const [lh, fs] = await t.evaluate((e) => [parseFloat(getComputedStyle(e).lineHeight), parseFloat(getComputedStyle(e).fontSize)])
  expect(lh! / fs!).toBeGreaterThan(1.25)
})

test('Motion: en ny fane til venstre starter øverst, også når den forrige var rullet ned', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 })
  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').click()
  await page.locator('[data-md-tab="trans"]').click()
  const pane = page.locator('aside').filter({ has: page.locator('[data-md-left-tabs]') })
  await pane.evaluate((e) => { e.scrollTop = 200 })
  expect(await pane.evaluate((e) => e.scrollTop)).toBeGreaterThan(50)
  await page.locator('[data-md-tab="text"]').click({ force: true })
  await expect.poll(() => pane.evaluate((e) => e.scrollTop)).toBe(0)
})
