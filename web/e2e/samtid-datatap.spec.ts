import { onAsk } from './ask'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'

/**
 * S-P-03 (Photo, to faner, alle konfliktvalg, lukking under dialogen), S-P-04 (Campaign: omlasting og simulert
 * lagringsfeil; Photo: simulert lagringsfeil). Lagrede data kontrolleres direkte i IndexedDB / nødlageret.
 */
const CTL = `(() => {
  const el = document.querySelector('[data-pd-wrap]') || document.querySelector('[data-pd-view]')
  if (!el) return null
  const k = Object.keys(el).find((x) => x.startsWith('__reactFiber'))
  let f = el[k]
  while (f) { const p = f.memoizedProps; if (p && p.c && typeof p.c.patchL === 'function') return p.c; f = f.return }
  return null
})()`

/** Tekstene i alle lagrede Photo-prosjekter (navn → tekster). */
async function photoProjects(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(async () => {
    const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
    const all = await new Promise<{ tool: string; name: string; doc: { doc: { layers: { type: string; text?: string }[] } } }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
    db.close()
    const out: Record<string, string[]> = {}
    for (const e of all) if (e.tool === 'photo-design') out[e.name] = e.doc.doc.layers.filter((l) => l.type === 'text').map((l) => l.text ?? '')
    return out
  })
}

async function newPhoto(page: Page, text: string) {
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  await page.locator('[data-tpl-picker] [data-tpl="blank"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Tekst', exact: true }).click()
  await page.locator('textarea[data-pd-text]').fill(text)
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
}

async function openFirstPhoto(page: Page) {
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-projects] [data-pd-open-project]').first().click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
}

const setText = (page: Page, t: string) => page.evaluate(`(() => { const c = ${CTL}; const L = c.s.doc.layers.find((l) => l.type === 'text'); c.patchL(L.id, { text: ${JSON.stringify(t)} }) })()`)

async function conflictTabs(context: BrowserContext) {
  const p1 = await context.newPage()
  onAsk(p1, (d) => void d.accept())
  await newPhoto(p1, 'Original')
  const p2 = await context.newPage()
  onAsk(p2, (d) => void d.accept())
  await openFirstPhoto(p2)
  // begge endrer samme tekst før noen lagrer (fane 2 har da ulagrede endringer og lastes ikke stille på nytt)
  await setText(p2, 'Fra fane 2')
  await setText(p1, 'Fra fane 1')
  await p1.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect.poll(() => photoProjects(p1).then((x) => Object.values(x).flat())).toContain('Fra fane 1')
  await p2.getByRole('button', { name: 'Lagre', exact: true }).click()
  const dlg = p2.getByRole('dialog', { name: 'Endret både her og i en annen fane' })
  await expect(dlg).toBeVisible()
  return { p1, p2, dlg }
}

test.describe('Photo i to faner (S-P-03)', () => {
  test.beforeEach(({ page: _p }, info) => test.skip(info.project.name === 'mobil', 'PC'))

  test('dialogen: kan ikke lukkes uten valg, og mine er alt lagret som kopi før valget', async ({ context }) => {
    test.setTimeout(120_000)
    const { p1, p2, dlg } = await conflictTabs(context)
    await p2.keyboard.press('Escape')
    await expect(dlg).toBeVisible()
    await expect(dlg.getByRole('button', { name: 'Lukk' })).toHaveCount(0)
    const st = await photoProjects(p1)
    expect(st['Instagram 1:1']).toEqual(['Fra fane 1'])
    expect(st['Instagram 1:1 (min versjon)']).toEqual(['Fra fane 2'])
  })

  for (const choice of ['both', 'mine', 'theirs'] as const) {
    test(`valg «${choice}»`, async ({ context }) => {
      test.setTimeout(120_000)
      const { p1, p2, dlg } = await conflictTabs(context)
      await dlg.locator(`[data-pd-conflict-pick="${choice}"]`).click()
      await expect(dlg).toHaveCount(0)
      const want = choice === 'both' ? { 'Instagram 1:1': ['Fra fane 1'], 'Instagram 1:1 (min versjon)': ['Fra fane 2'] } : choice === 'mine' ? { 'Instagram 1:1': ['Fra fane 2'] } : { 'Instagram 1:1': ['Fra fane 1'] }
      await expect.poll(() => photoProjects(p1)).toEqual(want)
      // editoren i fane 2 viser riktig innhold etterpå
      const shown = () => p2.evaluate(`(() => { const c = ${CTL}; return c.s.doc.layers.filter((l) => l.type === 'text').map((l) => l.text) })()`)
      await expect.poll(shown).toEqual([choice === 'theirs' ? 'Fra fane 1' : 'Fra fane 2'])
    })
  }

  test('fanen lukkes mens dialogen står: ingenting tapt (kopien finnes)', async ({ context }) => {
    test.setTimeout(120_000)
    const { p1, p2 } = await conflictTabs(context)
    await p2.close({ runBeforeUnload: true })
    await expect.poll(() => photoProjects(p1)).toEqual({ 'Instagram 1:1': ['Fra fane 1'], 'Instagram 1:1 (min versjon)': ['Fra fane 2'] })
  })
})

/** Får alle skrivinger til prosjektlageret til å feile (simulert IndexedDB-feil / full kvote). */
const breakSaves = (page: Page) => page.evaluate(() => {
  const orig = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: Parameters<IDBObjectStore['put']>) {
    if (this.name === 'projects') throw new DOMException('Simulert', 'QuotaExceededError')
    return orig.apply(this, a)
  }
})

test.describe('S-P-04: lagringsfeil og omlasting', () => {
  test.beforeEach(({ page: _p }, info) => test.skip(info.project.name === 'mobil', 'PC'))

  test('Photo: lagringen feiler → varsel, endringene i nødlageret → tilbys etter omlasting og lagres', async ({ page }) => {
    test.setTimeout(120_000)
    onAsk(page, (d) => void d.accept())
    await newPhoto(page, 'Lagret')
    await breakSaves(page)
    await setText(page, 'Ville gått tapt')
    await page.getByRole('button', { name: 'Lagre', exact: true }).click()
    await expect(page.locator('[role=status]')).toContainText('tatt vare på i nettleseren')
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('medialab.rescue.pd.')).length)).toBe(1)
    expect(Object.values(await photoProjects(page)).flat()).toEqual(['Lagret'])
    await page.reload()
    await openFirstPhoto(page)
    await expect.poll(() => page.evaluate(`(() => { const c = ${CTL}; return c.s.doc.layers.filter((l) => l.type === 'text').map((l) => l.text) })()`)).toEqual(['Ville gått tapt'])
    await page.getByRole('button', { name: 'Lagre', exact: true }).click()
    await expect.poll(() => photoProjects(page).then((x) => Object.values(x).flat())).toEqual(['Ville gått tapt'])
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('medialab.rescue.')).length)).toBe(0)
  })

  test('Campaign: tekst i sideeditoren, så omlasting → finnes i lageret eller tilbys og lagres', async ({ page }) => {
    test.setTimeout(120_000)
    onAsk(page, (d) => void d.accept())
    await page.goto('/app/campaign-studio')
    await page.locator('[data-cs-new]').click()
    const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
    await dlg.locator('[data-cs-mode="blank"]').click()
    await dlg.locator('[data-cs-name]').fill('Omlasting')
    await dlg.locator('[data-cs-create]').click()
    await page.locator('[data-cs-page]').first().locator('[data-cs-edit]').click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Tekst', exact: true }).click()
    await page.locator('textarea[data-pd-text]').fill('Ulagret kampanjetekst')
    await page.waitForTimeout(500)
    await page.reload()
    await page.locator('[data-cs-campaign="Omlasting"] button').first().click()
    await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
    const inDb = () => page.evaluate(async () => {
      const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
      const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
      const all = await new Promise<unknown[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
      db.close()
      return JSON.stringify(all).includes('Ulagret kampanjetekst')
    })
    await expect.poll(inDb, { timeout: 10_000 }).toBe(true)
  })

  test('Campaign: lagringen feiler → varsel og nødlager → tilbys ved neste åpning', async ({ page }) => {
    test.setTimeout(120_000)
    onAsk(page, (d) => void d.accept())
    await page.goto('/app/campaign-studio')
    await page.locator('[data-cs-new]').click()
    const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
    await dlg.locator('[data-cs-mode="blank"]').click()
    await dlg.locator('[data-cs-name]').fill('Feiltest')
    await dlg.locator('[data-cs-create]').click()
    await expect(page.locator('[data-cs-page]')).toHaveCount(2)
    await page.waitForTimeout(800)
    await breakSaves(page)
    const card = page.locator('[data-cs-page]').first()
    await card.locator('[data-cs-more]').click()
    await card.getByRole('menuitem', { name: 'Gi nytt navn' }).click()
    await page.locator('[data-cs-ask-input]').fill('Reddet side')
    await page.locator('[data-cs-ask-ok]').click()
    await expect(page.locator('[data-cs-toast]')).toContainText('tatt vare på i nettleseren')
    await page.reload()
    await page.locator('[data-cs-campaign="Feiltest"] button').first().click()
    await expect(page.locator('[data-cs-page="Reddet side"]')).toHaveCount(1)
    await expect.poll(() => page.evaluate(async () => {
      const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
      const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
      const all = await new Promise<unknown[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
      db.close()
      return JSON.stringify(all).includes('Reddet side')
    })).toBe(true)
  })
})
