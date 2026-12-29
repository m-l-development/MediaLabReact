import { defineConfig, devices } from '@playwright/test'
import { APP_PORT, CSP_PORT, LEGACY_PORT } from './e2e/ports'

/**
 * Nettlesertester (docs/testing.md): den nye appen (/app/) og – til visuell sammenligning – dagens app.
 * Begge kjøres lokalt uten backend (som `npm run dev` uten .env.local): den nye appen på en egen testserver (5181,
 * ML_TEST_NO_BACKEND=1), så testene aldri når connecthub-dev selv om .env.local finnes, og dev-serveren på 5180 er urørt.
 *
 * Arbeidere (Q-07, målt 2026-12-03): alle testene deler ÉN
 * utviklingsserver (Vite + React Compiler, uten bunting: hver side henter flere hundre moduler). Med 6 arbeidere blir
 * serveren og maskinen flaskehalsen, og sidene når ikke å laste innen testenes tidsgrenser. Standard og maks er 2.
 * Flere enn 2 stoppes i globalSetup (e2e/warmup.ts) med en tydelig feil, med mindre ML_E2E_ALLOW_WORKERS=1 (bare til måling).
 *
 * Porter: ML_E2E_PORT / ML_E2E_LEGACY_PORT / ML_E2E_CSP_PORT (standard 5181 / 5190 / 4180), så hvert arbeidstre kan
 * bruke egne porter. ML_E2E_ONLY_APP=1 starter bare appserveren og hopper over de to testfilene som trenger de andre
 * (csp.spec.ts og platform.spec.ts) – de står da som «ikke kjørt», ikke som bestått.
 */
export const MAX_WORKERS = 2
const ONLY_APP = process.env.ML_E2E_ONLY_APP === '1'

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  globalSetup: './e2e/warmup.ts',
  fullyParallel: false,
  workers: MAX_WORKERS,
  retries: 0,
  reporter: [['list']],
  ...(ONLY_APP ? { testIgnore: ['**/csp.spec.ts', '**/platform.spec.ts'] } : {}),
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobil', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    // alltid en fersk server (en gjenbrukt server kan ha utdaterte moduler etter mange endringer)
    { command: `npx vite --config e2e/vite.e2e.config.ts --port ${APP_PORT} --strictPort`, url: `http://localhost:${APP_PORT}/app/`, reuseExistingServer: false, timeout: 120000, env: { ML_TEST_NO_BACKEND: '1' } },
    ...(ONLY_APP ? [] : [
      // Dagens app på en egen, fast port (5173 kan være opptatt av andre prosjekter).
      { command: `npx vite --port ${LEGACY_PORT} --strictPort`, cwd: '../media-lab', url: `http://localhost:${LEGACY_PORT}/login`, reuseExistingServer: false, timeout: 120000 },
      // Bygget appen for CSP-testen (e2e/csp.spec.ts): samme byggeprosess som produksjon, men med utviklingsunntaket
      // «uten backend» (NODE_ENV og mode development, så React er i utviklingsutgave), så verktøyene kan åpnes uten innlogging. Bygges på nytt ved hver kjøring.
      { command: `npx vite build --mode development --outDir dist-csp --logLevel error && npx vite preview --outDir dist-csp --port ${CSP_PORT} --strictPort`, url: `http://localhost:${CSP_PORT}/app/`, reuseExistingServer: false, timeout: 240000, env: { NODE_ENV: 'development', ML_TEST_NO_BACKEND: '1' } },
    ]),
  ],
})
