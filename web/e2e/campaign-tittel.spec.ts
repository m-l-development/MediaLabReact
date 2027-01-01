import { expect, test, type Page } from '@playwright/test'
import { oldTemplates } from './gamle-maler'

/**
 * F-06 med ekte fonter: arrangementsinformasjon som settes inn automatisk, holder seg innenfor lerretet.
 * (1) revisjonens tilfelle i appen: «Vårkonsert REV» + mal P1-09, 10 sider, eksport; (2) alle 165 Photo-malene og alle
 * layoutene med lange og korte titler, målt med appens textBox etter at fontene er lastet.
 */
const pages = (page: Page) => page.locator('[data-cs-page]')

/** Det testene leser fra appens moduler og lager (modulene hentes fra dev-serveren og er utypet her). */
interface TL { id: string; type: string; text: string; font: string; weight: number; size: number; arc?: number }
interface TDoc { w: number; h: number; layers: TL[] }
interface SEnv { tool: string; doc: { name: string; pages: { name: string; binds: Record<string, string>; stored: { doc: TDoc } }[] } }

/** Måler tekstlagene på de lagrede sidene med ekte fonter: lag utenfor lerretet. */
async function outside(page: Page, name: string) {
  return page.evaluate(async (nm) => {
    const LY = await import('/app/src/features/photo-design/engine/layout.ts' as string)
    const FL = await import('/app/src/shared/fonts/loader.ts' as string)
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      if (!db.objectStoreNames.contains('projects')) continue
      const all = await new Promise<SEnv[]>((res) => {
        const r = db.transaction('projects').objectStore('projects').getAll()
        r.onsuccess = () => res(r.result as SEnv[])
      })
      db.close()
      const c = all.find((e) => e.tool === 'campaign-studio' && e.doc.name === nm)?.doc
      if (!c) continue
      const bad: string[] = []
      let n = 0
      for (const p of c.pages) {
        const doc = p.stored.doc
        for (const L of doc.layers) {
          if (L.type !== 'text' || !p.binds[L.id]) continue
          await FL.loadFont(L.font, L.weight)
          n++
          const b = LY.bounds([L])
          if (b.x0 < -1 || b.x1 > doc.w + 1 || b.y0 < -1 || b.y1 > doc.h + 1) bad.push(`${p.name}: «${L.text}» ${L.size}px ${Math.round(b.x0)}…${Math.round(b.x1)}`)
        }
      }
      return { n, bad, sizes: c.pages.map((p) => p.stored.doc.layers.filter((L) => L.type === 'text' && p.binds[L.id]).map((L) => `${L.text}:${L.size}`).join(' | ')) }
    }
    throw new Error('ikke funnet')
  }, name)
}

test.beforeEach(({ page }) => oldTemplates(page))

test('F-06: «Vårkonsert REV» i mal P1-09 (10 sider) går ikke ut over lerretet, og eksporten virker', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const NAME = 'Tittel F-06'
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-name]').fill(NAME)
  await nd.locator('[data-cs-event-box] summary').click()
  await nd.locator('[data-cs-event] input').first().fill('Vårkonsert REV')
  await nd.locator('[data-cs-gal-src="library"]').click()
  await nd.locator('[data-cs-gal-search]').fill('P1-09')
  await nd.locator('[data-cs-gal="library:P1-09"]').click()
  await nd.locator('[data-cs-count="10"]').click()
  await nd.locator('[data-cs-create-pages]').click()
  await expect(pages(page)).toHaveCount(10)
  await page.waitForTimeout(1200)
  const r = await outside(page, NAME)
  console.info(`[F-06 e2e] ${r.n} innsatte tekstlag; utenfor: ${r.bad.length}\n  side 1: ${r.sizes[0]}`)
  expect(r.n).toBeGreaterThan(0)
  expect(r.sizes[0]).toContain('Vårkonsert REV')
  expect(r.bad).toEqual([])
  // eksport (ZIP med alle sider)
  await page.locator('[data-cs-export]').click()
  const dl = page.waitForEvent('download', { timeout: 240_000 })
  await page.getByRole('dialog', { name: 'Eksporter kampanjen' }).locator('[data-cs-exp-run]').click()
  const d = await dl
  await d.saveAs(info.outputPath('kampanje.zip'))
  expect(d.suggestedFilename()).toMatch(/\.zip$/)
  expect(errors).toEqual([])
})

test('F-06: alle Photo-malene og layoutene med lange og korte titler (ekte fonter)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(300_000)
  await page.goto('/app/campaign-studio')
  const res = await page.evaluate(async () => {
    const M = await import('/app/src/features/photo-design/engine/model.ts' as string)
    const LY = await import('/app/src/features/photo-design/engine/layout.ts' as string)
    const CM = await import('/app/src/features/campaign-studio/model.ts' as string)
    const CL = await import('/app/src/features/campaign-studio/layouts.ts' as string)
    const TH = await import('/app/src/features/campaign-studio/themes.ts' as string)
    const RM = await import('/app/src/features/campaign-studio/remap.ts' as string)
    const FL = await import('/app/src/shared/fonts/loader.ts' as string)
    const lib = (await import('/app/src/test/gamle-maler/photos.json' as string)).default as { id: string; doc: TDoc }[]
    const E = CM.EMPTY_EVENT
    const events = [
      { ...E, title: 'Vårkonsert REV', date: 'Søndag 25. april', time: '18:00', place: 'Nordre kirke' },
      { ...E, title: 'Stor sommerfest med konsert, grilling og leker for hele familien 2027', date: 'Lørdag 12. juni og søndag 13. juni', time: '11:00–16:00', place: 'Menighetshuset og parken bak kirken, Storgata 1' },
      { ...E, title: 'Fest', date: '1/5', time: '18', place: 'Kirka' },
    ]
    const docs: { k: string; doc: TDoc }[] = []
    const story = M.FORMATS.find((f: { k: string }) => f.k === 'story')!
    for (const t of lib) {
      docs.push({ k: t.id, doc: structuredClone(t.doc) })
      docs.push({ k: `${t.id}/story`, doc: RM.templateBuilt(structuredClone(t.doc), story, 'library:' + t.id).doc as TDoc })
    }
    for (const L of CL.LAYOUTS as { id: string }[]) for (const f of M.FORMATS.filter((x: { k: string }) => ['sq', 'story', 'wide'].includes(x.k))) docs.push({ k: `${L.id}/${f.k}`, doc: CL.buildPageFull(TH.THEMES[0], L, f).doc as TDoc })
    // fontene først, så målingen er med ekte fonter
    const fonts = new Map<string, { font: string; weight: number }>()
    for (const d of docs) for (const L of d.doc.layers) if (L.type === 'text') fonts.set(`${L.font}|${L.weight}`, { font: L.font, weight: L.weight })
    await FL.loadFonts([...fonts.values()])
    await document.fonts.ready
    const inside = (L: TL, d: { w: number; h: number }) => {
      const b = LY.bounds([L])
      return b.x0 >= -1 && b.y0 >= -1 && b.x1 <= d.w + 1 && b.y1 <= d.h + 1
    }
    let n = 0
    let shrunk = 0
    let same = 0
    const bad: string[] = []
    for (const d of docs) for (const e of events) {
      const p = CM.fillPage(CM.newPage(structuredClone(d.doc), 'Side'), e) as { binds: Record<string, string>; stored: { doc: TDoc } }
      for (const id of Object.keys(p.binds)) {
        const A = d.doc.layers.find((L) => L.id === id)
        const B = p.stored.doc.layers.find((L) => L.id === id)
        if (!B) continue
        if (!A || A.type !== 'text' || A.arc) continue
        n++
        if (B.size < A.size) shrunk++
        else same++
        if (B.size > A.size) bad.push(`${d.k}: større`)
        if (inside(A, d.doc) && !inside(B, d.doc)) bad.push(`${d.k}: «${B.text.slice(0, 30)}» ${B.size}px utenfor`)
      }
    }
    return { docs: docs.length, n, shrunk, same, bad: bad.slice(0, 20), nbad: bad.length }
  })
  console.info(`[F-06 e2e alle] ${res.docs} dokumenter × 3 titler: ${res.n} innsatte lag, ${res.shrunk} krympet, ${res.same} malens størrelse; utenfor: ${res.nbad}`)
  expect(res.n).toBeGreaterThan(500)
  expect(res.bad).toEqual([])
})
