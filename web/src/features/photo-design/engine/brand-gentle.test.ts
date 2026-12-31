import { describe, expect, it } from 'vitest'
import { loadLibrary } from '../../../test/gamle-maler'
import { applyScheme, brandScheme } from './palette'
import type { PdDoc } from './model'

/**
 * Malprofilen PÅ skal være skånsom (2026-12): «Menighetens profil» tidligere gjorde profilens hovedfarge til bakgrunn og
 * alle mettede farger til én – lyse, fargerike maler ble mørke og nesten tofargede. Nå: bakgrunn og nøytrale farger
 * beholdes, malens mettede farger (opptil tre) får profilens farger, og AV gir originalen tilbake.
 */
const HEX = /^#[0-9a-f]{6}$/i
const rgb = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const }
const luma = (h: string) => { const [r, g, b] = rgb(h); return 0.299 * r + 0.587 * g + 0.114 * b }
const chroma = (h: string) => { const [r, g, b] = rgb(h); return (Math.max(r, g, b) - Math.min(r, g, b)) / 255 }
/** Bakgrunnen slik den ser ut: en form over hele flaten, ellers dokumentets bakgrunn. */
const bgOf = (d: PdDoc) => {
  const f = d.layers.find((L) => L.type === 'shape' && !L.hidden && HEX.test(L.fill) && L.w >= d.w - 2 && L.h >= d.h - 2 && (L.op ?? 1) >= 0.9)
  return f && f.type === 'shape' ? f.fill : d.bg
}
const colors = (d: PdDoc) => d.layers.map((L) => (L.type === 'text' ? [L.color, L.strokeC] : L.type === 'shape' ? [L.fill, L.fill2, L.strokeC] : L.type === 'glow' ? [L.color] : []))
// en mørk profil (som den som gjorde malene mørke): mørk blå, mørk grønn, gull
const DARK = brandScheme({ primary: '#102a4c', secondary: '#1f4d3a', accent: '#c9a227' })

describe('malprofil PÅ er skånsom', () => {
  it('alle Photo-malene: lys forblir lys, mørk forblir mørk, nøytrale farger røres ikke, AV gir originalen tilbake', async () => {
    const bad: string[] = []
    for (const t of await loadLibrary()) {
      const on = applyScheme(t.doc, DARK)
      const b0 = bgOf(t.doc), b1 = bgOf(on)
      if (HEX.test(b0 ?? '') && chroma(b0 as string) < 0.2 && b1 !== b0) bad.push(`${t.id}: nøytral bakgrunn endret ${b0} → ${b1}`)
      if (HEX.test(b0 ?? '') && HEX.test(b1 ?? '') && luma(b0 as string) > 170 && luma(b1 as string) < 90) bad.push(`${t.id}: lys mal ble mørk`)
      // nøytrale tekst- og flatefarger (ikke mettede) beholdes, unntatt der lesbarheten måtte sikres
      const c0 = colors(t.doc).flat(), c1 = colors(on).flat()
      const neutralChanged = c0.filter((c, i) => typeof c === 'string' && HEX.test(c) && chroma(c) < 0.2 && c1[i] !== c).length
      if (neutralChanged > 2) bad.push(`${t.id}: ${neutralChanged} nøytrale farger endret`)
      // tilbake til AV: nøyaktig malens farger
      const off = applyScheme(on, null)
      if (JSON.stringify(colors(off)) !== JSON.stringify(colors(t.doc)) || off.bg !== t.doc.bg) bad.push(`${t.id}: AV gir ikke originalen tilbake`)
    }
    expect(bad).toEqual([])
  }, 60_000)

  it('malens fargevariasjon beholdes: to ulike mettede farger blir to ulike profilfarger', async () => {
    const lib = await loadLibrary()
    let checked = 0
    for (const t of lib) {
      const c0 = colors(t.doc).flat()
      const c1 = colors(applyScheme(t.doc, DARK)).flat()
      const idx = c0.flatMap((c, i) => (typeof c === 'string' && HEX.test(c) && chroma(c) >= 0.2 ? [i] : []))
      if (new Set(idx.map((i) => (c0[i] as string).toLowerCase())).size < 2) continue
      // de mettede fargene blir minst to ulike farger (ikke slått sammen til én)
      expect(new Set(idx.map((i) => c1[i])).size, t.id).toBeGreaterThanOrEqual(2)
      checked++
    }
    expect(checked).toBeGreaterThan(20)
  })
})
