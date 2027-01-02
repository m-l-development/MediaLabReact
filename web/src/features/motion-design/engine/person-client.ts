/**
 * Lager maskene for tekst bak personen: går gjennom kildevideoen bilde for bilde og lar MODNet finne personen.
 * Modellen ser et utsnitt rundt personen fra forrige bilde. Det gir skarpere kanter når personen er liten i bildet, og
 * hindrer at deler av kroppen faller ut (målt mot hele bildet). Hele bildet sjekkes jevnlig, så nye personer kommer med.
 */
import { hasWebGpu, isIos, keepStored } from '../../../services/ai/transformers'
import { gpuFailed, markGpuFailed } from '../../isolate-subject/engine/segmenter'
import { seek } from './export'
import { boxOf, change, follow, grayOf, keepBig, MASK_FPS, MASK_SIDE, pack, steady, type Box, type MaskRun, type Span } from './person'
import type { PersonReply, PersonRequest } from './person.worker'

/** Lengste side modellen ser, og hvor ofte hele bildet sjekkes for nye personer. */
const NET_SIDE = 512
/** Uten WebGPU: omtrent dobbelt så raskt, med litt mindre detaljer i kanten. */
const NET_SIDE_CPU = 384
const LOOK_EVERY = 15
const SILENT_GPU_MS = 30_000
const SILENT_MS = 120_000

export type Net = (px: Uint8ClampedArray, w: number, h: number) => Promise<Uint8ClampedArray>

class PersonWorker {
  private w = new Worker(new URL('./person.worker.ts', import.meta.url), { type: 'module' })
  private wait: { ok: (m: Uint8ClampedArray | null) => void; no: (e: Error) => void } | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private n = 0
  private gpu: boolean
  private onPct: (pct: number) => void
  constructor(gpu: boolean, onPct: (pct: number) => void) {
    this.gpu = gpu
    this.onPct = onPct
    keepStored()
    this.w.onmessage = (ev: MessageEvent<PersonReply>) => {
      const m = ev.data
      if (m.type === 'pct') {
        this.alive()
        this.onPct(m.pct)
      } else if (m.type === 'ready') this.done(null)
      else if (m.type === 'mask') this.done(m.m)
      else this.fail(new Error(m.message))
    }
    this.w.onerror = (e) => this.fail(new Error(e.message || 'AI-tråden stoppet'))
  }

  private alive() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.fail(new Error('AI-en stoppet opp. Prøv igjen.')), this.gpu && this.n ? SILENT_GPU_MS : SILENT_MS)
  }

  private done(m: Uint8ClampedArray | null) {
    clearTimeout(this.timer)
    const w = this.wait
    this.wait = null
    w?.ok(m)
  }

  private fail(e: Error) {
    clearTimeout(this.timer)
    const w = this.wait
    this.wait = null
    w?.no(e)
  }

  private call(q: PersonRequest, t: Transferable[] = []) {
    return new Promise<Uint8ClampedArray | null>((ok, no) => {
      this.wait = { ok, no }
      this.alive()
      this.w.postMessage(q, t)
    })
  }

  load = () => this.call({ op: 'load', gpu: this.gpu, ios: isIos() })

  run: Net = async (px, w, h) => {
    const m = await this.call({ op: 'run', id: ++this.n, px, w, h }, [px.buffer])
    if (!m) throw new Error('Tomt svar fra modellen')
    return m
  }

  stop(): void {
    this.w.terminate()
    this.fail(new Error('abort'))
  }
}

/** Modellen i egen tråd: WebGPU når den virker, ellers WASM i en ny tråd. Feiler WebGPU underveis, byttes det der. */
export function openNet(onPct: (pct: number) => void): { load: () => Promise<void>; side: () => number; run: Net; stop: () => void } {
  let cur: Promise<PersonWorker> | null = null
  let w: PersonWorker | null = null
  let stopped = false
  let gpu = false
  const open = async (allow: boolean) => {
    gpu = allow && !gpuFailed('fast') && (await hasWebGpu())
    if (stopped) throw new Error('abort')
    w = new PersonWorker(gpu, onPct)
    await w.load()
    return w
  }
  const get = (allow: boolean) => (cur ??= open(allow))
  /** Kjører `f` mot modellen, og en gang til i en ny tråd uten WebGPU hvis WebGPU feiler. */
  const withModel = async <R>(f: (x: PersonWorker) => Promise<R>): Promise<R> => {
    try {
      return await f(await get(true))
    } catch (e) {
      w?.stop()
      cur = null
      if (stopped || !gpu) throw stopped ? new Error('abort') : e
      markGpuFailed('fast')
      return f(await get(false))
    }
  }
  return {
    load: () => withModel(async () => undefined),
    side: () => (gpu ? NET_SIDE : NET_SIDE_CPU),
    // bildet sendes over til tråden, så hvert forsøk trenger sin egen kopi
    run: (px, width, h) => withModel((x) => x.run(px.slice(), width, h)),
    stop() {
      stopped = true
      w?.stop()
    },
  }
}

const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h })
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('canvas')
  return [c, g]
}

type Source = { el: HTMLVideoElement | ImageBitmap; w: number; h: number; to: (t: number) => Promise<void>; close: () => void }

async function openSource(blob: Blob, image: boolean): Promise<Source> {
  if (image) {
    const b = await createImageBitmap(blob)
    return { el: b, w: b.width, h: b.height, to: async () => undefined, close: () => b.close() }
  }
  const url = URL.createObjectURL(blob)
  const v = document.createElement('video')
  const close = () => {
    v.removeAttribute('src')
    v.load()
    v.remove()
    URL.revokeObjectURL(url)
  }
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  // Safari tegner ikke en video som ikke er på siden
  v.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0;pointer-events:none'
  document.body.appendChild(v)
  v.src = url
  await new Promise<void>((ok, no) => {
    const to = setTimeout(() => no(new Error('Videoen kunne ikke leses.')), 20_000)
    v.onloadeddata = () => { clearTimeout(to); ok() }
    v.onerror = () => { clearTimeout(to); no(new Error('Videoen kunne ikke leses.')) }
  }).catch((e: unknown) => { close(); throw e })
  return { el: v, w: v.videoWidth, h: v.videoHeight, to: async (t) => { if (Math.abs(v.currentTime - t) > 0.001) await seek(v, t) }, close }
}

export interface PersonOpts { net: Net; side: () => number; aborted: () => boolean; onFrame: (done: number) => void }

/** Maskene for ett tidsrom i en fil. */
export async function trackPerson(blob: Blob, image: boolean, span: Span, o: PersonOpts): Promise<MaskRun> {
  const src = await openSource(blob, image)
  try {
    const k = Math.min(1, MASK_SIDE / Math.max(src.w, src.h))
    const W = Math.max(2, Math.round(src.w * k)), H = Math.max(2, Math.round(src.h * k))
    const [, small] = canvas(W, H)
    /** Kjører modellen på et utsnitt (i maskens mål) og legger svaret på plass i en maske for hele bildet. */
    const look = async (b: Box): Promise<Uint8ClampedArray> => {
      const q = o.side() / Math.max(b.w, b.h)
      const nw = Math.max(64, Math.round((b.w * q) / 32) * 32), nh = Math.max(64, Math.round((b.h * q) / 32) * 32)
      const [c, g] = canvas(nw, nh)
      g.imageSmoothingQuality = 'high'
      g.drawImage(src.el, b.x / k, b.y / k, b.w / k, b.h / k, 0, 0, nw, nh)
      const m = await o.net(g.getImageData(0, 0, nw, nh).data, nw, nh)
      const im = g.createImageData(nw, nh)
      for (let i = 0; i < m.length; i++) im.data[i * 4 + 3] = m[i] as number
      g.putImageData(im, 0, 0)
      const [, full] = canvas(W, H)
      full.imageSmoothingQuality = 'high'
      full.drawImage(c, b.x, b.y, b.w, b.h)
      const px = full.getImageData(0, 0, W, H).data
      const out = new Uint8ClampedArray(W * H)
      for (let i = 0; i < out.length; i++) out[i] = px[i * 4 + 3] as number
      keepBig(out, W, H)
      return out
    }
    const all: Box = { x: 0, y: 0, w: W, h: H }
    const n = image ? 1 : Math.max(1, Math.ceil((span.b - span.a) * MASK_FPS))
    const f: Uint8Array[] = []
    let box: Box | null = null
    let prev: Uint8ClampedArray | null = null
    let gray: Uint8Array | null = null
    for (let i = 0; i < n; i++) {
      if (o.aborted()) throw new Error('abort')
      await src.to(span.a + (i + 0.5) / MASK_FPS)
      small.drawImage(src.el, 0, 0, W, H)
      const g = grayOf(small.getImageData(0, 0, W, H).data)
      const moved = gray ? change(g, gray) : 255
      if (moved < 0.05 && f.length) {
        // samme bilde som sist (kilden har færre bilder i sekundet, eller står stille)
        f.push(f[f.length - 1] as Uint8Array)
        o.onFrame(i + 1)
        continue
      }
      // nytt opptak (klippet i kilden): begynn på nytt
      if (moved > 45) box = prev = null
      if (!box || i % LOOK_EVERY === 0) {
        const b = boxOf(await look(all), W, H)
        if (b) box = box ? { x: Math.min(b.x, box.x), y: Math.min(b.y, box.y), w: Math.max(b.x + b.w, box.x + box.w) - Math.min(b.x, box.x), h: Math.max(b.y + b.h, box.y + box.h) - Math.min(b.y, box.y) } : b
      }
      const m: Uint8ClampedArray = box ? await look(box) : new Uint8ClampedArray(W * H)
      if (prev && gray) steady(m, prev, g, gray, W, H)
      const b = boxOf(m, W, H)
      box = b ? follow(box, b) : null
      prev = m
      gray = g
      f.push(pack(m))
      o.onFrame(i + 1)
    }
    return { a: span.a, b: image ? span.b : span.a + n / MASK_FPS, w: W, h: H, f }
  } finally {
    src.close()
  }
}
