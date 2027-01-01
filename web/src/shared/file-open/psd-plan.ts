/** Gjør lagtreet fra en PSD-fil om til en flat liste bildelag. Ren funksjon uten lerret, så den kan testes. */
export interface Pixels { width: number; height: number; data: ArrayLike<number> }
export interface PsdMask { left?: number; top?: number; right?: number; bottom?: number; defaultColor?: number; disabled?: boolean; imageData?: Pixels }
export interface PsdLayer {
  name?: string
  left?: number
  top?: number
  opacity?: number
  fillOpacity?: number
  blendMode?: string
  hidden?: boolean
  clipping?: boolean
  imageData?: Pixels
  mask?: PsdMask
  vectorMask?: unknown
  adjustment?: unknown
  effects?: Record<string, unknown>
  children?: PsdLayer[]
}
export interface PsdFile { width: number; height: number; imageData?: Pixels; children?: PsdLayer[] }

export interface FlatLayer { name: string; px: { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }; left: number; top: number; op: number; blend: GlobalCompositeOperation; hidden: boolean; group: number | null }
export interface PsdPlan {
  /** Nederst først, som lagene i Photo. */
  layers: FlatLayer[]
  /** Noe i filen (justeringslag, effekter, uvanlige blandinger) finnes ikke i Photo, så resultatet kan se annerledes ut. */
  lossy: boolean
}

const BLEND: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over', 'pass through': 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten',
  'color dodge': 'color-dodge', 'color burn': 'color-burn', 'hard light': 'hard-light', 'soft light': 'soft-light', difference: 'difference', exclusion: 'exclusion',
  hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity', 'linear dodge': 'lighter',
}

/** 8-bits RGBA (16-bits filer regnes ned). */
export function to8(p: Pixels): Uint8ClampedArray<ArrayBuffer> {
  const n = p.width * p.height * 4
  const out = new Uint8ClampedArray(n)
  const wide = p.data instanceof Uint16Array
  const real = p.data instanceof Float32Array
  if (!wide && !real) {
    out.set(p.data as Uint8ClampedArray)
    return out
  }
  for (let i = 0; i < n; i++) out[i] = wide ? (p.data[i] ?? 0) >> 8 : (p.data[i] ?? 0) * 255
  return out
}

/** Hvor synlig masken er (0–1) i et punkt i dokumentet. */
function maskAt(m: PsdMask): (x: number, y: number) => number {
  const d = m.imageData
  const l = m.left ?? 0
  const t = m.top ?? 0
  const out = (m.defaultColor ?? 0) / 255
  if (!d) return () => out
  const max = d.data instanceof Uint16Array ? 65535 : d.data instanceof Float32Array ? 1 : 255
  return (x, y) => {
    const u = x - l
    const v = y - t
    return u < 0 || v < 0 || u >= d.width || v >= d.height ? out : (d.data[(v * d.width + u) * 4] ?? 0) / max
  }
}

type At = (x: number, y: number) => number
interface Ctx { op: number; hidden: boolean; masks: At[]; group: number | null }

export function planPsd(psd: PsdFile): PsdPlan {
  const layers: FlatLayer[] = []
  let lossy = false
  let groups = 0
  const walk = (list: PsdLayer[], c: Ctx) => {
    // laget en klippemaske klippes til: nærmeste lag under som ikke selv er klippet
    let base: { at: At; hidden: boolean; op: number } | null = null
    for (const L of list) {
      const masks = [...c.masks]
      if (L.mask && !L.mask.disabled && (L.mask.imageData || L.mask.defaultColor === 0)) masks.push(maskAt(L.mask))
      else if (L.vectorMask) lossy = true
      const blend = BLEND[L.blendMode ?? 'normal']
      if (!blend) lossy = true
      if (L.effects && Object.values(L.effects).some((e) => (Array.isArray(e) ? e : [e]).some((x: unknown) => !!x && typeof x === 'object' && (x as { enabled?: boolean }).enabled !== false && 'enabled' in x))) lossy = true
      const hidden = c.hidden || !!L.hidden
      const op = c.op * (L.opacity ?? 1) * (L.fillOpacity ?? 1)
      if (L.children) {
        // en gjennomsiktig gruppe blandes som en helhet i Photoshop; her får hvert lag samme gjennomsiktighet
        if (((L.opacity ?? 1) < 0.999 && L.children.length > 1) || (blend && blend !== 'source-over')) lossy = true
        walk(L.children, { op, hidden, masks, group: c.group ?? ++groups })
        base = null
        if (L.clipping) lossy = true
        continue
      }
      if (L.adjustment) {
        lossy = lossy || !hidden
        continue
      }
      const d = L.imageData
      if (!d || !d.width || !d.height) {
        if (!L.clipping) base = null
        continue
      }
      const px = to8(d)
      const left = L.left ?? 0
      const top = L.top ?? 0
      const under: { at: At; hidden: boolean; op: number } | null = L.clipping ? base : null
      if (under) masks.push(under.at)
      if (masks.length) {
        for (let y = 0; y < d.height; y++) {
          for (let x = 0; x < d.width; x++) {
            const i = (y * d.width + x) * 4 + 3
            if (!px[i]) continue
            let a = px[i] ?? 0
            for (const m of masks) a *= m(x + left, y + top)
            px[i] = a
          }
        }
      }
      if (!L.clipping) {
        const { width: w, height: h } = d
        base = { hidden, op: (L.opacity ?? 1) * (L.fillOpacity ?? 1), at: (x, y) => (x < left || y < top || x >= left + w || y >= top + h ? 0 : (px[((y - top) * w + (x - left)) * 4 + 3] ?? 0) / 255) }
      }
      let seen = false
      for (let i = 3; i < px.length && !seen; i += 4) seen = !!px[i]
      if (!seen) continue
      layers.push({ name: L.name || '', px: { width: d.width, height: d.height, data: px }, left, top, op: op * (under?.op ?? 1), blend: blend ?? 'source-over', hidden: hidden || !!under?.hidden, group: c.group })
    }
  }
  walk(psd.children ?? [], { op: 1, hidden: false, masks: [], group: null })
  return { layers, lossy }
}
