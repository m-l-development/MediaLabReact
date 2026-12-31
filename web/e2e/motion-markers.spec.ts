import { expect, test, type Page } from '@playwright/test'
import { importFiles, newAdvProject, solid } from './motion-helpers'

/** Markører (navn, dra, hopp, kapitler til YouTube), «+» på hovedvideoen og knappene i tomme rader. */
test.skip(({ isMobile }) => isMobile, 'tidslinjen med mus testes på PC')

const marks = (page: Page) => page.locator('[data-md-ruler] button')
const rulerAt = async (page: Page, x: number) => {
  const b = (await page.locator('[data-md-ruler]').boundingBox())!
  await page.mouse.click(b.x + x, b.y + 14)
}

test('markører: navn, dra, angre, hopp og kapitler', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await newAdvProject(page)
  await importFiles(page, [solid('rod.png', [230, 20, 20])], 1)
  await page.locator('[data-md-bin-item="rod.png"] [data-md-to="v1"]').click()
  await rulerAt(page, 60)
  await page.keyboard.press('m')
  await rulerAt(page, 200)
  await page.keyboard.press('m')
  await expect(marks(page)).toHaveCount(2)

  // navn fra høyreklikkmenyen: feltet i Prosjekt får fokus, og navnet vises på tidslinjen
  await marks(page).nth(0).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Gi markøren navn' }).click()
  await expect(page.locator('[data-md-marker-name]').first()).toBeFocused()
  await page.keyboard.type('Velkommen')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-md-ruler]')).toContainText('Velkommen')

  // hopp: Shift+M til neste, Shift+N tilbake
  const head = async () => (await page.locator('[data-md-tc]').textContent()) ?? ''
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+M')
  const first = await head()
  await page.keyboard.press('Shift+M')
  const second = await head()
  expect(second > first).toBe(true)
  await page.keyboard.press('Shift+N')
  expect(await head()).toBe(first)

  // dra: markøren følger pekeren; angre setter den tilbake
  const b0 = (await marks(page).nth(1).boundingBox())!
  await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2)
  await page.mouse.down()
  await page.mouse.move(b0.x + 100, b0.y + b0.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await marks(page).nth(1).boundingBox())!.x - b0.x).toBeGreaterThan(80)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => Math.abs((await marks(page).nth(1).boundingBox())!.x - b0.x)).toBeLessThan(2)

  // kapitler til utklippstavlen
  await page.getByRole('button', { name: 'Kopier som kapitler til YouTube' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^0:00 .+\n?/)
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Velkommen')
})

test('«+» på hovedvideoen gir et nytt videolag, og tomme rader åpner riktig fane', async ({ page }) => {
  await newAdvProject(page)
  await page.locator('[data-row="subs"] [data-md-empty]').click()
  await expect(page.getByRole('tab', { name: 'Undertekst' })).toHaveAttribute('aria-selected', 'true')
  const lanes = page.locator('[data-track="ov"] [data-md-layer]')
  const n = await lanes.count()
  await page.locator('[data-track="video"] [data-md-addvideo]').click()
  await expect(lanes).toHaveCount(n + 1)
  await page.locator('[data-track="video"] [data-md-addvideo]').click()
  await expect(lanes).toHaveCount(n + 2)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await expect(lanes).toHaveCount(n)
})
