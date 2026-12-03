import fs from 'node:fs'
import path from 'node:path'
import { transform } from 'lightningcss'
import { describe, expect, it } from 'vitest'

/**
 * Vakt (TEKST-tillegget 2026-12-03): produksjonsbygget minifiserer CSS med Lightning CSS (Vite 8). Fontpopupens
 * oppsett i Thumbnail/Photo/Campaign (`.fp-fit`, popupen i <body>) må overleve minifiseringen.
 *
 * Rotårsaken til feilen eieren så: `*:has(.fp-pop) { backdrop-filter: none !important; -webkit-backdrop-filter: none
 * !important }` (app-fontpicker.css, 81b3407) blir til bare `-webkit-backdrop-filter:none!important` i bygget, så
 * panelets `backdrop-filter` ble stående og panelet ble referanseboks for popupen (position: fixed). I dev-serveren
 * (uminifisert) skjedde det ikke. `.fp-fit` er derfor ikke avhengig av den regelen (popupen ligger i <body>).
 */
const dir = import.meta.dirname
const min = (file: string) =>
  transform({ filename: file, code: fs.readFileSync(path.join(dir, file)), minify: true }).code.toString()

describe('fontpopupens CSS etter minifisering (som i produksjonsbygget)', () => {
  const app = min('app-fontpicker.css')
  const base = min('FontPicker.css')
  const quick = transform({ filename: 'q.css', code: fs.readFileSync(path.join(dir, '../text/text-quickbar.css')), minify: true }).code.toString()

  it('popupen er position: fixed og har egen bakgrunn', () => {
    expect(base).toMatch(/\.fp-pop\{[^}]*position:fixed/)
  })

  it('.fp-fit: innholdstilpasset høyde, listen og panelene fyller resten, kategoriene brytes', () => {
    expect(app).toMatch(/\.fp-pop\.fp-fit\{[^}]*height:auto!important/)
    expect(app).toMatch(/\.fp-pop\.fp-fit>\.fp-list,\.fp-pop\.fp-fit>\.fp-pane\{[^}]*flex:auto/)
    expect(app).toMatch(/\.fp-pop\.fp-fit>\.fp-list,\.fp-pop\.fp-fit>\.fp-pane\{[^}]*min-height:0/)
    expect(app).toMatch(/\.fp-pop\.fp-fit>\.fp-list,\.fp-pop\.fp-fit>\.fp-pane\{[^}]*height:auto/)
    // høye vinduer: kategoriene brytes (Vite-bygget skriver medieregelen som «height>=800px»)
    expect(app).toMatch(/@media \((min-height:800px|height>=800px)\)\{\.fp-pop\.fp-fit>\.fp-cats\{[^}]*flex-wrap:wrap/)
    expect(app).toMatch(/aria-disabled=true\][^{]*\{[^}]*cursor:help/)
    expect(quick).toMatch(/\.fp-quick\{[^}]*display:flex/)
  })

  it('KARAKTERISERING: den gamle omveien mister den uprefiksede backdrop-filter i bygget (Motion/Loop er avhengige av den)', () => {
    // Endres dette (ny Lightning CSS), kan omveien ha begynt å virke igjen – vurder da Motion/Loop på nytt.
    const has = app.match(/:has\(\.fp-pop\)\{[^}]*\}/)?.[0] ?? ''
    expect(has).toContain('-webkit-backdrop-filter:none!important')
    expect(has).not.toMatch(/[;{]backdrop-filter:none/)
  })
})
