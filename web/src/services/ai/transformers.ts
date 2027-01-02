/**
 * transformers.js 3.5.1 fra egen vert (/vendor, låst med SHA-384 i media-lab/build/vendor-lock.json – aldri CDN).
 * Lastes først når et AI-verktøy brukes, og deles av alle verktøy (Isolate Subject, Thumbnail, Photo, Motion).
 */
const VENDOR = '/vendor/transformers-3.5.1/'
/**
 * Med COEP må også svaret for et trådskript ha COEP. Filene ligger som «immutable» i nettleseren i et år, så en fil som
 * ble hentet før COEP kom, ville blitt blokkert. Tillegget gir filene en ny adresse. Endres hvis hodene endres igjen.
 */
export const ISOLATED = '?coep=1'
const TRANSFORMERS_URL = `${VENDOR}transformers.min.js${ISOLATED}`

/**
 * iPhone og iPad har stramme minnegrenser per side: én tråd der, som før COEP. Safari på Mac får flere (målt 2026-12-30 i
 * WebKit på Apple-brikke: Objekt 14 s med én tråd, 8 s med to). iPad oppgir seg som Mac og kjennes igjen på berøring.
 */
export function isIos(ua: string = navigator.userAgent, touch: number = navigator.maxTouchPoints ?? 0): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)
}

let single = false
/** Berøring er ikke synlig i en egen tråd, så siden sier fra til tråden når den kjører på iPhone eller iPad. */
export function singleThread(): void {
  single = true
}

/** Den delen av transformers.js-API-et Media Lab bruker (holdes smalt med vilje). */
export interface RawImageLike {
  width: number
  height: number
  channels: number
  data: Uint8Array | Uint8ClampedArray
  toCanvas(): HTMLCanvasElement | OffscreenCanvas
}

export type ProgressInfo = { status?: string; name?: string; file?: string; loaded?: number; total?: number }
export type ProgressCallback = (p: ProgressInfo) => void

export interface TransformersLib {
  env: { allowLocalModels: boolean; localModelPath?: string; useBrowserCache?: boolean; useCustomCache?: boolean; customCache?: ModelStore; backends: { onnx: { wasm: { wasmPaths: { mjs: string; wasm: string }; numThreads?: number } } } }
  pipeline(task: string, model: string, opts: { device: string; dtype: string; progress_callback?: ProgressCallback }): Promise<(input: unknown) => Promise<RawImageLike | RawImageLike[]>>
  SamModel: { from_pretrained(id: string, opts: { progress_callback?: ProgressCallback }): Promise<SamModelLike> }
  AutoProcessor: { from_pretrained(id: string, opts: { progress_callback?: ProgressCallback }): Promise<SamProcessorLike> }
  RawImage: { new (data: Uint8ClampedArray, width: number, height: number, channels: 4): RawImageLike; fromTensor(t: unknown): RawImageLike }
  /** Generisk ONNX-modell (f.eks. LaMa): innganger og utganger etter navn. */
  AutoModel: { from_pretrained(id: string, opts: { config: { model_type: string }; subfolder: string; model_file_name: string; dtype: string; device: string; progress_callback?: ProgressCallback }): Promise<OnnxModelLike> }
  Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => unknown
}

export interface OnnxModelLike {
  (feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>>
  dispose?(): Promise<void>
}

export interface SamInputs {
  reshaped_input_sizes: number[][]
  original_sizes: unknown
}
export interface SamModelLike {
  (feed: Record<string, unknown>): Promise<{ pred_masks: unknown; iou_scores: { data: ArrayLike<number> } }>
  get_image_embeddings(inputs: SamInputs): Promise<Record<string, unknown>>
  sessions?: { prompt_encoder_mask_decoder?: { inputNames?: string[] } }
}
export interface SamProcessorLike {
  (image: unknown): Promise<SamInputs>
  post_process_masks(masks: unknown, original: unknown, reshaped: unknown): Promise<unknown[][]>
}

/** Modellfilene i nettleseren. Navnet er det transformers.js selv brukte, så det brukerne alt har lastet ned, gjelder fortsatt. */
const STORE = 'transformers-cache'
export interface ModelStore {
  match(url: string): Promise<Response | undefined>
  put(url: string, r: Response): Promise<void>
}
/** Filene som ble funnet i nettleseren: de lastes ikke ned, og skal ikke vises som en nedlasting. */
const found = new Set<string>()

/**
 * Lageret transformers.js spør før det laster ned noe. Som bibliotekets eget, men husker hva som alt lå der (progressTracker),
 * og en fil som ikke lar seg lagre, stopper ikke verktøyet.
 */
export function modelStore(all: Pick<CacheStorage, 'open'> | undefined = typeof caches === 'undefined' ? undefined : caches): ModelStore {
  return {
    async match(url) {
      const r = await all?.open(STORE).then((c) => c.match(url, { ignoreVary: true })).catch(() => undefined)
      if (r) found.add(url)
      else found.delete(url)
      return r
    },
    async put(url, r) {
      try {
        await (await all?.open(STORE))?.put(url, r)
      } catch (e) {
        console.warn('AI-modellen kunne ikke lagres i nettleseren og må lastes ned igjen neste gang.', e)
      }
    },
  }
}

let asked = false
/**
 * Ber nettleseren beholde det appen har lagret (modeller og prosjekter), også når disken er nesten full. Ellers kan den
 * slette alt uten å si fra. Kalles fra siden, for tråder kan ikke spørre. Høyst én gang per åpning.
 */
export function keepStored(storage: Pick<StorageManager, 'persist' | 'persisted'> | undefined = typeof navigator === 'undefined' ? undefined : navigator.storage): void {
  if (asked || !storage?.persist) return
  asked = true
  void storage.persisted().then((yes) => yes || storage.persist()).catch(() => undefined)
}

let lib: Promise<TransformersLib> | null = null

export function loadTransformers(): Promise<TransformersLib> {
  lib ??= import(/* @vite-ignore */ TRANSFORMERS_URL).then((m: TransformersLib) => {
    m.env.allowLocalModels = false
    m.env.useBrowserCache = false
    m.env.useCustomCache = true
    m.env.customCache = modelStore()
    const ort = `${location.origin}${VENDOR}ort-wasm-simd-threaded.jsep`
    m.env.backends.onnx.wasm.wasmPaths = { mjs: `${ort}.mjs${ISOLATED}`, wasm: `${ort}.wasm${ISOLATED}` }
    if (single || isIos()) m.env.backends.onnx.wasm.numThreads = 1
    return m
  }).catch((e: unknown) => {
    lib = null
    throw e
  })
  return lib
}

/**
 * Samler nedlastingen av alle filene en modell består av, i prosent. Filer som alt ligger i nettleseren, teller ikke: er alle
 * der, blir det 0 hele veien (fortsatt et livstegn), og appen viser at modellen gjøres klar i stedet for at den lastes ned.
 */
export function progressTracker(onPercent: (pct: number) => void): ProgressCallback {
  const files: Record<string, [number, number]> = {}
  let last = -1
  return (p) => {
    if (!p || p.status !== 'progress' || !p.total || !p.file) return
    const end = `/${p.file.replace(/^\/+/, '')}` // vår egen fil uten undermappe kommer som «/fil.onnx»
    if ([...found].some((u) => u.endsWith(end) && (!p.name || u.includes(`/${p.name}/`)))) {
      if (last < 0) onPercent(last = 0)
      return
    }
    files[p.file] = [p.loaded ?? 0, p.total]
    const v = Object.values(files)
    const loaded = v.reduce((s, x) => s + x[0], 0)
    const total = Math.max(1, v.reduce((s, x) => s + x[1], 0))
    const pct = Math.min(100, Math.round((100 * loaded) / total))
    if (pct !== last) {
      last = pct
      onPercent(pct)
    }
  }
}

interface GpuLike {
  requestAdapter(): Promise<{ isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean }; requestDevice(): Promise<{ destroy?: () => void }> } | null>
}

/**
 * Finnes en WebGPU som faktisk lar seg starte? Både adapter og enhet prøves her, før ONNX Runtime får prøve: feiler
 * WebGPU-oppstarten inne i ONNX Runtime, nekter den også WASM resten av sideøkten («no available backend found»),
 * så reserven virket ikke før siden ble lastet på nytt (TB-7BF5C1, prøvd i Chrome 154).
 */
export async function hasWebGpu(gpu: GpuLike | undefined = (navigator as Navigator & { gpu?: GpuLike }).gpu): Promise<boolean> {
  if (!gpu) return false
  try {
    const adapter = await gpu.requestAdapter()
    // en programvare-GPU (ingen brukbar skjermbrikke) er mye tregere enn WASM
    if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter) return false
    const device = await adapter.requestDevice()
    device.destroy?.()
    return true
  } catch {
    return false
  }
}
