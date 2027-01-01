import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

/**
 * Høyreklikk → «Kopier som bilde», «Last ned som PNG», «Last ned som WebP» for lag på lerretet (Photo Studio,
 * Campaign Studio og Thumbnail Studio). Del 1 kontrollerer selve lagbildet med de ekte motorene (src/test/layer-export/
 * harness.ts): ingen kutt (samme alfa-boks som laget tegnet på et stort lerret), stramt utsnitt, samme piksler som
 * dokumentet tegnet med bakgrunn, og et urørt dokument. Del 2 kjører menyene i editorene: treffsjekk ved overlapp,
 * nedlasting (PNG/WebP åpnes og måles), utklippstavlen (lest tilbake), tastatur (Shift+F10, piltaster, Escape),
 * tomt lerret og andre områder uendret, og at angrehistorikken er urørt.
 *
 * Skjermbilder og eksportfiler: miljøvariabelen HK_SHOTS (mappe); ellers testens egen utdatamappe.
 */
test.beforeEach(() => test.skip(test.info().project.name === 'mobil', 'PC (høyreklikk med mus og tastatur)'))

const shots = (name: string) => {
  const dir = process.env.HK_SHOTS || test.info().outputDir
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, name)
}

interface CaseResult {
  name: string; w: number; h: number; scale: number; box: { x: number; y: number; w: number; h: number }
  outside: boolean; tight: boolean; sameBox: boolean; refBox: unknown; refMax: number; refDiff: number; refBad: number
  docMax: number; docBad: number; docPx: number; unchanged: boolean; semi: number; clear: number; ids: number; hash: number; png?: string
}

async function runCases(page: Page, which: 'photoCases' | 'thumbCases'): Promise<CaseResult[]> {
  await page.goto('/app/')
  return page.evaluate(async (fn) => {
    const H = (await import('/app/src/test/layer-export/harness.ts' as string)) as Record<string, () => Promise<unknown>>
    return (await H[fn]!()) as never
  }, which)
}

function verify(rs: CaseResult[]) {
  for (const r of rs) {
    // lagbildet lagres for visuell kontroll, og fjernes fra JSON-utskriften
    if (r.png) fs.writeFileSync(shots(`lag-${r.name}.png`), Buffer.from(r.png.split(',')[1]!, 'base64'))
    delete r.png
    const tag = `${r.name}: ${JSON.stringify(r)}`
    expect(r.sameBox, `${tag} – alfa-boksen skal være lik referansen (ingen kutt)`).toBe(true)
    // samme piksler som laget tegnet direkte: bare kantutjevning ved bildekanter/klipp kan avvike litt (flyttallspresisjon
    // når samme lag tegnes 1500 px lenger inn på referanselerretet), høyst 0,1 % av pikslene over 8 nivåer
    expect(r.refBad / (r.w * r.h), `${tag} – samme piksler som referansen`).toBeLessThan(0.001)
    expect(r.tight, `${tag} – stramt utsnitt (alfa i alle kanter)`).toBe(true)
    expect(r.unchanged, `${tag} – dokumentet er urørt`).toBe(true)
    expect(r.scale, `${tag} – minst dokumentets oppløsning`).toBeGreaterThanOrEqual(1)
    // mot dokumentet med bakgrunn (vanlig eksport): bakgrunnen + lagbildet = dokumentet. Avrunding ved sammensetting av
    // halvgjennomsiktige piksler gir noen få nivåer. Unntak: lys/glød tegnes med blandemodus «screen» mot bakgrunnen;
    // et frittstående bilde kan ikke ha blandemodus, så der er lagbildet lagets egne piksler (se rapporten).
    if (r.docPx && !/glod/.test(r.name)) {
      expect(r.docBad / r.docPx, `${tag} – som lerretsgjengivelsen`).toBeLessThan(0.001)
      expect(r.docMax, `${tag} – som lerretsgjengivelsen`).toBeLessThanOrEqual(32)
    }
  }
}

test('lagbildet (Photo-motoren): fonter, skygger, gradient, beskjæring, masker, former, gruppe, skygge utenfor rammen', async ({ page }) => {
  test.setTimeout(180_000)
  const rs = await runCases(page, 'photoCases')
  verify(rs)
  fs.writeFileSync(shots('photo-cases.json'), JSON.stringify(rs, null, 1))
  const by = Object.fromEntries(rs.map((r) => [r.name, r]))
  // ulike fonter/vekter gir ulike bilder (fontene er lastet, ikke reservefonten)
  expect(new Set([by['photo-tekst-archivo-400']!.hash, by['photo-tekst-archivo-900']!.hash, by['photo-tekst-anton']!.hash]).size).toBe(3)
  // gruppe: begge lagene i gruppen, ikke laget utenfor
  expect(by['photo-gruppe']!.ids).toBe(2)
  // skygge utenfor rammen: bildet går utenfor dokumentet, og ingenting er kuttet (sameBox)
  expect(by['photo-skygge-utenfor-rammen']!.outside).toBe(true)
  // gjennomsiktig rundt formen/teksten; halvgjennomsiktig der laget har opasitet 0,5
  expect(by['photo-form-avrundet-gjennomsiktig']!.semi).toBeGreaterThan(0.5)
  expect(by['photo-bilde-beskjaering-maske']!.clear).toBeGreaterThan(0.2)
  // proporsjoner: smal og høy, bred og lav (rett form uten effekter: nøyaktig 2× dokumentpiksler)
  expect([by['photo-bred-lav']!.w, by['photo-bred-lav']!.h]).toEqual([2120, 80])
})

test('lagbildet (Thumbnail-motoren): fonter, skygger, gradient, beskjæring, former, markering, koblede lag, skygge utenfor rammen', async ({ page }) => {
  test.setTimeout(180_000)
  const rs = await runCases(page, 'thumbCases')
  verify(rs)
  fs.writeFileSync(shots('thumb-cases.json'), JSON.stringify(rs, null, 1))
  const by = Object.fromEntries(rs.map((r) => [r.name, r]))
  expect(by['thumb-tekst-montserrat-400']!.hash).not.toBe(by['thumb-tekst-montserrat-900']!.hash)
  expect(by['thumb-markering-gruppe']!.ids).toBe(2)
  expect(by['thumb-koblet-lag']!.ids).toBe(2)
  expect(by['thumb-skygge-utenfor-rammen']!.outside).toBe(true)
  expect(by['thumb-form-avrundet-gjennomsiktig']!.semi).toBeGreaterThan(0.5)
})

// ---------- menyene i editorene ----------

/** Åpner et nedlastet/kopiert bilde i nettleseren: størrelse, type og alfa. */
async function decode(page: Page, b64: string, mime: string) {
  return page.evaluate(async ({ b64, mime }) => {
    const bmp = await createImageBitmap(await (await fetch(`data:${mime};base64,${b64}`)).blob())
    const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height })
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(bmp, 0, 0)
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data
    let clear = 0, opaque = 0, edge = 0
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] === 0) clear++
      else if (d[i] === 255) opaque++
    }
    for (let x = 0; x < bmp.width; x++) if (d[x * 4 + 3] || d[((bmp.height - 1) * bmp.width + x) * 4 + 3]) edge |= 1
    for (let y = 0; y < bmp.height; y++) if (d[y * bmp.width * 4 + 3] || d[(y * bmp.width + bmp.width - 1) * 4 + 3]) edge |= 2
    return { w: bmp.width, h: bmp.height, clear: clear / (d.length / 4), opaque: opaque / (d.length / 4), edges: edge === 3, center: [...d.slice(((bmp.height >> 1) * bmp.width + (bmp.width >> 1)) * 4, ((bmp.height >> 1) * bmp.width + (bmp.width >> 1)) * 4 + 4)] }
  }, { b64, mime })
}

const menu = (page: Page) => page.locator('[data-ctx-menu]')
const item = (page: Page, label: string) => menu(page).locator(`[data-ctx-item="${label}"]`)

async function download(page: Page, label: string, file: string) {
  const dl = page.waitForEvent('download')
  await item(page, label).click()
  const d = await dl
  const out = shots(file)
  await d.saveAs(out)
  return { name: d.suggestedFilename(), b64: fs.readFileSync(out).toString('base64'), bytes: fs.readFileSync(out) }
}

/** Høyreklikk på et punkt på skjermen, og om nettleserens standardmeny ble stoppet. */
async function rightClick(page: Page, x: number, y: number): Promise<boolean> {
  await page.evaluate(() => {
    const w = window as unknown as { __hkPrevented?: boolean | null }
    w.__hkPrevented = null
    window.addEventListener('contextmenu', (e) => { w.__hkPrevented = e.defaultPrevented }, { once: true })
  })
  await page.mouse.click(x, y, { button: 'right' })
  return page.evaluate(() => (window as unknown as { __hkPrevented?: boolean | null }).__hkPrevented ?? false)
}

const center = (b: { x: number; y: number; width: number; height: number }) => [b.x + b.width / 2, b.y + b.height / 2] as const

/** Lerretets fingeravtrykk (Photo). */
const pdPrint = (page: Page) => page.locator('[data-pd-wrap] canvas').first().evaluate((c: HTMLCanvasElement) => {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
  let h = 0
  for (let i = 0; i < d.length; i += 4 * 97) h = (h * 31 + d[i]! * 3 + d[i + 1]! * 5 + d[i + 2]! * 7 + d[i + 3]!) | 0
  return h
})

async function photoSetup(page: Page) {
  // form under og tekst over, midt på (overlapp)
  await page.locator('[data-shape="rect"]').first().click()
  const selbox = page.locator('[data-pd-selbox]')
  await expect(selbox).toBeVisible()
  const shape = (await selbox.boundingBox())!
  await page.getByRole('button', { name: 'Tekst', exact: true }).first().click()
  await expect(selbox).toBeVisible()
  await page.waitForTimeout(400)
  const text = (await selbox.boundingBox())!
  return { shape, text }
}

async function photoMenuChecks(page: Page, wrap: Locator, docW: number, prefix: string) {
  const { shape, text } = await photoSetup(page)
  const wb = (await wrap.boundingBox())!
  const sc = wb.width / docW

  // 1) overlapp: midt på teksten (som ligger over formen) → tekstlaget
  const [tx, ty] = center(text)
  expect(await rightClick(page, tx, ty), 'standardmenyen stoppes på et lag').toBe(true)
  await expect(menu(page)).toBeVisible()
  await expect(item(page, 'Kopier som bilde')).toBeVisible()
  await expect(item(page, 'Last ned som PNG')).toBeVisible()
  await expect(item(page, 'Last ned som WebP')).toBeVisible()
  await page.screenshot({ path: shots(`${prefix}-meny-tekst.png`) })
  const tp = await download(page, 'Last ned som PNG', `${prefix}-tekst.png`)
  expect(tp.name).toMatch(/\.png$/)
  const ti = await decode(page, tp.b64, 'image/png')
  // tekstbildet: omtrent tekstboksens størrelse i 2× (glyfene kan gå litt utenfor/innenfor boksen), ikke formens
  expect(ti.w).toBeLessThan((shape.width / sc) * 2)
  expect(Math.abs(ti.w - (text.width / sc) * 2)).toBeLessThan((text.width / sc) * 2 * 0.25)
  expect(ti.clear).toBeGreaterThan(0.2)
  expect(ti.edges).toBe(true)
  await expect(page.locator('[role="status"]').filter({ hasText: /Lastet ned/ })).toBeVisible()

  // 2) formen der teksten ikke ligger (venstre kant): formen, nøyaktig 2× størrelsen (ingen effekter)
  // nederste venstre hjørne av formen (teksten ligger midt på)
  const sx = shape.x + 10
  const sy = shape.y + shape.height - 10
  expect(await rightClick(page, sx, sy)).toBe(true)
  await expect(menu(page)).toBeVisible()
  const sp = await download(page, 'Last ned som PNG', `${prefix}-form.png`)
  const si = await decode(page, sp.b64, 'image/png')
  expect(Math.abs(si.w - (shape.width / sc) * 2)).toBeLessThanOrEqual(2)
  expect(Math.abs(si.h - (shape.height / sc) * 2)).toBeLessThanOrEqual(2)
  expect(si.opaque).toBeGreaterThan(0.98) // ensfarget, ugjennomsiktig rektangel: ingen tom kant
  // WebP: samme størrelse, gjennomsiktighet beholdt for teksten
  expect(await rightClick(page, tx, ty)).toBe(true)
  const tw = await download(page, 'Last ned som WebP', `${prefix}-tekst.webp`)
  expect(tw.name).toMatch(/\.webp$/)
  expect(tw.bytes.subarray(8, 12).toString('ascii')).toBe('WEBP')
  const twi = await decode(page, tw.b64, 'image/webp')
  expect([twi.w, twi.h]).toEqual([ti.w, ti.h])
  expect(twi.clear).toBeGreaterThan(0.2)

  // 3) utklippstavlen: PNG lest tilbake
  expect(await rightClick(page, tx, ty)).toBe(true)
  await item(page, 'Kopier som bilde').click()
  await expect(page.locator('[role="status"]').filter({ hasText: /kopiert som bilde/ })).toBeVisible()
  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read()
    const it = items[0]!
    const b = await it.getType('image/png')
    const u8 = new Uint8Array(await b.arrayBuffer())
    let s = ''
    for (const x of u8) s += String.fromCharCode(x)
    return { types: it.types, b64: btoa(s) }
  })
  expect(clip.types).toContain('image/png')
  const ci = await decode(page, clip.b64, 'image/png')
  expect([ci.w, ci.h]).toEqual([ti.w, ti.h])
  expect(ci.clear).toBeGreaterThan(0.2)

  // 4) tomt lerret: menyen som før (ingen eksportvalg)
  const ex = wb.x + 6
  const ey = wb.y + 6
  expect(await rightClick(page, ex, ey)).toBe(true)
  await expect(menu(page)).toBeVisible()
  await expect(item(page, 'Lim inn')).toBeVisible()
  await expect(item(page, 'Kopier som bilde')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)

  // 5) andre områder (et tekstfelt i panelet): nettleserens egen meny, ingen lagmeny
  const field = page.locator('input[type="text"], textarea').first()
  if (await field.count()) {
    const fb = (await field.boundingBox())!
    expect(await rightClick(page, fb.x + 5, fb.y + fb.height / 2), 'tekstfelt: standardmenyen er ikke stoppet').toBe(false)
    await expect(menu(page)).toHaveCount(0)
  }

  // 6) tastatur: velg formen, Shift+F10 → menyen for det valgte laget; piltaster og Enter; Escape lukker
  await page.mouse.click(sx, sy)
  await page.locator('section[aria-label="Arbeidsflate"]').focus()
  await page.keyboard.press('Shift+F10')
  await expect(menu(page)).toBeVisible()
  await expect(item(page, 'Kopier som bilde')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await page.locator('section[aria-label="Arbeidsflate"]').focus()
  await page.keyboard.press('Shift+F10')
  await expect(menu(page)).toBeVisible()
  // til «Last ned som PNG» med piltastene
  for (let i = 0; i < 12; i++) {
    const f = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.ctxItem ?? '')
    if (f === 'Last ned som PNG') break
    await page.keyboard.press('ArrowDown')
  }
  const dl = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  const kf = shots(`${prefix}-tastatur.png`)
  await (await dl).saveAs(kf)
  const ki = await decode(page, fs.readFileSync(kf).toString('base64'), 'image/png')
  expect([ki.w, ki.h]).toEqual([si.w, si.h])
  await expect(menu(page)).toHaveCount(0)

  // 7) menyen holdes innenfor vinduet (høyreklikk helt nede til høyre på et lag)
  const vp = page.viewportSize()!
  await page.evaluate(({ x, y }) => {
    const el = document.querySelector('[data-pd-wrap]')!
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }))
  }, { x: vp.width - 3, y: vp.height - 3 })
  await expect(menu(page)).toBeVisible()
  const mb = (await menu(page).boundingBox())!
  expect(mb.x + mb.width).toBeLessThanOrEqual(vp.width)
  expect(mb.y + mb.height).toBeLessThanOrEqual(vp.height)
  await page.keyboard.press('Escape')
}

test('Photo Studio: høyreklikk på lag → kopier/last ned (PNG, WebP), treffsjekk, tastatur, tomt lerret, historikk', async ({ page, context }) => {
  test.setTimeout(180_000)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/photo-design')
  await page.locator('[data-tpl="blank"]').click()
  const wrap = page.locator('[data-pd-wrap]')
  await expect(wrap).toBeVisible()
  const wb = (await wrap.boundingBox())!
  expect(Math.abs(wb.width - wb.height)).toBeLessThan(2) // blank = 1080 × 1080
  await photoMenuChecks(page, wrap, 1080, 'photo')

  // angrehistorikken er urørt: siste angring går tilbake til før siste redigering, ikke til en «eksport»
  const p1 = await pdPrint(page)
  await page.locator('section[aria-label="Arbeidsflate"]').focus()
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  const p0 = await pdPrint(page)
  expect(p0).not.toBe(p1)
  await page.keyboard.press('Control+Shift+z')
  await page.waitForTimeout(300)
  expect(await pdPrint(page)).toBe(p1)
  // en eksport til (nedlasting), så angre: samme tilstand som før eksporten minus siste redigering
  const [tx, ty] = center((await page.locator('[data-pd-selbox]').boundingBox()) ?? wb)
  expect(await rightClick(page, tx, ty)).toBe(true)
  await download(page, 'Last ned som PNG', 'photo-historikk.png')
  await page.waitForTimeout(300)
  expect(await pdPrint(page)).toBe(p1)
  await page.locator('section[aria-label="Arbeidsflate"]').focus()
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await pdPrint(page)).toBe(p0)
  expect(errors).toEqual([])
})

test('Campaign Studio: samme meny i den innebygde Photo-editoren', async ({ page, context }) => {
  test.setTimeout(180_000)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill('Testkampanje')
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible()
  await page.locator('[data-cs-page]').nth(0).locator('[data-cs-edit]').click()
  const wrap = page.locator('[data-pd-wrap]')
  await expect(wrap).toBeVisible()
  const { text } = await photoSetup(page)
  const [tx, ty] = center(text)
  expect(await rightClick(page, tx, ty)).toBe(true)
  await expect(item(page, 'Kopier som bilde')).toBeVisible()
  await page.screenshot({ path: shots('campaign-meny.png') })
  const p = await download(page, 'Last ned som PNG', 'campaign-tekst.png')
  const pi = await decode(page, p.b64, 'image/png')
  expect(pi.w).toBeGreaterThan(50)
  expect(pi.clear).toBeGreaterThan(0.2)
  expect(pi.edges).toBe(true)
  expect(await rightClick(page, tx, ty)).toBe(true)
  await item(page, 'Kopier som bilde').click()
  await expect(page.locator('[role="status"]').filter({ hasText: /kopiert som bilde/ })).toBeVisible()
  const types = await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types)
  expect(types).toContain('image/png')
  expect(errors).toEqual([])
})

test('Thumbnail Studio: høyreklikk på lag → kopier/last ned, treffsjekk ved overlapp, tastatur, tomt lerret', async ({ page, context }) => {
  test.setTimeout(180_000)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name: /Ungdomsmøte/ }).click()
  await page.getByRole('button', { name: /Ny mal/ }).click()
  await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="blank"]').click()
  const sel = page.locator('[data-ts-sel]')
  const ov = page.locator('[data-ts-overlay]')
  // form (firkant) og tekst over den
  await page.getByRole('button', { name: 'Form', exact: true }).click()
  await page.getByRole('button', { name: 'Firkant' }).click()
  await expect(sel).toBeVisible()
  const shape = (await sel.boundingBox())!
  await page.getByRole('button', { name: 'Tekst', exact: true }).click()
  await page.locator('[data-inline-text]').press('Escape') // ferdig å skrive
  await expect(sel).toBeVisible()
  await page.waitForTimeout(400)
  const text = (await sel.boundingBox())!
  const ob = (await ov.boundingBox())!
  const sc = ob.width / 1920

  // tekstlaget der det ligger over formen
  const [tx, ty] = center(text)
  const insideShape = tx > shape.x && tx < shape.x + shape.width && ty > shape.y && ty < shape.y + shape.height
  expect(await rightClick(page, tx, ty)).toBe(true)
  await expect(item(page, 'Kopier som bilde')).toBeVisible()
  await page.screenshot({ path: shots('thumb-meny.png') })
  const tp = await download(page, 'Last ned som PNG', 'thumb-tekst.png')
  const ti = await decode(page, tp.b64, 'image/png')
  expect(ti.clear).toBeGreaterThan(0.2)
  expect(ti.edges).toBe(true)
  expect(ti.w).toBeLessThanOrEqual(Math.ceil((text.width / sc) * 2) + 40)

  // formen et sted uten tekst: nøyaktig 2× formens størrelse, ugjennomsiktig
  const sx = shape.x + 8
  const sy = shape.y + shape.height - 8
  expect(await rightClick(page, sx, sy)).toBe(true)
  const sp = await download(page, 'Last ned som PNG', 'thumb-form.png')
  const si = await decode(page, sp.b64, 'image/png')
  expect(Math.abs(si.w - (shape.width / sc) * 2)).toBeLessThanOrEqual(2)
  expect(Math.abs(si.h - (shape.height / sc) * 2)).toBeLessThanOrEqual(2)

  // WebP
  expect(await rightClick(page, tx, ty)).toBe(true)
  const tw = await download(page, 'Last ned som WebP', 'thumb-tekst.webp')
  expect(tw.bytes.subarray(8, 12).toString('ascii')).toBe('WEBP')
  const twi = await decode(page, tw.b64, 'image/webp')
  expect([twi.w, twi.h]).toEqual([ti.w, ti.h])
  expect(twi.clear).toBeGreaterThan(0.2)

  // utklippstavlen
  expect(await rightClick(page, tx, ty)).toBe(true)
  await item(page, 'Kopier som bilde').click()
  await expect(page.locator('[role="status"]').filter({ hasText: /kopiert som bilde/ })).toBeVisible()
  const clip = await page.evaluate(async () => {
    const it = (await navigator.clipboard.read())[0]!
    const u8 = new Uint8Array(await (await it.getType('image/png')).arrayBuffer())
    let s = ''
    for (const x of u8) s += String.fromCharCode(x)
    return btoa(s)
  })
  const ci = await decode(page, clip, 'image/png')
  expect([ci.w, ci.h]).toEqual([ti.w, ti.h])

  // tomt lerret (hjørnet): menyen som før, uten eksportvalg
  await page.mouse.click(ob.x + 4, ob.y + 4)
  expect(await rightClick(page, ob.x + 4, ob.y + 4)).toBe(true)
  await expect(menu(page)).toBeVisible()
  await expect(item(page, 'Lim inn')).toBeVisible()
  await expect(item(page, 'Kopier som bilde')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)

  // tastatur: velg formen i lagpanelet (teksten ligger over midten av formen), Shift+F10 → menyen gjelder formen
  await page.locator('[data-layer]').filter({ hasText: 'Form' }).first().click()
  await expect(sel).toBeVisible()
  await page.locator('[aria-label="Arbeidsflate"][tabindex="0"]').focus()
  await page.keyboard.press('Shift+F10')
  await expect(menu(page)).toBeVisible()
  if (insideShape) {
    // midtpunktet til formen er dekket av teksten: menyen skal likevel gjelde formen (det valgte laget)
    const kp = await download(page, 'Last ned som PNG', 'thumb-tastatur.png')
    const ki = await decode(page, kp.b64, 'image/png')
    expect([ki.w, ki.h]).toEqual([si.w, si.h])
  } else await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Kopier som bilde: forståelig melding når nettleseren ikke støtter eller ikke tillater utklippstavlen', async ({ page }) => {
  test.setTimeout(120_000)
  // «Firefox før 127 / side uten https»: ingen ClipboardItem. «Ikke tillatt»: skrivingen avvises (NotAllowedError).
  await page.addInitScript(() => {
    const w = window as unknown as { __hkMode?: string }
    const orig = window.ClipboardItem
    Object.defineProperty(window, 'ClipboardItem', { configurable: true, get: () => (w.__hkMode === 'none' ? undefined : orig) })
    if (navigator.clipboard) navigator.clipboard.write = () => Promise.reject(new DOMException('nei', 'NotAllowedError'))
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/app/photo-design')
  await page.locator('[data-tpl="blank"]').click()
  const { text } = await photoSetup(page)
  const [tx, ty] = center(text)
  const status = page.locator('[role="status"]')
  expect(await rightClick(page, tx, ty)).toBe(true)
  await item(page, 'Kopier som bilde').click()
  await expect(status.filter({ hasText: 'tillot ikke kopiering til utklippstavlen' })).toBeVisible()
  await page.screenshot({ path: shots('photo-melding-ikke-tillatt.png') })
  await page.evaluate(() => { (window as unknown as { __hkMode?: string }).__hkMode = 'none' })
  expect(await rightClick(page, tx, ty)).toBe(true)
  await item(page, 'Kopier som bilde').click()
  await expect(status.filter({ hasText: 'kan ikke kopiere bilder til utklippstavlen' })).toBeVisible()
  await page.screenshot({ path: shots('photo-melding-ikke-stottet.png') })
})
