import fs from 'node:fs'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { dock } from './dock'
import { png } from './png'

/**
 * F-03 / N-02 / N-01 i appen (Campaign Studio + den innebygde Photo-editoren):
 * - et eldre dokument (lagret uten srcW/srcH/focus, som connecthub a66e711) med et brukerutsnitt
 *   (cz 1,25 / cx 0,3 / cy −0,9) beholder utsnittet gjennom delt → mosaikk → delt (størrelsen fra MediaCache);
 * - eksporten etter retur til «delt» er piksellik med eksporten før byttet;
 * - «Samme design i annet format» (16:9) beholder motivpunktet;
 * - «Bytt bilde» (annen bildeform) beholder zoom og motivpunkt, og Angre gir det gamle bildet med det gamle utsnittet;
 * - eksport fra editoren heter som siden (ulike sider gir ulike filnavn).
 */
const pages = (page: Page) => page.locator('[data-cs-page]')
const IW = 270
const IH = 480
const FY = 290.4 / 1920 // motivpunktet fra revisjonen (andel av kilden)

async function gal(scope: Locator | Page, key: string) {
  if (key.startsWith('builtin:')) await scope.locator('[data-cs-gal-src="builtin"]').click()
  await scope.locator(`[data-cs-gal="${key}"]`).click()
}

interface SImg { id: string; type: string; name: string; src: string | null; x: number; y: number; w: number; h: number; cz: number; cx: number; cy: number; srcW?: number; srcH?: number; focus?: { x: number | null; y: number | null } | null }
interface SPage { id: string; name: string; stored: { doc: { w: number; h: number; layers: SImg[] } }; layout?: { layoutId: string | null } }
interface SCampaign { pages: SPage[] }

/** Kampanjen slik den er lagret (IndexedDB); `patch` endrer den lagrede kampanjen (som et eldre lagret dokument). */
async function stored(page: Page, name: string, patch?: string): Promise<SCampaign> {
  await page.waitForTimeout(900)
  return page.evaluate(async ({ nm, patch: code }) => {
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      if (!db.objectStoreNames.contains('projects')) continue
      const found = await new Promise<unknown>((res) => {
        const tx = db.transaction('projects', code ? 'readwrite' : 'readonly')
        const r = tx.objectStore('projects').openCursor()
        r.onsuccess = () => {
          const cur = r.result
          if (!cur) return res(null)
          const v = cur.value as { tool: string; doc: { name: string } }
          if (v.tool === 'campaign-studio' && v.doc.name === nm) {
            if (code) {
              new Function('c', code)(v.doc)
              cur.update(v)
            }
            return res(v.doc)
          }
          cur.continue()
        }
      })
      db.close()
      if (found) return found as SCampaign
    }
    throw new Error('ikke funnet')
  }, { nm: name, patch: patch ?? '' })
}
const imgOf = (p: SPage) => p.stored.doc.layers.find((L) => L.type === 'image' && L.src) as SImg
/** Motivpunktet (andel av kilden), samme regning som cover() i render.ts. */
function motiv(L: SImg, iw = IW, ih = IH) {
  const s = Math.max(L.w / iw, L.h / ih) * (L.cz || 1)
  const cl = (v: number) => Math.max(-1, Math.min(1, v || 0))
  return { x: (iw / 2 + (cl(L.cx) * (iw - L.w / s)) / 2) / iw, y: (ih / 2 + (cl(L.cy) * (ih - L.h / s)) / 2) / ih }
}

async function save(page: Page, info: TestInfo, file: string) {
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const dl = page.waitForEvent('download', { timeout: 120_000 })
  await page.getByRole('button', { name: 'Last ned', exact: true }).click()
  const d = await dl
  const out = info.outputPath(file)
  await d.saveAs(out)
  await page.keyboard.press('Escape')
  return { out, name: d.suggestedFilename() }
}

/** Andel piksler som avviker (> 12 i en kanal) mellom to PNG-er i full oppløsning, og størst avvik. */
async function pixDiff(page: Page, a: string, b: string, rect: { x0: number; y0: number; x1: number; y1: number } | null = null) {
  return page.evaluate(async ({ x, y, r }) => {
    const load = async (s: string) => createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob())
    const [A, B] = [await load(x), await load(y)]
    if (A.width !== B.width || A.height !== B.height) return { size: false, share: 1, max: 255 }
    const px = (bm: ImageBitmap) => {
      const c = new OffscreenCanvas(bm.width, bm.height)
      const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D
      g.drawImage(bm, 0, 0)
      return g.getImageData(0, 0, bm.width, bm.height).data
    }
    const [p, q] = [px(A), px(B)]
    let n = 0
    let max = 0
    let tot = 0
    for (let i = 0; i < p.length; i += 4) {
      const px0 = (i / 4) % A.width
      const py0 = Math.floor(i / 4 / A.width)
      if (r && (px0 < r.x0 || px0 >= r.x1 || py0 < r.y0 || py0 >= r.y1)) continue
      tot++
      const m = Math.max(Math.abs(p[i]! - q[i]!), Math.abs(p[i + 1]! - q[i + 1]!), Math.abs(p[i + 2]! - q[i + 2]!))
      if (m > 12) n++
      if (m > max) max = m
    }
    return { size: true, share: n / Math.max(1, tot), max }
  }, { x: fs.readFileSync(a).toString('base64'), y: fs.readFileSync(b).toString('base64'), r: rect })
}

async function changeLayout(page: Page, i: number, id: string) {
  await pages(page).nth(i).locator('[data-cs-layout]').click()
  const dlg = page.getByRole('dialog', { name: 'Endre layout' })
  await dlg.locator(`[data-cs-opt="${id}"] [data-cs-opt-pick]`).click()
  await dlg.locator('[data-cs-pick-ok]').click()
  await expect(dlg).toBeHidden()
}

const slug = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'bilde'

test('F-03/N-02/N-01: utsnittet følger med ved layoutbytte, formatbytte og bildebytte; eksportnavn per side', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const NAME = 'Bildefokus'

  // kampanje med én side «Delt» (klassisk)
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-name]').fill(NAME)
  await gal(nd, 'builtin:klassisk')
  await nd.locator('[data-cs-count="1"]').click()
  await nd.locator('[data-cs-plan-row="0"] [data-cs-row-opt="delt"]').click()
  await nd.locator('[data-cs-create-pages]').click()
  await expect(pages(page)).toHaveCount(1)

  // stående bilde (270 × 480, samme form som 1080 × 1920) med fargeforløp, inn i bildeplassen
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'add')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).first().click()
  await (await chooser).setFiles({ name: 'motiv.png', mimeType: 'image/png', buffer: png(IW, IH, (x, y) => [Math.round((y / IH) * 255), Math.round((x / IW) * 255), 128, 255]) })
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'motiv' })).toBeVisible()
  await page.locator('[data-cs-pages]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  const c0 = await stored(page, NAME)
  expect(c0.pages[0]!.layout?.layoutId).toBe('delt')

  // som et dokument lagret av connecthub a66e711: brukerutsnitt, ingen srcW/srcH/focus
  await stored(page, NAME, `const L = c.pages[0].stored.doc.layers.find((q) => q.type === 'image' && q.src); Object.assign(L, { cz: 1.25, cx: 0.3, cy: -0.9 }); delete L.srcW; delete L.srcH; delete L.focus`)
  await page.reload()
  await page.locator(`[data-cs-campaign="${NAME}"] button`).first().click()
  await expect(pages(page)).toHaveCount(1)
  const old = imgOf((await stored(page, NAME)).pages[0]!)
  expect([old.cz, old.cx, old.cy, old.srcW, old.focus]).toEqual([1.25, 0.3, -0.9, undefined, undefined])
  expect(Math.abs(motiv(old).y * 1920 - 290.4)).toBeLessThan(1)

  // eksport før layoutbyttet
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  const before = await save(page, info, 'for.png')
  await page.locator('[data-cs-pages]').click()
  await page.waitForTimeout(1500) // sidebildene (MediaCache) er lastet

  // (1) delt → mosaikk: punktet nås ikke (klemt mot toppen), men motivpunktet lagres fra MediaCache
  await changeLayout(page, 0, 'mosaikk')
  const mos = imgOf((await stored(page, NAME)).pages[0]!)
  expect((await stored(page, NAME)).pages[0]!.layout?.layoutId).toBe('mosaikk')
  expect(mos.cz).toBe(1.25)
  expect(mos.srcW).toBe(IW)
  expect(mos.focus?.y).toBeCloseTo(FY, 4)
  if (Math.abs(mos.cy) < 1) expect(Math.abs(motiv(mos).y - FY) * IH).toBeLessThanOrEqual(1)
  else expect(mos.cy).toBe(-1)

  // mosaikk → delt: samme utsnitt som start
  await changeLayout(page, 0, 'delt')
  const back = imgOf((await stored(page, NAME)).pages[0]!)
  expect(back.cz).toBe(1.25)
  expect(back.cx).toBeCloseTo(0.3, 3)
  expect(back.cy).toBeCloseTo(-0.9, 3)
  expect(Math.abs(motiv(back).y - FY) * 1920).toBeLessThanOrEqual(1)

  // eksporten etter retur til «delt» er piksellik med eksporten før
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  const after = await save(page, info, 'etter.png')
  // bildefeltet (eksport 1× = dokumentpiksler, 2 px innenfor kanten); hele siden logges også (tekst/pynt bygges på nytt av layouten)
  const f = { x0: Math.ceil(back.x - back.w / 2) + 2, y0: Math.ceil(back.y - back.h / 2) + 2, x1: Math.floor(back.x + back.w / 2) - 2, y1: Math.floor(back.y + back.h / 2) - 2 }
  const d = await pixDiff(page, before.out, after.out, f)
  const all = await pixDiff(page, before.out, after.out)
  console.info(`[F-03 e2e] delt → mosaikk → delt: bildefeltet ${JSON.stringify(f)} avvik ${(d.share * 100).toFixed(3)} % (> 12), størst ${d.max}; hele siden ${(all.share * 100).toFixed(3)} %, størst ${all.max}`)
  expect(d.size).toBe(true)
  expect(d.share).toBeLessThanOrEqual(0.01)

  // (3) «Bytt bilde» med et bilde med annen form (3:4): samme zoom og motivpunkt; Angre (ett steg) gir det gamle tilbake
  const swap = async () => {
    await dock(page, 'layers')
    await page.locator('[data-layer]').filter({ hasText: 'motiv' }).first().click()
    await dock(page, 'edit')
    const ch = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Bytt bilde' }).click()
    await (await ch).setFiles({ name: 'nytt.png', mimeType: 'image/png', buffer: png(300, 400, (x, y) => [Math.round((y / 400) * 255), 40, Math.round((x / 300) * 255), 255]) })
    await page.waitForTimeout(800)
  }
  await swap()
  await page.getByRole('button', { name: 'Angre', exact: true }).click()
  await page.waitForTimeout(800)
  await page.locator('[data-cs-pages]').click()
  const un = imgOf((await stored(page, NAME)).pages[0]!)
  expect(un.src).toBe(back.src)
  expect([un.cz, un.cx, un.cy]).toEqual([back.cz, back.cx, back.cy])
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await swap()
  await page.locator('[data-cs-pages]').click()
  const sw = imgOf((await stored(page, NAME)).pages[0]!)
  expect(sw.src).not.toBe(back.src)
  expect([sw.cz, sw.srcW, sw.srcH]).toEqual([1.25, 300, 400])
  expect(sw.focus?.y).toBeCloseTo(FY, 4)
  expect(Math.abs(motiv(sw, 300, 400).y - FY) * 400).toBeLessThanOrEqual(1)

  // (2) «Samme design i annet format» (16:9): bildefeltet får en annen form, motivpunktet beholdes
  await pages(page).nth(0).locator('[data-cs-format]').click()
  await page.getByRole('dialog', { name: 'Nytt format' }).locator('[data-cs-to="wide"]').click()
  await expect(pages(page)).toHaveCount(2)
  const c2 = await stored(page, NAME)
  const wide = imgOf(c2.pages[1]!)
  expect(c2.pages[1]!.stored.doc.w).toBe(1920)
  expect(wide.w / wide.h).not.toBeCloseTo(back.w / back.h, 3)
  // siden har nå det byttede bildet (300 × 400) med samme motivpunkt
  expect([wide.srcW, wide.srcH]).toEqual([300, 400])
  expect(Math.abs(motiv(wide, 300, 400).y - FY) * 400).toBeLessThanOrEqual(1)
  expect(Math.abs(motiv(wide, 300, 400).x - motiv(sw, 300, 400).x) * 300).toBeLessThanOrEqual(1)

  // (5) N-01: eksport fra editoren heter som siden; to sider gir to ulike filnavn
  const names: string[] = []
  for (let i = 0; i < 2; i++) {
    await pages(page).nth(i).locator('[data-cs-edit]').click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
    names.push((await save(page, info, `side-${i}.png`)).name)
    await page.locator('[data-cs-pages]').click()
  }
  expect(names).toEqual(c2.pages.map((p) => `${slug(p.name)}.png`))
  expect(new Set(names).size).toBe(2)
  console.info(`[N-01 e2e] filnavn: ${names.join(', ')} (sider: ${c2.pages.map((p) => p.name).join(', ')})`)
  expect(errors).toEqual([])
})

/** Filnavnene i en ZIP (sentralkatalogen). */
function zipNames(file: string): string[] {
  const b = fs.readFileSync(file)
  const e = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const n = b.readUInt16LE(e + 10)
  let o = b.readUInt32LE(e + 16)
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const nl = b.readUInt16LE(o + 28)
    out.push(b.subarray(o + 46, o + 46 + nl).toString('utf8'))
    o += 46 + nl + b.readUInt16LE(o + 30) + b.readUInt16LE(o + 32)
  }
  return out
}

test('N-01 (QA Q-03/Q-04): sider med appens standardnavn får unike og like filnavn i editoren og i kampanje-ZIP-en', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const NAME = 'Like navn'
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-name]').fill(NAME)
  await gal(nd, 'builtin:klassisk')
  await nd.locator('[data-cs-count="3"]').click()
  for (let i = 0; i < 3; i++) await nd.locator(`[data-cs-plan-row="${i}"] [data-cs-row-opt="delt"]`).click()
  await nd.locator('[data-cs-create-pages]').click()
  await expect(pages(page)).toHaveCount(3)
  const c = await stored(page, NAME)
  const pageNames = c.pages.map((p) => p.name)
  console.info(`[Q-03 e2e] sidenavn: ${pageNames.join(' | ')}`)
  expect(new Set(pageNames).size).toBeLessThan(3) // appens egne navn er like (utgangspunktet for Q-03)

  // enkeltfil fra editoren, side for side
  const editor: string[] = []
  for (let i = 0; i < 3; i++) {
    await pages(page).nth(i).locator('[data-cs-edit]').click()
    await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
    editor.push((await save(page, info, `ed-${i}.png`)).name)
    await page.locator('[data-cs-pages]').click()
    await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  }
  // kampanjeeksporten (alle sider, PNG) i én ZIP
  await page.locator('[data-cs-export]').click()
  const dlg = page.getByRole('dialog', { name: 'Eksporter kampanjen' })
  await dlg.locator('[data-cs-exp="png"]').click()
  const dl = page.waitForEvent('download', { timeout: 180_000 })
  await dlg.locator('[data-cs-exp-run]').click()
  const z = info.outputPath('kampanje.zip')
  await (await dl).saveAs(z)
  const zip = zipNames(z)
  console.info(`[Q-03/Q-04 e2e] editor: ${editor.join(', ')}; ZIP: ${zip.join(', ')}`)
  expect(new Set(editor).size).toBe(3)
  expect(zip).toEqual(editor)
  expect(errors).toEqual([])
})

test('Q-01: bildet gjennom «Tekstside» kommer tilbake i bildeplassen med samme utsnitt', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const NAME = 'Q01 tekstside'
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-name]').fill(NAME)
  await gal(nd, 'builtin:klassisk')
  await nd.locator('[data-cs-count="1"]').click()
  await nd.locator('[data-cs-plan-row="0"] [data-cs-row-opt="delt"]').click()
  await nd.locator('[data-cs-create-pages]').click()
  await expect(pages(page)).toHaveCount(1)
  await pages(page).nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'add')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).first().click()
  await (await chooser).setFiles({ name: 'motiv.png', mimeType: 'image/png', buffer: png(IW, IH, (x, y) => [Math.round((y / IH) * 255), Math.round((x / IW) * 255), 128, 255]) })
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'motiv' })).toBeVisible()
  await page.locator('[data-cs-pages]').click()
  await stored(page, NAME, `const L = c.pages[0].stored.doc.layers.find((q) => q.type === 'image' && q.src); Object.assign(L, { cz: 1.25, cx: 0.3, cy: -0.9 })`)
  await page.reload()
  await page.locator(`[data-cs-campaign="${NAME}"] button`).first().click()
  await page.waitForTimeout(1500)
  const start = imgOf((await stored(page, NAME)).pages[0]!)

  await changeLayout(page, 0, 'tekstside')
  const mid = imgOf((await stored(page, NAME)).pages[0]!)
  expect(mid.id).toBe(start.id)
  expect(mid.w).toBeLessThan(start.w)
  await changeLayout(page, 0, 'delt')
  const c = await stored(page, NAME)
  const imgs = c.pages[0]!.stored.doc.layers.filter((L) => L.type === 'image')
  console.info(`[Q-01 e2e] start ${Math.round(start.w)}×${Math.round(start.h)} → tekstside ${Math.round(mid.w)}×${Math.round(mid.h)} → delt ${imgs.map((L) => `${Math.round(L.w)}×${Math.round(L.h)} src=${L.src ? 'ja' : 'nei'}`).join(', ')}`)
  expect(imgs).toHaveLength(1)
  const back = imgs[0]!
  expect(back.id).toBe(start.id)
  expect([Math.round(back.w), Math.round(back.h), Math.round(back.x), Math.round(back.y)]).toEqual([Math.round(start.w), Math.round(start.h), Math.round(start.x), Math.round(start.y)])
  expect(back.cz).toBe(1.25)
  expect(back.cx).toBeCloseTo(0.3, 3)
  expect(back.cy).toBeCloseTo(-0.9, 3)
  expect(errors).toEqual([])
})
