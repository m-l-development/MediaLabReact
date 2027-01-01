import { behindIds, syncFront, frontOf, isFront } from './front'
import { shapeLayer, textBox, type ImageLayer, type PdDoc, type PdLayer, type ShapeLayer, type TextLayer } from './model'

/**
 * Lesbar tekst på et bilde. Når bildet i en mal byttes, velges utsnittet, tekstfargen og hvor mye bildet tones på nytt, etter
 * de samme reglene som malene er laget med (tools/maler/foto):
 * - motivet kan dekke en liten del av tittelen, men aldri så mye at ordet blir vanskelig å lese; ellers står teksten foran
 * - kontrasten mot bildet bak teksten er minst 4,5:1; holder ikke bildet det selv, tones det akkurat så mye som trengs
 * Bare tekst med malens egen farge (`autoC`) endres. Farger brukeren har valgt, røres ikke.
 */
export type Rgb = [number, number, number]
export const DARK = '#14171a'
export const LIGHT = '#ffffff'

/** Et lite bilde å måle på: farger (RGBA) og hvor motivet er (0…1), høyst noen hundre piksler. `W`/`H` = bildets størrelse. */
export interface Probe { w: number; h: number; W: number; H: number; px: Uint8ClampedArray; subject: Float32Array | null }
/** Tittelens bokstaver som punkter (dokumentpiksler) og bredden, for å se hvor mye motivet dekker. */
export interface Ink { pts: [number, number][]; x0: number; x1: number; n: number }

export const lum = (r: number, g: number, b: number): number => {
  const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
export const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
const rgbOf = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
const hexOf = (c: Rgb): string => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')

function hsl([r0, g0, b0]: Rgb): [number, number, number] {
  const r = r0 / 255, g = g0 / 255, b = b0 / 255
  const a = Math.max(r, g, b), i = Math.min(r, g, b), l = (a + i) / 2, d = a - i
  if (!d) return [0, 0, l]
  const h = a === r ? ((g - b) / d + 6) % 6 : a === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l]
}
function fromHsl(h: number, s: number, l: number): Rgb {
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }
  return [f(0), f(8), f(4)]
}

export interface Area { lo: number; hi: number; mean: number; sd: number; rgb: Rgb; subject: number }
interface Crop { cz: number; cx: number; cy: number }

/** Dokumentpunkt → piksel i målebildet (−1 utenfor bildelaget). Samme utsnitt som `cover` i render.ts. */
function sampler(p: Probe, L: Pick<ImageLayer, 'x' | 'y' | 'w' | 'h' | 'flipX' | 'flipY'>, c: Crop): (x: number, y: number) => number {
  const s = Math.max(L.w / p.W, L.h / p.H) * (c.cz || 1)
  const vw = L.w / s, vh = L.h / s
  const mx = (p.W - vw) / 2, my = (p.H - vh) / 2
  const sx = mx + Math.max(-1, Math.min(1, c.cx || 0)) * mx, sy = my + Math.max(-1, Math.min(1, c.cy || 0)) * my
  const kx = p.w / p.W, ky = p.h / p.H
  return (x, y) => {
    let u = (x - (L.x - L.w / 2)) / L.w, v = (y - (L.y - L.h / 2)) / L.h
    if (u < 0 || v < 0 || u >= 1 || v >= 1) return -1
    if (L.flipX) u = 1 - u - 1e-9
    if (L.flipY) v = 1 - v - 1e-9
    return Math.min(p.h - 1, Math.floor((sy + v * vh) * ky)) * p.w + Math.min(p.w - 1, Math.floor((sx + u * vw) * kx))
  }
}

/** Lyshet og farge i bildet bak et felt. `free`: bare det motivet ikke dekker (tittelen står bak motivet). */
function area(p: Probe, at: (x: number, y: number) => number, b: { x0: number; y0: number; x1: number; y1: number }, free: boolean, edge = 0.12): Area | null {
  const ls: number[] = []
  let r = 0, g = 0, q = 0, sub = 0, n = 0
  const sx = Math.max(4, (b.x1 - b.x0) / 60), sy = Math.max(4, (b.y1 - b.y0) / 40)
  for (let y = b.y0 + sy / 2; y < b.y1; y += sy) for (let x = b.x0 + sx / 2; x < b.x1; x += sx) {
    const i = at(x, y)
    if (i < 0) continue
    const a = p.subject?.[i] ?? 0
    n++
    sub += a
    if (free && a > 0.35) continue
    const R = p.px[i * 4] ?? 0, G = p.px[i * 4 + 1] ?? 0, B = p.px[i * 4 + 2] ?? 0
    r += R
    g += G
    q += B
    ls.push(lum(R, G, B))
  }
  if (!ls.length) return null
  ls.sort((a, c) => a - c)
  const mean = ls.reduce((a, c) => a + c, 0) / ls.length
  return {
    lo: ls[Math.floor(ls.length * edge)] as number, hi: ls[Math.floor(ls.length * (1 - edge) - 1e-6)] as number, mean,
    sd: Math.sqrt(ls.reduce((a, c) => a + (c - mean) ** 2, 0) / ls.length), rgb: [r / ls.length, g / ls.length, q / ls.length], subject: sub / n,
  }
}

/** Hvor mye av feltet motivet dekker, og de mørkeste og lyseste delene av det. */
function inSubject(p: Probe, at: (x: number, y: number) => number, b: { x0: number; y0: number; x1: number; y1: number }): { share: number; lo: number; hi: number } {
  const ls: number[] = []
  let n = 0
  const sx = Math.max(4, (b.x1 - b.x0) / 60), sy = Math.max(4, (b.y1 - b.y0) / 40)
  for (let y = b.y0 + sy / 2; y < b.y1; y += sy) for (let x = b.x0 + sx / 2; x < b.x1; x += sx) {
    const i = at(x, y)
    if (i < 0) continue
    n++
    if ((p.subject?.[i] ?? 0) > 0.5) ls.push(lum(p.px[i * 4] ?? 0, p.px[i * 4 + 1] ?? 0, p.px[i * 4 + 2] ?? 0))
  }
  ls.sort((a, c) => a - c)
  return { share: n ? ls.length / n : 0, lo: ls[Math.floor(ls.length * 0.1)] ?? 0, hi: ls[Math.floor(ls.length * 0.9)] ?? 0 }
}

/** Kontrasten i de lyseste og mørkeste delene bak teksten (den svakeste teller). */
export const areaContrast = (hex: string, a: Area): number => {
  const l = lum(...rgbOf(hex))
  return Math.min(contrast(l, a.lo), contrast(l, a.hi))
}

/** Toningen teksten trenger: fargen, styrken og tekstfargen som hører til. */
export function toneFor(a: Area): { rgb: Rgb; q: number; text: string } {
  const light = a.mean > 0.5
  const [h, s] = hsl(a.rgb)
  const c = (light ? fromHsl(h, Math.min(s, 0.6), 0.95) : fromHsl(h, Math.min(0.75, s * 1.2), 0.1)).map(Math.round) as Rgb
  const edge = light ? a.lo : a.hi
  const ink = light ? 0.008 : 1
  const g = (v: number) => Math.pow(v, 1 / 2.2)
  let q = 0.1
  for (; q < 0.86; q += 0.04) if (contrast(Math.pow(g(edge) * (1 - q) + g(lum(...c)) * q, 2.2), ink) >= 4.6) break
  return { rgb: c, q: Math.min(q, 0.86), text: light ? DARK : LIGHT }
}

const FMIN = 4.5
/** Hvor mye av tittelen motivet dekker: totalt og for den verste bokstaven. */
export function covered(p: Probe, at: (x: number, y: number) => number, ink: Ink): { all: number; worst: number } {
  if (!p.subject || !ink.pts.length) return { all: 0, worst: 0 }
  const lw = (ink.x1 - ink.x0) / Math.max(1, ink.n)
  const tot: number[] = [], hit: number[] = []
  let o = 0
  for (const [x, y] of ink.pts) {
    const b = Math.max(0, Math.min(ink.n - 1, Math.floor((x - ink.x0) / lw)))
    tot[b] = (tot[b] ?? 0) + 1
    const i = at(x, y)
    if (i >= 0 && (p.subject[i] ?? 0) > 0.5) {
      o++
      hit[b] = (hit[b] ?? 0) + 1
    }
  }
  let worst = 0
  hit.forEach((v, b) => { worst = Math.max(worst, v / (tot[b] as number)) })
  return { all: o / ink.pts.length, worst }
}

/** Møter teksten motivet der den står nå? */
export const touches = (p: Probe, L: ImageLayer, ink: Ink | null): boolean => !ink || covered(p, sampler(p, L, L), ink).all > 0.004

const grid = (n: number): number[] => (n < 2 ? [0] : Array.from({ length: n }, (_, i) => -1 + (2 * i) / (n - 1)))

/** Utsnittene som prøves: hele bredden/høyden i små steg, med litt zoom. */
function crops(p: Probe, L: ImageLayer): Crop[] {
  const out: Crop[] = []
  const s0 = Math.max(L.w / p.W, L.h / p.H)
  for (const cz of [1, 1.12, 1.25, 1.4, 1.6]) {
    const s = s0 * cz
    const nx = p.W - L.w / s < p.W * 0.01 ? 1 : 7, ny = p.H - L.h / s < p.H * 0.01 ? 1 : 9
    for (const cx of grid(nx)) for (const cy of grid(ny)) out.push({ cz, cx, cy })
  }
  return out
}

const boxOf = (T: TextLayer) => {
  const b = textBox(T)
  return { x0: T.x - b.w / 2, y0: T.y - b.h / 2, x1: T.x + b.w / 2, y1: T.y + b.h / 2 }
}
const join = (bs: ReturnType<typeof boxOf>[]) => ({ x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) })

/** Teksten malen styrer fargen på (brukeren har ikke valgt en annen). */
const auto = (L: PdLayer): L is TextLayer => L.type === 'text' && !L.hidden && !L.noCut && !!L.autoC && L.autoC.toLowerCase() === String(L.color).toLowerCase()

/** Tittelen over bildet: den største teksten rett under utklippet, ellers den største i dokumentet. */
export function titleOver(d: PdDoc, baseId: string): TextLayer | null {
  const i = d.layers.findIndex((L) => L.id === baseId)
  const f = d.layers.findIndex((L) => isFront(L) && L.cutOf === baseId)
  const F = d.layers[f]
  const ids = F && isFront(F) && F.behind ? new Set(behindIds(d, F)) : null
  const ts = (ids ? d.layers.filter((L) => ids.has(L.id)) : d.layers.slice(i + 1, f > i ? f : undefined)).filter((L): L is TextLayer => L.type === 'text' && !L.hidden && !L.noCut && !!String(L.text).trim())
  return ts.sort((a, b) => b.size - a.size)[0] ?? null
}

export interface Refit { doc: PdDoc; behind: boolean }

/**
 * Tilpasser malen til et nytt bilde i `baseId`. `crop`: finn også et godt utsnitt (nytt bilde), ellers beholdes utsnittet.
 * `keep`: bildet er det samme (bare fargene er endret), så utsnittet og utklippet står som de er.
 * `over`: teksten skal stå foran bildet uansett.
 * `behind`: står tittelen bak motivet nå? Er det ikke plass, tømmes utklippet, og teksten står foran.
 */
export function refit(d: PdDoc, baseId: string, p: Probe, ink: Ink | null, opt: { crop: boolean; keep?: boolean; over?: boolean }): Refit {
  const L0 = d.layers.find((q): q is ImageLayer => q.id === baseId && q.type === 'image')
  if (!L0) return { doc: d, behind: false }
  const front = frontOf(d, baseId)
  const T = titleOver(d, baseId)
  const tb = ink ? { x0: ink.x0, x1: ink.x1, y0: Math.min(...ink.pts.map((q) => q[1])), y1: Math.max(...ink.pts.map((q) => q[1])) } : T ? boxOf(T) : null
  // brukeren har selv valgt hva som står bak hva: bare fargene og toningen tilpasses
  const keep = !!opt.keep || !!front?.own
  const cs = opt.crop && !keep ? crops(p, L0) : [{ cz: L0.cz, cx: L0.cx, cy: L0.cy }]
  let best: { sc: number; c: Crop } | null = null
  // 1) tittelen bak motivet: et utsnitt der motivet dekker litt av ordet, men ikke for mye
  if (keep) {
    if (front?.src) best = { sc: 0, c: cs[0] as Crop }
  } else if (!opt.over && front && p.subject && ink?.pts.length) {
    // de små tekstene skal helst ikke stå på motivet
    const small = d.layers.filter(auto).filter((q) => q.id !== T?.id)
    const sb = small.length ? join(small.map(boxOf)) : null
    for (const c of cs) {
      const see = sampler(p, L0, c)
      const o = covered(p, see, ink)
      if (o.all < 0.012 || o.all > 0.17 || o.worst > 0.4) continue
      const sc = -Math.abs(o.all - 0.07) * 7 - Math.max(0, o.worst - 0.28) * 4 - (c.cz - 1) * 2.2 - Math.abs(c.cx) * 0.15 - (sb ? inSubject(p, see, sb).share * 1.5 : 0)
      if (!best || sc > best.sc) best = { sc, c }
    }
  }
  const behind = !!best
  // 2) ellers foran: roligst mulig bak tittelen, og motivet utenfor den
  if (!best) for (const c of cs) {
    const a = tb && area(p, sampler(p, L0, c), tb, false)
    const sc = (a ? -a.subject * 3 - a.sd * 2 : 0) - (c.cz - 1) - (Math.abs(c.cx) + Math.abs(c.cy)) * 0.2
    if (!best || sc > best.sc) best = { sc, c }
  }
  const crop = (best as { c: Crop }).c
  const at = sampler(p, L0, crop)
  const colour = new Map<string, string>()
  const tones: ShapeLayer[] = []
  /** Toninger som også skal ligge over motivet (aldri over tittelen). */
  const over = new Set<ShapeLayer>()
  const old = d.layers.filter((q): q is ShapeLayer => q.type === 'shape' && !!q.tone)
  const texts = d.layers.filter(auto)
  const full = old.find((q) => q.tone === 'full')
  const strip = (r: Rgb, a: number) => `rgba(${r.join(',')},${a.toFixed(2)})`
  const grad = (y: number, h: number, st: [number, string][], tone: 'top' | 'low') => shapeLayer({ name: 'Toning', x: d.w / 2, y: y + h / 2, w: d.w, h, fill: 'rgba(0,0,0,0)', tone, paint: [{ k: 'lin', x1: 0, y1: 0, x2: 0, y2: h, st }] })
  if (full) {
    // programmer og bibelvers på toning: hele flaten i bildets egen farge, lys eller mørk
    const a = area(p, at, { x0: 0, y0: 0, x1: d.w, y1: d.h }, false)
    if (a) {
      const light = a.mean > 0.36
      const [h, s] = hsl(a.rgb)
      const c = (light ? fromHsl(h, Math.min(s, 0.4), 0.95) : fromHsl(h, Math.min(s, 0.45), 0.08)).map(Math.round) as Rgb
      tones.push({ ...full, fill: strip(c, light ? 0.74 : 0.66) })
      for (const q of texts) colour.set(q.id, light ? DARK : LIGHT)
      for (const q of d.layers) if (q.type === 'shape' && q.autoC && q.autoC.toLowerCase() === q.fill.toLowerCase()) colour.set(q.id, light ? DARK : LIGHT)
    }
  } else {
    const groups: [TextLayer[], boolean][] = [[texts.filter((q) => q.id === T?.id), behind], [texts.filter((q) => q.id !== T?.id), false]]
    const parts = groups.flatMap(([ts, free]) => {
      if (!ts.length) return []
      const isT = ts[0]?.id === T?.id
      const b = isT && tb ? tb : join(ts.map(boxOf))
      // små bokstaver tåler mindre uro bak seg enn tittelen
      const a = area(p, at, b, free, isT ? 0.07 : 0.03)
      return a ? [{ ts, isT, b, a }] : []
    })
    const [u, v] = parts
    const mid = (b: { y0: number; y1: number }) => (b.y0 + b.y1) / 2 < d.h * 0.5
    if (u && v && mid(u.b) === mid(v.b)) {
      // Tittelen og de små tekstene står i samme del av bildet: toningen til den ene ligger også bak den andre. Skulle de
      // hatt hver sin farge, måles de sammen, så begge får samme farge og samme toning.
      const need = [u, v].map(({ a }) => {
        const c = areaContrast(LIGHT, a) >= areaContrast(DARK, a) ? LIGHT : DARK
        return areaContrast(c, a) >= FMIN ? { c, tone: false } : { c: toneFor(a).text, tone: true }
      })
      const own = String(u.ts[0]?.autoC).toLowerCase()
      if (need.some((q) => q.tone) && (need[0]?.c !== need[1]?.c || (own !== LIGHT && own !== DARK))) {
        const n = u.a.mean + v.a.mean
        const a: Area = { ...v.a, lo: Math.min(u.a.lo, v.a.lo), hi: Math.max(u.a.hi, v.a.hi), mean: n / 2, rgb: u.a.rgb.map((q, i) => (q + (v.a.rgb[i] as number)) / 2) as Rgb }
        u.a = a
        v.a = a
      }
    }
    for (const { ts, isT, b, a } of parts) {
      const best2 = areaContrast(LIGHT, a) >= areaContrast(DARK, a) ? LIGHT : DARK
      const own = ts[0]?.autoC as string
      if (isT && /^#[0-9a-f]{6}$/i.test(own) && areaContrast(own, a) >= FMIN && own !== LIGHT && own !== DARK) continue
      if (areaContrast(best2, a) >= FMIN) {
        for (const q of ts) colour.set(q.id, best2)
        continue
      }
      const t = toneFor(a)
      for (const q of ts) colour.set(q.id, t.text)
      const th = b.y1 - b.y0
      // små tekster kan stå på motivet, som er foran tittelen: da må toningen dekke motivet også
      const onSubject = behind && !isT && inSubject(p, at, b).share > 0.02
      if ((b.y0 + b.y1) / 2 < d.h * 0.5) {
        const h = Math.round(Math.min(d.h * 0.9, b.y1 + Math.max(th * 1.3, d.h * 0.2)))
        const k = Math.min(0.85, (b.y0 + th * 0.8) / h)
        tones.push(grad(0, h, [[0, strip(t.rgb, t.q)], [k, strip(t.rgb, t.q * 0.92)], [k + (1 - k) * 0.5, strip(t.rgb, t.q * 0.4)], [1, strip(t.rgb, 0)]], 'top'))
      } else {
        let y0 = Math.max(0, Math.round(b.y0 - Math.min(d.h * 0.25, 260)))
        const room = onSubject && !!tb && b.y0 - tb.y1 >= d.h * 0.05
        if (room && tb) y0 = Math.max(y0, Math.round(tb.y1))
        const h = d.h - y0
        const k = Math.max(0.05, (b.y0 - y0) / h)
        const low = grad(y0, h, [[0, strip(t.rgb, 0)], [k, strip(t.rgb, t.q * 0.95)], [1, strip(t.rgb, Math.min(0.92, t.q * 1.15))]], 'low')
        tones.push(low)
        if (room) over.add(low)
        else if (onSubject && !keep) {
          // ingen plass til toning mellom tittelen og de små tekstene: er de vanskelige å lese på selve motivet, står alt foran
          const m = inSubject(p, at, b), l = lum(...rgbOf(t.text))
          if (m.share > 0.06 && Math.min(contrast(l, m.lo), contrast(l, m.hi)) < 3) return refit(d, baseId, p, ink, { ...opt, over: true })
        }
      }
    }
  }
  // tekster som er «Av», beholder fargen sin, og da også toningen de sto på
  const off = d.layers.filter((q) => q.type === 'text' && !q.hidden && !!q.noCut && !!q.autoC)
  for (const q of old) if (q.tone !== 'full' && !tones.some((t) => t.tone === q.tone) && off.some((T2) => Math.abs(T2.y - q.y) <= q.h / 2)) tones.push(q)
  const layers: PdLayer[] = []
  for (const q0 of d.layers) {
    // toningen ligger bak motivet, også når motivet har en egen liste
    const q = isFront(q0) && q0.cutOf === baseId && q0.behind ? { ...q0, behind: [...q0.behind.filter((id) => !old.some((t) => t.id === id)), ...tones.filter((t) => !over.has(t)).map((t) => t.id)] } : q0
    if (q.type === 'shape' && q.tone) continue
    if (q.id === baseId) {
      layers.push({ ...(q as ImageLayer), ...crop })
      layers.push(...tones.filter((t) => !over.has(t)))
      continue
    }
    if (isFront(q) && q.cutOf === baseId && !behind) {
      layers.push({ ...q, src: null })
      continue
    }
    if (over.size && q.id === front?.id) {
      layers.push(q, ...over)
      continue
    }
    const c = colour.get(q.id)
    layers.push(!c ? q : q.type === 'text' ? { ...q, color: c, autoC: c } : q.type === 'shape' ? { ...q, fill: c, autoC: c } : q)
  }
  return { doc: syncFront({ ...d, layers }), behind }
}

export { hexOf, rgbOf }
