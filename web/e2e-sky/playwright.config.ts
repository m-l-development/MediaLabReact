import { defineConfig, devices } from '@playwright/test'

/**
 * Skyprosjekter (Campaign) i nettleser med to brukere og flere «PC-er» mot en lokal database i minnet (vite.config.ts her).
 * Kjør: npx playwright test -c e2e-sky/playwright.config.ts  (ML_CHROMIUM = egen Chromium-fil når Playwrights ikke er installert)
 */
const PORT = Number(process.env.ML_SKY_PORT || 5187)
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: '../test-results/sky',
  fullyParallel: true,
  workers: 2,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off', ...(process.env.ML_CHROMIUM ? { launchOptions: { executablePath: process.env.ML_CHROMIUM } } : {}) },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: { command: `npx vite --config e2e-sky/vite.config.ts --port ${PORT} --strictPort`, cwd: '..', url: `http://localhost:${PORT}/app/`, reuseExistingServer: false, timeout: 120000, env: { ML_TEST_NO_BACKEND: '1', ML_SKY_PORT: String(PORT) } },
})
