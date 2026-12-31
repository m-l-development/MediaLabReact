import { expect, test, type Page } from '@playwright/test'
import { FIND } from './datatap-lib'

/**
 * Arbeid skal overleve feil: lukking rett etter en endring, full nettleserlagring, brutt databaseforbindelse, to faner,
 * en programfil som mangler etter en publisering, og en ny versjon mens lagringen feiler. Det lagrede kontrolleres
 * etter omlasting.
 */
const MD = FIND(['toggleAutosave', 'copySel', 'saveNow', 'followLocation'])
const LC = FIND(['saveNow', 'setCfg', 'autoDisk'])

/** Feil som kan slås på fra testen: `__full` = prosjektlagringen er full; `__dbs` = åpne databaser. */
async function faults(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __full?: boolean; __dbs: IDBDatabase[] }
    w.__dbs = []
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...a: Parameters<typeof put>) {
      if (w.__full && this.name === 'projects') throw new DOMException('full', 'QuotaExceededError')
      return put.apply(this, a)
    }
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (...a: Parameters<typeof open>) {
      const r = open.apply(this, a)
      r.addEventListener('success', () => w.__dbs.push(r.result))
      return r
    }
  })
}
const setFull = (page: Page, on: boolean) => page.evaluate((v) => { (window as unknown as { __full: boolean }).__full = v }, on)

async function newMotion(page: Page) {
  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="meet"]').click()
  await expect(page.locator('[data-md-canvas]')).toBeVisible()
  await expect(page).toHaveURL(/p=/)
}
const setMd = (page: Page, text: string) => page.evaluate(`(() => { const c = ${MD}; c.patch('text', c.s.proj.texts[0].id, { text: ${JSON.stringify(text)} }) })()`)
const saveMd = (page: Page) => page.evaluate(`(${MD}).saveNow()`)
const mdText = (page: Page) => page.evaluate(`(() => { const c = ${MD}; return c && c.s.proj ? c.s.proj.texts[0].text : null })()`)

async function openLoop(page: Page) {
  await page.goto('/app/loop-studio?mal=week')
  await expect(page.locator('[data-loop-canvas]')).toBeVisible()
  await expect.poll(() => page.evaluate(`!!(${LC})?.state.ready`)).toBe(true)
}
const setLoop = (page: Page, text: string) => page.evaluate(`(${LC}).setState({ programText: ${JSON.stringify(text)}, slides: [{ id: 's1', type: 'event', title: ${JSON.stringify(text)}, dur: 5 }] })`)
const loopText = (page: Page) => page.evaluate(`(() => { const c = ${LC}; return c && c.state.ready ? c.state.programText : null })()`)

test.describe('arbeid overlever feil', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name === 'mobil', 'Samme lagringskode på mobil')
    test.setTimeout(90_000)
    await faults(page)
  })

  test('Motion: endring rett før siden lastes på nytt', async ({ page }) => {
    page.on('dialog', (d) => void d.accept())
    await newMotion(page)
    await setMd(page, 'Rett før lukking')
    await page.reload()
    await expect.poll(() => mdText(page)).toBe('Rett før lukking')
  })

  test('Motion: full lagring, ut og inn igjen', async ({ page }) => {
    const asked: string[] = []
    page.on('dialog', (d) => { asked.push(d.message()); void d.accept() })
    await newMotion(page)
    await setFull(page, true)
    await setMd(page, 'Uten plass')
    await saveMd(page)
    await expect(page.getByText(/Kunne ikke lagre/).first()).toBeVisible()
    await page.reload()
    await expect.poll(() => mdText(page)).toBe('Uten plass')
    expect(asked.join('|')).toContain('ikke ble lagret')
    // hentet tilbake og nå lagret på ordentlig: ingen nye spørsmål
    await expect(page.getByText('Lagret i nettleseren').first()).toBeVisible()
    asked.length = 0
    await page.reload()
    await expect.poll(() => mdText(page)).toBe('Uten plass')
    expect(asked).toEqual([])
  })

  test('Motion: samme prosjekt i to faner', async ({ page, context }) => {
    page.on('dialog', (d) => void d.accept())
    await newMotion(page)
    await page.waitForTimeout(1200)
    const b = await context.newPage()
    b.on('dialog', (d) => void d.accept())
    await b.goto(page.url())
    await expect.poll(() => mdText(b)).not.toBeNull()
    await setMd(b, 'Fane B')
    await saveMd(b)
    await setMd(page, 'Fane A')
    await saveMd(page)
    await expect(page.getByText(/ingenting er overskrevet/)).toBeVisible()
    const texts = await page.evaluate(async () => {
      const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
      const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d?.name as string); r.onsuccess = () => res(r.result) })
      const all = await new Promise<{ tool: string; doc: { project: { texts: { text: string }[] } } }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
      db.close()
      return all.filter((x) => x.tool === 'motion-design').map((x) => x.doc.project.texts[0]?.text)
    })
    expect(texts.sort()).toEqual(['Fane A', 'Fane B'])
  })

  test('databaseforbindelsen brytes: neste lagring kobler til igjen', async ({ page }) => {
    page.on('dialog', (d) => void d.accept())
    await newMotion(page)
    await page.waitForTimeout(1200)
    await page.evaluate(() => (window as unknown as { __dbs: IDBDatabase[] }).__dbs.forEach((d) => d.close()))
    await setMd(page, 'Etter brudd')
    await saveMd(page)
    await expect(page.getByText('Lagret i nettleseren').first()).toBeVisible({ timeout: 10_000 })
    await page.reload()
    await expect.poll(() => mdText(page)).toBe('Etter brudd')
  })

  test('Loop: endring rett før siden lastes på nytt', async ({ page }) => {
    page.on('dialog', (d) => void d.accept())
    await openLoop(page)
    await setLoop(page, 'Rett før lukking')
    await page.waitForTimeout(100)
    await page.reload()
    await expect.poll(() => loopText(page)).toBe('Rett før lukking')
  })

  test('Loop: tekst og innstillinger uten slides er der fortsatt etter vanlig lagring', async ({ page }) => {
    await openLoop(page)
    await page.evaluate(`(() => { const c = ${LC}; c.setState({ programText: 'Bare tekst', slides: [], cfg: { ...c.state.cfg, accent: '#123456' } }) })()`)
    await page.evaluate(`(${LC}).saveNow()`)
    for (let n = 0; n < 2; n++) {
      await page.reload()
      await expect.poll(() => loopText(page)).toBe('Bare tekst')
      expect(await page.evaluate(`(${LC}).state.cfg.accent`)).toBe('#123456')
      await page.evaluate(`(${LC}).saveNow()`)
    }
  })

  test('Loop: full lagring sier fra, og endringen kommer tilbake', async ({ page }) => {
    page.on('dialog', (d) => void d.accept())
    await openLoop(page)
    await setFull(page, true)
    await setLoop(page, 'Uten plass')
    await expect(page.getByText(/Kunne ikke lagre/).first()).toBeVisible({ timeout: 6000 })
    await page.reload()
    await expect.poll(() => loopText(page)).toBe('Uten plass')
  })

  test('Loop: samme mal i to faner', async ({ page, context }) => {
    page.on('dialog', (d) => void d.accept())
    await openLoop(page)
    const b = await context.newPage()
    await openLoop(b)
    await setLoop(b, 'Fane B')
    await setLoop(page, 'Fane A')
    await page.waitForTimeout(2500)
    const all = await page.evaluate(async () => {
      const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
      const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d?.name as string); r.onsuccess = () => res(r.result) })
      const l = await new Promise<{ tool: string; doc: unknown }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
      db.close()
      return JSON.stringify(l.filter((x) => x.tool === 'loop-studio').map((x) => x.doc))
    })
    expect(all).toContain('Fane A')
    expect(all).toContain('Fane B')
  })

  test('navigering bort når lagringen er full: brukeren blir spurt og kan bli', async ({ page }) => {
    await newMotion(page)
    await setFull(page, true)
    await setMd(page, 'Blir her')
    const msgs: string[] = []
    page.on('dialog', (d) => { msgs.push(d.message()); void d.dismiss() })
    await page.evaluate(() => { history.pushState(null, '', '/app/'); dispatchEvent(new PopStateEvent('popstate')) })
    await expect.poll(() => msgs.length).toBeGreaterThan(0)
    expect(await mdText(page)).toBe('Blir her')
    await expect(page).toHaveURL(/motion-design/)
  })

  test('ny versjon mens lagringen feiler: siden lastes ikke på nytt over arbeidet', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('ml.updateCheck', '1'))
    let v = 'dev'
    await page.route('**/version.json*', (r) => r.fulfill({ json: { v } }))
    await newMotion(page)
    await page.waitForTimeout(1200)
    v = 'ny'
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(page.locator('[data-ml-update]')).toBeVisible()
    await setFull(page, true)
    await setMd(page, 'Før oppdatering')
    let loads = 0
    page.on('load', () => loads++)
    page.on('dialog', (d) => void d.accept())
    await page.getByRole('button', { name: 'Oppdater nå' }).click()
    await expect(page.locator('[data-ml-update]')).toContainText('kunne ikke lagres')
    expect(loads).toBe(0)
    expect(await mdText(page)).toBe('Før oppdatering')
  })

  test('«Isoler motiv» kan ikke lastes: editoren og arbeidet står igjen', async ({ page }) => {
    await page.route('**/IsolatePopup.tsx*', (r) => r.abort())
    await page.goto('/app/photo-design')
    await page.locator('[data-pd-lib-open]').click()
    await page.locator('[data-tpl-picker] [data-tpl="blank"]').click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
    const PD = FIND(['patchL', 'addShape'])
    await page.evaluate(`(async () => { const c = ${PD}; const cv = document.createElement('canvas'); cv.width = cv.height = 60; cv.getContext('2d').fillRect(0, 0, 40, 40); const b = await new Promise((r) => cv.toBlob(r)); await c.addBlob(b, 'a.png'); c.d.isolate(b, 'a.png', () => {}) })()`)
    await expect(page.getByText(/kunne ikke lastes/).first()).toBeVisible()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible()
  })
})
