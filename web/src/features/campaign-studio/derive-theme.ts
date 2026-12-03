import { fontByName } from '../../shared/fonts/catalog'
import { fillOn } from '../../shared/fill/fill'
import { bounds } from '../photo-design/engine/layout'
import type { PdDoc, PdLayer, TextLayer } from '../photo-design/engine/model'
import { THEMES, type Theme, type TplDeco, type TplRef } from './themes'

/**
 * Identiteten (temaet) en mal gir: farger (bakgrunn, tekst, støtte – samme roller som Photos fargevalg), fonter for
 * overskrift og brødtekst (fra malens tekster etter størrelse), bakgrunnens stil (gradient, vignett, fyll) og malens
 * pynt (bånd, rammer og små former ved kantene). Brukeren velger mal, ikke tema: temaet følger malen.
 * Rent: samme mal gir samme tema. Malens egne lag og farger endres aldri.
 */
const HEX = /^#[0-9a-f]{6}$/i

function rgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
export function luma(h: string): number {
  const [r, g, b] = rgb(h)
  return 0.299 * r + 0.587 * g + 0.114 * b
}
function sat(h: string): number {
  const [r, g, b] = rgb(h).map((v) => v / 255) as [number, number, number]
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  const d = mx - mn
  return d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
}
const dist = (a: string, b: string): number => {
  const A = rgb(a)
  const B = rgb(b)
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2])
}
const font = (name: string | undefined, fb: string): string => (name && fontByName(name) ? (fontByName(name)?.name as string) : fb)

/** En fylt, dekkende firkant (ikke en fri form/sti: der sier den omsluttende boksen ingenting om flaten). */
const solidRect = (L: PdLayer, minOp = 0.9): L is Extract<PdLayer, { type: 'shape' }> =>
  L.type === 'shape' && !L.hidden && L.kind !== 'path' && !L.path && HEX.test(L.fill) && (L.op ?? 1) >= minOp && !((L.rot ?? 0) % 180)

/** Flaten som dekker hele malen (nederste fylte firkant), ellers null. */
function fullShape(d: PdDoc): PdLayer | null {
  for (const L of d.layers) {
    if (!solidRect(L) || L.poly) continue
    const b = bounds([L])
    if (b.x0 <= 2 && b.y0 <= 2 && b.x1 >= d.w - 2 && b.y1 >= d.h - 2) return L
  }
  return null
}

/**
 * Malens synlige fargeflater: andelen av flaten hver farge dekker (øverste dekkende firkant i et rutenett; bilder og
 * tekst teller ikke). Grunnlaget for å kjenne igjen store fargefelt som preger malen (paneler, bånd, sider).
 */
function surfaceShares(d: PdDoc, base: string): Map<string, number> {
  const N = 32
  const rects = d.layers.filter((L): L is Extract<PdLayer, { type: 'shape' | 'image' }> => solidRect(L, 0.75) || (L.type === 'image' && !L.hidden))
  const out = new Map<string, number>()
  for (let yi = 0; yi < N; yi++) for (let xi = 0; xi < N; xi++) {
    const x = ((xi + 0.5) / N) * d.w
    const y = ((yi + 0.5) / N) * d.h
    let c: string | null = base
    for (const L of rects) if (Math.abs(x - L.x) <= L.w / 2 && Math.abs(y - L.y) <= L.h / 2) c = L.type === 'shape' ? L.fill.toLowerCase() : null
    if (c) out.set(c, (out.get(c) ?? 0) + 1 / (N * N))
  }
  return out
}

/**
 * Sidens egentlige bakgrunn: en dekkende firkant over det meste av flaten (≥ 70 %, over midten) – f.eks. en lys side
 * med en mørk kant rundt – er bakgrunnen, ikke kanten under den.
 */
function pageShape(d: PdDoc, full: PdLayer | null): PdLayer | null {
  let page: PdLayer | null = null
  for (const L of d.layers) {
    if (L === full || !solidRect(L) || L.poly) continue
    if (L.w * L.h >= d.w * d.h * 0.7 && Math.abs(L.x - d.w / 2) < L.w / 2 && Math.abs(L.y - d.h / 2) < L.h / 2) page = L
  }
  return page
}

export function themeFromTemplate(doc: PdDoc, ref: TplRef): Theme {
  const texts = doc.layers.filter((L): L is TextLayer => L.type === 'text' && !L.hidden && !!String(L.text).trim())
  const bySize = [...texts].sort((a, b) => b.size - a.size)
  const head = bySize[0]
  // brødtekst: fonten flest av de andre tekstene bruker (vektet med tekstmengde)
  const votes = new Map<string, { n: number; w: number }>()
  for (const L of bySize.slice(1)) {
    const v = votes.get(L.font) ?? { n: 0, w: L.weight }
    v.n += L.text.length + 4
    votes.set(L.font, v)
  }
  const bodyF = [...votes.entries()].sort((a, b) => b[1].n - a[1].n)[0]
  const full = fullShape(doc)
  const page = pageShape(doc, full)
  const base = full && full.type === 'shape' ? full.fill : HEX.test(doc.bg ?? '') ? (doc.bg as string) : '#ffffff'
  const bg = page && page.type === 'shape' ? page.fill : base
  // tekstfarge: overskriftens farge hvis den skiller seg fra bakgrunnen, ellers en annen tekst, ellers svart/hvit
  const textCands = bySize.map((L) => L.color).filter((c) => HEX.test(c) && Math.abs(luma(c) - luma(bg)) >= 70)
  const text = textCands.find((c) => sat(c) < 0.35) ?? textCands[0] ?? (luma(bg) > 128 ? '#111111' : '#ffffff')
  // støttefarge: mettet farge som skiller seg fra bakgrunn og tekst, vektet med flate (former) og størrelse (tekst)
  // (loose: også farger nær tekstfargen – brukes når malen ikke har noen annen mettet farge)
  const score = new Map<string, number>()
  const loose = new Map<string, number>()
  const seen = new Set<string>()
  const add = (c: string | null | undefined, w: number) => {
    if (c && HEX.test(c)) seen.add(c.toLowerCase())
    if (!c || !HEX.test(c) || sat(c) < 0.2 || dist(c, bg) < 60) return
    const k = c.toLowerCase()
    loose.set(k, (loose.get(k) ?? 0) + w)
    if (dist(c, text) >= 60) score.set(k, (score.get(k) ?? 0) + w)
  }
  for (const L of doc.layers) {
    if (L.hidden || L === full || L === page) continue
    if (L.type === 'shape') {
      add(L.fill, Math.sqrt(L.w * L.h))
      if (L.strokeW > 0) add(L.strokeC, L.strokeW * 20)
      add(L.fill2, Math.sqrt(L.w * L.h) / 2)
    } else if (L.type === 'text') {
      add(L.color, L.size * 2)
      if (L.barColor) add(L.barColor, L.size)
      if (L.hl) add(L.hl.c, L.size)
    } else if (L.type === 'glow') add(L.color, 50)
  }
  // malens største mettede fargefelt (panel, bånd, side – ikke hele flaten): det som gir malen fargepreget
  // (et stort nøytralt felt, f.eks. en lys flate på farget bakgrunn, teller når det dekker minst en firedel)
  const shares = [...surfaceShares(doc, base.toLowerCase()).entries()].filter(([c]) => dist(c, bg) >= 60).sort((a, b) => b[1] - a[1])
  const field = shares.find(([c, a]) => a >= 0.05 && sat(c) >= 0.25) ?? shares.find(([, a]) => a >= 0.25)
  const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  // støttefargen: et stort fargefelt (≥ 15 % av flaten) går foran små aksenter; ellers den sterkeste aksenten
  const own = (field && field[1] >= 0.15 && sat(field[0]) >= 0.25 ? field[0] : null) ?? top(score) ?? top(loose)
  // uten mettede farger: malens egen farge som skiller seg mest fra bakgrunn og tekst (helst litt farget), ellers
  // tekstfargen – aldri en oppfunnet farge
  const alt = [...seen]
    .filter((c) => Math.abs(luma(c) - luma(bg)) >= 40)
    .sort((a, b) => Number(sat(b) >= 0.15) - Number(sat(a) >= 0.15) || Math.min(dist(b, bg), dist(b, text)) - Math.min(dist(a, bg), dist(a, text)))[0]
  const accent = own ?? (alt && dist(alt, text) >= 30 ? alt : text.toLowerCase())
  // flater i layoutene (paneler, bånd, felt): malens fargefelt, ellers en mettet støttefarge fra malen som skiller seg fra bakgrunnen
  const panel = field?.[0] ?? (own && sat(own) >= 0.25 && Math.abs(luma(own) - luma(bg)) >= 40 ? own : null)
  const g = !!doc.bg2 && HEX.test(doc.bg2)
  const tplDeco = decoOf(doc, full, { bg, text, accent })
  return {
    id: `tpl:${ref.kind}:${ref.id}`,
    name: ref.name,
    desc: ref.name,
    colors: [bg.toLowerCase(), text.toLowerCase(), accent],
    fonts: {
      heading: font(head?.font, 'Archivo'),
      body: font(bodyF?.[0], font(head?.font, 'Archivo')),
      headW: head?.weight ?? 700,
      bodyW: bodyF ? Math.min(500, bodyF[1].w || 400) : 400,
      upper: !!head?.upper,
      ls: head && head.size ? Math.max(-0.05, Math.min(0.3, (head.ls || 0) / head.size)) : 0,
    },
    bg: doc.vig?.on ? 'vignette' : g ? 'gradient' : 'solid',
    ...(g ? { bg2: (doc.bg2 as string).toLowerCase(), bgAng: doc.bgAng ?? 135 } : {}),
    ...(doc.vig?.on ? { vig: { ...doc.vig } } : {}),
    ...(fillOn(doc.fill) ? { fill: structuredClone(doc.fill) } : {}),
    deco: [],
    ...(tplDeco.length ? { tplDeco } : {}),
    ...(panel ? { panel } : {}),
    rhythm: 1,
    tone: luma(bg) < 110 ? 'mørk' : 'lys',
  }
}

/**
 * Malens pynt som kan følge med til andre layouter: bånd og linjer langs kantene, rammer og små former/lys. Store flater
 * midt på (tekstfelt, bildefelt) hører til malens komposisjon og tas ikke med. Fargene gjøres om til grunnfargene
 * (bakgrunn/tekst/støtte), så Photos fargevalg virker på dem.
 */
function decoOf(d: PdDoc, full: PdLayer | null, c: { bg: string; text: string; accent: string }): TplDeco[] {
  const out: TplDeco[] = []
  const area = d.w * d.h
  const texts = d.layers.filter((L) => L.type === 'text')
  const canon = (h: string | null | undefined): string | null | undefined => {
    if (!h || !HEX.test(h)) return h
    if (dist(h, c.bg) < 30) return '#ffffff'
    if (dist(h, c.text) < 30) return '#111111'
    if (dist(h, c.accent) < 40) return '#e0a020'
    return h
  }
  d.layers.forEach((L, i) => {
    if (L === full || L.hidden || (L.type !== 'shape' && L.type !== 'glow') || out.length >= 8) return
    const b = bounds([L])
    const w = b.x1 - b.x0
    const h = b.y1 - b.y0
    // bånd langs en kant: tynt, inntil kanten og over det meste av kantens lengde
    const hBand = h / d.h <= 0.06 && w >= d.w * 0.6 && (b.y0 <= d.h * 0.03 || b.y1 >= d.h * 0.97)
    const vBand = w / d.w <= 0.06 && h >= d.h * 0.6 && (b.x0 <= d.w * 0.03 || b.x1 >= d.w * 0.97)
    const frame = L.type === 'shape' && L.strokeW > 0 && !HEX.test(L.fill) && w > d.w * 0.7 && h > d.h * 0.7
    // små, kompakte former nær kanter og hjørner (ikke streker eller felt midt i komposisjonen)
    const nearEdge = Math.min(L.x / d.w, 1 - L.x / d.w, L.y / d.h, 1 - L.y / d.h) <= 0.18
    const small = (w * h) / area <= 0.025 && Math.max(w, h) / Math.max(1, Math.min(w, h)) <= 3 && nearEdge
    const underText = texts.some((T) => T.x > b.x0 && T.x < b.x1 && T.y > b.y0 && T.y < b.y1)
    if (!(frame || hBand || vBand || (small && !underText) || L.type === 'glow')) return
    const layer = L.type === 'shape'
      ? { ...L, fill: canon(L.fill) as string, fill2: canon(L.fill2) ?? null, strokeC: canon(L.strokeC) as string }
      : { ...L, color: canon(L.color) as string }
    delete (layer as { tc?: unknown }).tc
    out.push({ layer: layer as PdLayer, box: [L.x / d.w, L.y / d.h, w / d.w, h / d.h], top: i > d.layers.length / 2, span: hBand })
  })
  return out
}

export const builtinRef = (t: Theme): TplRef => ({ kind: 'builtin', id: t.id, name: t.name })

/** Temaet til en innebygd kampanjemal. */
export const builtinTheme = (id: string | null | undefined): Theme | null => THEMES.find((t) => t.id === id) ?? null
