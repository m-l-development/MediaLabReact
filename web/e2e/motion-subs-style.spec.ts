import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/** Motion Design → undertekster: stiler, plassering, ord og linjer på skjermen, merking av ordet som sies, og eksport. */

const SRT = '1\n00:00:00,000 --> 00:00:04,000\nen to tre fire fem seks\n'

async function setup(page: Page) {
  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').click()
  await expect(page.locator('[data-md-canvas]')).toBeVisible()
  await page.locator('[data-md-tab="media"]').click()
  await page.getByRole('button', { name: '+ Fargeflate' }).click()
  await page.locator('[data-md-tab="subs"]').click()
  const ch = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Importer .srt' }).click()
  await (await ch).setFiles({ name: 't.srt', mimeType: 'text/plain', buffer: Buffer.from(SRT) })
  await expect(page.locator('[data-block="sub"]')).toHaveCount(1)
  await page.locator('[data-md-subview="style"]').click()
}

/** Området (andel av bildet) der det er lyse piksler, og hvor mange som er gule. */
const ink = (page: Page) => page.locator('[data-md-canvas]').evaluate((c: HTMLCanvasElement) => {
  const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height).data
  const o = { x0: 1, x1: 0, y0: 1, y1: 0, n: 0, yellow: 0, red: 0 }
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const i = (y * c.width + x) * 4
    const r = d[i] ?? 0, g = d[i + 1] ?? 0, b = d[i + 2] ?? 0
    if (r > 180 && g < 70 && b < 90) o.red++
    if (r < 200 || g < 170) continue
    if (b < 120) o.yellow++
    o.n++
    o.x0 = Math.min(o.x0, x / c.width); o.x1 = Math.max(o.x1, x / c.width)
    o.y0 = Math.min(o.y0, y / c.height); o.y1 = Math.max(o.y1, y / c.height)
  }
  return o
})
const look = (page: Page, k: string) => page.locator(`[data-md-sublook="${k}"]`).click()
const style = (page: Page) => page.locator('[data-md-substyle]')

test('undertekster: stil, plassering, ord på skjermen og merking – og de huskes', async ({ page }) => {
  test.slow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await setup(page)

  // standard er uendret: vanlig undertekst nederst
  await expect(page.locator('[data-md-sublook="vanlig"]')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => { const s = await ink(page); return s.n > 20 && s.y0 > 0.8 }, { message: 'vanlig: nederst' }).toBe(true)
  const plain = await ink(page)

  // store ord midt på skjermen, med ordet som sies i gult
  await look(page, 'store')
  await expect.poll(async () => { const s = await ink(page); return s.y0 > 0.25 && s.y1 < 0.75 && s.yellow > 50 && s.n > plain.n * 2 }, { message: 'store ord midt på' }).toBe(true)

  // plasseringen: oppe til venstre
  await page.locator('[data-md-subplace="tl"]').click()
  await expect(page.locator('[data-md-subplace="tl"]')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => { const s = await ink(page); return s.x0 < 0.12 && s.y1 < 0.5 }, { message: 'oppe til venstre' }).toBe(true)

  // ett ord: smalere enn alle ordene på én linje
  const words = style(page).getByRole('group', { name: 'Ord på skjermen samtidig' })
  const lines = style(page).getByRole('group', { name: 'Linjer' })
  await lines.getByRole('button', { name: '1', exact: true }).click()
  await words.getByRole('button', { name: '3', exact: true }).click()
  await expect.poll(async () => { const s = await ink(page); return s.y1 - s.y0 }, { message: 'én linje' }).toBeLessThan(0.16)
  const three = await ink(page)
  await words.getByRole('button', { name: '1', exact: true }).click()
  await expect.poll(async () => { const s = await ink(page); return s.n > 20 && s.x1 - s.x0 < (three.x1 - three.x0) * 0.6 }, { message: 'ett ord' }).toBe(true)

  // fargen på ordet som sies: ett trykk på et forslag, eller en fri farge
  await style(page).getByRole('group', { name: 'Farge på ordet som sies' }).getByRole('button', { name: 'Rød' }).click()
  await expect.poll(async () => { const s = await ink(page); return s.red > 50 && s.yellow < 10 }, { message: 'rødt ord' }).toBe(true)
  await style(page).locator('label').filter({ hasText: 'Farge på ordet som sies' }).locator('input').fill('#ffd23f')
  await expect.poll(async () => (await ink(page)).yellow, { message: 'gult ord' }).toBeGreaterThan(50)

  // merkingen kan slås av
  await style(page).getByLabel('Merk ordet som sies').selectOption('none')
  await expect.poll(async () => (await ink(page)).yellow, { message: 'ingen merking' }).toBeLessThan(10)
  await style(page).getByLabel('Merk ordet som sies').selectOption('box')
  await style(page).locator('label').filter({ hasText: 'Farge på boksen' }).locator('input').fill('#ff0000')
  await expect.poll(async () => (await ink(page)).red, { message: 'boks bak ordet' }).toBeGreaterThan(50)

  // lagret: samme valg etter omlasting
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
  await page.reload()
  await expect(page.locator('[data-md-canvas]')).toBeVisible()
  await expect.poll(async () => { const s = await ink(page); return s.red > 50 && s.x0 < 0.12 }, { message: 'lagret stil' }).toBe(true)
  await page.locator('[data-md-tab="subs"]').click()
  await page.locator('[data-md-subview="style"]').click()
  await expect(page.locator('[data-md-subplace="tl"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-md-sublook="store"]')).toHaveAttribute('aria-pressed', 'true')

  // tilbake til vanlig: nøyaktig samme bilde som i begynnelsen
  await look(page, 'vanlig')
  await expect.poll(async () => ink(page), { message: 'vanlig igjen' }).toEqual(plain)
  expect(errors).toEqual([])
})

test('undertekster: dra i bildet, og egen plass for bare én', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'mus')
  test.slow()
  await setup(page)
  const cv = page.locator('[data-md-canvas]')
  const b = (await cv.boundingBox())!
  await expect.poll(async () => (await ink(page)).n).toBeGreaterThan(20)
  const at = async (x: number, y: number) => page.mouse.move(b.x + b.width * x, b.y + b.height * y, { steps: 4 })
  const s0 = await ink(page)
  await at(0.5, (s0.y0 + s0.y1) / 2)
  await page.mouse.down()
  await at(0.5, 0.3)
  await page.mouse.up()
  await expect.poll(async () => { const s = await ink(page); return s.y1 < 0.45 && Math.abs(s.x0 + s.x1 - 1) < 0.03 }, { message: 'dratt opp, fortsatt midtstilt' }).toBe(true)

  // underteksten er valgt: egen plass i egenskapene, uten at de andre flyttes
  const props = page.locator('[data-md-props]')
  await props.getByRole('button', { name: 'Bare denne' }).click()
  await props.locator('[data-md-subplace="br"]').click()
  await expect.poll(async () => { const s = await ink(page); return s.y0 > 0.8 && s.x1 > 0.85 }, { message: 'egen plass' }).toBe(true)
  await props.getByRole('button', { name: 'Som de andre' }).click()
  await expect.poll(async () => (await ink(page)).y1, { message: 'følger de andre igjen' }).toBeLessThan(0.45)
})

test('undertekster: eksporten har samme stil, og ordet skifter underveis', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  await setup(page)
  await look(page, 'ettord')
  await style(page).getByLabel('Merk ordet som sies').selectOption('box')
  await style(page).locator('label').filter({ hasText: 'Farge på boksen' }).locator('input').fill('#ff0000')
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const dl = page.waitForEvent('download', { timeout: 200_000 })
  await page.getByRole('button', { name: 'Eksporter MP4' }).click()
  const d = await dl
  const b64 = fs.readFileSync(await d.path()).toString('base64')
  // bredden på den røde boksen ved ordet «en» og ordet «seks», midt i bildet
  const r = await page.evaluate(async (x) => {
    const v = document.createElement('video')
    v.muted = true
    v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(x), (c) => c.charCodeAt(0))]))
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('kan ikke spilles')) })
    const c = document.createElement('canvas')
    c.width = 480
    c.height = 270
    const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    const out: { w: number; cx: number; cy: number }[] = []
    for (const t of [0.3, 3.7]) {
      v.currentTime = t
      await new Promise<void>((ok) => { v.requestVideoFrameCallback(() => ok()); setTimeout(ok, 2000) })
      g.drawImage(v, 0, 0, 480, 270)
      const p = g.getImageData(0, 0, 480, 270).data
      let x0 = 480, x1 = 0, y0 = 270, y1 = 0
      for (let y = 0; y < 270; y++) for (let q = 0; q < 480; q++) {
        const i = (y * 480 + q) * 4
        if ((p[i] ?? 0) > 180 && (p[i + 1] ?? 0) < 70 && (p[i + 2] ?? 0) < 70) { x0 = Math.min(x0, q); x1 = Math.max(x1, q); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
      }
      out.push({ w: x1 - x0, cx: (x0 + x1) / 960, cy: (y0 + y1) / 540 })
    }
    return out
  }, b64)
  for (const q of r) {
    expect(Math.abs(q.cx - 0.5)).toBeLessThan(0.03)
    expect(Math.abs(q.cy - 0.5)).toBeLessThan(0.06)
  }
  expect(r[1]!.w).toBeGreaterThan(r[0]!.w * 1.4)
})
