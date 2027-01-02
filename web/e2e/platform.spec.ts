import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { LEGACY_PORT } from './ports'

const IMAGE = path.resolve(import.meta.dirname, '../../media-lab/public/images/fredag.jpeg')

/** Samler konsollfeil, så en side med skjulte feil ikke regnes som godkjent. */
function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return errors
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Hver test starter med tom lagring (ny nettleserprofil per test i Playwright).
    if (!sessionStorage.getItem('e2e-started')) sessionStorage.setItem('e2e-started', '1')
  })
})

test('oversikten vises uten konsollfeil, i dagens visuelle uttrykk', async ({ page }, info) => {
  const errors = collectErrors(page)
  await page.goto('/app/')
  await expect(page.getByRole('heading', { level: 1, name: 'Media Lab' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Dine medier/ })).toBeVisible()
  const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  // forsiden er lys til brukeren velger mørk
  expect(bg).toBe('rgb(236, 236, 238)')
  // det store bildet følger med appen
  expect((await page.request.get('/images/hub/fjord.webp')).headers()['content-type']).toBe('image/webp')
  await page.waitForTimeout(600)
  await page.screenshot({ path: info.outputPath('ny-forside-lys.png'), fullPage: true })
  expect(errors).toEqual([])
})

test('mørk modus og engelsk huskes etter ny innlasting', async ({ page }, info) => {
  await page.goto('/app/')
  await page.getByRole('button', { name: 'Bytt mellom lys og mørk' }).click()
  await page.getByRole('button', { name: 'EN' }).click()
  await page.reload()
  await expect(page.getByRole('link', { name: /Your media/ })).toBeVisible()
  const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  expect(bg).toBe('rgb(20, 20, 20)')
  await page.screenshot({ path: info.outputPath('ny-forside-mork.png'), fullPage: true })
})

test('opplastet bilde lagres i nettleseren med miniatyr og finnes etter ny innlasting', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto('/app/medier')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Last opp' }).click()
  await (await chooser).setFiles(IMAGE)
  await expect(page.getByRole('status')).toContainText('1 fil(er) lagt til')
  const card = page.locator('li', { hasText: 'fredag.jpeg' })
  await expect(card).toBeVisible()
  const thumb = card.locator('img')
  await expect(thumb).toBeVisible()
  // miniatyren er synlig før den er dekodet (Edge er litt tregere enn Chrome): vent på bildet
  await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

  // Samme fil på nytt gir ikke duplikat.
  const again = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Last opp' }).click()
  await (await again).setFiles(IMAGE)
  await expect(page.locator('li', { hasText: 'fredag.jpeg' })).toHaveCount(1)

  await page.reload()
  await expect(page.locator('li', { hasText: 'fredag.jpeg' })).toBeVisible()
  await expect(page.locator('li', { hasText: 'fredag.jpeg' }).locator('img')).toBeVisible()
  expect(errors).toEqual([])
})

test('mappene, verktøy-lenker og tilbake/fram i nettleseren', async ({ page }) => {
  await page.goto('/app/')
  await page.getByRole('button', { name: /Tools/ }).click()
  await expect(page).toHaveURL(/#tools$/)
  await page.getByRole('link', { name: /Mockups/ }).click()
  await expect(page).toHaveURL(/\/app\/mockups$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Mockups' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/#tools$/)
  await expect(page.locator('[data-hub-tab="tools"]')).toHaveAttribute('aria-pressed', 'true')
  await page.goBack()
  await expect(page.locator('[data-hub-tab="all"]')).toHaveAttribute('aria-pressed', 'true')
  await page.goForward()
  await expect(page.locator('[data-hub-tab="tools"]')).toHaveAttribute('aria-pressed', 'true')
})

test('dagens forside er erstattet: /home og gamle adresser sender til den nye appen (307)', async ({ request }) => {
  // full overgang 2026-10-17 (docs/lansering.md); innloggingen er den samme som før
  for (const [from, to] of [['/home', '/app/'], ['/media-lab.dc.html', '/app/'], ['/photodesign', '/app/photo-design'], ['/fellesmappe', '/app/admin#/filer/felles']]) {
    const r = await request.get(`http://localhost:${LEGACY_PORT}` + from, { maxRedirects: 0 })
    expect([from, r.status(), r.headers().location]).toEqual([from, 307, to])
  }
  expect((await request.get(`http://localhost:${LEGACY_PORT}/login`, { maxRedirects: 0 })).status()).toBe(200)
})

test('ny versjon: arbeidet lagres, «Senere» skjuler, «Oppdater nå» laster inn igjen uten tap (PLT-04)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'Samme kode på mobil')
  const errors = collectErrors(page)
  await page.addInitScript(() => sessionStorage.setItem('ml.updateCheck', '1'))
  let v = 'dev'
  await page.route('**/app/version.json*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ v }) }))
  await page.goto('/app/loop-studio?mal=week')
  await page.getByPlaceholder('Tirsdag 25. aug kl 19:00 Kveldsmat i kafeen').fill('Onsdag kl 18 Lagret før oppdatering')
  await page.getByRole('button', { name: 'Oppdater videoen' }).click()
  const fire = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await fire()
  await page.waitForTimeout(500)
  await expect(page.locator('[data-ml-update]')).toHaveCount(0)
  v = 'ny-versjon'
  const card = page.getByRole('alertdialog', { name: 'Ny versjon av Media Lab er klar' })
  // Sjekken hoppes over mens siden er opptatt eller en sjekk allerede går (treg maskin): synlig fane på nytt til kortet kommer
  const fireUntilCard = () => expect(async () => {
    await fire()
    await expect(card).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 20_000 })
  await fireUntilCard()
  await expect(card).toContainText('Arbeidet ditt er lagret.')
  await card.getByRole('button', { name: 'Senere' }).click()
  await expect(card).toHaveCount(0)
  await fire()
  await page.waitForTimeout(500)
  await expect(card).toHaveCount(0)
  // «Oppdater nå» etter at utsettelsen er over (ny side = ny utsettelse)
  await page.reload()
  await fireUntilCard()
  await card.getByRole('button', { name: 'Oppdater nå' }).click()
  await page.waitForLoadState('load')
  await expect(page.locator('[data-loop-card]')).toHaveCount(1)
  await expect(page.locator('[data-loop-card]').first()).toContainText('Lagret før oppdatering')
  expect(errors).toEqual([])
})

test('installert app: på forsiden hentes ny versjon av seg selv én gang, med arbeid åpent vises bare kortet', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'Samme kode på mobil')
  await page.addInitScript(() => {
    sessionStorage.setItem('ml.updateCheck', '1')
    const real = window.matchMedia.bind(window)
    window.matchMedia = (q) => (q.includes('display-mode') ? { ...real('all'), matches: true, media: q } as MediaQueryList : real(q))
  })
  await page.route('**/app/version.json*', (r) => r.fulfill({ json: { v: 'ny' } }))
  let loads = 0
  page.on('load', () => loads++)
  const card = page.locator('[data-ml-update]')
  // testsiden er alltid «gammel»: én omlasting, deretter kortet (aldri en løkke)
  await page.goto('/app/')
  await expect(card).toBeVisible()
  expect(loads).toBe(2)
  await page.evaluate(() => sessionStorage.removeItem('ml.update.auto'))
  await page.goto('/app/photo-design')
  await expect(card).toBeVisible()
  await page.waitForTimeout(500)
  expect(loads).toBe(3)
})

test('et verktøy som ikke kunne lastes, repareres ved å hente filene på nytt (PLT-05)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'Samme kode på mobil')
  let n = 0
  await page.route('**/src/features/mockups/Mockups.tsx*', (r) => (n++ === 0 ? r.abort() : r.continue()))
  await page.goto('/app/mockups')
  await expect(page.getByRole('heading', { level: 1, name: 'Mockups' })).toBeVisible({ timeout: 15000 })
  expect(n).toBeGreaterThan(1)
  expect(await page.evaluate(() => sessionStorage.getItem('medialab.heal'))).toBe('1')
  // bare i denne siden: ingenting er lagret, så neste sidelasting kan reparere seg selv
  expect(await page.evaluate(() => Object.keys(sessionStorage))).not.toContain('medialab.heal')
  await page.route('**/app/tom-side.html', (r) => r.fulfill({ contentType: 'text/html', body: '<p>tom</p>' }))
  await page.goto('/app/tom-side.html')
  expect(await page.evaluate(() => sessionStorage.getItem('medialab.heal'))).toBeNull()
})

test('web-app: manifest og ikoner, kortet ved installasjonsprompt, «Ikke nå» i 14 dager (PLT-07)', async ({ page, request }, info) => {
  // Safari/iPhone har ikke installasjonsprompten (beforeinstallprompt), så kortet kan ikke vises der; iPhone-oppsettet
  // setter dessuten «Ikke nå» på forhånd så kortet ikke dekker andre tester. Manifestet kontrolleres i Chromium-kjøringene.
  test.skip(!!process.env.ML_WEBKIT, 'beforeinstallprompt finnes ikke i Safari/WebKit')
  const m = await (await request.get('/app/manifest.webmanifest')).json() as { start_url: string; scope: string; icons: { src: string }[] }
  expect([m.start_url, m.scope]).toEqual(['/app/', '/'])
  for (const i of m.icons) expect((await request.get(i.src)).headers()['content-type']).toBe('image/png')
  await page.addInitScript(() => {
    // Nettleserens installasjonsprompt kan ikke utløses i en test; samme hendelse sendes med en registrert prompt().
    addEventListener('load', () => {
      const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt(): void; userChoice: Promise<unknown> }
      e.prompt = () => { (window as { prompted?: number }).prompted = ((window as { prompted?: number }).prompted ?? 0) + 1 }
      e.userChoice = Promise.resolve({ outcome: 'dismissed' })
      dispatchEvent(e)
    })
  })
  await page.goto('/app/')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/app/manifest.webmanifest')
  const card = page.getByRole('dialog', { name: 'Media Lab som web-app' })
  await expect(card).toBeVisible({ timeout: 6000 })
  await expect(card).toContainText('Åpne Media Lab i eget vindu')
  // forsiden er lys til brukeren velger mørk, og kortet følger den
  const shade = (c: typeof card) => c.evaluate((n) => { const [r = 0, g = 0, b = 0] = (getComputedStyle(n).backgroundColor.match(/[\d.]+/g) ?? []).map(Number); return (r + g + b) / 3 })
  expect(await shade(card), 'lyst kort på lys forside').toBeGreaterThan(190)
  await page.waitForTimeout(400)
  await page.screenshot({ path: info.outputPath('pwa-lys.png') })
  await card.getByRole('button', { name: 'Åpne i web-app' }).click()
  expect(await page.evaluate(() => (window as { prompted?: number }).prompted)).toBe(1)
  await expect(card).toBeHidden()
  // avbrutt installasjon = «Ikke nå»: ikke vist igjen etter ny innlasting
  await page.reload()
  await page.waitForTimeout(3500)
  await expect(card).toBeHidden()
  // etter 14 dager vises det igjen, også i mørk visning og på engelsk
  await page.evaluate(() => { localStorage.setItem('medialab.pwa.later', String(Date.now() - 15 * 864e5)) })
  await page.getByRole('button', { name: 'Bytt mellom lys og mørk' }).click()
  await page.getByRole('button', { name: 'EN' }).click()
  await page.reload()
  const en = page.getByRole('dialog', { name: 'Media Lab as a web app' })
  await expect(en).toBeVisible({ timeout: 6000 })
  expect(await shade(en), 'mørkt kort på mørk forside').toBeLessThan(60)
  await page.waitForTimeout(400)
  await page.screenshot({ path: info.outputPath('pwa-mork-en.png') })
  await en.getByRole('button', { name: 'Not now' }).click()
  await expect(en).toBeHidden()
  expect(Number(await page.evaluate(() => localStorage.getItem('medialab.pwa.later')))).toBeGreaterThan(Date.now() - 60_000)
})

test('fast topplinje: tilbakeknappen blir stående og verktøynavnet vises lite ved rulling (PLT-09)', async ({ page }, info) => {
  await page.goto('/app/photo-design')
  const big = page.locator('[data-ml-title]')
  await expect(big).toHaveText('Photo Design')
  const small = page.locator('[data-ml-small-title]')
  await expect(small).toHaveCSS('opacity', '0')
  // rull siden (musehjul på PC; mobil-WebKit har ikke musehjul, der rulles siden som med fingeren)
  if (info.project.name === 'mobil') await page.evaluate(() => scrollBy(0, 600))
  else await page.mouse.wheel(0, 600)
  await expect(small).toHaveCSS('opacity', '1')
  await expect(small).toHaveText('Photo Design')
  const back = page.getByRole('link', { name: /Media Lab/ })
  const box = await back.boundingBox()
  expect(box && box.y).toBeLessThan(40)
  const tb = await small.boundingBox()
  expect(tb && box && tb.x).toBeGreaterThan(box!.x + box!.width)
  expect(Number(await big.evaluate((n) => (n as HTMLElement).style.opacity))).toBeLessThan(0.5)
  await page.screenshot({ path: info.outputPath('topplinje-rullet.png') })
  // tilbake til toppen: alt som før
  await page.evaluate(() => scrollTo(0, 0))
  await expect(small).toHaveCSS('opacity', '0')
  await expect(big).toHaveCSS('opacity', '1')
  // Loop Studio har egen linje: én tilbakeknapp, og den lille tittelen virker der også
  await page.goto('/app/loop-studio')
  await expect(page.locator('[data-ml-title]')).toBeVisible()
  await expect(page.getByRole('link', { name: /Media Lab$/ }).filter({ visible: true })).toHaveCount(1)
  // verktøylinjen fjernes på forsiden
  await page.goto('/app/')
  await expect(page.locator('[data-ml-small-title]')).toHaveCount(0)
})

test('forhåndslasting: verktøyet hentes når pekeren eller fokus treffer kortet, før klikket (PLT-08)', async ({ page }, info) => {
  await page.goto('/app/')
  await expect(page.getByRole('heading', { level: 1, name: 'Media Lab' })).toBeVisible()
  const loaded = (name: string) => page.evaluate((n) => performance.getEntriesByType('resource').some((e) => e.name.includes(n)), name)
  expect(await loaded('features/loop-studio/LoopStudio')).toBe(false)
  const card = page.getByRole('link', { name: /Loop Studio/ })
  if (info.project.name === 'mobil') await card.focus()
  else await card.hover()
  await expect.poll(() => loaded('features/loop-studio/LoopStudio')).toBe(true)
  // ingenting åpnes før klikket
  await expect(page).toHaveURL(/\/app\/$/)
})
