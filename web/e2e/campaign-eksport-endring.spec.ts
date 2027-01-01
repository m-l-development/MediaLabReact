import { expect, test, type Page } from '@playwright/test'
import { campaigns, CS, csNew, PD } from './datatap-lib'

/** Endringer og sidebytte mens kampanjen eksporteres: ingenting går tapt, og editoren viser siden som er valgt. */
const pageIds = (page: Page) => page.evaluate(`${CS}.s.cur.pages.map((p) => p.id)`) as Promise<string[]>

test('Campaign: en endring gjort mens eksporten går, lagres, og sidebytte underveis gjelder etterpå', async ({ page }) => {
  test.skip(test.info().project.name === 'mobil', 'PC (samme kode på mobil)')
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await csNew(page, 'Underveis')
  await expect(page.locator('[data-cs-page]')).toHaveCount(2)
  const [a, b] = await pageIds(page) as [string, string]
  await page.locator('[data-cs-page]').first().locator('[data-cs-edit]').click()
  await expect.poll(() => page.evaluate(`${PD}?.s.projectId`)).toBe(a)
  // side 2 står i editoren under eksporten: en ny tekst legges til i samme øyeblikk
  await page.evaluate(`(() => {
    const c = ${CS}, p = ${PD}
    window.__lagt = false
    const off = p.state.subscribe(() => {
      if (window.__lagt || !c.s.busy || p.s.projectId !== ${JSON.stringify(b)} || !p.s.doc) return
      window.__lagt = true
      queueMicrotask(() => { off(); p.addPastedText('Skrevet under eksporten') })
    })
    c.set({ sel: [], dialog: { kind: 'export' } })
  })()`)
  let dl = page.waitForEvent('download')
  await page.locator('[data-cs-exp-run]').click()
  expect((await dl).suggestedFilename()).toBe('Underveis.zip')
  expect(await page.evaluate('window.__lagt')).toBe(true)
  await expect.poll(() => page.evaluate(`${CS}.s.busy`)).toBe('')
  await expect.poll(async () => (await campaigns(page))[0]?.raw.includes('Skrevet under eksporten')).toBe(true)
  // side 2 velges i listen mens side 1 eksporteres: editoren står på side 2 etterpå
  await page.evaluate(`(() => {
    const c = ${CS}
    const off = c.state.subscribe(() => { if (c.s.busy !== 'exp') return; off(); setTimeout(() => c.set({ active: ${JSON.stringify(b)} }), 60) })
    c.set({ sel: [${JSON.stringify(a)}], dialog: { kind: 'export' } })
  })()`)
  dl = page.waitForEvent('download')
  await page.locator('[data-cs-exp-run]').click()
  await dl
  await expect.poll(() => page.evaluate(`${CS}.s.busy`)).toBe('')
  await expect.poll(() => page.evaluate(`[${CS}.s.active, ${PD}.s.projectId]`)).toEqual([b, b])
  await page.waitForTimeout(500)
  expect(await page.evaluate(`[${CS}.s.active, ${PD}.s.projectId]`)).toEqual([b, b])
  expect(errors).toEqual([])
})
