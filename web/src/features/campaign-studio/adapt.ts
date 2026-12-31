import { isFront } from '../photo-design/engine/front'
import { carryCrop, type Dims } from '../../shared/image/focus'
import { bounds, changeFormat } from '../photo-design/engine/layout'
import type { Format, ImageLayer, PdDoc, PdLayer } from '../photo-design/engine/model'

/**
 * Formattilpasning for kampanjesider: Photo Designs `changeFormat` (kant-til-kant strekkes, lag inntil en kant blir der,
 * resten flyttes forholdsmessig og skaleres likt), deretter en komposisjonskontroll:
 * - innhold som havner utenfor det sikre området (marg 4 % av korteste side) trekkes inn;
 * - tekst som er bredere enn det sikre området, gjøres mindre til den får plass;
 * - går formatet fra liggende til stående (eller omvendt), får titteltekst større plass (opptil 1,35 ×) når det er rom.
 * Bakgrunner og lag som dekker hele flaten røres ikke. Originalsiden endres aldri (ny side lages av kallet).
 * Bilder der feltet får en annen form, beholder zoom og motivpunkt (F-03, `keepCrop`); `opt.dims` gir størrelsen på
 * lastede bilder (eldre lag uten srcW/srcH). Ukjent størrelse: utsnittet beholdes som før.
 */
export function adaptFormat(d: PdDoc, f: Pick<Format, 'w' | 'h'>, opt: { dims?: ((src: string) => Dims | null | undefined) | null } = {}): PdDoc {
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
  // F-03: changeFormat skalerer kant-til-kant-bilder ulikt i x og y; utsnittet regnes om fra det gamle feltet
  const was = new Map<string, ImageLayer>()
  for (const L of [...d.layers, ...(d.back?.layers ?? [])]) if (L.type === 'image' && L.src) was.set(L.id, L)
  const keepCrop = (L: PdLayer): PdLayer => {
    const O = L.type === 'image' ? was.get(L.id) : undefined
    if (!O || L.type !== 'image' || !O.w || !O.h || !L.h) return L
    if (Math.abs(Math.abs(L.w / L.h) / Math.abs(O.w / O.h) - 1) < 1e-9) return L
    return { ...L, ...carryCrop(O, { w: L.w, h: L.h }, opt.dims) }
  }
  // tekstens bakgrunnsboks følger skriftstørrelsen (changeFormat skalerer den ikke)
  const size0 = new Map<string, number>()
  for (const L of [...d.layers, ...(d.back?.layers ?? [])]) if (L.type === 'text' && L.hl && L.size > 0) size0.set(L.id, L.size)
  const keepBox = (L: PdLayer): PdLayer => {
    const was0 = size0.get(L.id)
    if (L.type !== 'text' || !L.hl || !was0) return L
    const k = L.size / was0
    return { ...L, hl: { ...L.hl, px: L.hl.px * k, py: L.hl.py * k, r: L.hl.r * k } }
  }
  // et annet format: tittelen flytter seg i forhold til motivet, så teksten legges foran bildet (alltid lesbar)
  const far = Math.abs(doc.w / doc.h / (d.w / d.h) - 1) > 0.02
  const lift = (L: PdLayer): PdLayer => (far && isFront(L) && L.src ? { ...L, src: null } : L)
  const out = (L: PdLayer): PdLayer => lift(keepBox(keepCrop(fix(L))))
  return { ...doc, layers: doc.layers.map(out), back: doc.back ? { ...doc.back, layers: doc.back.layers.map(out) } : (doc.back ?? null) }
}
