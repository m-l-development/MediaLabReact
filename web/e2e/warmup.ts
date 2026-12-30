import fs from 'node:fs'
import path from 'node:path'
import type { FullConfig } from '@playwright/test'
import { APP_PORT } from './ports'

/**
 * Utviklingsserveren kompilerer (React Compiler) hver fil ved første besøk, og med mange tester samtidig
 * tar det over 5 s per verktøy. Her hentes alle kildefilene én gang før testene starter
 * (ikke src/test: testoppsettet ville fått Vite til å optimalisere på nytt og laste sidene om igjen).
 */
export default async function warmup(config: FullConfig) {
  // Q-07: flere enn MAX_WORKERS arbeidere mot én utviklingsserver gir tidsavbrudd som ikke er feil i appen (playwright.config.ts)
  const max = 2
  if (config.workers > max && process.env.ML_E2E_ALLOW_WORKERS !== '1') {
    throw new Error(`Nettlesertestene kjøres med høyst ${max} arbeidere (fikk ${config.workers}). Med flere deler alle én utviklingsserver, og sidene får tidsavbrudd (Q-07). Bruk --workers=1 eller 2, eller ML_E2E_ALLOW_WORKERS=1 bare til måling.`)
  }
  const root = path.resolve(import.meta.dirname, '../src')
  const files: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) {
        if (e.name !== 'test') walk(p)
      } else if (/\.(tsx?|css)$/.test(e.name) && !/\.(test\.tsx?|d\.ts)$/.test(e.name)) files.push(path.relative(root, p).split(path.sep).join('/'))
    }
  }
  walk(root)
  const queue = [...files]
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let f = queue.shift(); f; f = queue.shift()) await fetch(`http://localhost:${APP_PORT}/app/src/${f}`).then((r) => r.arrayBuffer())
    }),
  )
}
