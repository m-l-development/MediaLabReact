import type { TextLayer } from './model'
import { baseOf, mk, render, type MediaEntry } from './render'
import type { Ink, Probe } from './readable'

/** Målingene readable.ts trenger, tatt fra ekte bilder og ekte bokstaver (lerret). */

const SIDE = 320

export function probeOf(E: MediaEntry, cut: MediaEntry | null | undefined): Probe {
  const k = SIDE / Math.max(E.w, E.h)
  const c = mk(E.w * k, E.h * k)
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  g.drawImage(baseOf(E, 1024), 0, 0, c.width, c.height)
  const px = g.getImageData(0, 0, c.width, c.height).data
  let subject: Float32Array | null = null
  if (cut) {
    g.clearRect(0, 0, c.width, c.height)
    g.drawImage(baseOf(cut, 1024), 0, 0, c.width, c.height)
    const q = g.getImageData(0, 0, c.width, c.height).data
    subject = new Float32Array(c.width * c.height)
    for (let i = 0; i < subject.length; i++) subject[i] = (q[i * 4 + 3] ?? 0) / 255
  }
  return { w: c.width, h: c.height, W: E.w, H: E.h, px, subject }
}

/** Bokstavene i teksten der de står i dokumentet. */
export function inkOf(d: { w: number; h: number }, T: TextLayer): Ink | null {
  const k = 0.25
  const c = mk(d.w * k, d.h * k)
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  render(g, { id: 'ink', name: '', w: d.w, h: d.h, bg: null, layers: [{ ...T, op: 1, blend: 'source-over', shadows: null, hl: null }], created: 0, updated: 0 } as unknown as Parameters<typeof render>[1], k, { media: new Map(), masks: new Map() }, { full: true })
  const q = g.getImageData(0, 0, c.width, c.height).data
  const pts: [number, number][] = []
  let x0 = Infinity, x1 = -Infinity
  for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) {
    if ((q[(y * c.width + x) * 4 + 3] ?? 0) < 128) continue
    const X = (x + 0.5) / k
    pts.push([X, (y + 0.5) / k])
    if (X < x0) x0 = X
    if (X > x1) x1 = X
  }
  if (!pts.length) return null
  const longest = String(T.text).split('\n').reduce((a, b) => Math.max(a, b.replace(/\s/g, '').length), 1)
  return { pts, x0, x1, n: longest }
}
