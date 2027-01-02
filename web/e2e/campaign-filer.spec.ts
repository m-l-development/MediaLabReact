import { answered, onceAsk } from './ask'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

/** Filoversikten i Campaign uten sky: mapper, flervalg, taster, høyreklikk, søk, dra og slipp, og rekkefølgen på sidene. */
const card = (p: Page, n: string) => p.locator(`[data-cs-campaign="${n}"]`)
const cards = (p: Page) => p.locator('[data-cs-campaign]')
const names = (p: Page) => cards(p).evaluateAll((l) => l.map((x) => (x as HTMLElement).dataset.csCampaign))
const toast = (p: Page) => p.locator('[data-cs-toast]')

async function make(page: Page, list: string[]) {
  await page.goto('/app/campaign-studio')
  for (const n of list) {
    await page.locator('[data-cs-new]').click()
    const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
    await dlg.locator('[data-cs-mode="blank"]').click()
    await dlg.locator('[data-cs-name]').fill(n)
    await dlg.locator('[data-cs-create]').click()
    await expect(page.locator('[data-cs-page]')).toHaveCount(2)
    await page.locator('[data-cs-back]').click()
    await expect(card(page, n)).toBeVisible()
  }
}
async function folder(page: Page, n: string) {
  await page.locator('[data-cs-folder-new]').click()
  await page.locator('[data-cs-ask-input]').fill(n)
  await page.locator('[data-cs-ask-ok]').click()
  await expect(page.locator(`[data-cs-folder="${n}"]`)).toBeVisible()
}

test('mapper, flervalg, taster og dra og slipp', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'mus og tastatur')
  test.setTimeout(150_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await make(page, ['Alfa', 'Beta', 'Gamma', 'Delta'])
  // kampanjer som ikke er redigert, viser første side
  await expect(page.locator('[data-cs-campaign] canvas')).toHaveCount(4)

  // dra to til en mappe, og ut igjen; mappene overlever omlasting
  await folder(page, 'Jul')
  await folder(page, 'Påske')
  await card(page, 'Alfa').locator('button').first().click({ modifiers: ['ControlOrMeta'] })
  await card(page, 'Beta').locator('button').first().click({ modifiers: ['ControlOrMeta'] })
  await card(page, 'Alfa').dragTo(page.locator('[data-cs-folder="Jul"]'))
  await expect(toast(page)).toContainText('2 flyttet til «Jul»')
  await expect(cards(page)).toHaveCount(2)
  await page.reload()
  await expect(page.locator('[data-cs-folder="Påske"]')).toBeVisible()
  await page.locator('[data-cs-folder="Jul"]').click()
  await expect(cards(page)).toHaveCount(2)
  await card(page, 'Alfa').dragTo(page.locator('[data-cs-folder-root]'))
  await expect(cards(page)).toHaveCount(1)

  // klipp ut, åpne en annen mappe og lim inn; kopier gir en ny kampanje
  await card(page, 'Beta').locator('[data-cs-pick]').check()
  await page.keyboard.press('ControlOrMeta+x')
  await page.locator('[data-cs-pick-none]').click()
  await page.locator('[data-cs-folder-root]').click()
  await page.locator('[data-cs-folder="Påske"]').click()
  await page.keyboard.press('ControlOrMeta+v')
  await expect(card(page, 'Beta')).toBeVisible()
  await card(page, 'Beta').locator('button').first().focus()
  await page.keyboard.press('ControlOrMeta+c')
  await page.keyboard.press('ControlOrMeta+v')
  await expect(card(page, 'Beta (kopi)')).toBeVisible()

  // nytt navn med F2, og nytt navn på mappen
  await card(page, 'Beta (kopi)').locator('button').first().focus()
  await expect(page.getByText('Arbeider …')).toHaveCount(0)
  await page.keyboard.press('F2')
  await page.locator('[data-cs-ask-input]').fill('Epsilon')
  await page.keyboard.press('Enter')
  await expect(card(page, 'Epsilon')).toBeVisible()
  await page.locator('[data-cs-folder-rename]').click()
  await page.locator('[data-cs-ask-input]').fill('Påske 2027')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-cs-folder-title]')).toHaveText('Påske 2027')
  await expect(cards(page)).toHaveCount(2)
  await page.locator('[data-cs-folder-root]').click()

  // søk på tvers av mapper, sortering og liste
  await page.locator('[data-cs-search]').fill('epsi')
  await expect.poll(() => names(page)).toEqual(['Epsilon'])
  await page.locator('[data-cs-search]').fill('')
  await page.locator('[data-cs-sort]').selectOption('name')
  await expect.poll(() => names(page)).toEqual(['Alfa', 'Delta', 'Gamma'])
  await page.locator('[data-cs-sort-dir]').click()
  await expect.poll(() => names(page)).toEqual(['Gamma', 'Delta', 'Alfa'])
  await page.locator('[data-cs-view-list]').click()
  await expect(page.locator('[data-cs-list="list"]')).toBeVisible()

  // Shift+klikk, ramme fra tomt område og Escape
  await card(page, 'Gamma').locator('[data-cs-pick]').check()
  await card(page, 'Alfa').locator('button').first().click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-cs-picked="3"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-cs-picked]')).toHaveCount(0)
  const last = (await card(page, 'Alfa').boundingBox())!, first = (await card(page, 'Delta').boundingBox())!
  await page.mouse.move(last.x + 200, last.y + last.height + 30)
  await page.mouse.down()
  await page.mouse.move(first.x + 400, first.y + 10, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('[data-cs-picked="2"]')).toBeVisible()

  // slett flere med én bekreftelse; avbryt sletter ingenting
  onceAsk(page, (d) => void d.dismiss())
  await page.keyboard.press('Delete')
  await answered(page)
  await expect(cards(page)).toHaveCount(3)
  let asked = ''
  onceAsk(page, (d) => { asked = d.message(); void d.accept() })
  await page.locator('[data-cs-pick-del]').click()
  await answered(page)
  await expect.poll(() => names(page)).toEqual(['Gamma'])
  expect(asked).toContain('Slette 2 kampanjer?')
  expect(asked).toContain('papirkurven')
  await page.reload()
  await expect(card(page, 'Gamma')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => names(page)).toEqual(['Gamma'])
  // papirkurven på enheten: hentes tilbake, og slettes igjen
  await page.locator('[data-cs-place="trash"]').click()
  await expect(cards(page)).toHaveCount(2)
  await page.locator('[data-cs-view="home"]').press('ControlOrMeta+a')
  await page.locator('[data-cs-restore]').click()
  await expect(toast(page)).toContainText('2 hentet tilbake.')
  await expect(cards(page)).toHaveCount(0)
  await page.locator('[data-cs-place="all"]').click()
  await expect(cards(page)).toHaveCount(3)
  await expect(page.getByText('Arbeider …')).toHaveCount(0)
  onceAsk(page, (d) => void d.accept())
  await cards(page).filter({ hasNotText: 'Gamma' }).first().locator('[data-cs-pick]').check()
  await cards(page).filter({ hasNotText: 'Gamma' }).nth(1).locator('[data-cs-pick]').check()
  await page.keyboard.press('Delete')
  await answered(page)
  await expect.poll(() => names(page)).toEqual(['Gamma'])
  // det som har ligget der i mer enn 30 dager, slettes når oversikten åpnes
  await page.evaluate(async () => {
    const name = (await indexedDB.databases()).map((d) => d.name ?? '').find((x) => x.startsWith('medialab@'))!
    await new Promise<void>((ok, no) => {
      const o = indexedDB.open(name)
      o.onsuccess = () => {
        const tx = o.result.transaction('projects', 'readwrite')
        const s = tx.objectStore('projects')
        let old = false
        s.openCursor().onsuccess = (e) => {
          const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result
          if (!c) return
          if (c.value.trashedAt && !old) {
            old = true
            c.update({ ...c.value, trashedAt: Date.now() - 31 * 86_400_000 })
          }
          c.continue()
        }
        tx.oncomplete = () => { o.result.close(); ok() }
        tx.onerror = () => no(tx.error)
      }
    })
  })
  await page.reload()
  await expect(page.locator('[data-cs-place="trash"]')).toContainText('· 1')
  await expect.poll(() => names(page)).toEqual(['Gamma'])

  // å fjerne en mappe sletter ikke kampanjene
  onceAsk(page, (d) => void d.accept())
  await page.locator('[data-cs-folder="Påske 2027"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Fjern mappen/ }).click()
  await answered(page)
  await expect(cards(page)).toHaveCount(3)
  expect(errors).toEqual([])
})

test('prosjektfiler slippes inn, og flere lastes ned som én ZIP', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await make(page, ['Fil A', 'Fil B'])
  const get = async () => {
    const d = page.waitForEvent('download')
    await page.locator('[data-cs-pick-save]').click()
    return d
  }
  await card(page, 'Fil A').locator('[data-cs-pick]').check()
  const one = await get()
  expect(one.suggestedFilename()).toMatch(/\.mlproj$/)
  const bytes = readFileSync(await one.path()).toString('base64')
  await expect(page.locator('[data-cs-picked]')).toHaveCount(0)
  await page.locator('[data-cs-view="home"]').press('ControlOrMeta+a')
  expect((await get()).suggestedFilename()).toBe('kampanjer.zip')
  await page.locator('[data-cs-files]').evaluate((el, b64) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'a.mlproj'))
    dt.items.add(new File(['x'], 'bilde.png', { type: 'image/png' }))
    for (const t of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, bytes)
  await expect(toast(page)).toContainText('1 hentet inn.')
  await expect(toast(page)).toContainText('Bilder legger du inn')
  await expect(cards(page)).toHaveCount(3)
})

test('sider dras til ny rekkefølge, og det kan angres', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'mus')
  await make(page, ['Rekke'])
  await card(page, 'Rekke').locator('button').first().click()
  const pages = page.locator('[data-cs-page]')
  const order = () => pages.evaluateAll((l) => l.map((x) => (x as HTMLElement).dataset.csPage))
  const before = await order()
  const b = (await pages.nth(1).boundingBox())!
  await pages.nth(0).dragTo(pages.nth(1), { targetPosition: { x: b.width - 8, y: 60 } })
  await expect.poll(order).toEqual([before[1], before[0]])
  await page.locator('[data-cs-undo]').click()
  await expect.poll(order).toEqual(before)
})

test('mobil: velg, flytt og slett flere uten mus', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobil', 'mobil')
  await make(page, ['Mob 1', 'Mob 2'])
  await card(page, 'Mob 1').locator('[data-cs-pick]').check()
  await card(page, 'Mob 2').locator('button').first().click()
  await page.locator('[data-cs-pick-move]').click()
  await page.locator('[data-cs-move-new]').click()
  await page.locator('[data-cs-ask-input]').fill('Felles')
  await page.locator('[data-cs-ask-ok]').click()
  await page.locator('[data-cs-folder="Felles"]').click()
  await expect(cards(page)).toHaveCount(2)
  await page.screenshot({ path: info.outputPath('mobil.png') })
  await page.locator('[data-cs-file-menu]').first().click()
  onceAsk(page, (d) => void d.accept())
  await page.getByRole('menuitem', { name: 'Slett …' }).click()
  await answered(page)
  await expect(cards(page)).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
