import fs from 'node:fs'
import path from 'node:path'
import browserslist from 'browserslist'
import { browserslistToTargets, transform } from 'lightningcss'
import { describe, expect, it } from 'vitest'

/**
 * Vakt (2026-12-03): fontpopupen er position: fixed, og app-fontpicker.css slår av backdrop-filter/filter/contain/
 * will-change på foreldrene mens den er åpen (`*:has(.fp-pop)`), ellers blir et panel referanseboks og popupen havner
 * inni panelet. Produksjonsbygget minifiserer CSS med Lightning CSS (Vite 8). Med både `backdrop-filter` og
 * `-webkit-backdrop-filter` beholdt minifiseringen bare den prefiksede, så regelen virket ikke i Chromium/Firefox.
 * Her minifiseres filen slik bygget gjør (med og uten nettlesermål), og den uprefiksede egenskapen må være med.
 */
const css = fs.readFileSync(path.join(import.meta.dirname, 'app-fontpicker.css'))
const targets = browserslistToTargets(browserslist(['chrome 107', 'edge 107', 'firefox 104', 'safari 16']))
const rule = (out: string) => out.match(/:has\(\.fp-pop\)\{[^}]*\}/)?.[0] ?? ''

describe('fontpopupens omvei (*:has(.fp-pop)) etter minifisering', () => {
  for (const [name, t] of [['uten mål', undefined], ['med nettlesermål (som Vite-bygget)', targets]] as const) {
    it(name, () => {
      const r = rule(transform({ filename: 'app-fontpicker.css', code: css, minify: true, ...(t ? { targets: t } : {}) }).code.toString())
      expect(r, 'regelen finnes').not.toBe('')
      // den uprefiksede egenskapen (Chromium, Firefox) må overleve
      expect(r).toMatch(/[{;]backdrop-filter:none!important/)
      expect(r).toContain('filter:none!important')
      expect(r).toContain('contain:none!important')
      expect(r).toContain('will-change:auto!important')
    })
  }
})
