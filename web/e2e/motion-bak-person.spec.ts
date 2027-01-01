import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/**
 * Motion Design → tekst bak personen. Modellen er byttet med en liten ONNX-fil som kaller alt rødt for «person», så hele
 * veien (tråd, utsnitt, masker, lagring, tegning og eksport) er den ekte. Ekte modell: e2e-real/motion-person.spec.ts.
 */
const ROD = 'CAg66gEKHQoFaW5wdXQKAnMwCgJzMQoCYXgSAXIiBVNsaWNlChMKAXIKAnRoEgFiIgdHcmVhdGVyChwKAWISBm91dHB1dCIEQ2FzdCoJCgJ0bxgBoAECEgNyb2QqEggBEAdCAnMwSggAAAAAAAAAACoSCAEQB0ICczFKCAEAAAAAAAAAKhIIARAHQgJheEoIAQAAAAAAAAAqDBABQgJ0aEoEzczMPloiCgVpbnB1dBIZChcIARITCgMSAW4KAggDCgMSAWgKAxIBd2IjCgZvdXRwdXQSGQoXCAESEwoDEgFuCgIIAQoDEgFoCgMSAXdCBAoAEA0='

async function setup(page: Page, model = true): Promise<{ hits: () => number }> {
  let hits = 0
  await page.route('https://huggingface.co/**', (r) => {
    const isModel = r.request().url().includes('/Xenova/modnet/') && r.request().url().endsWith('/onnx/model.onnx')
    if (isModel) hits++
    return isModel && model ? r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(ROD, 'base64') }) : r.abort()
  })
  await page.goto('/app/motion-design')
  await page.getByRole('button', { name: 'Nytt prosjekt' }).click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').click()
  await expect(page.locator('[data-md-canvas]')).toBeVisible()
  // en rød «person» som går fra venstre mot høyre over blå bakgrunn
  await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 480
    c.height = 270
    const g = c.getContext('2d') as CanvasRenderingContext2D
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm', videoBitsPerSecond: 4e6 })
    const chunks: Blob[] = []
    rec.ondataavailable = (e) => chunks.push(e.data)
    const done = new Promise((r) => (rec.onstop = r))
    const t0 = performance.now()
    const draw = () => {
      g.fillStyle = '#0030c0'
      g.fillRect(0, 0, 480, 270)
      g.fillStyle = '#e01010'
      g.fillRect(140 + ((performance.now() - t0) / 1500) * 120, 40, 90, 230)
    }
    draw()
    rec.start(100)
    await new Promise<void>((r) => { const f = () => { draw(); if (performance.now() - t0 < 1500) requestAnimationFrame(f); else r() }; f() })
    rec.stop()
    await done
    const dt = new DataTransfer()
    dt.items.add(new File(chunks, 'person.webm', { type: 'video/webm' }))
    const ed = document.querySelector('[data-md-editor]')
    ed?.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
    ed?.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('[data-block="clip"]')).toHaveCount(1, { timeout: 15_000 })
  return { hits: () => hits }
}

/** Hvit tekst inne i personen (skal være borte når teksten ligger bak), og hvit tekst og rødt i hele bildet. */
const look = (page: Page) => page.locator('[data-md-canvas]').evaluate((c: HTMLCanvasElement) => {
  const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height).data
  const at = (x: number, y: number) => { const i = (y * c.width + x) * 4; return [d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0] as const }
  // personens kanter, målt på en rad uten tekst
  const row = Math.round(c.height * 0.9)
  let a = -1, b = -1, white = 0, inside = 0
  for (let x = 0; x < c.width; x++) { const [r, g] = at(x, row); if (r > 150 && g < 90) { if (a < 0) a = x; b = x } }
  const m = Math.round((b - a) * 0.12)
  // toppen av «hodet»: tekst over det skal synes
  let top = 0
  while (top < row) { const [r, g] = at(Math.round((a + b) / 2), top); if (r > 150 && g < 90) break; top++ }
  top += m
  for (let y = 0; y < c.height * 0.8; y++) for (let x = 0; x < c.width; x++) {
    const [r, g, bl] = at(x, y)
    if (r < 190 || g < 190 || bl < 190) continue
    // markeringsrammen rundt teksten er en tynn strek og telles ikke
    if (Math.min(...at(x, Math.max(0, y - 3))) < 190 && Math.min(...at(x, y + 3)) < 190) continue
    white++
    if (y > top && x > a + m && x < b - m) inside++
  }
  return { white, inside, person: b - a }
})
const status = (page: Page) => page.locator('[data-md-person]').first()

/** Ut av den første animasjonen: 0,7 s fram. */
async function forward(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  for (let i = 0; i < 21; i++) await page.keyboard.press('ArrowRight')
}

/** «Foran»/«Bak personen» for den valgte teksten (på telefon ligger valgene under «Egenskaper»). */
async function depth(page: Page, name: 'Foran' | 'Bak personen') {
  const b = page.getByRole('button', { name, exact: true })
  if (!(await b.isVisible())) await page.getByRole('button', { name: 'Egenskaper', exact: true }).click()
  await b.click()
}

async function addText(page: Page) {
  await page.locator('[data-md-tab="text"]').click()
  await page.getByRole('button', { name: /Stor tittel|Overskrift|Tittel/ }).first().click()
  await expect(page.locator('[data-block="text"]')).toHaveCount(1)
  await forward(page)
}

test('tekst bak personen: personen dekker teksten, og det huskes etter omlasting', async ({ page }) => {
  test.setTimeout(120_000)
  const net = await setup(page)
  await addText(page)
  await expect.poll(async () => (await look(page)).inside, { message: 'foran først' }).toBeGreaterThan(50)
  await depth(page, 'Bak personen')
  await expect(status(page)).toHaveAttribute('data-md-person', 'ok', { timeout: 60_000 })
  await expect.poll(async () => { const s = await look(page); return s.inside < 5 && s.white > 40 && s.person > 40 }, { message: 'bak personen' }).toBe(true)
  // tilbake foran, og bak igjen uten ny jobb
  await depth(page, 'Foran')
  await expect.poll(async () => (await look(page)).inside).toBeGreaterThan(50)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await look(page)).inside).toBeLessThan(5)
  // lagret på enheten: modellen hentes ikke på nytt
  await page.getByRole('button', { name: /^Lagre$/ }).first().click()
  await page.waitForTimeout(1500)
  const before = net.hits()
  await page.reload()
  await expect(page.locator('[data-block="text"]')).toHaveCount(1, { timeout: 20_000 })
  await forward(page)
  await expect.poll(async () => { const s = await look(page); return s.inside < 5 && s.white > 40 && s.person > 40 }, { message: 'etter omlasting', timeout: 15_000 }).toBe(true)
  expect(net.hits()).toBe(before)
})

test('tekst bak personen: eksporten er lik, også når personen ikke er klar ennå', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000)
  await setup(page)
  await addText(page)
  await depth(page, 'Bak personen')
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const dl = page.waitForEvent('download', { timeout: 200_000 })
  await page.getByRole('button', { name: 'Eksporter MP4' }).click()
  const b64 = fs.readFileSync(await (await dl).path()).toString('base64')
  const r = await page.evaluate(async (x) => {
    const v = document.createElement('video')
    v.muted = true
    v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(x), (c) => c.charCodeAt(0))]))
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('kan ikke spilles')) })
    const c = Object.assign(document.createElement('canvas'), { width: 480, height: 270 })
    const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    const out: { white: number; inside: number; at: number }[] = []
    for (const t of [0.5, 1.2]) {
      v.currentTime = t
      await new Promise<void>((ok) => { v.requestVideoFrameCallback(() => ok()); setTimeout(ok, 2000) })
      g.drawImage(v, 0, 0, 480, 270)
      const d = g.getImageData(0, 0, 480, 270).data
      const px = (q: number, y: number) => [d[(y * 480 + q) * 4] ?? 0, d[(y * 480 + q) * 4 + 1] ?? 0, d[(y * 480 + q) * 4 + 2] ?? 0] as const
      let a = -1, b = -1, white = 0, inside = 0
      for (let q = 0; q < 480; q++) { const [rr, gg] = px(q, 245); if (rr > 150 && gg < 90) { if (a < 0) a = q; b = q } }
      for (let y = 0; y < 215; y++) for (let q = 0; q < 480; q++) { const [rr, gg, bb] = px(q, y); if (Math.min(rr, gg, bb) > 180) { white++; if (q > a + 10 && q < b - 10) inside++ } }
      out.push({ white, inside, at: a })
    }
    return out
  }, b64)
  for (const q of r) {
    expect(q.white).toBeGreaterThan(200)
    expect(q.inside).toBeLessThan(q.white * 0.02)
  }
  // personen har flyttet seg mellom bildene
  expect(r[1]!.at).toBeGreaterThan(r[0]!.at + 20)
})

test('tekst bak personen: uten nett blir teksten liggende foran, med «Prøv igjen»', async ({ page }) => {
  await setup(page, false)
  await addText(page)
  await depth(page, 'Bak personen')
  await expect(status(page)).toHaveAttribute('data-md-person', 'err', { timeout: 60_000 })
  await expect(page.getByRole('button', { name: 'Prøv igjen' }).first()).toBeVisible()
  await expect.poll(async () => (await look(page)).inside).toBeGreaterThan(20)
})

test('undertekst bak personen: ett trykk på stilen, og ordene skifter bak personen', async ({ page }) => {
  test.setTimeout(120_000)
  await setup(page)
  await page.locator('[data-md-tab="subs"]').click()
  const ch = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Importer .srt' }).click()
  await (await ch).setFiles({ name: 't.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:01,400\nen vei videre fremover\n') })
  await page.locator('[data-md-subview="style"]').click()
  await page.locator('[data-md-sublook="bak"]').click()
  await expect(status(page)).toHaveAttribute('data-md-person', 'ok', { timeout: 60_000 })
  const seen: number[] = []
  for (const steps of [12, 18]) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowRight')
    await expect.poll(async () => { const s = await look(page); return s.inside < 5 && s.white > 40 && s.person > 20 }, { message: 'bak personen' }).toBe(true)
    seen.push((await look(page)).white)
  }
  expect(Math.abs((seen[0] ?? 0) - (seen[1] ?? 0)), 'nye ord').toBeGreaterThan(50)
})

test('undertekst bak personen: dras opp og ned med mus eller finger uten at personen må finnes på nytt', async ({ page }, info) => {
  test.setTimeout(120_000)
  const net = await setup(page)
  await page.locator('[data-md-tab="subs"]').click()
  const ch = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Importer .srt' }).click()
  await (await ch).setFiles({ name: 't.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:01,400\nen vei\n') })
  await page.locator('[data-md-subview="style"]').click()
  await page.locator('[data-md-sublook="bak"]').click()
  await expect(status(page)).toHaveAttribute('data-md-person', 'ok', { timeout: 60_000 })
  await forward(page)
  const mid = () => page.locator('[data-md-canvas]').evaluate((c: HTMLCanvasElement) => {
    const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height).data
    let n = 0, sum = 0
    for (let i = 0; i < d.length; i += 4) if (Math.min(d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0) > 200) { n++; sum += Math.floor(i / 4 / c.width) }
    return n ? sum / n / c.height : 0
  })
  const before = await mid()
  const hits = net.hits()
  const states: string[] = []
  await page.exposeFunction('personState', (v: string) => { states.push(v) })
  await status(page).evaluate((el) => new MutationObserver(() => void (window as unknown as { personState: (v: string) => void }).personState(el.getAttribute('data-md-person') ?? '')).observe(el, { attributes: true }))
  const b = (await page.locator('[data-md-canvas]').boundingBox())!
  const x = b.x + b.width * 0.25, y0 = b.y + b.height * before, y1 = b.y + b.height * 0.7
  if (info.project.name === 'mobil') {
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] })
    await touch('touchStart', y0)
    for (let i = 1; i <= 8; i++) await touch('touchMove', y0 + ((y1 - y0) * i) / 8)
    await touch('touchEnd')
  } else {
    await page.mouse.move(x, y0)
    await page.mouse.down()
    await page.mouse.move(x, y1, { steps: 8 })
    await page.mouse.up()
  }
  await expect.poll(mid, { message: 'flyttet ned' }).toBeGreaterThan(before + 0.15)
  await expect.poll(async () => { const s = await look(page); return s.inside < 5 && s.white > 200 }, { message: 'fortsatt bak' }).toBe(true)
  await page.waitForTimeout(2000)
  expect(states.filter((v) => v !== 'ok')).toEqual([])
  expect(net.hits()).toBe(hits)
})
