import { scalePaintsXY, stopGroups, type Paint } from '../../thumbnail-studio/engine/paint'
import type { PdLayer, ShapeLayer } from './model'

/** Forløp, former og klippformer fra designsamlingen (F-05 S2 og S5). Listen ligger ferdig i presets.json, laget med collectPresets. */
export interface Presets {
  /** Forløp i en enhetsboks (0–1), skaleres til laget. */
  grads: Paint[][]
  shapes: { w: number; h: number; path: NonNullable<ShapeLayer['path']> }[]
  /** Polygoner i andeler av laget (x, y, …). */
  clips: number[][]
}

/** Lengste stien som tilbys som form: lengre stier er detaljerte illustrasjoner, ikke former å bygge med. */
const MAX_PATH = 700

const r2 = (v: unknown) => (typeof v === 'number' ? Math.round(v * 50) / 50 : v)

export function collectPresets(docs: readonly { layers: readonly PdLayer[]; back?: { layers: readonly PdLayer[] } | null | undefined }[]): Presets {
  const grads = new Map<string, Paint[]>()
  const shapes = new Map<string, Presets['shapes'][number]>()
  const clips = new Map<string, number[]>()
  for (const d of docs) for (const L of [...d.layers, ...(d.back?.layers ?? [])]) {
    if (L.poly && L.poly.length >= 6 && L.poly.length <= 40 && L.poly.every(Number.isFinite)) clips.set(JSON.stringify(L.poly.map(r2)), L.poly)
    if (L.type !== 'shape' || !(L.w > 0) || !(L.h > 0)) continue
    if (L.paint?.length && L.paint.every((p) => 'st' in p && !p.rep && !p.tile) && stopGroups(L.paint).length) {
      const u = scalePaintsXY(L.paint, 1 / L.w, 1 / L.h, 1)
      const k = JSON.stringify(u, (key, v: unknown) => (key === 'st' ? v : r2(v)))
      if (!grads.has(k)) grads.set(k, u)
    }
    if (L.kind === 'path' && L.path?.d && L.path.d.length <= MAX_PATH && !(L.op < 0.05)) {
      const k = L.path.d
      const a = L.w / L.h
      if (!shapes.has(k) && a > 0.15 && a < 7 && /[zZ]\s*$/.test(k)) shapes.set(k, { w: L.w, h: L.h, path: L.path })
    }
  }
  return { grads: [...grads.values()], shapes: [...shapes.values()], clips: [...clips.values()] }
}

let cache: Promise<Presets> | null = null
export function loadPresets(): Promise<Presets> {
  cache ??= import('./presets.json').then((m) => m.default as unknown as Presets)
  cache.catch(() => { cache = null })
  return cache
}
