import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { importFiles, leftTab, newAdvProject, saveAndReload, seekTo } from './motion-helpers'

/** Motion design: bare lyden som fil (podkast), og støyfjerning som høres i avspilling, eksport og etter gjenåpning. */

const SR = 48000
/** Tale (stavelser à 0,25 s og like lange pauser) med jevn støy, 16-bit mono. Første sekund: bare støy. */
function noisySpeech(sec: number): Buffer {
  const n = sec * SR
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(SR, 24)
  b.writeUInt32LE(SR * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n * 2, 40)
  let r = 1
  for (let i = 0; i < n; i++) {
    const t = i / SR
    r = (r * 16807) % 2147483647
    let v = 0.03 * ((r / 2147483647) * 2 - 1)
    const ph = (t % 0.5) / 0.25
    if (t > 1 && ph < 1) for (let h = 1; h < 10; h++) v += ((0.12 * Math.sin(2 * Math.PI * 180 * h * t)) / h) * Math.sin(Math.PI * ph) ** 2
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2)
  }
  return b
}
const insp = (page: Page) => page.locator('[data-md-props]')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Eksporter video' })
const rms = (b: Buffer, ch: number, from: number, to: number) => {
  let s = 0
  let n = 0
  for (let i = Math.round(from * SR); i < Math.round(to * SR); i++) {
    s += (b.readInt16LE(44 + i * 2 * ch) / 32768) ** 2
    n++
  }
  return Math.sqrt(s / n)
}
async function exportAudio(page: Page): Promise<{ name: string; buf: Buffer }> {
  const dl = page.waitForEvent('download')
  await dialog(page).getByRole('button', { name: 'Eksporter lydfil' }).click()
  const d = await dl
  await expect(dialog(page).getByText(/^Lydfilen er klar/)).toBeVisible()
  return { name: d.suggestedFilename(), buf: readFileSync(await d.path()) }
}
async function start(page: Page): Promise<void> {
  await newAdvProject(page)
  await importFiles(page, [{ name: 'tale.wav', mimeType: 'audio/wav', buffer: noisySpeech(6) }], 1)
  await seekTo(page, 0)
  await page.locator('[data-md-bin-item="tale.wav"] [data-md-to="a"]').click()
  await expect(page.locator('[data-row="music"] [data-block="music"]')).toHaveCount(1)
}
const openAudio = async (page: Page) => {
  await page.getByRole('button', { name: 'Eksporter', exact: true }).click()
  await page.locator('[data-md-exp-kind="audio"]').click()
}

test('bare lyden: WAV, område, støyfjerning og Dine medier', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  test.slow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await start(page)
  await openAudio(page)
  await page.locator('[data-md-exp-af="wav"]').click()
  const raw = await exportAudio(page)
  expect(raw.name).toMatch(/\.wav$/)
  expect(raw.buf.readUInt16LE(22), 'stereo').toBe(2)
  expect(Math.abs((raw.buf.length - 44) / 4 / SR - 6)).toBeLessThan(0.05)

  // M4A der nettleseren kan lage AAC, ellers WAV og beskjed om det
  await page.locator('[data-md-exp-af="speech"]').click()
  const sp = await exportAudio(page)
  const aac = await page.evaluate(async () => (await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 1, bitrate: 96000 })).supported === true)
  expect(sp.name).toMatch(aac ? /\.m4a$/ : /\.wav$/)
  if (!aac) {
    await expect(dialog(page).getByText(/kan ikke lage M4A/)).toBeVisible()
    expect(sp.buf.readUInt16LE(22), 'tale er mono').toBe(1)
  }
  await dialog(page).getByRole('button', { name: 'Lukk' }).click()

  // støyfjerning på lydsporet: pausene blir stille, talen står
  await page.locator('[data-row="music"] [data-block="music"]').click()
  await insp(page).getByText('Fjern støy', { exact: true }).click()
  await expect(insp(page).getByRole('slider', { name: 'Styrke på støyfjerning' })).toBeVisible()
  await saveAndReload(page)
  await page.locator('[data-row="music"] [data-block="music"]').click()
  await expect(insp(page).getByRole('slider', { name: 'Styrke på støyfjerning' })).toHaveValue('0.7')

  await openAudio(page)
  await page.locator('[data-md-exp-af="wav"]').click()
  const cl = await exportAudio(page)
  const pause = [2.35, 2.45] as const
  const talk = [2.08, 2.17] as const
  expect(rms(cl.buf, 2, ...pause), 'støyen i pausen').toBeLessThan(rms(raw.buf, 2, ...pause) * 0.3)
  expect(rms(cl.buf, 2, ...talk) / rms(raw.buf, 2, ...talk), 'talen').toBeGreaterThan(0.85)

  // område 2–4 s
  await page.locator('[data-md-exp-range="custom"]').click()
  const from = dialog(page).getByRole('textbox', { name: 'Fra' })
  await from.fill('00:00:02')
  await from.press('Enter')
  const to = dialog(page).getByRole('textbox', { name: 'Til' })
  await to.fill('00:00:04')
  await to.press('Enter')
  const part = await exportAudio(page)
  expect(Math.abs((part.buf.length - 44) / 4 / SR - 2)).toBeLessThan(0.01)
  expect(Math.abs(rms(part.buf, 2, 0.08, 0.17) - rms(cl.buf, 2, ...talk)), 'samme lyd som fra 2 s i hele filen').toBeLessThan(0.002)

  // hele prosjektet på nytt gir samme fil (den rensede lyden i minnet er ikke endret)
  await page.locator('[data-md-exp-range="all"]').click()
  const again = await exportAudio(page)
  expect(again.buf.equals(cl.buf), 'samme fil hver gang').toBe(true)

  await page.locator('[data-md-exp-aud-save]').click()
  await expect(page.getByText('Lydfilen er lagret i Dine medier.')).toBeVisible()
  expect(errors).toEqual([])
})

test('hele talen kommer med selv om bildene er kortere; en feil sies fra om og huskes ikke', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await page.addInitScript(() => {
    const w = window as unknown as { decodeMode?: 'fail' }
    const org = OfflineAudioContext.prototype.decodeAudioData
    OfflineAudioContext.prototype.decodeAudioData = function (this: OfflineAudioContext, b: ArrayBuffer) {
      if (w.decodeMode === 'fail') return Promise.reject(new DOMException('minne', 'EncodingError'))
      return org.call(this, b)
    }
  })
  const mode = (m?: 'fail') => page.evaluate((x) => { Object.assign(window, { decodeMode: x }) }, m)
  await start(page)
  await seekTo(page, 0)
  await leftTab(page, 'text')
  await page.locator('[data-md-add-text]').click()
  await openAudio(page)
  await page.locator('[data-md-exp-af="wav"]').click()

  await mode('fail')
  await dialog(page).getByRole('button', { name: 'Eksporter lydfil' }).click()
  await expect(dialog(page).getByText(/Lyden i «tale\.wav» kunne ikke leses/)).toBeVisible()

  await mode()
  const a = await exportAudio(page)
  expect(Math.abs((a.buf.length - 44) / 4 / SR - 6), '6 s, selv om teksten er kortere').toBeLessThan(0.05)

  // et område i lyden som går lenger enn bildene, står når dialogen åpnes igjen
  await page.locator('[data-md-exp-range="custom"]').click()
  const from = dialog(page).getByRole('textbox', { name: 'Fra' })
  await from.fill('00:00:01')
  await from.press('Enter')
  await dialog(page).getByRole('button', { name: 'Lukk' }).click()
  await openAudio(page)
  const b = await exportAudio(page)
  expect(Math.abs((b.buf.length - 44) / 4 / SR - 5), '1–6 s').toBeLessThan(0.05)
})

test('«Avbryt eksport» svarer med en gang, og neste eksport blir riktig selv om den avbrutte fortsatt leser filen', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await page.addInitScript(() => {
    const w = window as unknown as { gate?: Promise<void> | undefined; open?: () => void; hold: () => void }
    w.hold = () => { w.gate = new Promise((r) => { w.open = () => { w.gate = undefined; r() } }) }
    const org = OfflineAudioContext.prototype.decodeAudioData
    OfflineAudioContext.prototype.decodeAudioData = async function (this: OfflineAudioContext, b: ArrayBuffer) {
      await w.gate
      return org.call(this, b)
    }
  })
  await start(page)
  await page.locator('[data-row="music"] [data-block="music"]').click()
  await insp(page).getByText('Fjern støy', { exact: true }).click()
  await openAudio(page)
  await page.locator('[data-md-exp-af="wav"]').click()
  await page.evaluate(() => (window as unknown as { hold: () => void }).hold())
  await dialog(page).getByRole('button', { name: 'Eksporter lydfil' }).click()
  await dialog(page).getByRole('button', { name: 'Avbryt eksport' }).click()
  await expect(dialog(page).getByText('Eksporten ble avbrutt.')).toBeVisible()
  // ny eksport mens den gamle venter på den samme filen
  const dls: string[] = []
  page.on('download', (d) => dls.push(d.suggestedFilename()))
  const next = exportAudio(page)
  await expect(dialog(page).getByRole('button', { name: 'Avbryt eksport' })).toBeVisible()
  await page.evaluate(() => (window as unknown as { open: () => void }).open())
  const a = await next
  await dialog(page).getByRole('button', { name: 'Lukk' }).click()
  await saveAndReload(page)
  await openAudio(page)
  await page.locator('[data-md-exp-af="wav"]').click()
  const b = await exportAudio(page)
  expect(a.buf.equals(b.buf), 'lik en eksport som ikke ble forstyrret').toBe(true)
  expect(dls.length, 'bare to filer').toBe(2)
})

test('støyfjerningen høres i avspillingen, og lyden er der når den slås av igjen', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'PC')
  await page.addInitScript(() => {
    // måler lyden som kommer ut av støyfjerningen
    const w = window as unknown as { __an: AnalyserNode[] }
    w.__an = []
    const org = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => AudioNode
    AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
      if (this instanceof AudioWorkletNode) {
        const an = this.context.createAnalyser()
        an.fftSize = 2048
        org.call(this, an)
        w.__an.push(an)
      }
      return org.call(this, ...a)
    } as typeof AudioNode.prototype.connect
  })
  await start(page)
  await page.locator('[data-row="music"] [data-block="music"]').click()
  await insp(page).getByText('Fjern støy', { exact: true }).click()
  await seekTo(page, 0)
  const listen = () => page.evaluate(async () => {
    const w = window as unknown as { __an: AnalyserNode[] }
    const lv: number[] = []
    const t0 = performance.now()
    while (performance.now() - t0 < 3500) {
      const an = w.__an[0]
      if (an) {
        const d = new Float32Array(2048)
        an.getFloatTimeDomainData(d)
        lv.push(Math.sqrt(d.reduce((s, v) => s + v * v, 0) / 2048))
      }
      await new Promise((r) => setTimeout(r, 25))
    }
    const on = lv.filter((v) => v > 1e-6).sort((a, b) => a - b)
    return { nodes: w.__an.length, max: on.at(-1) ?? 0, low: on[Math.floor(on.length * 0.15)] ?? 0 }
  })
  await page.keyboard.press('Space')
  const a = await listen()
  await page.keyboard.press('Space')
  expect(a.nodes).toBe(1)
  expect(a.max, 'talen høres').toBeGreaterThan(0.03)
  expect(a.low, 'pausene er stille').toBeLessThan(0.004)

  await insp(page).getByText('Fjern støy', { exact: true }).click()
  await seekTo(page, 1)
  await page.keyboard.press('Space')
  const b = await listen()
  expect(b.nodes, 'samme kobling').toBe(1)
  expect(b.max).toBeGreaterThan(0.03)
  expect(b.low, 'originalen med støy').toBeGreaterThan(0.008)
})

test('mobil: valget «Bare lyden» får plass, og et prosjekt uten lyd gir beskjed', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobil', 'mobil')
  await page.goto('/app/motion-design')
  await page.locator('[data-md-new]').click()
  await page.locator('[data-format="wide"]').click()
  await page.locator('[data-tpl="blank"]').first().click()
  await expect(page.locator('[data-md-canvas]')).toBeVisible()
  await openAudio(page)
  for (const k of ['speech', 'music', 'wav']) {
    const b = await page.locator(`[data-md-exp-af="${k}"]`).boundingBox()
    expect(b?.x ?? -1).toBeGreaterThanOrEqual(0)
    expect((b?.x ?? 0) + (b?.width ?? 9999)).toBeLessThanOrEqual(page.viewportSize()!.width)
    expect(b?.height ?? 0, 'stor nok å trykke på').toBeGreaterThanOrEqual(40)
  }
  await dialog(page).getByRole('button', { name: 'Eksporter lydfil' }).click()
  await expect(dialog(page).getByText('Det er ingen lyd i dette prosjektet.')).toBeVisible()
})
