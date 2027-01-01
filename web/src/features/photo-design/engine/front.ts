import { cleanEdge, matted } from '../../isolate-subject/engine/matte'
import { uid, type ImageLayer, type PdDoc, type PdLayer, type TextLayer } from './model'

/**
 * «Tekst bak motivet»: et ekstra bildelag over teksten med bare motivet (utklippet) fra bildet under. Utklippet er et vanlig
 * bilde (`src`), så det vises likt i editoren, i Campaign, i miniatyrer og i eksporten. `cutOf` er bildelaget det hører til,
 * og `cutSrc` er bildet det ble klippet fra.
 */
export type Front = ImageLayer & { cutOf: string }
export const isFront = (L: PdLayer): L is Front => L.type === 'image' && !!L.cutOf

export const frontOf = (d: Pick<PdDoc, 'layers'>, id: string): (ImageLayer & { cutOf: string }) | undefined => d.layers.filter(isFront).find((L) => L.cutOf === id)

/** Motiv som styres fra tekstene: det tegnes ikke selv, har ingen rad i laglisten og velges aldri. */
export const isHelper = (L: PdLayer): boolean => isFront(L) && !!L.behind

/** Toningen malen legger bak teksten (lages på nytt når bildet byttes). */
const isTone = (L: PdLayer | undefined): boolean => L?.type === 'shape' && !!L.tone

type Layers = Pick<PdDoc, 'layers'>

/** Lagene motivet står foran. I fotomalene: alt mellom bildet og motivet. */
export function behindIds(d: Layers, F: Front): string[] {
  if (F.behind) return F.behind
  const i = d.layers.findIndex((L) => L.id === F.cutOf), f = d.layers.findIndex((L) => L.id === F.id)
  return d.layers.slice(i + 1, Math.max(i + 1, f)).filter((L) => !isFront(L)).map((L) => L.id)
}

/** Motivet teksten står bak (også mens det klippes ut), ellers undefined. */
export const frontFor = (d: Layers, id: string): Front | undefined => d.layers.filter(isFront).find((F) => behindIds(d, F).includes(id))

/** Foran bildet, bak et motiv, eller av (AI-en brukes ikke på teksten). */
export type Depth = 'front' | 'behind' | 'off'
export function depthOf(d: Layers, T: TextLayer): Depth {
  return T.noCut ? 'off' : frontFor(d, T.id)?.src ? 'behind' : 'front'
}

/** Bildet en tekst ligger over: det øverste under den som dekker midten av teksten, ellers det øverste under den. */
export function baseOfText(d: Layers, id: string): ImageLayer | undefined {
  const i = d.layers.findIndex((L) => L.id === id), T = d.layers[i]
  if (!T) return undefined
  const under = d.layers.slice(0, i).filter((L): L is ImageLayer => L.type === 'image' && !isFront(L) && !L.hidden && !!L.src).reverse()
  return under.find((L) => Math.abs(T.x - L.x) <= L.w / 2 && Math.abs(T.y - L.y) <= L.h / 2) ?? under[0]
}

/**
 * Setter valget for én tekst. De andre tekstene beholder sitt: alle motiver får først listen over hva de dekker. `F` = motivet
 * teksten skal stå bak (nytt eller et som finnes i dokumentet).
 */
export function setDepth(d: PdDoc, id: string, depth: Depth, F?: Front): PdDoc {
  let layers = d.layers.map((L): PdLayer => (isFront(L) ? { ...L, behind: behindIds(d, L).filter((x) => x !== id) } : L))
  if (depth === 'behind' && F) {
    if (!layers.some((L) => L.id === F.id)) layers.splice(layers.findIndex((L) => L.id === F.cutOf) + 1, 0, { ...F, behind: [] })
    layers = layers.map((L) => (isFront(L) && L.id === F.id ? { ...L, own: true, behind: [...(L.behind ?? []), id] } : L))
  }
  layers = layers.map((L) => {
    if (L.id !== id || L.type !== 'text') return L
    const { noCut: _, ...T } = L
    return depth === 'off' ? { ...T, noCut: true } : T
  })
  return syncFront({ ...d, layers })
}

/** Bildepunktene er endret, men motivet står der det sto (retusjert bilde): utklippet brukes fortsatt, bare som omriss. */
export function keepCuts(d: PdDoc, baseId: string, src: string): PdDoc {
  return { ...d, layers: d.layers.map((L) => (isFront(L) && L.cutOf === baseId && L.src ? { ...L, behind: behindIds(d, L), cutSrc: src, clean: false } : L)) }
}

/** Lagene som skal kopieres når `ids` er valgt: et bilde tar med seg motivet som skjuler de valgte tekstene. */
export function withFronts(d: Layers, ids: ReadonlySet<string>): PdLayer[] {
  return d.layers.flatMap((L): PdLayer[] => {
    if (!isFront(L)) return ids.has(L.id) ? [L] : []
    const behind = behindIds(d, L).filter((id) => ids.has(id))
    return ids.has(L.cutOf) && behind.length ? [{ ...L, behind }] : []
  })
}

/**
 * Legger kopiene inn: koblingene mellom bilde, motiv og tekst peker på kopiene. En kopi av bare teksten står bak det samme
 * motivet som originalen. `from`: original-ID per kopi.
 */
export function addCopies(d: PdDoc, copies: readonly PdLayer[], from: ReadonlyMap<string, string>): PdDoc {
  const to = new Map([...from].map(([n, o]) => [o, n]))
  const out = copies.map((L): PdLayer => (isFront(L) ? { ...L, cutOf: to.get(L.cutOf) ?? L.cutOf, behind: behindIds(d, L).map((id) => to.get(id) ?? id) } : L))
  const led = new Set(out.flatMap((L) => (isFront(L) ? L.behind ?? [] : [])))
  const layers = d.layers.map((L): PdLayer => {
    if (!isFront(L)) return L
    const ids = behindIds(d, L)
    const more = ids.flatMap((id) => { const n = to.get(id); return n && !led.has(n) ? [n] : [] })
    return more.length ? { ...L, behind: [...ids, ...more] } : L
  })
  return { ...d, layers: [...layers, ...out] }
}

/**
 * Kan motivet males rett på teksten? Da er kanten fri for bakgrunnsfarge. Bare når fargene i utklippet er de man ser: bildet
 * er dekkende, og det ligger ikke noe annet mellom bildet og teksten. Ellers brukes utklippet bare som omriss.
 */
export function paints(d: Layers, F: Front, id: string): boolean {
  const i = d.layers.findIndex((L) => L.id === F.cutOf), B = d.layers[i]
  if (!F.clean || B?.type !== 'image' || (B.op ?? 1) < 1 || (B.blend && B.blend !== 'source-over')) return false
  return d.layers.slice(i + 1, d.layers.findIndex((L) => L.id === id)).every((L) => L.hidden || isFront(L) || !!F.behind?.includes(L.id))
}

/** Det utklippet alltid har felles med bildet under. */
const SAME = ['x', 'y', 'w', 'h', 'rot', 'flipX', 'flipY', 'cz', 'cx', 'cy', 'adj', 'look', 'dev', 'cshape', 'radii', 'tint'] as const

/**
 * Holder utklippene på plass over bildene sine: samme utsnitt, størrelse og farger. Er bildet under byttet, tømmes utklippet
 * (`src: null`, tegnes ikke) til et nytt er klart; er bildet slettet eller skjult, følger utklippet med. Uten utklipp, eller
 * når alt stemmer, returneres dokumentet uendret.
 */
export function syncFront(d: PdDoc): PdDoc {
  if (!d.layers.some(isFront)) return d
  const byId = new Map(d.layers.map((L) => [L.id, L]))
  let hit = false
  const layers: PdLayer[] = []
  for (const L of d.layers) {
    if (!isFront(L)) {
      layers.push(L)
      continue
    }
    const B = byId.get(L.cutOf)
    if (!B || B.type !== 'image') {
      hit = true
      continue
    }
    const p: Record<string, unknown> = {}
    if (L.behind) {
      // slettede tekster tas ut; et motiv ingen tekst står bak lenger, trengs ikke
      const left = L.behind.filter((id) => byId.has(id))
      if (!left.some((id) => !isTone(byId.get(id)))) {
        hit = true
        continue
      }
      if (left.length !== L.behind.length) p.behind = left
    }
    const a = L as unknown as Record<string, unknown>
    const b = B as unknown as Record<string, unknown>
    for (const k of SAME) if (a[k] !== b[k] && (typeof a[k] !== 'object' || typeof b[k] !== 'object' || JSON.stringify(a[k]) !== JSON.stringify(b[k]))) p[k] = b[k]
    if (L.hidden !== B.hidden) p.hidden = B.hidden
    if (L.src && L.cutSrc !== B.src) p.src = null
    if (Object.keys(p).length) {
      hit = true
      layers.push({ ...L, ...p } as PdLayer)
    } else layers.push(L)
  }
  return hit ? { ...d, layers } : d
}

/** Nye ID-er på lagene, med koblingen mellom bilde og utklipp i behold. */
export function reid<T extends PdLayer>(layers: readonly T[]): T[] {
  const m = new Map(layers.map((L) => [L.id, uid(L.type[0])]))
  return layers.map((L) => ({ ...L, id: m.get(L.id) as string, ...(L.type === 'image' && L.cutOf ? { cutOf: m.get(L.cutOf) ?? L.cutOf } : {}), ...(L.type === 'image' && L.behind ? { behind: L.behind.map((id) => m.get(id) ?? id) } : {}) }))
}

/** Gjennomsnitt i en rute på (2r+1)² rundt hver piksel, regnet med løpende summer. */
function boxMean(v: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(v.length), o = new Float32Array(v.length)
  for (let y = 0; y < h; y++) {
    let s = 0, n = 0
    for (let x = -r; x < w; x++) {
      if (x + r < w) { s += v[y * w + x + r] as number; n++ }
      if (x - r - 1 >= 0) { s -= v[y * w + x - r - 1] as number; n-- }
      if (x >= 0) t[y * w + x] = s / n
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0, n = 0
    for (let y = -r; y < h; y++) {
      if (y + r < h) { s += t[(y + r) * w + x] as number; n++ }
      if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x] as number; n-- }
      if (y >= 0) o[y * w + x] = s / n
    }
  }
  return o
}

/**
 * Kanten på masken legges etter kanten i selve bildet (guidet filter, He m.fl.): hår og klær følges, i stedet for en rett
 * og hard klippekant. `px` = bildet (RGBA), `a` = masken (0…255) i samme størrelse. Langt fra kanten er masken uendret.
 */
export function followEdge(px: ArrayLike<number>, a: ArrayLike<number>, w: number, h: number): Uint8ClampedArray {
  const n = w * h
  const r = Math.max(2, Math.round(Math.max(w, h) / 400)), eps = 1e-4
  const I = new Float32Array(n), p = new Float32Array(n), Ip = new Float32Array(n), II = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    // roten: kanter i mørke partier (svart hår mot mørk vegg) teller like mye som i lyse
    const v = Math.sqrt(((px[i * 4] as number) * 0.299 + (px[i * 4 + 1] as number) * 0.587 + (px[i * 4 + 2] as number) * 0.114) / 255)
    // det modellen er usikker på i flaten, blir ja eller nei (ellers et slør over bokstavene); kanten er fortsatt myk
    const t = Math.max(0, Math.min(1, ((a[i] as number) / 255 - 0.2) / 0.6)), q = t * t * (3 - 2 * t)
    I[i] = v
    p[i] = q
    Ip[i] = v * q
    II[i] = v * v
  }
  const mI = boxMean(I, w, h, r), mp = boxMean(p, w, h, r), A = boxMean(Ip, w, h, r), B = boxMean(II, w, h, r)
  for (let i = 0; i < n; i++) {
    const m = mI[i] as number, q = mp[i] as number
    const k = ((A[i] as number) - m * q) / ((B[i] as number) - m * m + eps)
    A[i] = k
    B[i] = q - k * m
  }
  const mA = boxMean(A, w, h, r), mB = boxMean(B, w, h, r)
  const o = new Uint8ClampedArray(n)
  for (let i = 0; i < n; i++) {
    const t = Math.max(0, Math.min(1, ((mA[i] as number) * (I[i] as number) + (mB[i] as number) - 0.12) / 0.76))
    o[i] = Math.round(255 * t)
  }
  return o
}

/** Motivet med masken som gjennomsiktighet, uten bakgrunnsfarge i kanten. */
export function cutWith(img: HTMLCanvasElement, m: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return img
  g.drawImage(refineCut(img, m), 0, 0, c.width, c.height)
  const al = g.getImageData(0, 0, c.width, c.height).data
  g.globalCompositeOperation = 'copy'
  g.drawImage(img, 0, 0)
  const id = g.getImageData(0, 0, c.width, c.height)
  const a = new Uint8ClampedArray(c.width * c.height)
  for (let i = 0; i < a.length; i++) a[i] = al[i * 4 + 3] as number
  cleanEdge(id.data, a, c.width, c.height)
  for (let i = 0; i < a.length; i++) id.data[i * 4 + 3] = Math.round(((id.data[i * 4 + 3] as number) * (a[i] as number)) / 255)
  g.putImageData(id, 0, 0)
  return c
}

/** Masken fra AI-en (eller penselen) gjort klar til å ligge foran teksten: kanten følger bildet. */
export function refineCut(img: HTMLCanvasElement, m: HTMLCanvasElement): HTMLCanvasElement {
  if (matted.has(m)) return m
  const k = Math.min(1, 1400 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(img.width * k))
  c.height = Math.max(1, Math.round(img.height * k))
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return m
  g.drawImage(img, 0, 0, c.width, c.height)
  const px = g.getImageData(0, 0, c.width, c.height).data
  g.clearRect(0, 0, c.width, c.height)
  g.drawImage(m, 0, 0, c.width, c.height)
  const id = g.getImageData(0, 0, c.width, c.height)
  const a = new Uint8ClampedArray(c.width * c.height)
  for (let i = 0; i < a.length; i++) a[i] = id.data[i * 4 + 3] as number
  const o = followEdge(px, a, c.width, c.height)
  for (let i = 0; i < a.length; i++) {
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 255
    id.data[i * 4 + 3] = o[i] as number
  }
  g.putImageData(id, 0, 0)
  return c
}
