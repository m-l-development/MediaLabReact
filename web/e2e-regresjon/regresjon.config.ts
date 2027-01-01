import { defineConfig, devices } from '@playwright/test'

/**
 * Regresjonsporten for editoren (EDITOR trinn 0, plan/editor.md §6). Egen konfigurasjon og egen mappe, fordi
 * piksel-hashene er knyttet til maskin og nettleser (fasiten lagres per «nettleser-plattform») og ikke skal kjøres i CI
 * sammen med de vanlige nettlesertestene. Bare én utviklingsserver (ingen media-lab-server eller CSP-bygg), på egen port:
 *   npx playwright test -c e2e-regresjon/regresjon.config.ts                    (Chromium og WebKit)
 *   npx playwright test -c e2e-regresjon/regresjon.config.ts --project=chromium
 * I en skyøkt (Linux) har fasiten nøkkelen «chromium-linux»: ML_CHROMIUM=/opt/pw-browsers/chromium foran kommandoen.
 * Miljøvariabler: ML_CHROMIUM (en Chromium som ligger der fra før), ML_REG_PORT (standard 5183), REG_UPDATE=1 (skriv ny fasit), REG_PNG_DIR / REG_REF_DIR (skisser og
 * avvikskart), REG_PNG_FULL=1 (bildene i full størrelse), REG_GPU=1 / REG_CHROME_ARGS (bare til måling av variasjon), REG_BASE (grenen vakttesten sammenligner mot, standard connecthub), REG_MALING=1 (Thumbnail-flytt).
 */
/**
 * Fast tekstkontrast og gamma (2026-12-04). Uten disse henter Chromium dem fra Windows (DirectWrite/ClearType for
 * skjermen), og maskinen har tre skjermprofiler med ulik kontrast (50/200/300). Da skjermoppsettet endret seg, endret
 * kantutjevningen av all tekst seg (540 avvik på connecthub uten kodeendring). Med flaggene er tekstrasteriseringen lik
 * uansett skjerm. Fasiten lagrer en rasteriseringsprobe; avviker den, stopper porten med «INKOMPATIBELT MILJØ».
 */
const TEXT_ARGS = ['--text-contrast=50', '--text-gamma=2.2']
const PORT = Number(process.env.ML_REG_PORT || 5183)

export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/regresjon',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 40 * 60_000,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off' },
  projects: [
    // Uten GPU: lerretene tegnes av Skia i programvare. Med GPU-akselerert 2D-lerret ga samme kode en annen kantutjevning
    // av tekst etter en lang kjøring (målt 2026-12-03: 540 avvik uten kodeendring), trolig når GPU-prosessen faller tilbake.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, launchOptions: { ...(process.env.ML_CHROMIUM ? { executablePath: process.env.ML_CHROMIUM } : {}), args: [...TEXT_ARGS, ...(process.env.REG_GPU === '1' ? [] : ['--disable-gpu', '--disable-accelerated-2d-canvas']), ...(process.env.REG_CHROME_ARGS ? process.env.REG_CHROME_ARGS.split(' ') : [])] } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    { command: `npx vite --port ${PORT} --strictPort`, cwd: '..', url: `http://localhost:${PORT}/app/`, reuseExistingServer: false, timeout: 120_000, env: { ML_TEST_NO_BACKEND: '1' } },
  ],
})
