import { bounds, changeFormat } from '../photo-design/engine/layout'
import type { Format, PdDoc, PdLayer } from '../photo-design/engine/model'

/**
 * Formattilpasning for kampanjesider: Photo Designs `changeFormat` (kant-til-kant strekkes, lag inntil en kant blir der,
 * resten flyttes forholdsmessig og skaleres likt), deretter en komposisjonskontroll:
 * - innhold som havner utenfor det sikre området (marg 4 % av korteste side) trekkes inn;
 * - tekst som er bredere enn det sikre området, gjøres mindre til den får plass;
 * - går formatet fra liggende til stående (eller omvendt), får titteltekst større plass (opptil 1,35 ×) når det er rom.
 * Bakgrunner og lag som dekker hele flaten røres ikke. Originalsiden endres aldri (ny side lages av kallet).
 */
export function adaptFormat(d: PdDoc, f: Pick<Format, 'w' | 'h'>): PdDoc {
  const { doc } = changeFormat(d, f, null, null)
  const m = Math.round(Math.min(f.w, f.h) * 0.04)
  const safe = { x0: m, y0: m, x1: f.w - m, y1: f.h - m }
  const fromWide = d.w > d.h * 1.15
  const toTall = f.h > f.w * 1.15
  const turn = fromWide && toTall
  const big = doc.layers.filter((L) => L.type === 'text').reduce((a, L) => Math.max(a, L.type === 'text' ? L.size : 0), 0)
  const fix = (L: PdLayer): PdLayer => {
    const b = bounds([L])
    const full = b.x0 <= 1 && b.y0 <= 1 && b.x1 >= f.w - 1 && b.y1 >= f.h - 1
    if (full || L.hidden) return L
    let o = { ...L } as PdLayer
    if (o.type === 'text') {
      // titteltekst: litt større når et smalt format blir høyt (mer luft i høyden), men aldri bredere enn det sikre området
      if (turn && o.size >= big * 0.9) o = { ...o, size: o.size * 1.2 }
      for (let i = 0; i < 12; i++) {
        const w = bounds([o]).x1 - bounds([o]).x0
        if (w <= safe.x1 - safe.x0) break
        o = { ...o, size: o.size * 0.9 }
      }
    } else {
      // former og bilder som er større enn det sikre området (men ikke kant til kant), skaleres ned likt
      const bw = b.x1 - b.x0
      const bh = b.y1 - b.y0
      const edge = b.x0 <= 1 || b.x1 >= f.w - 1 || b.y0 <= 1 || b.y1 >= f.h - 1
      if (!edge && (bw > safe.x1 - safe.x0 || bh > safe.y1 - safe.y0)) {
        const k = Math.min((safe.x1 - safe.x0) / bw, (safe.y1 - safe.y0) / bh)
        const r = o as PdLayer & { w?: number; h?: number }
        if (typeof r.w === 'number' && typeof r.h === 'number') o = { ...o, w: r.w * k, h: r.h * k } as PdLayer
      }
    }
    // inn i det sikre området (lag som ligger inntil en kant med vilje, f.eks. bånd, blir liggende)
    const nb = bounds([o])
    const touch = nb.x0 <= 1 || nb.x1 >= f.w - 1 || nb.y0 <= 1 || nb.y1 >= f.h - 1
    if (!touch || o.type === 'text') {
      let dx = 0
      let dy = 0
      if (nb.x1 - nb.x0 <= safe.x1 - safe.x0) {
        if (nb.x0 < safe.x0) dx = safe.x0 - nb.x0
        else if (nb.x1 > safe.x1) dx = safe.x1 - nb.x1
      }
      if (nb.y1 - nb.y0 <= safe.y1 - safe.y0) {
        if (nb.y0 < safe.y0) dy = safe.y0 - nb.y0
        else if (nb.y1 > safe.y1) dy = safe.y1 - nb.y1
      }
      if (dx || dy) o = { ...o, x: o.x + dx, y: o.y + dy }
    }
    return o
  }
  return { ...doc, layers: doc.layers.map(fix), back: doc.back ? { ...doc.back, layers: doc.back.layers.map(fix) } : (doc.back ?? null) }
}
