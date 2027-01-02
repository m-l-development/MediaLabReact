import type { Mask } from './mask'
import type { SegReply, SegRequest } from './segment.worker'
import { fill, fits, parts, type Part } from './complete'
import { crisp, EDGE_SIDE, EDGE_SIDE_SMALL, matted, sharpen } from './matte'
import { alphaAtSize, maskCanvas, rgbaOf, shrink } from './raster'
import { isIos, keepStored } from '../../../services/ai/transformers'
import { bgScale, gpuFailed, GpuError, markGpuFailed, samScale, Segmenter, StallError, type CutKey, type Phase, type SamPrompt } from './segmenter'

/**
 * AI-segmenteringen (Segmenter) i egen tråd, med samme grensesnitt som Segmenter. Brukes av Isolate Subject, Photo
 * Design og Thumbnail Studio.
 *
 * Minne: ONNX Runtime sitt WebAssembly-minne kan ikke krympe. I hovedtråden ble det liggende (målt: rundt 1,7 GB) til
 * siden ble lastet på nytt. Her avsluttes tråden når verktøyet lukkes, og etter IDLE_MS uten AI-bruk, og da frigjøres
 * alt. Modellfilene ligger i nettleserens hurtigbuffer, så neste bruk starter modellen på et par sekunder uten ny
 * nedlasting. Bildet sendes som ImageBitmap (overføres, ingen kopi); masken kommer tilbake på samme måte.
 * Uten Worker (enhetstester) brukes Segmenter direkte.
 */
export const IDLE_MS = 120_000
/** Så lenge uten lyd fra tråden før den regnes som låst. Lengre enn tidsgrensene inne i tråden (STALL_MS, GPU_RUN_TIMEOUT_MS). */
export const SILENT_MS = 120_000
/** En nedlasting med fremdrift siste 10 sekunder går ferdig i bakgrunnen når brukeren avbryter; ellers har den stoppet opp. */
const FRESH_MS = 10_000

/** Brukeren avbrøt. Skal ikke vises som en feil. */
export class CancelledError extends Error {
  constructor() {
    super('cancelled')
    this.name = 'CancelledError'
  }
}

export class AiSegmenter {
  private w: Worker | null = null
  private core: Segmenter | null = null
  private seq = 0
  private loaded = new Set<CutKey>()
  /** Bildet AI-tråden har analysert for «Merk i bildet» (sendes bare på nytt når det er et annet bilde). */
  private img: { src: HTMLCanvasElement; id: number } | null = null
  private imgSeq = 0
  private idle: ReturnType<typeof setTimeout> | undefined
  private watch: ReturnType<typeof setTimeout> | undefined
  private pending = new Map<number, (e: Error) => void>()
  /** Øker ved avbrudd: et kall som fortsatt klargjør bildet, skal ikke starte etterpå. */
  private gen = 0
  private heard = 0
  private downloading = false

  private get direct(): Segmenter | null {
    if (typeof Worker !== 'undefined') return null
    return (this.core ??= new Segmenter())
  }

  private worker(): Worker {
    if (this.w) return this.w
    const w = (this.w = new Worker(new URL('./segment.worker.ts', import.meta.url), { type: 'module' }))
    // en avbrutt nedlasting som fortsatt har fremdrift, får gå ferdig før tråden avsluttes
    w.addEventListener('message', () => { if (this.w === w && !this.pending.size) this.rest() })
    return w
  }

  /** Avslutter tråden: alt minnet (modeller, analyse) frigjøres. Kall som venter, avvises med `why`. */
  private kill(why: Error = new CancelledError()) {
    clearTimeout(this.idle)
    clearTimeout(this.watch)
    this.w?.terminate()
    this.w = null
    this.loaded.clear()
    this.img = null
    this.downloading = false
    for (const p of [...this.pending.values()]) p(why)
  }

  /** Ingen AI-bruk på en stund: tråden avsluttes og minnet frigjøres. */
  private rest() {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.kill(), IDLE_MS)
  }

  /** Tråden ga lyd fra seg. Blir det helt stille mens noen venter, er den låst: den avsluttes, så neste forsøk starter friskt. */
  private alive() {
    this.heard = Date.now()
    clearTimeout(this.watch)
    if (this.pending.size) this.watch = setTimeout(() => {
      // maskinen eller telefonen sov: tråden sto også stille, og får ny tid i stedet for en falsk feil
      if (Date.now() - this.heard > SILENT_MS + 5000) this.alive()
      else this.kill(new StallError())
    }, SILENT_MS)
  }

  /**
   * Avbryter det som pågår; ventende kall avvises med CancelledError. En nedlasting i fremgang får gå ferdig i bakgrunnen
   * (ellers måtte hele modellen lastes ned på nytt neste gang). Alt annet stoppes ved å avslutte tråden.
   */
  cancel(): void {
    this.gen++
    if (!this.pending.size) return
    if (this.w && this.downloading && Date.now() - this.heard < FRESH_MS) {
      const w = this.w
      for (const [id, reject] of [...this.pending]) {
        w.postMessage({ id, op: 'drop' } satisfies SegRequest)
        reject(new CancelledError())
      }
      this.img = null
    } else this.kill()
  }

  private call(q: SegRequest, transfer: Transferable[], onPhase: (p: Phase) => void, onPct: (n: number) => void): Promise<Mask | null> {
    clearTimeout(this.idle)
    keepStored()
    const w = this.worker()
    return new Promise<Mask | null>((resolve, reject) => {
      const end = () => {
        w.removeEventListener('message', onMsg)
        w.removeEventListener('error', onErr)
        this.pending.delete(q.id)
        if (this.pending.size) return
        clearTimeout(this.watch)
        if (this.w === w) this.rest()
      }
      const onMsg = (ev: MessageEvent<SegReply>) => {
        const m = ev.data
        this.alive()
        if (m.id !== q.id) return
        if (m.type === 'phase') {
          this.downloading = false
          onPhase(m.phase)
        } else if (m.type === 'pct') {
          // 0 = modellen leses fra nettleseren: ingenting å la gå ferdig
          this.downloading = m.pct > 0 && m.pct < 100
          onPct(m.pct)
        }
        else if (m.type === 'done') {
          end()
          resolve(m.mask)
          // en modell feilet underveis, eller enheten har lite minne: ny tråd neste gang (modellfilene ligger i nettleseren)
          if (m.tired && this.w === w && !this.pending.size) this.kill()
        }
        else {
          const e = m.name === 'StallError' ? new StallError() : m.name === 'GpuError' ? new GpuError(m.message) : Object.assign(new Error(m.message), { name: m.name })
          end()
          reject(e)
          // etter en feil (f.eks. tomt for minne) svarer ONNX Runtime ikke lenger i samme tråd: ny tråd neste gang
          if (this.w === w) this.kill(e)
        }
      }
      // tråden krasjet (f.eks. tom for minne): ny tråd neste gang
      const onErr = (ev: ErrorEvent) => {
        const e = new Error(ev.message || 'AI-tråden stoppet')
        end()
        reject(e)
        if (this.w === w) this.kill(e)
      }
      this.pending.set(q.id, (e) => { end(); reject(e) })
      w.addEventListener('message', onMsg)
      w.addEventListener('error', onErr)
      this.alive()
      w.postMessage({ ...q, ios: isIos() }, transfer)
    })
  }

  isModelLoaded(key: CutKey): boolean {
    return this.direct ? key !== 'subject' && key !== 'people' && this.direct.isModelLoaded(key) : this.loaded.has(key)
  }

  /**
   * Feiler WebGPU, huskes det (her, for AI-tråden har ikke localStorage), og kjøringen gjentas på WASM i en ny tråd.
   */
  async removeBackground(key: CutKey, src: HTMLCanvasElement, onPhase: (p: Phase) => void, onPct: (n: number) => void): Promise<Mask> {
    const gen = this.gen
    try {
      if (key !== 'subject' && key !== 'people') return await this.cutout(key, src, onPhase, onPct, key !== 'fast' || gpuFailed(key))
      // kantmodellen (og SlimSAM når den trengs) er en del av samme nedlasting: fremdriften går én gang fra 0 til 100
      let at = 0
      const part = (to: number) => {
        const from = at
        at = to
        return (n: number) => onPct(n && Math.max(1, Math.round(from + ((to - from) * n) / 100)))
      }
      let a = await this.cutout(key, src, onPhase, part(73), true)
      const unsure = key === 'subject' ? parts(a, src.width, src.height) : []
      if (unsure.length) a = await this.whole(src, a, unsure, onPhase, part(83))
      return await this.edge(src, a, onPhase, part(100))
    } catch (e) {
      if (!(e instanceof GpuError) || key === 'subject' || key === 'people') throw e
      markGpuFailed(key)
      this.core = null
      if (gen !== this.gen) throw new CancelledError()
      return this.cutout(key, src, onPhase, onPct, true)
    }
  }

  private async cutout(key: CutKey, src: HTMLCanvasElement, onPhase: (p: Phase) => void, onPct: (n: number) => void, wasmOnly: boolean): Promise<Mask> {
    if (this.direct && (key === 'subject' || key === 'people')) return this.direct.cutout(key, src, onPhase, onPct)
    if (this.direct && key !== 'subject' && key !== 'people') return this.direct.removeBackground(key, src, onPhase, onPct, src, wasmOnly)
    const gen = this.gen
    // bare så stort som modellen ser: full oppløsning ga flere hundre MB ekstra i tråden og flere sekunder ventetid
    const bmp = await createImageBitmap(shrink(src, bgScale(key, src.width, src.height)))
    if (gen !== this.gen) throw new CancelledError()
    const a = await this.call({ id: ++this.seq, op: 'bg', key, bmp, size: { width: src.width, height: src.height }, wasmOnly }, [bmp], onPhase, onPct)
    if (!a) throw new Error('Tomt svar fra modellen')
    this.loaded.add(key)
    return a
  }

  /**
   * Modellen er usikker på store deler av motivet (`list`): SlimSAM får punkter inni det den fant, og motivet fylles ut
   * (complete.ts). Er den sikker, lastes ikke SlimSAM ned. Går det ikke (nett, minne), brukes masken som den er.
   */
  private async whole(src: HTMLCanvasElement, a: Mask, list: readonly Part[], onPhase: (p: Phase) => void, onPct: (n: number) => void): Promise<Mask> {
    const W = src.width, H = src.height, gen = this.gen
    const found: Mask[] = []
    try {
      let px: Uint8ClampedArray | null = null
      for (const p of list) {
        let best: Mask | null = null, top = 0
        for (const points of [p.more, p.one]) {
          const s = await this.samMask(src, { points }, [], onPhase, onPct, true)
          const v = s ? fits(a, s, (px ??= rgbaOf(src)), points, W, H) : 0
          if (s && v > top) [best, top] = [s, v]
          if (top > 0.95) break
        }
        if (best) found.push(best)
      }
    } catch (e) {
      if (e instanceof CancelledError || gen !== this.gen) throw new CancelledError()
    }
    // iPhone: minnet fra modellene frigjøres før kanten regnes ut
    if (isIos() && this.w && !this.pending.size) this.kill()
    return fill(a, found, W, H)
  }

  /**
   * Jevnere kant på en ferdig maske (matte.ts). Et eget kall, så iPhone kan gjøre det i en ny tråd etter at minnet fra de andre
   * modellene er frigjort. Går det ikke (nett, minne), brukes masken som den er.
   */
  async edge(src: HTMLCanvasElement, a: Mask, onPhase: (p: Phase) => void = () => undefined, onPct: (n: number) => void = () => undefined): Promise<Mask> {
    const gen = this.gen
    const phone = isIos() || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)
    const k = Math.min(1, (phone ? EDGE_SIDE_SMALL : EDGE_SIDE) / Math.max(src.width, src.height))
    const small = shrink(src, k)
    const w = small.width, h = small.height
    try {
      const m = w === src.width && h === src.height ? a.slice() : alphaAtSize(maskCanvas(a, src.width, src.height), w, h)
      const full = (o: Mask): Mask => {
        const g = src.getContext('2d')
        if (!g || (w === src.width && h === src.height)) return crisp(o)
        return crisp(sharpen(rgbaOf(small), o, w, h, src.width, src.height, (y, n) => g.getImageData(0, y, src.width, n).data))
      }
      const done = (o: Mask): Mask => {
        const r = full(o)
        matted.add(r)
        return r
      }
      if (this.direct) return done(await this.direct.edge(small, m, onPhase, onPct))
      const bmp = await createImageBitmap(small)
      if (gen !== this.gen) throw new CancelledError()
      const o = await this.call({ id: ++this.seq, op: 'edge', bmp, mask: m }, [bmp], onPhase, onPct)
      return o ? done(o) : a
    } catch (e) {
      if (e instanceof CancelledError || gen !== this.gen) throw new CancelledError()
      return a
    }
  }

  async samMask(src: HTMLCanvasElement, prompt: SamPrompt, negatives: { x: number; y: number }[], onPhase: (p: Phase) => void, onPct: (n: number) => void, whole = false): Promise<Mask | null> {
    if (this.direct) return this.direct.samMask(src, prompt, negatives, onPhase, onPct, whole)
    const fresh = !this.w || this.img?.src !== src
    if (fresh) this.img = { src, id: ++this.imgSeq }
    const img = this.img as { src: HTMLCanvasElement; id: number }
    const gen = this.gen
    const bmp = fresh ? await createImageBitmap(shrink(src, samScale(src.width, src.height))) : null
    if (gen !== this.gen) {
      if (fresh) this.img = null
      throw new CancelledError()
    }
    return this.call({ id: ++this.seq, op: 'sam', imgId: img.id, bmp, prompt, negatives, whole, size: { width: src.width, height: src.height } }, bmp ? [bmp] : [], onPhase, onPct)
  }

  forgetImage(): void {
    if (this.direct) { this.direct.forgetImage(); return }
    this.img = null
    this.w?.postMessage({ id: 0, op: 'forget' } satisfies SegRequest)
  }

  /** Verktøyet lukkes: tråden og alt minnet den brukte, frigjøres. */
  dispose(): void {
    this.direct?.dispose()
    this.core = null
    this.gen++
    this.kill()
  }
}
