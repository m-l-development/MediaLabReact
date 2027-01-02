import { hasWebGpu, loadTransformers, progressTracker, type OnnxModelLike, type RawImageLike, type SamInputs, type SamModelLike, type SamProcessorLike, type TransformersLib } from '../../../services/ai/transformers'
import { localStore } from '../../../shared/lib/storage'
import { fuse, hasPeople } from './fuse'
import { isDegenerate, type Mask } from './mask'
import { crisp, EDGE_ID, edgeInput, edgeMask, matted, trimap } from './matte'
import { alphaAtSize, makeCanvas, maskCanvas, rgbaOf, shrink } from './raster'

/**
 * Modellene (IS-03, IS-04, IS-06). Objekt var BiRefNet_lite, men den feiler i Chrome 154 både på WebGPU (shaderfeil)
 * og WASM (tom for minne etter ~35 s), i alle versjoner av transformers.js (TB-7BF5C1). ormbg (Apache 2.0) gir like gode
 * masker, kjører på WASM i alle nettlesere og er 44 MB (uint8) mot 115 + 224 MB.
 */
export const MODELS = { fine: 'onnx-community/ormbg-ONNX', fast: 'Xenova/modnet' } as const
export const SAM_ID = 'Xenova/slimsam-77-uniform'
export type ModelKey = keyof typeof MODELS
/**
 * Det verktøyene ber om. `subject` = hovedmotivet, `people` = bare folk: modellene stemmer sammen (fuse.ts). `fine` og `fast`
 * er én modell alene.
 */
export type CutKey = ModelKey | 'subject' | 'people'
/** Hvor mennesker er i bildet (MediaPipe selfie multiclass, Apache 2.0, 4 MB): egen fil, se public/ai/LES-MEG.md. */
const PEOPLE_FILE = 'personer-1'
const PEOPLE_SIDE = 256

/** Presisjon per modell og enhet. ormbg støttes ikke av WebGPU i ONNX Runtime (MaxPool med ceil), så den kjøres bare på WASM. */
const RUN: Record<ModelKey, { gpu: string | null; wasm: string }> = {
  fine: { gpu: null, wasm: 'uint8' },
  fast: { gpu: 'fp32', wasm: 'fp32' },
}

/** Korteste side modellen ser (ormbg 1024 × 1024, MODNet 512). Større bilder skaleres ned før de sendes til AI-tråden. */
const MODEL_SIDE: Record<ModelKey, number> = { fine: 1024, fast: 512 }
/** Lengste side SlimSAM ser. */
const SAM_SIDE = 1024
export const bgScale = (key: CutKey, W: number, H: number): number => Math.min(1, MODEL_SIDE[key === 'fast' ? 'fast' : 'fine'] / Math.min(W, H))
export const samScale = (W: number, H: number): number => Math.min(1, SAM_SIDE / Math.max(W, H))
/** Størrelsen masken skal ha (originalbildets), når bildet som analyseres er skalert ned. */
export interface Size { width: number; height: number }

type Pipe = ((input: unknown) => Promise<RawImageLike | RawImageLike[]>) & { device?: string; dtype?: string; dispose?: () => Promise<void> }

export type Phase = 'model' | 'run' | 'analyze' | 'seg'

/** Modeller der WebGPU har feilet på denne maskinen (TB-7BF5C1): neste gang går vi rett til WASM uten å laste ned GPU-filen først. */
export const GPU_FAIL_KEY = 'ml.isolate.gpuFail'
const GPU_FAIL_DAYS = 30
/**
 * En GPU-kjøring som ikke svarer innen dette, regnes som feilet, og WASM brukes i stedet (ellers hang verktøyet for
 * alltid). WASM bruker 1–5 s på MODNet, så det lønner seg ikke å vente lenger på en treg GPU.
 */
export const GPU_RUN_TIMEOUT_MS = 15_000

/**
 * Tar en modellfil ut av nettleserens buffer. Er innloggingen utløpt når filen hentes, svarer serveren med innloggingssiden,
 * og den ville ellers blitt husket som modellen for alltid.
 */
export async function forgetCached(file: string): Promise<void> {
  try {
    for (const name of await caches.keys()) {
      const c = await caches.open(name)
      for (const r of await c.keys()) if (new URL(r.url).pathname.endsWith(`/ai/${file}`)) await c.delete(r)
    }
  } catch {
    // uten buffer er det ingenting å glemme
  }
}

/**
 * WebGPU feilet eller svarte ikke. ONNX Runtime er da ubrukelig i tråden: også WASM feiler, eller venter til GPU-en er
 * ferdig (målt med programvare-GPU: 111 s i stedet for 1 s). Reserven må derfor kjøres i en ny tråd (segment-client.ts).
 */
export class GpuError extends Error {
  constructor(why = '') {
    super(`WebGPU: ${why}`)
    this.name = 'GpuError'
  }
}

function readGpuFails(): Partial<Record<ModelKey, number>> {
  try {
    const v: unknown = JSON.parse(localStore.get(GPU_FAIL_KEY) ?? '{}')
    return v && typeof v === 'object' ? (v as Partial<Record<ModelKey, number>>) : {}
  } catch {
    return {}
  }
}

export function gpuFailed(key: ModelKey): boolean {
  const at = readGpuFails()[key]
  return typeof at === 'number' && Date.now() - at < GPU_FAIL_DAYS * 864e5
}

export function markGpuFailed(key: ModelKey): void {
  localStore.set(GPU_FAIL_KEY, JSON.stringify({ ...readGpuFails(), [key]: Date.now() }))
}

/** Så lenge uten fremdrift i nedlastingen/klargjøringen av en modell før ventingen avbrytes (TB-7BF5C1). */
export const STALL_MS = 90_000

/** Nedlastingen eller klargjøringen av en modell stoppet opp (ingen fremdrift på STALL_MS). */
export class StallError extends Error {
  constructor() {
    super('stalled')
    this.name = 'StallError'
  }
}

/**
 * Avbryter ventingen når det ikke kommer fremdrift på `ms` (f.eks. en nedlasting som stopper uten feil), i stedet for å
 * henge for alltid med alle knapper låst. `start` får en funksjon den kaller ved hver fremdrift.
 */
export function stallGuard<T>(start: (activity: () => void) => Promise<T>, ms = STALL_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let t: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      clearTimeout(t)
      t = setTimeout(() => reject(new StallError()), ms)
    }
    arm()
    start(arm).then(
      (v) => { clearTimeout(t); resolve(v) },
      (e: unknown) => { clearTimeout(t); reject(e instanceof Error ? e : new Error(String(e))) },
    )
  })
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e: unknown) => {
        clearTimeout(t)
        reject(e instanceof Error ? e : new Error(String(e)))
      },
    )
  })
}

export interface SamPrompt {
  points?: { x: number; y: number; label: 0 | 1 }[]
  box?: { x0: number; y0: number; x1: number; y1: number }
}

/**
 * AI-delen av Isolate Subject. Modeller lastes én gang og gjenbrukes til `dispose()` (når verktøyet lukkes).
 * WebGPU brukes for MODNet når den finnes. Feiler den, kastes GpuError, og kalleren bruker WASM i en ny tråd.
 */
export class Segmenter {
  private pipes: Partial<Record<ModelKey, Pipe>> = {}
  private sam: { model: SamModelLike; proc: SamProcessorLike } | null = null
  private peopleNet: OnnxModelLike | null = null
  private peopleLoading: Promise<OnnxModelLike> | null = null
  private edgeNet: OnnxModelLike | null = null
  private edgeLoading: Promise<OnnxModelLike> | null = null
  /** Minnet bør frigjøres etter svaret: en modell feilet (ONNX Runtime svarer ikke lenger da), eller enheten har lite minne. */
  tired = false
  private embedding: { src: HTMLCanvasElement; inputs: SamInputs; emb: Record<string, unknown> } | null = null

  /** Nedlastinger som pågår: et nytt klikk, nytt bilde eller bytte av modus venter på den samme i stedet for å starte en ny. */
  private loading = new Map<string, { p: Promise<Pipe>; listeners: Set<(n: number) => void> }>()

  private samLoading: { p: Promise<{ model: SamModelLike; proc: SamProcessorLike }>; listeners: Set<(n: number) => void> } | null = null

  /** SlimSAM lastes én gang, også når brukeren avbryter og prøver igjen mens den lastes ned. */
  private loadSam(T: TransformersLib, onPct: (n: number) => void) {
    if (this.samLoading) {
      this.samLoading.listeners.add(onPct)
      return this.samLoading.p
    }
    const listeners = new Set([onPct])
    const turn = this.peopleLoading?.catch(() => undefined)
    const p = stallGuard(async (activity) => {
      if (turn) await turn
      const cb = progressTracker((n) => { activity(); for (const f of listeners) f(n) })
      const [model, proc] = await Promise.all([
        T.SamModel.from_pretrained(SAM_ID, { progress_callback: cb }),
        T.AutoProcessor.from_pretrained(SAM_ID, { progress_callback: cb }),
      ])
      return (this.sam = { model, proc })
    }).finally(() => { this.samLoading = null })
    this.samLoading = { p, listeners }
    return p
  }

  private pipe(T: TransformersLib, key: ModelKey, onPct: (n: number) => void, wasmOnly: boolean): Promise<Pipe> {
    const cached = this.pipes[key]
    if (cached && !(wasmOnly && cached.device !== 'wasm')) return Promise.resolve(cached)
    const id = `${key}:${wasmOnly ? 'wasm' : 'any'}`
    const running = this.loading.get(id)
    if (running) {
      // viser fremdriften også for den som kom til senere
      running.listeners.add(onPct)
      return running.p
    }
    const listeners = new Set([onPct])
    // en nedlasting som stopper opp, avbrytes og fjernes fra køen, så neste forsøk starter på nytt
    const p = stallGuard((activity) => this.loadPipe(T, key, (n) => { activity(); for (const f of listeners) f(n) }, wasmOnly)).finally(() => this.loading.delete(id))
    this.loading.set(id, { p, listeners })
    return p
  }

  private async loadPipe(T: TransformersLib, key: ModelKey, onPct: (n: number) => void, wasmOnly: boolean): Promise<Pipe> {
    if (this.peopleLoading) await this.peopleLoading.catch(() => undefined)
    const { gpu: gpuType, wasm } = RUN[key]
    const gpu = !!gpuType && !wasmOnly && (await hasWebGpu())
    const [device, dtype] = gpu && gpuType ? ['webgpu', gpuType] : ['wasm', wasm]
    try {
      const p = (await T.pipeline('background-removal', MODELS[key], { device, dtype, progress_callback: progressTracker(onPct) })) as Pipe
      p.device = device
      p.dtype = dtype
      // byttet enhet (GPU → WASM): den gamle frigjøres
      void this.pipes[key]?.dispose?.().catch(() => undefined)
      this.pipes[key] = p
      return p
    } catch (e) {
      throw device === 'webgpu' ? new GpuError(String(e)) : e
    }
  }

  isModelLoaded(key: ModelKey): boolean {
    return !!this.pipes[key]
  }

  /**
   * Pikslene gis rett til modellen. Før gikk bildet i full størrelse via en PNG-fil (koding, dekoding og flere kopier):
   * målt til rundt 2 s ekstra per kjøring og flere hundre MB for et 12 MP-bilde.
   */
  private async infer(pipe: Pipe, img0: RawImageLike, W: number, H: number): Promise<Mask> {
    const out = await pipe(img0)
    const img = Array.isArray(out) ? out[0] : out
    if (!img) throw new Error('Tomt svar fra modellen')
    return alphaAtSize(img.toCanvas(), W, H, img.channels === 4 ? 3 : 0)
  }

  /** Bakgrunnsfjerning med Person (MODNet) eller Objekt (ormbg). Kaster GpuError når WebGPU feiler: prøv igjen med `wasmOnly` i en ny tråd. */
  async removeBackground(key: ModelKey, src: HTMLCanvasElement, onPhase: (p: Phase) => void, onPct: (n: number) => void, size: Size = src, wasmOnly = false): Promise<Mask> {
    const T = await loadTransformers()
    onPhase(this.pipes[key] ? 'run' : 'model')
    const pipe = await this.pipe(T, key, onPct, wasmOnly)
    onPhase('run')
    const small = shrink(src, bgScale(key, src.width, src.height))
    const raw = new T.RawImage(rgbaOf(small), small.width, small.height, 4)
    const run = this.infer(pipe, raw, size.width, size.height)
    if (pipe.device === 'wasm') return run
    let a: Mask
    try {
      a = await withTimeout(run, GPU_RUN_TIMEOUT_MS)
    } catch (e) {
      throw new GpuError(String(e))
    }
    if (pipe.dtype === 'fp16' && isDegenerate(a)) throw new GpuError('ubrukelig maske')
    return a
  }

  /**
   * Filen ligger hos oss, og transformers.js ser etter den der bare mens den lastes. Innstillingen gjelder hele biblioteket:
   * lastes en annen modell samtidig, ville den blitt hentet fra feil sted, og svaret (en HTML-side) husket i nettleseren.
   * Derfor ventes det på de som er i gang, og de som kommer etter, venter på denne.
   */
  private loadPeople(T: TransformersLib, onPct: (n: number) => void): Promise<OnnxModelLike> {
    if (this.peopleNet) return Promise.resolve(this.peopleNet)
    if (this.peopleLoading) return this.peopleLoading
    const running = [...[...this.loading.values()].map((q) => q.p), this.samLoading?.p, this.edgeLoading].map((p) => Promise.resolve<unknown>(p).catch(() => undefined))
    const p = Promise.all(running).then(() => this.fetchPeople(T, onPct)).finally(() => { this.peopleLoading = null })
    this.peopleLoading = p
    return p
  }

  private async fetchPeople(T: TransformersLib, onPct: (n: number) => void): Promise<OnnxModelLike> {
    T.env.allowLocalModels = true
    T.env.localModelPath = `${location.origin}${import.meta.env.BASE_URL}`
    try {
      return (this.peopleNet = await stallGuard((activity) => T.AutoModel.from_pretrained('ai', {
        config: { model_type: 'personer' }, subfolder: '', model_file_name: PEOPLE_FILE, dtype: 'fp32', device: 'wasm',
        progress_callback: progressTracker((n) => { activity(); onPct(n) }),
      })))
    } catch (e) {
      await forgetCached(`${PEOPLE_FILE}.onnx`)
      throw e
    } finally {
      T.env.allowLocalModels = false
    }
  }

  /** Hvor sannsynlig det er at hvert punkt er en del av et menneske (hud, hår, klær). */
  private async people(T: TransformersLib, src: HTMLCanvasElement, W: number, H: number, onPct: (n: number) => void): Promise<Mask> {
    const net = await this.loadPeople(T, onPct)
    const S = PEOPLE_SIDE
    const c = makeCanvas(S, S)
    c.getContext('2d')?.drawImage(src, 0, 0, S, S)
    const px = rgbaOf(c)
    const x = new Float32Array(S * S * 3)
    for (let i = 0; i < S * S; i++) for (let k = 0; k < 3; k++) x[i * 3 + k] = (px[i * 4 + k] as number) / 255
    const out = Object.values(await net({ input_29: new T.Tensor('float32', x, [1, S, S, 3]) }))[0]?.data
    if (!out || out.length !== S * S * 6) throw new Error('Tomt svar fra modellen')
    const a = new Uint8ClampedArray(S * S)
    for (let i = 0; i < a.length; i++) {
      let max = -Infinity, sum = 0
      for (let k = 0; k < 6; k++) max = Math.max(max, out[i * 6 + k] as number)
      for (let k = 0; k < 6; k++) sum += Math.exp((out[i * 6 + k] as number) - max)
      a[i] = Math.round(255 * (1 - Math.exp((out[i * 6] as number) - max) / sum))
    }
    return alphaAtSize(maskCanvas(a, S, S), W, H)
  }

  /**
   * Hovedmotivet (`subject`) eller folkene (`people`) i bildet. Uten mennesker er det Objekt-modellen alene. Feiler en av
   * tilleggsmodellene (nett, minne), brukes det de andre ga: et litt dårligere utklipp er bedre enn ingen.
   */
  async cutout(key: 'subject' | 'people', src: HTMLCanvasElement, onPhase: (p: Phase) => void, onPct: (n: number) => void, size: Size = src): Promise<Mask> {
    const T = await loadTransformers()
    const W = size.width, H = size.height
    const ready = !!this.peopleNet && !!this.pipes.fine
    onPhase(ready ? 'run' : 'model')
    // fremdriften går én gang fra 0 til 100 for alle filene, etter størrelsen på dem
    const part = (from: number, to: number) => (n: number) => onPct(n ? Math.round(from + ((to - from) * n) / 100) : 0)
    const skip = () => {
      this.tired = true
      return null
    }
    const q = await this.people(T, src, W, H, part(0, 6)).catch(skip)
    const found = !!q && hasPeople(q)
    if (!this.pipes.fine) {
      onPhase('model')
      await this.pipe(T, 'fine', part(6, found ? 62 : 100), true)
    }
    if (found && this.pipes.fast?.device !== 'wasm') {
      onPhase('model')
      await this.pipe(T, 'fast', part(62, 100), true).catch(skip)
    }
    onPhase('run')
    const o = await this.removeBackground('fine', src, () => undefined, () => undefined, size, true)
    if (!q || !found) return o
    const n = await this.removeBackground('fast', src, () => undefined, () => undefined, size, true).catch(skip)
    return fuse(o, n ?? q, q, W, H, key === 'people')
  }

  private loadEdge(T: TransformersLib, onPct: (n: number) => void): Promise<OnnxModelLike> {
    if (this.edgeNet) return Promise.resolve(this.edgeNet)
    if (this.edgeLoading) return this.edgeLoading
    const turn = this.peopleLoading?.catch(() => undefined)
    const p = stallGuard(async (activity) => {
      if (turn) await turn
      return (this.edgeNet = await T.AutoModel.from_pretrained(EDGE_ID, {
        config: { model_type: 'kant' }, subfolder: 'onnx', model_file_name: 'model', dtype: 'q8', device: 'wasm',
        progress_callback: progressTracker((n) => { activity(); onPct(n) }),
      }))
    }).finally(() => { this.edgeLoading = null })
    this.edgeLoading = p
    return p
  }

  /** Jevnere kant på en ferdig maske (matte.ts). `a` er masken i bildets størrelse (`src`), svaret er i `size`. */
  async edge(src: HTMLCanvasElement, a: Mask, onPhase: (p: Phase) => void, onPct: (n: number) => void, size: Size = src): Promise<Mask> {
    const T = await loadTransformers()
    if (!this.edgeNet) onPhase('model')
    const net = await this.loadEdge(T, onPct)
    onPhase('run')
    const w = src.width, h = src.height
    const tri = trimap(a, w, h)
    const { data, W, H } = edgeInput(rgbaOf(src), tri, w, h)
    const out = Object.values(await net({ pixel_values: new T.Tensor('float32', data, [1, 4, H, W]) }))[0]?.data
    if (!out || out.length !== W * H) throw new Error('Tomt svar fra modellen')
    const o = crisp(alphaAtSize(maskCanvas(edgeMask(out, tri, w, h, W), w, h), size.width, size.height))
    matted.add(o)
    return o
  }

  /** «Merk i bildet» (SlimSAM): maske for punkter/firkant. Bildet analyseres én gang per kildebilde. */
  async samMask(src: HTMLCanvasElement, prompt: SamPrompt, negatives: { x: number; y: number }[], onPhase: (p: Phase) => void, onPct: (n: number) => void, whole = false, size: Size = src): Promise<Mask | null> {
    const T = await loadTransformers()
    if (!this.sam) {
      onPhase('model')
      this.sam = await this.loadSam(T, onPct)
    }
    const { model, proc } = this.sam
    if (!this.embedding || this.embedding.src !== src) {
      onPhase('analyze')
      const small = shrink(src, samScale(src.width, src.height))
      const inputs = await proc(new T.RawImage(rgbaOf(small), small.width, small.height, 4))
      this.embedding = { src, inputs, emb: await model.get_image_embeddings(inputs) }
    }
    onPhase('seg')
    const { inputs, emb } = this.embedding
    const rs = inputs.reshaped_input_sizes[0] ?? [1, 1]
    const rh = rs[0] ?? 1
    const rw = rs[1] ?? 1
    const b = prompt.box
    let pts = prompt.points ? [...prompt.points] : []
    let boxOk = false
    if (b) {
      boxOk = (model.sessions?.prompt_encoder_mask_decoder?.inputNames ?? []).includes('input_boxes')
      const cx = (b.x0 + b.x1) / 2
      const cy = (b.y0 + b.y1) / 2
      const dx = (b.x1 - b.x0) * 0.22
      const dy = (b.y1 - b.y0) * 0.22
      // Modeller uten firkant-inngang får fem punkter i firkanten i stedet.
      pts = boxOk
        ? [{ x: cx, y: cy, label: 1 }]
        : [{ x: cx, y: cy, label: 1 }, { x: cx - dx, y: cy, label: 1 }, { x: cx + dx, y: cy, label: 1 }, { x: cx, y: cy - dy, label: 1 }, { x: cx, y: cy + dy, label: 1 }]
    }
    pts = pts.concat(negatives.map((n) => ({ x: n.x, y: n.y, label: 0 as const })))
    const feed: Record<string, unknown> = {
      ...emb,
      input_points: new T.Tensor('float32', Float32Array.from(pts.flatMap((p) => [p.x * rw, p.y * rh])), [1, 1, pts.length, 2]),
      input_labels: new T.Tensor('int64', BigInt64Array.from(pts.map((p) => BigInt(p.label))), [1, 1, pts.length]),
    }
    if (b && boxOk) feed.input_boxes = new T.Tensor('float32', Float32Array.from([b.x0 * rw, b.y0 * rh, b.x1 * rw, b.y1 * rh]), [1, 1, 4])
    const out = await model(feed)
    const masks = await proc.post_process_masks(out.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes)
    const mk = T.RawImage.fromTensor((masks[0] as unknown[])[0])
    const scores = out.iou_scores.data
    const n = mk.channels || 3
    let best = 0
    for (let i = 1; i < Math.min(n, scores.length); i++) if ((scores[i] ?? 0) > (scores[best] ?? 0)) best = i
    // «Velg objekt»: SAM gir tre forslag (del, større del, hele objektet). Det største av dem modellen er nesten like
    // sikker på, er som regel hele objektet (hele personen i stedet for bare skjorta).
    if (whole) {
      const area = (k: number) => {
        let a = 0
        for (let i = 0; i < mk.width * mk.height; i++) if (mk.data[i * n + k]) a++
        return a
      }
      let pick = best
      let pa = area(best)
      // et forslag som dekker nesten hele bildet, er ikke «objektet» (det er bakgrunnen og objektet sammen)
      const all = mk.width * mk.height
      for (let k = 0; k < Math.min(n, scores.length); k++) {
        if (k === best || (scores[k] ?? 0) < (scores[best] ?? 0) * 0.85) continue
        const ak = area(k)
        if (ak > pa && ak < all * 0.9) {
          pick = k
          pa = ak
        }
      }
      best = pick
    }
    const m = makeCanvas(mk.width, mk.height)
    const g = m.getContext('2d')
    if (!g) return null
    const id = g.createImageData(mk.width, mk.height)
    let on = 0
    for (let i = 0; i < mk.width * mk.height; i++) {
      const v = mk.data[i * n + best] ? 255 : 0
      id.data[i * 4] = 255
      id.data[i * 4 + 1] = 255
      id.data[i * 4 + 2] = 255
      id.data[i * 4 + 3] = v
      if (v) on++
    }
    if (!on) return null
    g.putImageData(id, 0, 0)
    const a = alphaAtSize(m, size.width, size.height)
    if (b) {
      const W = size.width
      const H = size.height
      const X0 = Math.floor(b.x0 * W)
      const X1 = Math.ceil(b.x1 * W)
      const Y0 = Math.floor(b.y0 * H)
      const Y1 = Math.ceil(b.y1 * H)
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (x < X0 || x >= X1 || y < Y0 || y >= Y1) a[i] = 0
    }
    return a
  }

  /** Bildet er endret (utfylling, beskjæring): analysen for «Merk i bildet» må lages på nytt. */
  forgetImage(): void {
    this.embedding = null
  }

  /** Frigjør modellene (kalles når verktøyet lukkes). */
  dispose(): void {
    for (const p of Object.values(this.pipes)) void p?.dispose?.().catch(() => undefined)
    void this.peopleNet?.dispose?.().catch(() => undefined)
    this.peopleNet = null
    void this.edgeNet?.dispose?.().catch(() => undefined)
    this.edgeNet = null
    this.pipes = {}
    this.loading.clear()
    this.samLoading = null
    this.sam = null
    this.embedding = null
  }
}
