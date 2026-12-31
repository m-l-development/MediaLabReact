import { expect, test, type Page } from '@playwright/test'

/**
 * S-T-01 / QA D5: et lag limt inn fra en annen mal, med nøyaktig samme type og plassering som et lag i et kjent oppsett,
 * skal ikke slettes når oppsettet byttes. Kontrollert i IndexedDB etter lagring, bytte, ny innlasting og gjenåpning.
 * Utklippet legges i appens egen kopibuffer (localStorage «thumbstudio.clip», som Ctrl+C gjør) og limes inn med Ctrl+V.
 */
test.beforeEach(() => test.skip(test.info().project.name === 'mobil', 'PC'))

type L = { id: string; type: string; x: number; y: number; w: number; h: number; role?: string | null }
type D = { layers: L[]; layoutSigs?: Record<string, string> }

async function idbDoc(page: Page, name: string): Promise<D | null> {
  return page.evaluate(async (nm) => {
    const found: unknown[] = []
    for (const info of await indexedDB.databases()) {
      if (!info.name) continue
      const db = await new Promise<IDBDatabase>((r, j) => { const q = indexedDB.open(info.name as string); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error) })
      for (const s of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((r) => { const t = db.transaction(s).objectStore(s).getAll(); t.onsuccess = () => r(t.result as unknown[]); t.onerror = () => r([]) })
        found.push(...rows)
      }
      db.close()
    }
    let hit: unknown = null
    const walk = (v: unknown) => {
      if (hit || !v || typeof v !== 'object' || v instanceof Blob) return
      if (Array.isArray(v)) return v.forEach(walk)
      const o = v as Record<string, unknown>
      if (o.tool === 'thumbnail-studio' && o.name === nm && o.doc) { hit = (o.doc as { doc: unknown }).doc; return }
      for (const k of Object.keys(o)) walk(o[k])
    }
    walk(found)
    return hit as never
  }, name)
}
async function waitDoc(page: Page, name: string, ok: (d: D) => boolean): Promise<D> {
  let d: D | null = null
  await expect.poll(async () => { d = await idbDoc(page, name); return !!d && ok(d) }, { timeout: 20000 }).toBe(true)
  return d as unknown as D
}
async function swap(page: Page, key: string) {
  await page.getByRole('button', { name: 'Bytt oppsett' }).first().click()
  await page.getByRole('dialog', { name: 'Bytt oppsett' }).locator(`[data-layout="${key}"]`).first().click()
}
// «Person og tittel» (speaker) har et lys med denne rammen (engine/layouts.ts)
const GLOW = { x: 1000, y: 120, w: 1000, h: 1000 }
const isGlow = (l: L) => l.type === 'glow' && l.x === GLOW.x && l.y === GLOW.y && l.w === GLOW.w && l.h === GLOW.h

test('D5: innlimt lag med samme ramme som et oppsettlag overlever bytte, lagring, omlasting og gjenåpning', async ({ page }) => {
  test.slow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/thumbnail-studio')
  await page.evaluate((g) => {
    localStorage.setItem('thumbstudio.autosave', '1')
    const glow = { id: 'kopiertlys', type: 'glow', ...g, rot: 0, flipX: false, flipY: false, op: 0.4, hidden: false, lock: false, shadow: 0, role: null, name: '', color: '#5eead4', soft: 0.6 }
    localStorage.setItem('thumbstudio.clip', JSON.stringify({ v: 1, t: Date.now(), layers: [glow], stamp: 'e2e-d5' }))
  }, GLOW)
  await page.reload()
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="base:main"]').click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  // som når laget kopieres i appen: merket legges på utklippstavlen (ellers gjelder det en tidligere test la der)
  await page.evaluate(() => {
    document.addEventListener('copy', (e) => { e.clipboardData!.setData('application/x-medialab', 'e2e-d5'); e.preventDefault(); e.stopImmediatePropagation() }, { capture: true, once: true })
    document.execCommand('copy')
  })
  await page.keyboard.press('Control+v')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Lagre mal' }).click()
  const dlg = page.getByRole('dialog', { name: 'Lagre mal' })
  await dlg.getByRole('textbox').first().fill('E2E D5')
  await dlg.getByRole('button', { name: 'Lagre som ny mal' }).click()
  const d0 = await waitDoc(page, 'E2E D5', (d) => d.layers.some(isGlow))
  const pasted = d0.layers.find(isGlow)!
  expect(d0.layoutSigs?.[pasted.id], 'det innlimte laget hører ikke til oppsettet').toBeUndefined()

  // bytte til speaker (har et lys med samme ramme): det innlimte laget blir, og oppsettets eget kommer i tillegg
  await swap(page, 'speaker')
  const d1 = await waitDoc(page, 'E2E D5', (d) => d.layers.some((l) => l.role === 'name') && d.layers.filter(isGlow).length === 2)
  expect(d1.layers.some((l) => l.id === pasted.id)).toBe(true)

  // ny innlasting og gjenåpning: uendret i IndexedDB
  await page.reload()
  await page.getByRole('button', { name: /Søndagsmøte/ }).click()
  await page.getByRole('button', { name: /E2E D5/ }).first().click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  const d2 = await waitDoc(page, 'E2E D5', () => true)
  expect(JSON.stringify(d2.layers)).toBe(JSON.stringify(d1.layers))

  // videre til Bibelvers (uten slikt lys): bare det innlimte laget er igjen, oppsettets lys er byttet bort
  await swap(page, 'sundayverse')
  const d3 = await waitDoc(page, 'E2E D5', (d) => d.layers.filter(isGlow).length === 1)
  expect(d3.layers.find(isGlow)?.id).toBe(pasted.id)
  expect(errors).toEqual([])
})
