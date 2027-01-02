import { onAsk } from './ask'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'

/**
 * F-07: samme kampanje åpen i to faner. Ingen lagring skriver over den andre fanens endringer: sletting i én fane og
 * kopiering i den andre gir begge (c13), samme side endret begge steder gir konfliktdialogen («Behold begge» som
 * standard), og lukking/gjenåpning viser alt. Også uten BroadcastChannel (revisjonskontrollen alene).
 */
const pages = (page: Page) => page.locator('[data-cs-page]')

/** Sidene slik de er lagret (IndexedDB), uavhengig av hva fanene viser. */
async function storedPages(page: Page, name: string): Promise<string[] | null> {
  return page.evaluate(async (nm) => {
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(d.name as string); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      if (!db.objectStoreNames.contains('projects')) { db.close(); continue }
      const all = await new Promise<{ tool: string; trashedAt?: number; doc: { name: string; pages: { name: string }[] } }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
      db.close()
      const c = all.find((e) => e.tool === 'campaign-studio' && !e.trashedAt && e.doc.name === nm)
      if (c) return c.doc.pages.map((p) => p.name)
    }
    return null
  }, name)
}

/**
 * Brukeren går tilbake til fanen. Hodeløs Chromium sender ikke fokus/synlighet ved bytte av fane, så hendelsen sendes
 * her (det kontrolleren lytter på).
 */
async function focusTab(page: Page) {
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
}

async function openCampaign(page: Page, name: string) {
  await page.goto('/app/campaign-studio')
  await page.locator(`[data-cs-campaign="${name}"] button`).first().click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
}

/** Fjerner flervalget (avkrysningen «Velg alle» er bare på når alle sidene er valgt). */
async function clearSel(page: Page) {
  await page.locator('[data-cs-all]').check()
  await page.locator('[data-cs-all]').uncheck()
}

/** Ny tom kampanje med 12 sider (2 formater, kopiert til 12), lagret. */
async function twelve(page: Page, name: string) {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill(name)
  await dlg.locator('[data-cs-create]').click()
  await expect(pages(page)).toHaveCount(2)
  for (const want of [4, 8]) {
    await page.locator('[data-cs-all]').check()
    await page.locator('[data-cs-bulk-dup]').click()
    await expect(pages(page)).toHaveCount(want)
  }
  await clearSel(page)
  for (let i = 0; i < 4; i++) await pages(page).nth(i).locator('input[type=checkbox]').check()
  await page.locator('[data-cs-bulk-dup]').click()
  await expect(pages(page)).toHaveCount(12)
  await clearSel(page)
  await expect.poll(() => storedPages(page, name).then((p) => p?.length)).toBe(12)
}

/** Åpner «Mer» på siden og skriver inn navnet; gir tilbake klikket som lagrer (så to faner kan endre nesten samtidig). */
async function prepareRename(page: Page, i: number, name: string): Promise<() => Promise<void>> {
  const card = pages(page).nth(i)
  await card.locator('[data-cs-more]').click()
  await card.getByRole('menuitem', { name: 'Gi nytt navn' }).click()
  await page.locator('[data-cs-ask-input]').fill(name)
  return () => page.locator('[data-cs-ask-ok]').click()
}

async function setup(context: BrowserContext, name: string) {
  const p1 = await context.newPage()
  const errors: string[] = []
  p1.on('pageerror', (e) => errors.push(e.message))
  await twelve(p1, name)
  const p2 = await context.newPage()
  p2.on('pageerror', (e) => errors.push(e.message))
  await openCampaign(p2, name)
  await expect(pages(p2)).toHaveCount(12)
  for (const p of [p1, p2]) onAsk(p, (d) => void d.accept())
  return { p1, p2, errors }
}

for (const bc of [true, false]) {
  test.describe(bc ? 'med BroadcastChannel' : 'uten BroadcastChannel', () => {
    test.beforeEach(async ({ context }, info) => {
      test.skip(info.project.name === 'mobil', 'PC')
      if (!bc) await context.addInitScript(() => { delete (window as { BroadcastChannel?: unknown }).BroadcastChannel })
    })

    test('c13: slett i fane 1, kopier i fane 2 → 12 sider i begge og lagret', async ({ context }) => {
      test.setTimeout(120_000)
      const name = `C13 ${bc ? 'bc' : 'uten'}`
      const { p1, p2, errors } = await setup(context, name)
      expect(await p2.evaluate(() => typeof BroadcastChannel)).toBe(bc ? 'function' : 'undefined')
      await pages(p1).last().locator('[data-cs-more]').click()
      await pages(p1).last().locator('[data-cs-del]').click()
      await expect(pages(p1)).toHaveCount(11)
      await expect.poll(() => storedPages(p1, name).then((p) => p?.length)).toBe(11)
      if (bc) await expect(pages(p2)).toHaveCount(11)
      await pages(p2).first().locator('[data-cs-more]').click()
      await pages(p2).first().locator('[data-cs-dup1]').click()
      await expect.poll(() => storedPages(p1, name).then((p) => p?.length)).toBe(12)
      await expect(pages(p2)).toHaveCount(12)
      // uten varsling ser fane 1 endringen når den får fokus igjen
      if (!bc) await focusTab(p1)
      await expect(pages(p1)).toHaveCount(12, { timeout: 10_000 })
      await expect(p1.getByRole('dialog')).toHaveCount(0)
      await expect(p2.getByRole('dialog')).toHaveCount(0)
      expect(await storedPages(p1, name)).toEqual(await pages(p2).evaluateAll((els) => els.map((e) => e.getAttribute('data-cs-page'))))
      expect(errors).toEqual([])
    })

    test('samme side endret i begge: dialog, «Behold begge» → ingenting forsvinner; lukking og gjenåpning', async ({ context }) => {
      test.setTimeout(120_000)
      const name = `Samme side ${bc ? 'bc' : 'uten'}`
      const { p1, p2, errors } = await setup(context, name)
      p1.removeAllListeners('dialog')
      p2.removeAllListeners('dialog')
      // begge endrer side 2 før noen av dem har lagret
      const r1 = await prepareRename(p1, 1, 'Fra fane 1')
      const r2 = await prepareRename(p2, 1, 'Fra fane 2')
      await Promise.all([r1(), r2()])
      if (!bc) await focusTab(p1)
      const dlg = (p: Page) => p.getByRole('dialog', { name: 'Endret både her og i en annen fane' })
      await expect.poll(async () => (await dlg(p1).count()) + (await dlg(p2).count()), { timeout: 15_000 }).toBe(1)
      const [loser, other] = (await dlg(p1).count()) ? [p1, p2] : [p2, p1]
      const d = dlg(loser)
      await expect(d.locator('[data-cs-conflict]')).toHaveCount(1)
      // kan ikke lukkes uten valg
      await expect(d.getByRole('button', { name: 'Lukk' })).toHaveCount(0)
      await loser.keyboard.press('Escape')
      await expect(d).toBeVisible()
      await expect(d.locator('[data-cs-conflict-pick="both"]')).toBeFocused()
      await d.locator('[data-cs-conflict-pick="both"]').click()
      await expect(d).toHaveCount(0)
      const mine = loser === p1 ? 'Fra fane 1' : 'Fra fane 2'
      const theirs = loser === p1 ? 'Fra fane 2' : 'Fra fane 1'
      await expect.poll(async () => {
        const p = (await storedPages(p1, name)) ?? []
        return p.length === 13 && p[1] === theirs && p[2] === `${mine} (min versjon)`
      }).toBe(true)
      await expect(pages(loser)).toHaveCount(13)
      if (!bc) await focusTab(other)
      await expect(pages(other)).toHaveCount(13, { timeout: 10_000 })
      // lukk og åpne igjen (begge faner): alt er der
      await loser.locator('[data-cs-back]').click()
      await expect(loser.locator(`[data-cs-campaign="${name}"]`)).toContainText('13')
      await openCampaign(loser, name)
      await expect(pages(loser)).toHaveCount(13)
      await other.close()
      const p3 = await context.newPage()
      await openCampaign(p3, name)
      await expect(pages(p3)).toHaveCount(13)
      await expect(p3.locator(`[data-cs-page="${theirs}"]`)).toHaveCount(1)
      await expect(p3.locator(`[data-cs-page="${mine} (min versjon)"]`)).toHaveCount(1)
      expect(errors).toEqual([])
    })

    // QA Q-02 (scenario C7 i qa-bolge1/skript/ui-sync.mjs): fanen lukkes mens konfliktdialogen står
    test('fanen lukkes mens konfliktdialogen står: ingenting tapt, tilbys ved neste åpning', async ({ context }) => {
      test.setTimeout(120_000)
      const name = `Lukk i dialog ${bc ? 'bc' : 'uten'}`
      const { p1, p2, errors } = await setup(context, name)
      p1.removeAllListeners('dialog')
      p2.removeAllListeners('dialog')
      const r1 = await prepareRename(p1, 1, 'Lukk 1')
      const r2 = await prepareRename(p2, 1, 'Lukk 2')
      await Promise.all([r1(), r2()])
      if (!bc) await focusTab(p1)
      const dlg = (p: Page) => p.getByRole('dialog', { name: 'Endret både her og i en annen fane' })
      await expect.poll(async () => (await dlg(p1).count()) + (await dlg(p2).count()), { timeout: 15_000 }).toBe(1)
      const [loser, other] = (await dlg(p1).count()) ? [p1, p2] : [p2, p1]
      const mine = loser === p1 ? 'Lukk 1' : 'Lukk 2'
      const theirs = loser === p1 ? 'Lukk 2' : 'Lukk 1'
      await loser.close({ runBeforeUnload: true })
      // lagret: deres side i kampanjen, min i en beskyttet, uløst versjon
      const kept = await other.evaluate(async (nm) => {
        const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
        const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
        const all = await new Promise<{ tool: string; doc: { name: string; versions: { draft?: boolean; keep?: boolean; pages: { name: string }[]; refs?: string[] }[] } }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
        const c = all.find((e) => e.tool === 'campaign-studio' && e.doc.name === nm)!
        // F-08: sidene ligger i versjonslageret (settings, chunk:<hash>)
        const st = () => db.transaction('settings').objectStore('settings')
        const out: string[][] = []
        for (const v of c.doc.versions.filter((x) => x.draft && x.keep)) {
          const names: string[] = []
          for (const h of v.refs ?? []) names.push(await new Promise<string>((res) => { const r = st().get(`chunk:${h}`); r.onsuccess = () => res((JSON.parse(r.result as string) as { name: string }).name) }))
          out.push(v.refs ? names : v.pages.map((p) => p.name))
        }
        db.close()
        return out
      }, name)
      expect(kept).toHaveLength(1)
      expect(kept[0]).toContain(mine)
      // neste åpning (ny fane): tilbudet vises, «Ta inn endringene mine» gir begge sidene
      await other.close()
      const p3 = await context.newPage()
      await openCampaign(p3, name)
      const draft = p3.getByRole('dialog', { name: 'Uløst konflikt fra forrige gang' })
      await expect(draft).toBeVisible()
      await draft.locator('[data-cs-draft-pick="restore"]').click()
      await expect(p3.locator(`[data-cs-page="${theirs}"]`)).toHaveCount(1)
      await expect(p3.locator(`[data-cs-page="${mine} (min versjon)"]`)).toHaveCount(1)
      await expect.poll(() => storedPages(p3, name).then((p) => p?.includes(`${mine} (min versjon)`))).toBe(true)
      // ikke tilbudt igjen
      await p3.locator('[data-cs-back]').click()
      await openCampaign(p3, name)
      await expect(p3.getByRole('dialog')).toHaveCount(0)
      expect(errors).toEqual([])
    })

    // QA Q-05: slettet i fane 1 mens fane 2 er uten endringer
    test('slettet i en annen fane: fane uten endringer går til oversikten med melding', async ({ context }) => {
      test.setTimeout(120_000)
      const name = `Slettet ${bc ? 'bc' : 'uten'}`
      const { p1, p2, errors } = await setup(context, name)
      await p1.locator('[data-cs-back]').click()
      await p1.locator(`[data-cs-campaign="${name}"] [data-cs-file-menu]`).click()
      await p1.getByRole('menuitem', { name: 'Slett …' }).click()
      await expect(p1.locator(`[data-cs-campaign="${name}"]`)).toHaveCount(0)
      if (!bc) await focusTab(p2)
      await expect(p2.locator('[data-cs-view="campaign"]')).toHaveCount(0, { timeout: 10_000 })
      await expect(p2.locator('[data-cs-toast]')).toHaveText('Kampanjen ble slettet i en annen fane.')
      await p2.waitForTimeout(1500)
      expect(await storedPages(p2, name)).toBeNull()
      expect(errors).toEqual([])
    })
  })
}

test('åpning uten endringer skriver ingenting (revisjon og tidspunkt uendret)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  const name = 'Bare åpnet'
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill(name)
  await dlg.locator('[data-cs-create]').click()
  await expect(pages(page)).toHaveCount(2)
  const meta = () => page.evaluate(async (nm) => {
    const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d!.name as string); r.onsuccess = () => res(r.result) })
    const all = await new Promise<{ tool: string; rev?: number; updatedAt: number; doc: { name: string; versions: unknown[] } }[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
    db.close()
    const c = all.find((e) => e.tool === 'campaign-studio' && e.doc.name === nm)!
    return { rev: c.rev ?? 0, updatedAt: c.updatedAt, versions: c.doc.versions.length }
  }, name)
  const a = await meta()
  for (let i = 0; i < 2; i++) {
    await page.locator('[data-cs-back]').click()
    await openCampaign(page, name)
    await page.waitForTimeout(1200)
  }
  expect(await meta()).toEqual(a)
})
