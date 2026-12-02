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

/** Flaten som dekker hele malen (nederste fylte form), ellers null. */
function fullShape(d: PdDoc): PdLayer | null {
  for (const L of d.layers) {
    if (L.type !== 'shape' || L.hidden || !HEX.test(L.fill) || (L.op ?? 1) < 0.9) continue
    const b = bounds([L])
    if (b.x0 <= 2 && b.y0 <= 2 && b.x1 >= d.w - 2 && b.y1 >= d.h - 2) return L
  }
  return null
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
  const bg = full && full.type === 'shape' ? full.fill : HEX.test(doc.bg ?? '') ? (doc.bg as string) : '#ffffff'
  // tekstfarge: overskriftens farge hvis den skiller seg fra bakgrunnen, ellers en annen tekst, ellers svart/hvit
  const textCands = bySize.map((L) => L.color).filter((c) => HEX.test(c) && Math.abs(luma(c) - luma(bg)) >= 70)
  const text = textCands.find((c) => sat(c) < 0.35) ?? textCands[0] ?? (luma(bg) > 128 ? '#111111' : '#ffffff')
  // støttefarge: mettet farge som skiller seg fra bakgrunn og tekst, vektet med flate (former) og størrelse (tekst)
  const score = new Map<string, number>()
  const add = (c: string | null | undefined, w: number) => {
    if (!c || !HEX.test(c) || sat(c) < 0.2 || dist(c, bg) < 60 || dist(c, text) < 60) return
    score.set(c.toLowerCase(), (score.get(c.toLowerCase()) ?? 0) + w)
  }
  for (const L of doc.layers) {
    if (L.hidden || L === full) continue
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
  const accent = [...score.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (luma(bg) > 128 ? '#b8862b' : '#e0b04b')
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
