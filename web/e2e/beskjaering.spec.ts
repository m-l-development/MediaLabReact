import { expect, test, type Page } from '@playwright/test'
import { discardUnsaved } from './ask'
import { dock } from './dock'
import { png } from './png'

/**
 * F-27 / F-26: beskjæring og «Fjern tomme kanter» i én ikke-destruktiv modell.
 * Testbilde: «logo» 1000 × 217 med gjennomsiktig bakgrunn – gult merke (x 10–109) og blå «tekst» (x 250–989).
 */
const LW = 1000
const LH = 217
const logo = () => png(LW, LH, (x, y) => (x >= 10 && x < 110 && y >= 15 && y < 200 ? [255, 184, 0, 255] : x >= 250 && x < 990 && y >= 40 && y < 170 ? [0, 0, 255, 255] : [0, 0, 0, 0]))

interface TImg { id: string; type: string; src: string | null; cL: number; cT: number; cR: number; cB: number; w: number; h: number }
/** Thumbnail-malene slik de er lagret (IndexedDB, verktøy thumbnail-studio). */
async function storedThumb(page: Page): Promise<TImg[]> {
  await page.waitForTimeout(700)
  return page.evaluate(async () => {
    const out: TImg[] = []
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      if (!db.objectStoreNames.contains('projects')) continue
      const all = await new Promise<{ tool: string; doc: { doc: { layers: TImg[] } } }[]>((res) => {
        const r = db.transaction('projects').objectStore('projects').getAll()
        r.onsuccess = () => res(r.result as { tool: string; doc: { doc: { layers: TImg[] } } }[])
      })
      db.close()
      for (const e of all) if (e.tool === 'thumbnail-studio') for (const L of e.doc.doc.layers) if (L.type === 'image' && L.src) out.push(L)
    }
    return out
  })
}
const crop = (L: TImg) => [L.cL, L.cT, L.cR, L.cB].map((v) => +(v || 0).toFixed(4))

/** Andel gule (merket) og blå («tekst») piksler i en PNG-fil. */
async function colors(page: Page, buf: Buffer) {
  return page.evaluate(async (b64) => {
    const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob())
    const c = new OffscreenCanvas(bm.width, bm.height)
    const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D
    g.drawImage(bm, 0, 0)
    const d = g.getImageData(0, 0, bm.width, bm.height).data
    let y = 0
    let bl = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i]! > 200 && d[i + 1]! > 140 && d[i + 1]! < 220 && d[i + 2]! < 60) y++
      if (d[i]! < 50 && d[i + 1]! < 50 && d[i + 2]! > 200) bl++
    }
    return { yellow: y / (d.length / 4), blue: bl / (d.length / 4) }
  }, buf.toString('base64'))
}

async function exportPng(page: Page) {
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const exp = page.getByRole('dialog', { name: 'Eksporter' })
  await expect(exp.getByText(/Filstørrelse:/)).toBeVisible({ timeout: 60_000 })
  const dl = page.waitForEvent('download')
  await exp.getByRole('button', { name: /^Last ned/ }).click()
  const d = await dl
  const p = await d.path()
  await page.keyboard.press('Escape')
  const fs = await import('node:fs')
  return fs.readFileSync(p as string)
}

test('F-27 Thumbnail: beskjær → Bruk → Fjern tomme kanter beholder beskjæringen; angre/gjør om, lagring, gjenåpning, eksport', async ({ page }, info) => {
  discardUnsaved(page)
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Ungdomsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="blank"]').click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible()
  await dock(page, 'add')
  const ch = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).first().click()
  await (await ch).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logo() })
  await dock(page, 'edit')
  await expect(page.getByRole('button', { name: 'Beskjær bildet …' })).toBeVisible()

  // beskjær: høyre kant dras inn til ca. 20 % (bare merket), «Bruk»
  await page.getByRole('button', { name: 'Beskjær bildet …' }).click()
  const dlg = page.getByRole('dialog', { name: 'Beskjær bildet' })
  const area = (await dlg.locator('[class*="cropArea"]').boundingBox())!
  const r = (await dlg.locator('[data-h="r"]').boundingBox())!
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  await page.mouse.down()
  await page.mouse.move(area.x + area.width * 0.2, r.y + r.height / 2, { steps: 10 })
  await page.mouse.up()
  await dlg.getByRole('button', { name: 'Bruk' }).click()
  await expect(dlg).toHaveCount(0)
  await page.getByRole('button', { name: 'Lagre mal' }).click()
  await page.getByRole('dialog', { name: 'Lagre mal' }).getByRole('button', { name: 'Lagre som ny mal' }).click()
  await expect(page.getByText('Malen er lagret.')).toBeVisible()
  const s1 = (await storedThumb(page))[0]!
  console.info(`[F-27 e2e] etter beskjæring (lagret): ${crop(s1).join(' / ')}`)
  expect(crop(s1)[2]).toBeGreaterThan(0.7)

  // «Fjern tomme kanter» i panelet: innenfor beskjæringen – teksten kommer ikke tilbake
  await page.getByRole('button', { name: 'Fjern tomme kanter' }).click()
  await page.getByRole('button', { name: 'Lagre mal' }).click()
  await page.getByRole('dialog', { name: 'Lagre mal' }).getByRole('button', { name: 'Lagre endringer' }).click()
  await page.waitForTimeout(800)
  const s2 = (await storedThumb(page)).find((L) => L.id === s1.id) ?? (await storedThumb(page))[0]!
  console.info(`[F-27 e2e] etter «Fjern tomme kanter» (lagret): ${crop(s2).join(' / ')}`)
  expect(crop(s2)[2], 'høyre kant er ikke tilbake til teksten').toBeGreaterThanOrEqual(crop(s1)[2])
  expect(crop(s2)[0]).toBeGreaterThan(0.005) // venstre tomme kant (10 px av 1000) er fjernet
  expect(1 - crop(s2)[2]).toBeLessThan(0.115) // høyre kant ved merket (110 px)

  // eksport: merket er med, teksten (blå) er ikke
  const ex = await exportPng(page)
  const k = await colors(page, ex)
  console.info(`[F-27 e2e] eksport: gul ${(k.yellow * 100).toFixed(2)} %, blå ${(k.blue * 100).toFixed(3)} %`)
  expect(k.yellow).toBeGreaterThan(0.001)
  expect(k.blue).toBe(0)

  // angre / gjør om
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+Shift+z')

  // lukk og åpne: samme beskjæring i lagret dokument og etter gjenåpning
  await page.reload()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible({ timeout: 30_000 })
  const s3 = (await storedThumb(page)).find((L) => L.id === s1.id)!
  expect(crop(s3)).toEqual(crop(s2))
  const ex2 = await exportPng(page)
  const k2 = await colors(page, ex2)
  expect(k2.blue).toBe(0)
  expect(k2.yellow).toBeGreaterThan(0.001)
  expect(errors).toEqual([])
})

// ---------- Photo/Campaign (S-P-01 / F-27): «Fjern tomme kanter» etter beskjæring ----------

interface PImg { id: string; type: string; src: string | null; x: number; y: number; w: number; h: number; cz: number; cx: number; cy: number; mask?: string | null }
async function campaign(page: Page, name: string, code = ''): Promise<{ pages: { stored: { doc: { layers: PImg[] } } }[] }> {
  await page.waitForTimeout(900)
  return page.evaluate(async ({ nm, code: c }) => {
    for (const d of (await indexedDB.databases()).filter((x) => x.name?.startsWith('medialab@'))) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      if (!db.objectStoreNames.contains('projects')) continue
      const found = await new Promise<unknown>((res) => {
        const r = db.transaction('projects', c ? 'readwrite' : 'readonly').objectStore('projects').openCursor()
        r.onsuccess = () => {
          const cur = r.result
          if (!cur) return res(null)
          const v = cur.value as { tool: string; doc: { name: string } }
          if (v.tool === 'campaign-studio' && v.doc.name === nm) {
            if (c) {
              new Function('c', c)(v.doc)
              cur.update(v)
            }
            return res(v.doc)
          }
          cur.continue()
        }
      })
      db.close()
      if (found) return found as never
    }
    throw new Error('ikke funnet')
  }, { nm: name, code })
}
/** Kilderektangelet laget viser (cover i render.ts) for et bilde iw × ih. */
function shown(L: PImg, iw: number, ih: number) {
  const s = Math.max(L.w / iw, L.h / ih) * (L.cz || 1)
  const vw = L.w / s
  const vh = L.h / s
  const cl = (v: number) => Math.max(-1, Math.min(1, v || 0))
  const mx = (iw - vw) / 2
  const my = (ih - vh) / 2
  return { x: mx + cl(L.cx) * mx, y: my + cl(L.cy) * my, w: vw, h: vh, s }
}

test('S-P-01/F-27 Photo i Campaign: «Fjern tomme kanter» etter beskjæring beholder beskjæringen, er ikke-destruktiv, og overlever gjenåpning', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const NAME = 'Trim etter beskjæring'
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const nd = page.getByRole('dialog', { name: 'Ny kampanje' })
  await nd.locator('[data-cs-name]').fill(NAME)
  await nd.locator('[data-cs-gal-src="builtin"]').click()
  await nd.locator('[data-cs-gal="builtin:klassisk"]').click()
  await nd.locator('[data-cs-count="1"]').click()
  await nd.locator('[data-cs-plan-row="0"] [data-cs-row-opt="delt"]').click()
  await nd.locator('[data-cs-create-pages]').click()
  await expect(page.locator('[data-cs-page]')).toHaveCount(1)
  await page.locator('[data-cs-page]').nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'add')
  const ch = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Bilde', exact: true }).first().click()
  // revisorens testbilde: 800 × 400, innhold 400 × 200 i midten, gjennomsiktige kanter
  await (await ch).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png(800, 400, (x, y) => (x >= 200 && x < 600 && y >= 100 && y < 300 ? [x < 400 ? 255 : 0, 120, x < 400 ? 0 : 255, 255] : [0, 0, 0, 0])) })
  await dock(page, 'layers')
  await expect(page.locator('[data-layer]').filter({ hasText: 'logo' })).toBeVisible()
  await page.locator('[data-cs-pages]').click()
  // beskjæring som brukeren har gjort: kilden 0–500 × 0–250 (høyre og nedre del av innholdet er skåret bort)
  await campaign(page, NAME, `const L = c.pages[0].stored.doc.layers.find((q) => q.type === 'image' && q.src); Object.assign(L, { w: 675, h: 337.5, cz: 1.6, cx: -1, cy: -1 })`)
  await page.reload()
  await page.locator(`[data-cs-campaign="${NAME}"] button`).first().click()
  const L0 = (await campaign(page, NAME)).pages[0]!.stored.doc.layers.find((q) => q.type === 'image' && q.src)!
  const v0 = shown(L0, 800, 400)
  expect([v0.x, v0.y, v0.w, v0.h].map(Math.round)).toEqual([0, 0, 500, 250])

  await page.locator('[data-cs-page]').nth(0).locator('[data-cs-edit]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 30_000 })
  await dock(page, 'layers')
  await page.locator('[data-layer]').filter({ hasText: 'logo' }).first().click()
  await dock(page, 'edit')
  await page.getByRole('button', { name: 'Fjern tomme kanter' }).click()
  await expect(page.getByText('Tomme kanter er fjernet.')).toBeVisible()
  await page.waitForTimeout(800)
  await page.locator('[data-cs-pages]').click()
  const L1 = (await campaign(page, NAME)).pages[0]!.stored.doc.layers.find((q) => q.id === L0.id)!
  const v1 = shown(L1, 800, 400)
  console.info(`[S-P-01 e2e] før: ${[v0.x, v0.y, v0.w, v0.h].map(Math.round)}; etter trim: ${[v1.x, v1.y, v1.w, v1.h].map((n) => +n.toFixed(2))}; src uendret: ${L1.src === L0.src}`)
  // bare de tomme kantene innenfor beskjæringen er fjernet: innhold 200–500 × 100–250, samme skala, samme fil
  expect(L1.src).toBe(L0.src)
  expect(Math.abs(v1.x - 200)).toBeLessThanOrEqual(1)
  expect(Math.abs(v1.y - 100)).toBeLessThanOrEqual(1)
  expect(Math.abs(v1.x + v1.w - 500)).toBeLessThanOrEqual(1)
  expect(Math.abs(v1.y + v1.h - 250)).toBeLessThanOrEqual(1)
  expect(v1.s).toBeCloseTo(v0.s, 6)

  // lukk og åpne: samme tilstand
  await page.reload()
  await page.locator(`[data-cs-campaign="${NAME}"] button`).first().click()
  const L2 = (await campaign(page, NAME)).pages[0]!.stored.doc.layers.find((q) => q.id === L0.id)!
  expect([L2.src, L2.w, L2.h, L2.cz, L2.cx, L2.cy]).toEqual([L1.src, L1.w, L1.h, L1.cz, L1.cx, L1.cy])
  expect(errors).toEqual([])
})

test('fitUpload: SVG blir skarp PNG med gjennomsiktighet (keepAlpha); uten valget som før', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(180_000)
  await page.goto('/app/thumbnail-studio')
  const r = await page.evaluate(async () => {
    const U = await import('/app/src/shared/media/upload-fit.ts' as string)
    // liten naturlig størrelse (200 × 50) med skarp kant: tidligere rastret i 200 px og lagret som JPEG
    const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50" viewBox="0 0 200 50"><rect x="10" y="10" width="80" height="30" fill="#ffb800"/></svg>'], { type: 'image/svg+xml' })
    const info = async (f: File) => {
      const bm = await createImageBitmap(f)
      const c = new OffscreenCanvas(bm.width, bm.height)
      const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D
      g.drawImage(bm, 0, 0)
      const d = g.getImageData(0, 0, bm.width, bm.height).data
      let clear = 0
      let soft = 0
      for (let i = 3; i < d.length; i += 4) {
        if (d[i] === 0) clear++
        else if (d[i]! < 255) soft++
      }
      return { name: f.name, type: f.type, w: bm.width, h: bm.height, clear: clear / (d.length / 4), soft: soft / (d.length / 4) }
    }
    const keep = await info(await U.fitUpload(svg, 'logo.svg', { keepAlpha: true }))
    // uten valget: som før (createImageBitmap av SVG) – Chromium kan ikke dekode SVG slik, så kallet feilet også før
    const old = await U.fitUpload(svg, 'logo.svg').then(info, (e: Error) => ({ error: String(e?.name || e) }))
    // PNG med gjennomsiktighet under grensen: urørt (samme fil)
    const c = new OffscreenCanvas(300, 100)
    c.getContext('2d')!.fillRect(0, 0, 100, 100)
    const pngB = await c.convertToBlob({ type: 'image/png' })
    const same = await U.fitUpload(pngB, 'a.png', { keepAlpha: true })
    return { keep, old, samePng: same.size === pngB.size && same.type === 'image/png', size: U.svgSize('<svg viewBox="0 0 400 100">') }
  })
  console.info(`[fitUpload e2e] keepAlpha: ${JSON.stringify(r.keep)}; uten: ${JSON.stringify(r.old)}`)
  expect(r.keep.type).toBe('image/png')
  expect(r.keep.name).toBe('logo.png')
  expect([r.keep.w, r.keep.h]).toEqual([3200, 800])
  expect(r.keep.clear).toBeGreaterThan(0.5) // gjennomsiktig rundt rektangelet
  expect(r.keep.soft).toBeLessThan(0.002) // skarpe kanter (vektoren tegnet i målstørrelsen, ikke forstørret)
  expect(r.old).toEqual({ error: 'InvalidStateError' }) // uendret uten valget (Loop): samme feil som før
  expect(r.samePng).toBe(true)
  expect(r.size).toEqual({ w: 400, h: 100 })
})
