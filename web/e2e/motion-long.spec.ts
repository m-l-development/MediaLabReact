import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { center, importFiles, leftTab, main, newAdvProject, saveAndReload, seekTo } from './motion-helpers'
import { framesAt } from './media-probe'

/** Motion design – lange opptak: fjern pauser, lyd fra store filer lest bit for bit, og lett arbeidskopi. */

const fixture = (n: string) => readFileSync(join(import.meta.dirname, 'fixtures', n))
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Eksporter video' })
const sum = (page: Page) => page.locator('[data-md-pause-sum]')
const els = (page: Page) => page.locator('body > div[aria-hidden="true"] > video')
const projLen = async (page: Page) => (await page.locator('[data-md-time]').textContent())?.split('/')[1]?.trim()

/** En stor fil: samme video med en tom «free»-boks etter, så den leses bit for bit. */
function bigFile(name: string, bytes: number): string {
  const src = fixture(name)
  const pad = Buffer.alloc(bytes)
  pad.writeUInt32BE(bytes, 0)
  pad.write('free', 4)
  const p = join(mkdtempSync(join(tmpdir(), 'md-')), name)
  writeFileSync(p, Buffer.concat([src, pad]))
  return p
}
async function importPath(page: Page, path: string) {
  const chooser = page.waitForEvent('filechooser')
  await page.locator('[data-md-bin-import]').click()
  await (await chooser).setFiles(path)
  await expect(page.locator('[data-md-bin-item]')).toHaveCount(1, { timeout: 30_000 })
}
async function wavOut(page: Page): Promise<Buffer> {
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  await page.locator('[data-md-exp-kind="audio"]').click()
  await page.locator('[data-md-exp-af="wav"]').click()
  const dl = page.waitForEvent('download')
  await dialog(page).getByRole('button', { name: 'Eksporter lydfil' }).click()
  const b = readFileSync(await (await dl).path())
  await dialog(page).getByRole('button', { name: 'Lukk' }).click()
  return b
}
/** Andel vinduer à 50 ms med lyd (stereo, 48 kHz). */
function loud(b: Buffer): { sec: number; share: number; longest: number; energy: number } {
  const n = (b.length - 44) / 4
  const W = 2400
  let on = 0
  let k = 0
  let run = 0
  let longest = 0
  let energy = 0
  for (let s = 0; s + W <= n; s += W, k++) {
    let e = 0
    for (let i = s; i < s + W; i += 4) e += (b.readInt16LE(44 + i * 4) / 32768) ** 2
    energy += e
    const hit = Math.sqrt((e * 4) / W) > 0.03
    if (hit) on++
    run = hit ? 0 : run + 1
    longest = Math.max(longest, run * 0.05)
  }
  return { sec: n / 48000, share: on / k, longest, energy }
}

test('fjern pauser i et stort opptak: mange klipp, få videoelementer, riktig lyd og bilde i eksporten', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.slow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const w = window as unknown as { __dec: number }
    w.__dec = 0
    const f = BaseAudioContext.prototype.decodeAudioData
    BaseAudioContext.prototype.decodeAudioData = function (this: BaseAudioContext, ...a: Parameters<typeof f>) {
      w.__dec++
      return f.apply(this, a)
    }
  })
  await newAdvProject(page)
  await importPath(page, bigFile('mange-pauser.mp4', 61e6))
  await page.locator('[data-md-to="v1"]').click()
  await expect(main(page)).toHaveCount(1)
  const before = loud(await wavOut(page))
  expect(before.sec).toBeCloseTo(60, 0)
  expect(before.share).toBeGreaterThan(0.36)
  expect(before.share).toBeLessThan(0.46)

  await main(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Fjern pauser/ }).click()
  await expect(sum(page)).toHaveText('Fant ingen pauser med disse innstillingene.')
  await page.locator('[data-md-pause="min"]').fill('0.7')
  await expect(sum(page)).toHaveText(/^40 pauser blir borte, 0:1[89]/)
  await page.getByRole('button', { name: 'Fjern pausene' }).click()
  await expect(main(page)).toHaveCount(40)
  const after = loud(await wavOut(page))
  // rundt 40 × 0,5 s er borte (0,2 s luft på hver side av talen)
  expect(after.sec).toBeGreaterThan(38)
  expect(after.sec).toBeLessThan(42)
  expect(after.longest).toBeLessThan(0.55)
  // all talen er med
  expect(Math.abs(after.energy / before.energy - 1)).toBeLessThan(0.02)
  expect(await page.evaluate(() => (window as unknown as { __dec: number }).__dec), 'hele filen dekodes aldri på én gang').toBe(0)

  // bare elementene rundt spillehodet finnes, og bildet er riktig overalt
  for (const [t, k] of [[2, 0], [20, 1], [37, 2], [5, 0]] as const) {
    await seekTo(page, t)
    await expect.poll(async () => (await center(page)).map((v) => v > 90)).toEqual([k === 0, k === 1, k === 2])
    expect(await els(page).count()).toBeLessThan(16)
  }
  // avspilling over mange skjøter
  await seekTo(page, 12)
  await page.keyboard.press(' ')
  await expect.poll(async () => (await center(page))[1], { timeout: 15_000 }).toBeGreaterThan(90)
  await page.keyboard.press(' ')

  // videoeksport fra et område midt i, med elementer som må lages underveis
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const d = dialog(page)
  await d.locator('[data-md-exp-range="custom"]').click()
  await d.locator('[data-md-field="exp-to"]').fill('30')
  await d.locator('[data-md-field="exp-to"]').press('Enter')
  await d.locator('[data-md-field="exp-from"]').fill('25')
  await page.keyboard.press('Tab')
  const dl = page.waitForEvent('download', { timeout: 120_000 })
  await d.getByRole('button', { name: 'Eksporter MP4' }).click()
  const { px } = await framesAt(page, readFileSync(await (await dl).path()), [0.5, 4.5])
  expect([(px[0]?.[1] ?? 0) > 90, (px[1]?.[2] ?? 0) > 150]).toEqual([true, true])
  await d.getByRole('button', { name: 'Lukk' }).click()

  // eksport fra starten mens spillehodet står langt unna: første bilde er med
  await seekTo(page, 35)
  await expect.poll(async () => (await center(page))[2]).toBeGreaterThan(90)
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  await d.locator('[data-md-exp-range="custom"]').click()
  await d.locator('[data-md-field="exp-from"]').fill('0')
  await d.locator('[data-md-field="exp-from"]').press('Enter')
  await d.locator('[data-md-field="exp-to"]').fill('1')
  await d.locator('[data-md-field="exp-to"]').press('Enter')
  const dl2 = page.waitForEvent('download', { timeout: 60_000 })
  await d.getByRole('button', { name: 'Eksporter MP4' }).click()
  expect((await framesAt(page, readFileSync(await (await dl2).path()), [0])).px[0]?.[0]).toBeGreaterThan(150)
  await d.getByRole('button', { name: 'Lukk' }).click()

  // ett steg tilbake, og kuttene står etter gjenåpning
  await saveAndReload(page)
  await expect(main(page)).toHaveCount(40)
  expect(errors).toEqual([])
})

test('fjern pauser: ett trykk på angre gir alt tilbake, og et lydspor kan kuttes for seg', async ({ page }, info) => {
  await newAdvProject(page, ...(info.project.name === 'mobil' ? [390, 844] as const : []))
  await importFiles(page, [{ name: 'stor-video.mp4', mimeType: 'video/mp4', buffer: fixture('stor-video.mp4') }], 1)
  await page.locator('[data-md-to="v1"]').click()
  await expect(main(page)).toHaveCount(1)
  expect(await projLen(page)).toMatch(/^0:12/)
  await main(page).click()
  if (info.project.name === 'mobil') await page.getByRole('button', { name: 'Egenskaper', exact: true }).click()
  await page.locator('[data-md-insp-tab="audio"]').click()
  await page.getByRole('button', { name: 'Fjern pauser …' }).click()
  await expect(sum(page)).toHaveText(/^1 pause blir borte, 0:03/)
  await page.getByRole('button', { name: 'Fjern pausene' }).click()
  await expect(main(page)).toHaveCount(2)
  expect(await projLen(page)).toMatch(/^0:08/)
  await page.getByRole('button', { name: 'Angre', exact: true }).click()
  await expect(main(page)).toHaveCount(1)
  expect(await projLen(page)).toMatch(/^0:12/)
})

test('lett arbeidskopi: samme bilde og lyd i forhåndsvisningen, originalen i eksport og stillbilde', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.setTimeout(240_000) // GitHub-maskinen kan bruke over 90 s på arbeidskopien og eksporten
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const w = window as unknown as { __w: number[] }
    w.__w = []
    const P = OffscreenCanvasRenderingContext2D.prototype
    const f = P.drawImage as (...a: unknown[]) => void
    P.drawImage = function (this: OffscreenCanvasRenderingContext2D, ...a: unknown[]) {
      if (a[0] instanceof HTMLVideoElement && !w.__w.includes(a[0].videoWidth)) w.__w.push(a[0].videoWidth)
      f.apply(this, a)
    } as typeof P.drawImage
  })
  await newAdvProject(page)
  await importFiles(page, [{ name: 'stor-video.mp4', mimeType: 'video/mp4', buffer: fixture('stor-video.mp4') }], 1)
  await page.locator('[data-md-to="v1"]').click()
  const width = () => els(page).first().evaluate((v: HTMLVideoElement) => v.videoWidth)
  await expect.poll(width).toBe(1350)
  const shot = () => page.locator('[data-md-canvas]').evaluate((c: HTMLCanvasElement) => {
    const g = c.getContext('2d') as CanvasRenderingContext2D
    return [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((y) => [0.35, 0.5, 0.65].flatMap((x) => [...g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data.slice(0, 3)]))
  })
  const ref: Record<number, number[]> = {}
  for (const t of [1, 5, 10]) {
    await seekTo(page, t)
    await page.waitForTimeout(500)
    ref[t] = await shot()
  }
  await page.locator('[data-md-light-make]').click()
  await expect(page.getByText('Arbeidskopien er klar. Eksporten bruker fortsatt originalen.')).toBeVisible({ timeout: 90_000 })
  await expect.poll(width).toBe(540)
  const same = async () => {
    for (const t of [1, 5, 10]) {
      await seekTo(page, t)
      await expect.poll(async () => Math.max(...(await shot()).map((v, i) => Math.abs(v - (ref[t]?.[i] ?? 0)))), { message: `bildet ved ${t} s` }).toBeLessThan(24)
    }
  }
  await same()
  const media = await els(page).first().evaluate(async (v: HTMLVideoElement) => {
    const b = await (await fetch(v.src)).arrayBuffer()
    const a = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(b.slice(0))
    const x = a.getChannelData(0)
    const r = (s: number, e: number) => Math.sqrt(x.subarray(s * 48000, e * 48000).reduce((q, y) => q + y * y, 0) / ((e - s) * 48000))
    return { dur: v.duration, au: a.duration, on: r(1, 2), off: r(4, 6), on2: r(8, 11), edge: r(7.1, 7.3), pre: r(6.7, 6.9) }
  })
  expect(Math.abs(media.dur - 12)).toBeLessThan(0.2)
  expect([media.on > 0.1, media.off < 0.01, media.on2 > 0.1, media.edge > 0.1, media.pre < 0.01]).toEqual([true, true, true, true, true])

  // eksporten tegner bare originalen, og forhåndsvisningen er tilbake på kopien etterpå
  await seekTo(page, 1)
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const dl = page.waitForEvent('download', { timeout: 150_000 })
  await dialog(page).getByRole('button', { name: 'Eksporter MP4' }).click()
  await dl
  expect(await page.evaluate(() => (window as unknown as { __w: number[] }).__w)).toEqual([1350])
  await dialog(page).getByRole('button', { name: 'Lukk' }).click()
  await expect.poll(width).toBe(540)

  // frosset bilde helt i starten kommer fra originalen og er ikke svart
  await seekTo(page, 0)
  await page.getByRole('button', { name: /Frys/ }).first().click()
  await expect(main(page)).toHaveCount(2)
  await expect.poll(async () => Math.max(...(await center(page)))).toBeGreaterThan(150)
  await page.getByRole('button', { name: 'Angre', exact: true }).click()
  await expect(main(page)).toHaveCount(1)

  // kopien brukes igjen etter omlasting, og kan slettes
  await saveAndReload(page)
  await expect.poll(width).toBe(540)
  await leftTab(page, 'media')
  await page.locator('[data-md-light-del]').click()
  await expect.poll(width).toBe(1350)
  await expect(page.locator('[data-md-light-make]')).toBeVisible()
  await same()
  expect(errors).toEqual([])
})

test('uten WebCodecs: sanntidsopptaket viser videoen, ikke tomme bilder', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    for (const k of ['VideoEncoder', 'VideoFrame', 'AudioEncoder', 'AudioData']) delete w[k]
    // en treg maskin: videoen er ikke klar før 200 ms etter hver spoling
    const P = HTMLMediaElement.prototype
    const ct = Object.getOwnPropertyDescriptor(P, 'currentTime') as Required<PropertyDescriptor>
    const rs = Object.getOwnPropertyDescriptor(P, 'readyState') as Required<PropertyDescriptor>
    const until = new WeakMap<HTMLMediaElement, number>()
    Object.defineProperty(P, 'currentTime', { ...ct, set(this: HTMLMediaElement, t: number) {
      until.set(this, performance.now() + 200)
      setTimeout(() => this.dispatchEvent(new Event('canplay')), 210)
      ct.set.call(this, t)
    } })
    Object.defineProperty(P, 'readyState', { ...rs, get(this: HTMLMediaElement) {
      const n = rs.get.call(this) as number
      return performance.now() < (until.get(this) ?? 0) ? Math.min(n, 1) : n
    } })
  })
  await newAdvProject(page)
  await importFiles(page, [{ name: 'mange-pauser.mp4', mimeType: 'video/mp4', buffer: fixture('mange-pauser.mp4') }], 1)
  await page.locator('[data-md-to="v1"]').click()
  await expect(main(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  const d = dialog(page)
  await d.locator('[data-md-exp-res="720"]').click()
  await d.locator('[data-md-exp-range="custom"]').click()
  await d.locator('[data-md-field="exp-to"]').fill('23')
  await d.locator('[data-md-field="exp-to"]').press('Enter')
  await d.locator('[data-md-field="exp-from"]').fill('17')
  await d.locator('[data-md-field="exp-from"]').press('Enter')
  const dl = page.waitForEvent('download', { timeout: 60_000 })
  await d.getByRole('button', { name: 'Eksporter MP4' }).click()
  const { px } = await framesAt(page, readFileSync(await (await dl).path()), [0.5, 1, 1.5, 2, 4, 4.5, 5, 5.5])
  expect(px.map((c) => c.findIndex((x) => x > 90))).toEqual([0, 0, 0, 0, 1, 1, 1, 1])
})
