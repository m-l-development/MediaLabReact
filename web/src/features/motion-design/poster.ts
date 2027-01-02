// Forsidebilde til et prosjektkort som mangler det: tegnes fra det lagrede prosjektet, uten å endre prosjektet.
// Trengs for prosjekter lagret før kortene fikk bilde, og der nettleseren ikke hadde videobildet klart da det ble lagret (Safari).
import { loadFonts } from '../../shared/fonts/loader'
import { blobBitmap, closePic } from '../../shared/lib/blob-image'
import { layout, ovDur, srcTime, totalDur, type Project } from './engine/model'
import { drawFrame, type MediaEls } from './engine/render'

/**
 * Hvor mye er det å se i bildet? `clear` = et tydelig bilde, `some` = noe lyst på mørk bunn (tynn tekst på svart),
 * null = en nesten ensfarget mørk flate.
 */
export function lookOf(d: Uint8ClampedArray): 'clear' | 'some' | null {
  const n = d.length / 4
  let sum = 0, sum2 = 0, lit = 0
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.2126 * (d[i] ?? 0) + 0.7152 * (d[i + 1] ?? 0) + 0.0722 * (d[i + 2] ?? 0)
    sum += l
    sum2 += l * l
    if (l > 90) lit++
  }
  if (!n) return null
  const mean = sum / n
  if (mean > 28 || Math.sqrt(Math.max(0, sum2 / n - mean * mean)) > 10) return 'clear'
  return lit / n > 0.002 ? 'some' : null
}

/** Et lerret i kortstørrelse for prosjektet. */
export function cardCanvas(p: Pick<Project, 'w' | 'h'>): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } | null {
  const s = 360 / Math.max(p.w, p.h)
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(p.w * s))
  c.height = Math.max(1, Math.round(p.h * s))
  const g = c.getContext('2d', { willReadFrequently: true })
  return g ? { c, g } : null
}

/** Miniatyren av første bilde eller video i prosjektet (lagret ved import). */
export const firstMedia = (p: Project): string | null => p.media.find((x) => (x.kind === 'image' || x.kind === 'video') && x.thumb)?.thumb ?? null

const LIMIT = 6000
function until(el: HTMLElement, evs: string[], ok: () => boolean, ms = LIMIT): Promise<boolean> {
  if (ok()) return Promise.resolve(true)
  return new Promise((res) => {
    const end = () => {
      clearTimeout(to)
      for (const e of [...evs, 'error']) el.removeEventListener(e, look)
      res(ok())
    }
    const look = (e: Event) => { if (ok() || e.type === 'error') end() }
    const to = setTimeout(end, ms)
    for (const e of [...evs, 'error']) el.addEventListener(e, look)
  })
}

async function img(src: string): Promise<HTMLImageElement | null> {
  const im = new Image()
  im.src = src
  return im.decode().then(() => im, () => null)
}

async function videoAt(url: string, at: number): Promise<HTMLVideoElement | null> {
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  v.src = url
  if (!(await until(v, ['loadedmetadata'], () => v.readyState >= 1))) return drop(v)
  // Safari dekoder ikke noe bilde før videoen er spilt et øyeblikk
  await Promise.race([v.play().catch(() => undefined), new Promise((r) => setTimeout(r, 800))])
  v.pause()
  v.currentTime = Math.max(0, Number.isFinite(v.duration) ? Math.min(at, v.duration - 0.05) : at)
  if (!(await until(v, ['seeked', 'loadeddata', 'canplay'], () => !v.seeking && v.readyState >= 2))) return drop(v)
  return v
}
function drop(v: HTMLVideoElement): null {
  v.pause()
  v.removeAttribute('src')
  v.load()
  return null
}

/** Tegner et bilde med innhold fra prosjektet. null = det er ingenting å vise (tomt prosjekt) eller `alive` sa stopp. */
export async function poster(p: Project, open: (id: string) => Promise<Blob | null>, alive: () => boolean): Promise<string | null> {
  const k = cardCanvas(p)
  if (!k || !(p.clips.length || p.ov.length || p.texts.length || p.subs.length)) return null
  const { c, g } = k
  const M: MediaEls = { vids: {}, imgs: {} }
  const urls: Record<string, string | null> = {}
  const url = async (id: string) => {
    if (!(id in urls)) {
      const b = await open(id).catch(() => null)
      urls[id] = b && URL.createObjectURL(b)
    }
    return urls[id] ?? null
  }
  const image = async (id: string) => {
    if (M.imgs[id]) return
    const b = await open(id).catch(() => null)
    const th = p.media.find((m) => m.id === id)?.thumb
    const im = (b && (await blobBitmap(b))) || (b && (await img((await url(id)) ?? ''))) || (th ? await img(th) : null)
    if (im) M.imgs[id] = im
  }
  try {
    await Promise.race([loadFonts(p.texts.map((x) => ({ font: x.font, weight: x.weight, italic: x.italic }))), new Promise((r) => setTimeout(r, 3000))]).catch(() => undefined)
    if (p.logo?.src) {
      const l = await img(p.logo.src)
      if (l) M.imgs[p.logo.src] = l
    }
    const T = totalDur(p)
    let some: string | null = null
    for (const t of [0.35, 0.55, 0.2, 0.75, 0.9].map((x) => x * T)) {
      if (!alive()) return null
      const on = [
        ...layout(p).filter((l) => t >= l.start && t < l.end).map((l) => ({ x: l.c, at: t - l.start })),
        ...p.ov.filter((o) => t >= o.start && t < o.start + ovDur(o)).map((o) => ({ x: o, at: t - o.start })),
      ]
      for (const { x, at } of on) {
        if (x.kind === 'image') await image(x.media)
        else if (x.kind === 'video') {
          const u = await url(x.media)
          const v = u && (await videoAt(u, srcTime(x, at)))
          if (v) M.vids[x.id] = v
        }
      }
      g.save()
      drawFrame(g, c.width, c.height, p, M, t, null)
      g.restore()
      for (const v of Object.values(M.vids)) drop(v)
      M.vids = {}
      const look = lookOf(g.getImageData(0, 0, c.width, c.height).data)
      if (look === 'clear') return c.toDataURL('image/jpeg', 0.72)
      if (look) some ??= c.toDataURL('image/jpeg', 0.72)
    }
    return firstMedia(p) ?? some
  } finally {
    for (const v of Object.values(M.vids)) drop(v)
    for (const i of Object.values(M.imgs)) if (!(i instanceof HTMLCanvasElement)) closePic(i as Parameters<typeof closePic>[0])
    for (const u of Object.values(urls)) if (u) URL.revokeObjectURL(u)
  }
}

// ett prosjekt om gangen, og hvert bilde lages bare én gang per lagret utgave
const made = new Map<string, string | null>()
let line: Promise<unknown> = Promise.resolve()
export const posterMade = (key: string): string | null | undefined => made.get(key)
export function queuePoster(key: string, get: () => Promise<Project>, open: (id: string) => Promise<Blob | null>, alive: () => boolean): Promise<string | null> {
  const job = line.then(async () => {
    const have = made.get(key)
    if (have !== undefined) return have
    if (!alive()) return null
    const u = await get().then((p) => poster(p, open, alive)).catch(() => null)
    if (u || alive()) made.set(key, u)
    return u
  })
  line = job
  return job
}
