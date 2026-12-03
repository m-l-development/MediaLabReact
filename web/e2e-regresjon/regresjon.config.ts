import { defineConfig, devices } from '@playwright/test'

/**
 * Regresjonsporten for editoren (EDITOR trinn 0, plan/editor.md §6). Egen konfigurasjon og egen mappe, fordi
 * piksel-hashene er knyttet til maskin og nettleser (fasiten lagres per «nettleser-plattform») og ikke skal kjøres i CI
 * sammen med de vanlige nettlesertestene. Bare én utviklingsserver (ingen media-lab-server eller CSP-bygg), på egen port:
 *   npx playwright test -c e2e-regresjon/regresjon.config.ts                    (Chromium og WebKit)
 *   npx playwright test -c e2e-regresjon/regresjon.config.ts --project=chromium
 * Miljøvariabler: ML_REG_PORT (standard 5183), REG_UPDATE=1 (skriv ny fasit), REG_PNG_DIR / REG_REF_DIR (skisser og
 * avvikskart), REG_BASE (grenen vakttesten sammenligner mot, standard connecthub), REG_MALING=1 (Thumbnail-flytt).
 */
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
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    { command: `npx vite --port ${PORT} --strictPort`, cwd: '..', url: `http://localhost:${PORT}/app/`, reuseExistingServer: false, timeout: 120_000, env: { ML_TEST_NO_BACKEND: '1' } },
  ],
})
