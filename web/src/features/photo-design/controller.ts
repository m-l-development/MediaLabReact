import { whenYes, type Answer } from '../../shared/ui/dialogs'
import { CancelledError } from '../isolate-subject/engine/segment-client'
import { patternPaint } from './engine/patterns'
import { newQr, updateQr, type QrSpec } from '../../shared/qr/qr'
import { createStore, type Store } from '../../shared/lib/store'
import { claimClipboard, newStamp } from '../../shared/lib/app-clipboard'
import { fitPasted, wasCut } from '../../shared/lib/paste-text'
import { intoView, layerClip, nextOffset, setLayerClip, type LayerClip } from './layer-clip'
import { snapActive } from '../../shared/lib/snap'
import { fillStops, type Fill } from '../../shared/fill/fill'
import * as FX from '../../shared/fx/fx'
import { ZipWriter } from '../../shared/lib/zip'
import { pixelsToPng } from '../../shared/file-open/open'
import type { PsdPlan } from '../../shared/file-open/psd-plan'
import { replaceCrop } from '../../shared/image/focus'
import { hasAlpha } from '../../shared/paint/clone'
import { opaqueBox } from '../../shared/image/trim'
import { fileSlug } from '../../shared/export/filename'
import { bounds, changeFormat, formatKey, snapAt, snapPrep, type Bounds, type FormatBase, type Snap } from './engine/layout'
import {
  ADJ, bleedLayers, clamp, dims, FORMATS, glowLayer, imageLayer, LOOKS, pdFace, SHAPES, shapeLayer, targetSlot, textLayer, uid,
  type Adj, type CurveKey, type Format, type FxLayer, type ImageLayer, type PdDoc, type PdLayer, type Scheme, type TextLayer, type Vig,
  fixedW, textBox,
} from './engine/model'
import type { FontEntry } from '../../components/fontpicker/FontPicker.jsx'
import { normalizeStyle, type TextStyle } from '../../components/fontpicker/TextStyle.jsx'
import { cssAngle, legacyTextStyle, outlineWidth } from '../../components/fontpicker/styled-layer'
import { imageRefOf } from '../../components/fontpicker/images'
import { pdStyledReady } from './engine/render'
import { resizedPaint, scalePaintsXY } from '../thumbnail-studio/engine/paint'
import { autoTone, cleanDev, decodeMask, DEV, encodeMask, hdrMerge, LOC, type Dev, type DevKey, type Histogram, type LocalAdj } from './engine/develop'
import { blurArea } from '../isolate-subject/engine/blur'
import { defaultGrow } from '../isolate-subject/engine/inpaint'
import { readExif, type Exif } from './engine/exif'
import { autoLens } from './engine/lens'
import { BATCH_MAX, batchDoc, batchLayer, exportName, fitSide, isEdited, syncBatch, THUMB, type Batch, type BatchItem } from './engine/batch'
import { isBundled } from './engine/bundled'
import { addCopies, baseOfText, depthOf, frontFor, frontOf, isFront, isHelper, keepCuts, cutWith, reid, setDepth, syncFront, withFronts, type Depth, type Front } from './engine/front'
import { refit, titleOver, touches } from './engine/readable'
import { inkOf, probeOf } from './engine/probe'
import { applyScheme, schemeOfPreset, tplDoc, validScheme } from './engine/palette'
import { isPhotoTpl, LIB_CATS, loadLibrary, type LibPhoto } from './engine/templates'
import { applyFonts, replaceWith, type FontPair } from './engine/suggest'
import { baseOf, cover, docFonts, dropCaches, histOf, hit, loadImg, mk, printPDF, releaseLarge, render, toLocal, type Media, type MediaEntry, type MaskCanvas } from './engine/render'
import type { PdEntry, PdRemote, PdSaveOutcome, PdStore, PdStored } from './repo'
import { mergePd } from './merge'
import { rescueAdopt, rescueClear, rescueClearIf, rescueEntries, rescueKey, rescuePut, sigOf } from '../cloud-projects/rescue'

/** Signaturen nødlageret sammenligner med: dokumentet uten tidsstempel og visningsside. */
const pdSig = (d: PdDoc): string => sigOf({ ...d, updated: undefined, side: undefined })
import { bump, newerFor, originOf, parseKept, publishInto, type Kept } from '../../services/shared-versions'
import type { PanoRecipe } from './engine/model'
import { freeCanvas } from '../../shared/lib/free-canvas'
import { encode, encodeResult, extOf, type ExportType } from '../../shared/export/encode'
import { exportQueue } from '../../shared/export/queue'
import { lowResLayers, upscale, type LowResItem } from '../../shared/export/lowres'
import { NO_MISSING, type FontUse, type Missing } from '../../shared/export/missing'
import { pdFonts, pdMissing } from './engine/missing'
import { tr, type Phrase, type Vars } from './texts'
import { legacyPatch, styleWeight } from '../../components/text/legacy-style'
import { resolveFontPatch } from '../../components/text/font-width'
import { convertShift, pdLossy } from './engine/text-convert'

export type Pt = [number, number]
/** En draing på arbeidsflaten. `cancel` (valgfri) avbryter uten å fullføre (pointercancel, f.eks. når et knip tar over). */
export interface Interaction { move(p: Pt, e: { altKey: boolean; shiftKey: boolean }): void; up(): void; cancel?(): void }
export interface Msg { p: Phrase; v?: Vars }
export type Tool = 'move' | 'crop' | 'brush'
export type Saved = { kind: 'unsaved' } | { kind: 'saved'; at: number } | null
export type PickerTarget = { replace?: string; logo?: boolean }
export type Picker = { kind: 'media' | 'cloud'; target: PickerTarget; start?: 'faste' | 'ressurser' | 'felles' | 'samarbeid' } | null

/** Import eller ZIP-eksport i en bildeserie: fremdrift og bildene som feilet. */
export interface BatchJob { kind: 'import' | 'export'; done: number; total: number; failed: string[]; end: boolean }

/**
 * En mal delt med menigheten (TB-A43E52). Bilder og masker ligger i menighetens filer («ch:»-referanser), så listen i
 * felles oppsett (church_settings «photodesign:tpls») bare har referanser og en liten miniatyr.
 */
export interface SharedPd { id: string; name: string; cat: string; w: number; h: number; thumb: string; doc: PdDoc; masks: Record<string, string>; by: string; updated: number; /** Versjon (mangler = 1) og malen den ble delt fra (L6). */ ver?: number; src?: string }

export interface PState {
  /** Menighetens delte maler (null = ikke hentet / ikke tilgjengelig). */
  sharedTpls: SharedPd[] | null
  /** Prosjektet er åpnet fra en delt mal: «Oppdater delt mal» lagrer endringene tilbake for menigheten. */
  sharedFrom: { id: string; name: string } | null
  /** «Behold»: kopier der en nyere versjon av den delte malen er skjult (kopi-id → versjon). */
  keptVer: Kept
  /** Høyreklikkmenyen (lerretet eller lagpanelet): posisjon og laget den gjelder (null = tom flate). */
  ctx: { x: number; y: number; id: string | null } | null
  ready: boolean
  view: 'home' | 'edit'
  entries: PdEntry[]
  fmt: string
  cw: string
  ch: string
  doc: PdDoc | null
  projectId: string | null
  sel: string | null
  multi: string[]
  tool: Tool
  tab: 'layer' | 'color' | 'cut'
  brush: { size: number; mode: 'erase' | 'restore'; hard: number }
  fit: number
  zoom: number
  exp: { fmt: 'png' | 'jpg' | 'webp' | 'tiff' | 'pdf'; scale: 1 | 2; t: boolean }
  expOpen: boolean
  busy: '' | 'load' | 'model' | 'run' | 'exp' | 'share'
  pct: number
  toast: Msg | null
  saved: Saved
  /** S-P-03: samme lag/felt endret i en annen fane. Mine endringer er lagret som kopi; brukeren velger. */
  pdConflict: { originalId: string; copyId: string; name: string; conflicts: string[] } | null
  autosave: boolean
  guides: Snap | null
  ltab: 'lag' | 'stil' | 'fx'
  fillOpen: boolean
  linkCol: boolean
  tplCat: string | null
  /** Startsiden: kategorien «Mine prosjekter» filtreres på (null = alle, '' = uten kategori). */
  projCat: string | null
  cats: string[]
  newCol: string | null
  dragOver: boolean
  brushXY: Pt | null
  narrow: boolean
  /** Øker ved hver endring som skal tegnes (også masker). */
  hist: number
  marq: [number, number, number, number] | null
  shapesOpen: boolean
  logoOpen: boolean
  adv: boolean
  /** Avansert framkalling er kopiert og kan limes inn. */
  devClip?: boolean
  fxCat: string
  /** Effektvelgeren (popup) er åpen. */
  fxOpen: boolean
  /** «Finjuster masken»: bildet og masken som redigeres i den felles maskeredigeringen. */
  /**
   * Den felles maskeredigeringen: cut = lagets utklippsmaske; remove = «Fjern objekt» (det som merkes rødt, fjernes og
   * fylles); local = pikselmaske for en lokal justering (det som merkes rødt, justeres). `loc` = justeringen som endres.
   */
  /** Klonepenselen er åpen for dette bildelaget. */
  clone: { id: string; image: HTMLCanvasElement } | null
  maskEdit: { id: string; image: HTMLCanvasElement; mask: Uint8ClampedArray; purpose: 'cut' | 'remove' | 'local' | 'behind'; loc?: number; text?: string } | null
  /** Panorama-dialogen: kildebildene (Dine medier) og oppskriften når et eksisterende panorama redigeres. */
  pano: { layerId: string | null; srcs: string[]; names: string[]; recipe: PanoRecipe | null } | null
  /** «Fjern objekt» pågår: AI-modellen lastes ned / bildet fylles */
  fillBusy: { phase: 'model' | 'run'; pct: number } | null
  /** Effekten som forhåndsvises (tegnes øverst, er ikke i prosjektet før «Legg til effekt»). */
  fxPick: FxLayer | null
  /** Fonten som forhåndsvises på lerretet mens musen holdes over den i fontpopupen (lagres aldri). */
  fontPreview: { id: string; font: FontEntry } | null
  fxQ: string
  fxN: number
  fxPal: number
  fxStr: number
  fxCk: string | null
  picker: Picker
  /** Malfargene på startsiden (null = malenes egne farger); gjelder malene som ikke har egne farger. */
  scheme: Scheme | null
  /** Bildeserie: import/eksport som pågår eller nettopp er ferdig. */
  bx: BatchJob | null
  /** Bildeserie: filformat for «Eksporter alle som ZIP». */
  bfmt: 'jpg' | 'png' | 'webp' | 'tiff'
  /** Øker når en miniatyr i filmstripen er klar. */
  tver: number
  /** Farger og rekkefølge per mal (satt i editoren); beholdes når du bytter mellom maler. */
  tplSchemes: Record<string, Scheme | null>
  /** Ferdige maler fra designsamlingen (fase 5): valgt kategori og malene (null = ikke lastet). */
  libCat: string
  lib: LibPhoto[] | null
}

export interface PDeps {
  /** Livets Ord-standardene bare for menigheter som fantes før (churches.legacy_defaults). Standard: ja. */
  legacyDefaults?: boolean
  repo: PdStore
  /** Bilde i Dine medier: Blob for `m:<id>`. */
  openMedia(src: string): Promise<Blob | null>
  /** «Isoler motiv …»: hele Isolate Subject i en popup med bildet; `apply` får PNG-en ved «Ferdig – sett inn». */
  isolate?(blob: Blob, name: string, apply: (png: Blob, name: string) => void): void
  /** Legger et bilde i Dine medier. → `m:<id>`. */
  putImage(blob: Blob, name: string): Promise<string>
  /** Menighetens delte maler (TB-A43E52); mangler uten ConnectHub. */
  sharedTpls?: {
    available(): boolean
    list(): Promise<SharedPd[]>
    mutate(fn: (l: SharedPd[]) => SharedPd[]): Promise<SharedPd[]>
    /** Laster opp et bilde til menighetens Fellesmappe → «ch:<id>». */
    upload(blob: Blob, name: string): Promise<string>
    /** Henter et bilde fra menighetens filer. */
    blob(ref: string): Promise<Blob | null>
    by(): string
  }
  /** AI-utklipp: maske (hvit + alfa) i størrelsen til `src`. null = ingen tydelig motiv. */
  cutout(src: HTMLCanvasElement, kind: 'person' | 'object' | 'subject', onProgress: (phase: 'model' | 'run', pct: number) => void): Promise<HTMLCanvasElement | null>
  /** «Velg objekt» i den felles maskeredigeringen (SlimSAM). */
  selectObject?(image: HTMLCanvasElement, x: number, y: number): Promise<Uint8ClampedArray | null>
  /** Jevnere kant rundt det brukeren har merket (egen modell). Samme maske tilbake når det ikke går. */
  cutEdge?(image: HTMLCanvasElement, mask: HTMLCanvasElement): Promise<HTMLCanvasElement>
  /**
   * «Fjern objekt»: fyller området (mask 255 = fjern) med AI (LaMa, rekonstruerer det som er bak) eller, når AI ikke
   * kan brukes, innholdsbevisst utfylling. Samme motor som Isolate Subject.
   */
  aiFill?(rgba: Uint8ClampedArray, W: number, H: number, mask: Uint8ClampedArray, opt: { grow: number; seed: number; ai: boolean }, onProgress: (phase: 'model' | 'run', pct: number) => void): Promise<{ rgba: Uint8ClampedArray; method: 'ai' | 'patch'; why?: 'device' | 'failed' | 'quick' }>
  /** Avbryter AI-arbeid som pågår (cutout, selectObject og aiFill avvises med CancelledError). */
  cancelAi?(): void
  storage: { get(k: string): string | null; set(k: string, v: string): void; remove(k: string): void }
  confirm(p: Phrase, v?: Vars): Answer
  /** Ulagrede endringer fra sist: true = hent, false = forkast, null = ikke svart (endringene skal bli liggende). Mangler den, brukes `confirm`. */
  rescue?(p: Phrase, v?: Vars): Answer
  /** Går ut med ulagrede endringer: lagre, ikke lagre eller bli. Uten den brukes `confirm` (Avbryt = bli). */
  askLeave?(): Promise<'save' | 'discard' | 'stay'>
  /** Hvem de kopierte lagene tilhører (innlogget bruker). */
  owner?(): string
  prompt(p: Phrase, def?: string): string | null | Promise<string | null>
  t(p: Phrase, v?: Vars): string
  now?: () => number
  /** Navnet eksportfilene får for prosjektet `projectId` (Campaign: sidens navn); null/mangler = dokumentets navn. */
  fileBase?(projectId: string | null): string | null
}

interface Snapshot { doc: PdDoc; masks: Map<string, MaskCanvas> }
interface KeptHistory { past: Snapshot[]; future: Snapshot[]; sig: string }

const HEX = /^#[0-9a-f]{6}$/i
const SHAPE_AR: Record<string, number> = { rect: 0.625, rounded: 0.625, arrow: 0.625, parallelogram: 0.6, trapezoid: 0.65, bubble: 0.8, half: 0.5 }
const DEFAULT_CATS = ['Søndagsmøte', 'Kveldsbibelskole', 'Ungdomsmøte']
/** «Kveldsbibelskole» er Livets Ord-standard: bare for menigheter som fantes før (churches.legacy_defaults). */
const defaultCats = (legacy: boolean | undefined) => DEFAULT_CATS.filter((c) => legacy !== false || c !== 'Kveldsbibelskole')
export const PAL = ['#ffffff', '#000000', '#111111', '#e9e7e2', '#f5b82c', '#e4411f', '#c0392b', '#1d2a3a', '#0495c0', '#2a9d8f', '#7b3fe4', '#e84393']

const parse = <T>(s: string | null, d: T): T => {
  try {
    return s == null ? d : (JSON.parse(s) as T)
  } catch {
    return d
  }
}

const SCHEME_RESET = 'photodesign.scheme.original-2026-12'

/** Lagrede malfarger (eldre «photodesign.palette» = en ferdig kombinasjon). */
function loadScheme(st: PDeps['storage']): Scheme | null {
  // 2026-12: malenes originale design er standard. Et fellesfargevalg som er lagret fra før (f.eks. «Menighetens
  // profil» eller et mørkt tema) farget om alle malene; det nullstilles én gang. Egne farger per mal og prosjektene
  // røres ikke, og du kan velge farger igjen.
  if (!st.get(SCHEME_RESET)) {
    st.set(SCHEME_RESET, '1')
    if (st.get('photodesign.scheme') != null || st.get('photodesign.palette') != null) st.set('photodesign.scheme', 'null')
    return null
  }
  const v = parse<unknown>(st.get('photodesign.scheme'), undefined)
  if (v !== undefined) return validScheme(v) ? v : null
  const old = st.get('photodesign.palette')
  return old ? schemeOfPreset(old) : null
}

function loadTplSchemes(st: PDeps['storage']): Record<string, Scheme | null> {
  const v = parse<unknown>(st.get('photodesign.tplschemes'), null)
  const out: Record<string, Scheme | null> = {}
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (x === null || validScheme(x)) out[k.slice(0, 40)] = x
  return out
}

/** Photo Design: tilstand og handlinger (samme oppførsel som media-lab/src/pages/photo-design/logic.js). */
export class PhotoController {
  readonly state: Store<PState>
  readonly M: Media = { media: new Map(), masks: new Map() }
  private d: PDeps
  private alive = true
  /** Editoren er lukket: kontrolleren tegner og lagrer ikke lenger. */
  get closed(): boolean {
    return !this.alive
  }
  private past: Snapshot[] = []
  private future: Snapshot[] = []
  /** Innebygd i Campaign: angre-historikken for sidene som er besøkt (side → historikk), se keepHistory. */
  private get kept(): Map<string, KeptHistory> {
    return (this.d.repo?.history ?? this.ownKept) as Map<string, KeptHistory>
  }
  private ownKept = new Map<string, KeptHistory>()
  private hk: string | null = null
  private ht = 0
  dirty = false
  private svT: ReturnType<typeof setTimeout> | undefined
  private tt: ReturnType<typeof setTimeout> | undefined
  private fmtBase: FormatBase | null = null
  private savedMasks = new Map<string, string>()
  /** Siste bildevalg per mål (lag-ID, valgt lag eller «nytt lag»), så eldre valg som blir ferdige senere, ignoreres. */
  private addSeq = new Map<string, number>()
  private now: () => number
  private unwatch: (() => void) | null = null

  constructor(deps: PDeps) {
    this.d = deps
    this.now = deps.now ?? Date.now
    const st = deps.storage
    const cats = parse<unknown>(st.get('photodesign.cats'), null)
    const tc = st.get('photodesign.tplcat')
    this.state = createStore<PState>({
      sharedTpls: null, sharedFrom: null, keptVer: parseKept(st.get('photodesign.keptver')),
      ready: false, view: 'home', entries: [], fmt: 'sq', cw: '1200', ch: '800', doc: null, projectId: null, sel: null, multi: [], tool: 'move', tab: 'layer',
      brush: { size: 80, mode: 'erase', hard: 0.6 }, fit: 0.5, zoom: 1, exp: { fmt: 'png', scale: 1, t: false }, expOpen: false, busy: '', pct: 0, toast: null,
      saved: null, pdConflict: null, autosave: st.get('photodesign.autosave') === '1', guides: null, ltab: 'lag', fillOpen: true, linkCol: false,
      tplCat: tc && tc.length ? tc : null,
      projCat: ((v) => (v == null || v === '*' ? null : v))(st.get('photodesign.projcat')),
      cats: Array.isArray(cats) && cats.length ? cats.filter((x): x is string => typeof x === 'string').slice(0, 20) : defaultCats(this.d.legacyDefaults),
      newCol: st.get('photodesign.newcol') || null, dragOver: false, brushXY: null, narrow: false, hist: 0, marq: null, shapesOpen: false, logoOpen: false,
      adv: FX.isAdvanced(), fxCat: 'all', fxOpen: false, fxPick: null, fontPreview: null, fxQ: '', fxN: 24, fxPal: 0, fxStr: 1, fxCk: null, picker: null, clone: null, maskEdit: null, pano: null, fillBusy: null, ctx: null,
      scheme: loadScheme(st), tplSchemes: loadTplSchemes(st), libCat: LIB_CATS[0], lib: null, bx: null, bfmt: 'jpg', tver: 0,
    })
    // S-P-03: varsler fra andre faner (lagret/slettet) og når fanen får fokus igjen
    this.unwatch = this.d.repo?.watch?.((m) => void this.onRemote(m)) ?? null
  }

  get s(): PState {
    return this.state.get()
  }

  set(p: Partial<PState> | ((s: PState) => Partial<PState> | null)): void {
    this.state.set((s) => {
      const patch = typeof p === 'function' ? p(s) : p
      return patch ? { ...s, ...patch } : s
    })
  }

  dispose(): void {
    // QL-07: ulagrede endringer tas vare på i nødlageret før editoren ryddes bort (alle veier ut)
    this.rescueNow()
    this.alive = false
    this.unwatch?.()
    clearTimeout(this.svT)
    clearTimeout(this.tt)
    // Campaign lukker editoren når man går til «Alle sider»: verten holder på historikken (repo.history)
    this.keepHistory()
    this.dropMedia()
    this.past = []
    this.future = []
  }

  /**
   * Frigjør bildene til prosjektet som lukkes (blob-adressen holder ellers hele bildefilen i minnet resten av økten) og
   * de nedskalerte kopiene. Kalles før et annet prosjekt åpnes (historikken nullstilles da også) og når editoren lukkes.
   */
  private dropMedia(): void {
    for (const e of this.M.media.values()) {
      URL.revokeObjectURL(e.url)
      e.cache.clear()
    }
    this.M.media.clear()
    this.M.masks.clear()
  }

  flash(p: Phrase, v?: Vars): void {
    this.set({ toast: v ? { p, v } : { p } })
    clearTimeout(this.tt)
    this.tt = setTimeout(() => this.alive && this.set({ toast: null }), 2600)
  }

  // ---------- prosjekter ----------

  /** Lageret bak oversikten på startsiden. */
  get store(): PdStore {
    return this.d.repo
  }

  async refresh(): Promise<void> {
    try {
      const entries = await this.d.repo.list()
      if (this.alive) this.set({ entries, ready: true })
    } catch {
      if (this.alive) this.set({ ready: true })
    }
    void this.loadSharedTpls()
  }

  fmtWH(): [number, number] {
    const S = this.s
    const f = FORMATS.find((x) => x.k === S.fmt)
    return f ? [f.w, f.h] : [Math.round(Math.min(8000, Math.max(64, +S.cw || 1200))), Math.round(Math.min(8000, Math.max(64, +S.ch || 800)))]
  }

  /** Malfargene på startsiden (forhåndsvisningene tegnes på nytt med en gang). */
  setScheme(sc: Scheme | null): void {
    this.d.storage.set('photodesign.scheme', JSON.stringify(sc))
    this.set({ scheme: sc })
  }

  /** Fargene en mal får: dens egne (satt i editoren), ellers fargene på startsiden. */
  schemeFor(tpl: string): Scheme | null {
    const t = this.s.tplSchemes
    return Object.prototype.hasOwnProperty.call(t, tpl) ? (t[tpl] ?? null) : this.s.scheme
  }

  /** Malen bruker fargene på startsiden igjen (glemmer dens egne). */
  forgetTplScheme(tpl: string): void {
    const t = { ...this.s.tplSchemes }
    delete t[tpl]
    this.d.storage.set('photodesign.tplschemes', JSON.stringify(t))
    this.set({ tplSchemes: t })
  }

  /** Farger i det åpne prosjektet (lagres med prosjektet, kan angres) – og huskes for malen det er laget fra. */
  setDocScheme(sc: Scheme | null): void {
    const d = this.s.doc
    if (!d) return
    this.setDoc((x) => applyScheme(x, sc), 'scheme')
    this.refitFormat(true)
    if (d.tplK && d.tplK !== 'blank') {
      const t = { ...this.s.tplSchemes, [d.tplK]: sc }
      this.d.storage.set('photodesign.tplschemes', JSON.stringify(t))
      this.set({ tplSchemes: t })
    }
  }

  create(tpl: string): void {
    const [w, h] = this.fmtWH()
    const d = tplDoc(w, h, tpl, this.schemeFor(tpl), this.now())
    const f = FORMATS.find((x) => x.k === this.s.fmt)
    d.name = tpl === 'card2' ? this.d.t('Visittkort') : this.d.t((f ? f.l : 'Egendefinert') as Phrase)
    // nytt prosjekt havner i kategorien som er valgt under «Mine prosjekter»
    const pc = this.s.projCat
    if (pc && this.s.cats.includes(pc)) d.cat = pc
    this.dropMedia()
    this.openDoc(d, null, true)
  }

  /** ST-03: bilder som manglet, er kommet på plass. De lastes og tegnes; prosjektet er ikke endret av det. */
  async retryMedia(): Promise<void> {
    const d = this.s.doc
    if (!d) return
    await this.loadMedia(d, {})
    if (this.alive) this.set((s) => ({ hist: s.hist + 1 }))
  }

  private async loadMedia(doc: PdDoc, masks: Record<string, string>) {
    for (const L of [...doc.layers, ...(doc.back?.layers ?? [])]) {
      // bilde i teksten (fase 4)
      const tref = L.type === 'text' ? imageRefOf(L.textStyle) : null
      if (tref && !this.M.media.has(tref)) {
        try {
          const b = await this.d.openMedia(tref)
          if (b) this.M.media.set(tref, await loadImg(b))
        } catch {
          // mangler bildet: Bildefyll vises grått
        }
      }
      if (L.type === 'text' && L.fillSrc && !this.M.media.has(L.fillSrc)) {
        try {
          const b = await this.d.openMedia(L.fillSrc)
          if (b) this.M.media.set(L.fillSrc, await loadImg(b))
        } catch {
          // mangler bildet, vises teksten med fargen
        }
      }
      if (L.type !== 'image') continue
      if (L.src && !this.M.media.has(L.src)) {
        try {
          const b = await this.d.openMedia(L.src)
          if (b) this.M.media.set(L.src, await loadImg(b))
        } catch {
          // et bilde som mangler, vises som tom bildeplass
        }
      }
      const data = L.mask ? masks[L.mask] : undefined
      if (L.mask && data) {
        try {
          const E = await loadImg(await (await fetch(data)).blob())
          const c = mk(E.w, E.h)
          c.getContext('2d')?.drawImage(E.img, 0, 0)
          this.M.masks.set(L.id, { c, v: 1 })
          this.savedMasks.set(L.mask, data)
          URL.revokeObjectURL(E.url)
        } catch {
          // masken kunne ikke leses
        }
      }
    }
  }

  /** Antall åpninger: en ny åpning tømmer bildene, så det som tegnes imens, kan mangle dem. */
  opens = 0
  /** Bildene og maskene til siden som står i editoren, er sluppet mens den neste lastes: da kan ingenting lagres. */
  private swapping = false
  /** Den nyeste åpningen; en eldre som blir ferdig senere, gjelder ikke. */
  private token = 0

  async open(id: string): Promise<void> {
    this.opens++
    const n = ++this.token
    this.set({ busy: 'load' })
    try {
      const s = await this.d.repo.open(id)
      // en nyere åpning gjelder: den gamle skal aldri bli stående i editoren
      if (n !== this.token) return
      this.swapping = true
      this.dropMedia()
      this.savedMasks.clear()
      await this.loadMedia(s.doc, s.masks)
      if (!this.alive || n !== this.token) return
      this.swapping = false
      this.set({ busy: '' })
      if (s.tpl) {
        // Mal: åpnes som et nytt prosjekt (malen endres ikke)
        const d: PdDoc = { ...s.doc, id: uid('p'), updated: this.now() }
        this.openDoc(d, null, false)
        this.queueSave()
      } else {
        this.openDoc(s.doc, id, false)
        await this.offerRescue(`pd.${id}`, s)
      }
    } catch {
      if (n !== this.token) return
      if (this.alive) {
        this.set({ busy: '' })
        if (this.swapping) {
          // bildene til siden i editoren er alt sluppet (en annen åpning var i gang): hent den på nytt, aldri lagre den uten masker
          const cur = this.s.projectId
          if (cur && cur !== id) await this.open(cur)
          else this.set({ view: 'home', doc: null, projectId: null, sel: null, multi: [] })
          this.swapping = false
        }
        this.flash('Prosjektet kunne ikke åpnes.')
      }
    }
  }

  // ---------- nødlagring (S-P-04): lukking, omlasting og lagringsfeil ----------

  /** Bare Photo Designs egne prosjekter (i Campaign tar kampanjen vare på sidene). */
  private get standalone(): boolean {
    return !!this.d.repo?.watch
  }

  /**
   * Skriver ulagrede endringer synkront til nettleserens nødlager (pagehide, lagringsfeil). → false når det ikke var
   * noe å ta vare på, eller det ikke fikk plass.
   */
  rescueNow(force = false): boolean {
    const d = this.s.doc
    if (!this.standalone || !d || this.swapping || this.s.view !== 'edit' || (!this.dirty && !force)) return false
    // QL-05: egen nøkkel per fane; grunnlaget (det fanen bygde på) følger med, så endringene kan slås sammen senere
    const id = this.s.projectId
    const base = id ? (this.d.repo.baseOf?.(id)?.doc ?? null) : null
    return rescuePut(rescueKey(`pd.${id ?? 'new'}`), { doc: d, masks: this.masksSync(d), projectId: id, base }, pdSig(syncBatch(d)))
  }

  /** Det som er åpent i editoren, synkront (for nødlagring i Campaign ved pagehide). */
  currentStored(): PdStored | null {
    const d = this.s.doc
    if (!d || this.s.view !== 'edit' || this.swapping) return null
    return { doc: d, masks: this.masksSync(d), thumb: '', tpl: null }
  }

  /**
   * Tilbyr ulagrede endringer fra forrige økt. Er nøyaktig det innholdet allerede lagret (`saved`), ryddes oppføringen
   * stille (QL-01: aldri på grunnlag av tidspunkt, bare innhold); ellers spørres brukeren.
   */
  async offerRescue(base: string, saved: PdStored | null): Promise<boolean> {
    if (!this.standalone) return false
    let took = false
    // alle oppføringer for prosjektet, fra alle faner og økter (QL-05)
    for (const { key, r } of rescueEntries<{ doc: PdDoc; masks: Record<string, string>; projectId: string | null; base?: PdDoc | null }>(base)) {
      if (!r.data.doc || !Array.isArray(r.data.doc.layers)) continue
      // nøyaktig dette innholdet er allerede lagret: ryddes stille (aldri på grunnlag av tidspunkt)
      if (saved && r.sig && r.sig === pdSig(saved.doc)) {
        rescueClear(key)
        continue
      }
      const yes = await (this.d.rescue ?? this.d.confirm)('Det finnes endringer som ikke ble lagret ({when}). Vil du hente dem tilbake?', { when: new Date(r.at).toLocaleString() })
      if (yes === null || !this.alive) return took
      if (!yes) {
        rescueClear(key)
        continue
      }
      const mine: PdStored = { doc: r.data.doc, masks: r.data.masks ?? {}, thumb: '', tpl: null }
      // det editoren viser nå (det lagrede, eller det som alt er hentet inn)
      const cur = this.s.view === 'edit' && this.s.doc ? { doc: this.s.doc, masks: this.masksSync(this.s.doc), thumb: '', tpl: null } : saved
      let doc = mine.doc
      let masks = mine.masks
      let asCopy = false
      if (cur && r.data.base) {
        // lagret noen annen etter at endringene ble gjort: slås sammen; konflikt = endringene blir en egen kopi
        const m = mergePd({ doc: r.data.base, masks: { ...cur.masks, ...mine.masks }, thumb: '', tpl: null }, mine, cur)
        if (m.conflicts.length) asCopy = true
        else {
          doc = m.stored.doc
          masks = m.stored.masks
        }
      } else if (cur && !r.data.base && pdSig(cur.doc) !== pdSig(mine.doc) && took) asCopy = true
      await this.loadMedia(doc, masks)
      if (!this.alive) return took
      if (asCopy) {
        this.openDoc({ ...doc, id: uid('p'), name: `${doc.name || 'Uten navn'} (gjenopprettet)` }, null, true)
        this.flash('Endringene kolliderte med en nyere lagring og er hentet tilbake som en egen kopi. Lagre for å beholde den.')
      } else {
        if (this.s.view !== 'edit') this.openDoc(doc, r.data.projectId ?? null, false)
        else this.set({ doc })
        this.flash('Endringene er hentet tilbake. Lagre for å beholde dem.')
      }
      this.dirty = true
      this.set({ saved: { kind: 'unsaved' } })
      this.queueSave()
      // endringene står nå i editoren, men er ikke lagret: oppføringen flyttes til denne fanen og ryddes først ved lagring
      rescueAdopt(key, `pd.${this.s.projectId ?? 'new'}`)
      took = true
    }
    return took
  }

  /** Laster de ferdige malene (startsiden). */
  async loadLib(): Promise<void> {
    if (this.s.lib) return
    try {
      const lib = await loadLibrary()
      this.set({ lib })
    } catch {
      this.flash('Klarte ikke å hente de ferdige malene. Prøv igjen.')
    }
  }

  setLibCat(cat: string): void {
    this.set({ libCat: cat })
  }

  /** Nytt prosjekt fra en ferdig mal: en kopi med egne ID-er, i malens format, med fargevalget på startsiden. */
  createLib(t: LibPhoto): void {
    const now = this.now()
    const base = structuredClone(t.doc)
    const d: PdDoc = { ...base, id: uid('p'), name: t.name, created: now, updated: now, layers: reid(base.layers) }
    const photo = isPhotoTpl(d)
    const sc = this.s.scheme
    const out = sc ? applyScheme(d, sc) : d
    const pc = this.s.projCat
    if (pc && this.s.cats.includes(pc)) out.cat = pc
    this.dropMedia()
    if (!photo) return this.openDoc(out, null, true)
    this.set({ busy: 'load' })
    void this.loadMedia(out, {}).then(() => {
      if (!this.alive) return
      this.set({ busy: '' })
      this.openDoc(out, null, true)
      // valgte farger står bare der de er lette å lese mot bildet
      if (sc) this.refitFormat(true)
    })
  }

  /** Designforslag (L8) fra startsiden: nytt prosjekt fra forslaget (ferdig kopi med format, farger og fonter). */
  createSuggested(d: PdDoc): void {
    const now = this.now()
    const out: PdDoc = { ...d, created: now, updated: now }
    const pc = this.s.projCat
    if (pc && this.s.cats.includes(pc)) out.cat = pc
    this.dropMedia()
    if (!isPhotoTpl(out)) return this.openDoc(out, null, true)
    this.set({ busy: 'load' })
    void this.loadMedia(out, {}).then(() => {
      if (!this.alive) return
      this.set({ busy: '' })
      this.openDoc(out, null, true)
      this.refitSuggested()
    })
  }

  /** Forslag i et annet format enn malens: utklippet er tømt, så farger og toning måles på nytt med teksten foran. */
  private refitSuggested(): void {
    const d = this.s.doc
    if (!d) return
    if (d.layers.some((q) => isFront(q) && !q.src)) this.refitFormat()
    else if (d.scheme) this.refitFormat(true)
  }

  /** Designforslag i editoren: «Bruk hele forslaget» bytter innholdet (samme prosjekt), som ett angresteg. */
  applySuggestion(next: PdDoc): void {
    this.setDoc((d) => replaceWith(d, next))
    if (isPhotoTpl(next)) void this.loadMedia(next, {}).then(() => {
      if (!this.alive || this.s.doc?.layers[0]?.id !== next.layers[0]?.id) return
      this.refitSuggested()
      this.set((s) => ({ hist: s.hist + 1 }))
    })
    this.set({ sel: null, multi: [], zoom: 1 })
  }

  /** Designforslag i editoren: «Bare fonter» (overskrift/brødtekst etter tekststørrelse), som ett angresteg. */
  applySuggestedFonts(f: FontPair): void {
    this.setDoc((d) => applyFonts(d, f))
  }

  openDoc(doc: PdDoc, projectId: string | null, isNew: boolean): void {
    // en åpning som fortsatt laster, skal ikke legge seg over dette
    this.token++
    this.swapping = false
    if (this.s.busy === 'load') this.set({ busy: '' })
    // et annet prosjekt enn det som ble åpnet fra en delt mal (useSharedTpl setter den igjen etterpå)
    if (this.s.sharedFrom) this.set({ sharedFrom: null })
    this.keepHistory()
    this.past = []
    this.future = []
    this.takeHistory(doc, projectId)
    this.hk = null
    this.dirty = isNew
    this.fmtBase = null
    this.tRaw.clear()
    this.tOut.clear()
    // bildeserien starter i Farge-fanen med bildelaget valgt
    const bl = doc.batch ? (doc.layers.find((q) => q.type === 'image')?.id ?? null) : null
    this.set({ view: 'edit', doc, projectId, sel: bl, multi: [], tool: 'move', tab: bl ? 'color' : 'layer', zoom: 1, bx: null, expOpen: false, saved: isNew && !this.s.autosave ? { kind: 'unsaved' } : null, hist: 0 })
    if (isNew && this.s.autosave) void this.saveNow()
  }

  async leave(): Promise<void> {
    if (this.svT) {
      clearTimeout(this.svT)
      this.svT = undefined
      await this.saveNow()
    }
    // i Campaign tar kampanjen vare på siden: den lagres alltid uten spørsmål
    if (this.dirty && !this.standalone) await this.saveNow()
    if (this.dirty) {
      const a = this.d.askLeave ? await this.d.askLeave() : await this.d.confirm('Du har endringer som ikke er lagret. Vil du lagre dem før du går tilbake?') ? 'save' : 'stay'
      if (a === 'stay' || !this.alive || this.s.view !== 'edit') return
      if (a === 'save') {
        await this.saveNow()
        // lagringen feilet: bli i editoren, så ingenting går tapt
        if (this.dirty) return
      }
    }
    // «Bli her» i konfliktdialogen som lagringen åpnet, eller en ny endring: ikke gå ut
    if (this.s.pdConflict) return
    this.dirty = false
    this.keepHistory()
    this.set({ view: 'home', doc: null, projectId: null, sel: null, multi: [], expOpen: false })
    void this.refresh()
  }

  async delProject(e: PdEntry): Promise<void> {
    if (!await this.d.confirm(e.tpl ? 'Slette malen?\n{name}\n\nDu kan hente den tilbake fra papirkurven i 30 dager.' : 'Slette prosjektet?\n{name}', { name: e.name })) return
    try {
      await this.d.repo.remove(e.id)
    } catch (err) {
      // QL-13: lagret på nytt i en annen fane siden listen ble lest: ikke slettet
      if ((err as { code?: string } | null)?.code === 'project_conflict' && (err as { current?: unknown }).current) this.flash('Ikke slettet: prosjektet er endret i en annen fane. Se over det og slett på nytt om du vil.')
    }
    void this.refresh()
  }

  /** Maskene som PNG-er (bare de som er endret, gjøres om på nytt). */
  private async masksOf(d: PdDoc): Promise<Record<string, string>> {
    return this.masksSync(d)
  }

  private masksSync(d: PdDoc): Record<string, string> {
    const out: Record<string, string> = {}
    for (const L of [...d.layers, ...(d.back?.layers ?? [])]) {
      if (L.type !== 'image' || !L.mask) continue
      let data = this.savedMasks.get(L.mask)
      const c = this.M.masks.get(L.id)
      if (!data && c) {
        data = c.c.toDataURL('image/png')
        this.savedMasks.set(L.mask, data)
      }
      if (data) out[L.mask] = data
    }
    return out
  }

  private thumbOf(d: PdDoc): string {
    const tw = 360
    const sc = tw / Math.max(d.w, d.h)
    const tc = mk(d.w * sc, d.h * sc)
    const g = tc.getContext('2d')
    if (g) render(g, d, sc, this.M, { preview: 600, noPh: false, phText: this.d.t('Dra inn et bilde') })
    return tc.toDataURL('image/jpeg', 0.8)
  }

  async saveNow(): Promise<void> {
    const d = this.s.doc
    if (!d || this.swapping) return
    clearTimeout(this.svT)
    this.svT = undefined
    try {
      // bildeserie: innstillingene for bildet som er åpent, skrives til serien
      const doc: PdDoc = { ...syncBatch(d), updated: this.now() }
      const stored: PdStored = { doc, masks: await this.masksOf(doc), thumb: this.thumbOf(doc), tpl: null }
      const before = this.s.projectId
      const id = await this.d.repo.save(this.s.projectId, stored)
      // endret mens lagringen pågikk: fortsatt ulagret
      this.dirty = this.s.doc !== d && !!this.s.doc && this.s.view === 'edit'
      // QL-01: nødlagringen fjernes bare når nøyaktig dette innholdet nå er lagret
      // bare denne fanens egne oppføringer (QL-05), og bare når det er nøyaktig dette innholdet (QL-01)
      // Er hele tilstanden denne fanen viser, nå lagret, er fanens egen oppføring overflødig (den inneholdt bare det
      // fanen selv viser); ellers ryddes den bare ved nøyaktig samme innhold.
      const sig = pdSig(doc)
      for (const k of [rescueKey(`pd.${before ?? 'new'}`), rescueKey(`pd.${id}`)]) {
        if (this.s.doc === d) rescueClear(k)
        else rescueClearIf(k, sig)
      }
      const out = this.d.repo.outcome?.() ?? null
      if (this.alive) this.set({ projectId: id, saved: this.dirty ? { kind: 'unsaved' } : { kind: 'saved', at: this.now() } })
      if (out && this.alive) await this.afterSave(out, d, stored)
    } catch {
      // S-P-04: lagringen feilet – endringene tas vare på i nødlageret og tilbys neste gang
      if (this.rescueNow(true)) this.flash('Kunne ikke lagre. Endringene er tatt vare på i nettleseren og tilbys neste gang du åpner prosjektet. Prøv å lagre igjen, eller eksporter.')
      else this.flash('Kunne ikke lagre. Nettleseren kan være full.')
    }
  }

  // ---------- samtidighet (S-P-03): samme prosjekt i flere faner ----------

  /** Lagringen møtte en annen fanes lagring: vis det sammenslåtte, eller still konfliktvalget (mine er alt lagret som kopi). */
  private async afterSave(out: PdSaveOutcome, sentDoc: PdDoc, sent: PdStored): Promise<void> {
    if (out.kind === 'revived') {
      this.flash('Prosjektet var slettet i en annen fane. Endringene dine er lagret på nytt.')
      return
    }
    if (out.kind === 'conflict') {
      const d = this.s.doc
      const copyName = `${out.name} (min versjon)`
      // editoren fortsetter i kopien (navnet følger, så neste lagring ikke gir kopien originalens navn)
      if (d) this.set({ doc: { ...d, name: copyName } })
      this.set({ pdConflict: { originalId: out.originalId, copyId: out.copyId, name: out.name, conflicts: out.conflicts } })
      return
    }
    let next = out.stored
    const cur = this.s.doc
    if (cur && cur !== sentDoc) {
      // endret mens lagringen pågikk: det nye slås sammen med det lagrede, og lagres ved neste runde
      const r = mergePd(sent, { doc: cur, masks: await this.masksOf(cur), thumb: sent.thumb, tpl: null }, out.stored)
      next = r.stored
      this.queueSave()
    }
    await this.loadMedia(next.doc, next.masks)
    if (!this.alive) return
    const ids = new Set([...next.doc.layers, ...(next.doc.back?.layers ?? [])].map((L) => L.id))
    // angre-historikken tømmes: et øyeblikksbilde fra før kunne hentet tilbake det den andre fanen har endret
    this.past = []
    this.future = []
    this.set({ doc: next.doc, sel: this.s.sel && ids.has(this.s.sel) ? this.s.sel : null, multi: this.s.multi.filter((x) => ids.has(x)), hist: 0 })
    this.flash('Endringer fra en annen fane er tatt med.')
  }

  /** Brukerens valg i konfliktdialogen. «Behold begge» = fortsett i kopien. */
  async resolvePdConflict(choice: 'both' | 'mine' | 'theirs'): Promise<void> {
    const o = this.s.pdConflict
    const d = this.s.doc
    if (!o || !d || !this.d.repo.resolve) return
    this.set({ pdConflict: null })
    if (choice === 'both') {
      this.flash('Begge er beholdt: dine endringer er i «{name}».', { name: d.name })
      return
    }
    try {
      clearTimeout(this.svT)
      this.svT = undefined
      const mine: PdStored = { doc: d, masks: await this.masksOf(d), thumb: this.thumbOf(d), tpl: null }
      const id = await this.d.repo.resolve({ kind: 'conflict', ...o }, choice, mine)
      this.dirty = false
      await this.open(id)
      this.flash(choice === 'mine' ? 'Dine endringer er brukt.' : 'Endringene fra den andre fanen er brukt.')
    } catch {
      this.set({ pdConflict: o })
      this.flash('Kunne ikke lagre. Nettleseren kan være full.')
    }
  }

  /** Varsel fra en annen fane eller fokus: last inn på nytt (uten egne endringer) eller slå sammen ved lagring. */
  private async onRemote(m: PdRemote): Promise<void> {
    if (!this.alive) return
    const id = this.s.projectId
    if (this.s.view !== 'edit' || !id) {
      if (this.s.view === 'home' && m.type !== 'focus') void this.refresh()
      return
    }
    if (m.type !== 'focus' && m.id !== id) return
    if (this.s.pdConflict || this.s.busy) return
    const newer = m.type === 'removed' ? null : await this.d.repo.newer?.(id)
    if (newer === false || newer === undefined || !this.alive || this.s.projectId !== id) return
    if (newer === null) {
      if (this.dirty) this.flash('Prosjektet ble slettet i en annen fane. Endringene dine lagres på nytt når du lagrer.')
      else {
        await this.leave()
        this.flash('Prosjektet ble slettet i en annen fane.')
      }
      return
    }
    if (!this.dirty) {
      await this.open(id)
      this.flash('Prosjektet er oppdatert med endringer fra en annen fane.')
    } else if (this.s.autosave) await this.saveNow()
    else this.flash('Prosjektet er endret i en annen fane. Endringene slås sammen når du lagrer.')
  }

  queueSave(): void {
    this.dirty = true
    if (!this.s.autosave) {
      if (this.s.saved?.kind !== 'unsaved') this.set({ saved: { kind: 'unsaved' } })
      return
    }
    clearTimeout(this.svT)
    this.svT = setTimeout(() => {
      this.svT = undefined
      void this.saveNow()
    }, 900)
  }

  toggleAutosave(): void {
    const on = !this.s.autosave
    this.d.storage.set('photodesign.autosave', on ? '1' : '0')
    this.set({ autosave: on })
    if (on && this.dirty) void this.saveNow()
    this.flash(on ? 'Autolagring er på.' : 'Autolagring er av. Husk å lagre.')
  }

  // ---------- maler ----------

  catNow(): string {
    const S = this.s
    return S.tplCat && S.cats.includes(S.tplCat) ? S.tplCat : (S.cats[0] ?? defaultCats(this.d.legacyDefaults)[0] as string)
  }

  setTplCat(c: string): void {
    this.d.storage.set('photodesign.tplcat', c)
    this.set({ tplCat: c })
  }

  private saveCats(c: string[]) {
    this.d.storage.set('photodesign.cats', JSON.stringify(c))
    this.d.storage.set('photodesign.tplcat', c[c.length - 1] ?? '')
    this.set({ cats: c, tplCat: c[c.length - 1] ?? null })
  }

  /** Ny kategori (felles for maler og prosjekter). Tomt navn avbryter; et navn som finnes (uansett store/små bokstaver) velges i stedet. → kategorien, eller null. */
  async newCat(mode: 'tpl' | 'proj' | 'doc' = 'tpl'): Promise<string | null> {
    const raw = await this.d.prompt('Navn på kategorien')
    if (raw == null) return null
    const v = raw.trim().replace(/\s+/g, ' ').slice(0, 40)
    if (!v) {
      this.flash('Skriv et navn på kategorien.')
      return null
    }
    const same = this.s.cats.find((x) => x.toLocaleLowerCase() === v.toLocaleLowerCase())
    if (same) {
      if (mode === 'proj') this.setProjCat(same)
      else if (mode === 'tpl') this.set({ tplCat: same })
      this.flash('Kategorien «{name}» finnes allerede og er valgt.', { name: same })
      return same
    }
    if (this.s.cats.length >= 20) {
      this.flash('Maks 20 kategorier.')
      return null
    }
    // 'proj': velges i filteret på startsiden; 'doc': bare lagt til (editoren gir den til prosjektet); 'tpl': malkategori
    if (mode === 'tpl') this.saveCats([...this.s.cats, v])
    else {
      const c = [...this.s.cats, v]
      this.d.storage.set('photodesign.cats', JSON.stringify(c))
      this.set({ cats: c })
      if (mode === 'proj') this.setProjCat(v)
    }
    this.flash('Kategorien er opprettet.')
    return v
  }

  /** Startsiden: vis prosjektene i denne kategorien (null = alle, '' = uten kategori). Nye prosjekter havner i den. */
  setProjCat(c: string | null): void {
    this.d.storage.set('photodesign.projcat', c ?? '*')
    this.set({ projCat: c })
  }

  /** Flytter et lagret prosjekt til en annen kategori (null = uten kategori) uten å åpne det. */
  /** Kategorien til prosjektet som er åpent (endres i editoren under Stil). */
  setDocCat(cat: string | null): void {
    this.setDoc((q) => {
      const n = { ...q }
      if (cat) n.cat = cat
      else delete n.cat
      return n
    })
  }

  // ---------- maler delt med menigheten (TB-A43E52) ----------

  sharedOn(): boolean {
    return !!this.d.sharedTpls?.available()
  }

  async loadSharedTpls(): Promise<void> {
    const S = this.d.sharedTpls
    if (!S?.available()) return
    try {
      const l = await S.list()
      if (this.alive) this.set({ sharedTpls: l })
    } catch {
      // vises ikke; prøves igjen neste gang
    }
  }

  /** Egne bilder (m:) og masker (data-URL) lastes opp én gang per økt og byttes med «ch:»-referanser. */
  private upCache = new Map<string, string>()
  private async forChurch(doc: PdDoc, masks: Record<string, string>): Promise<{ doc: PdDoc; masks: Record<string, string> }> {
    const S = this.d.sharedTpls
    if (!S) throw new Error('shared')
    const up = async (key: string, make: () => Promise<Blob | null>, name: string) => {
      const have = this.upCache.get(key)
      if (have) return have
      const b = await make()
      if (!b) return null
      const ref = await S.upload(b, name)
      this.upCache.set(key, ref)
      return ref
    }
    const d: PdDoc = structuredClone(doc)
    // den delte malen er ikke selv en kopi (opprinnelsen gjelder bare egne kopier)
    delete d.from
    for (const L of [...d.layers, ...(d.back?.layers ?? [])]) {
      if (L.type !== 'image' || !L.src || L.src.startsWith('ch:') || isBundled(L.src)) continue
      const src = L.src
      L.src = (await up(src, () => this.d.openMedia(src), 'Delt mal.png')) ?? null
      for (const F of [...d.layers, ...(d.back?.layers ?? [])]) if (isFront(F) && F.cutOf === L.id && F.cutSrc === src) F.cutSrc = L.src
    }
    const mo: Record<string, string> = {}
    for (const [k, v] of Object.entries(masks)) {
      const ref = v.startsWith('ch:') ? v : await up('mask:' + v.length + ':' + v.slice(-64), async () => (await fetch(v)).blob(), 'Maske.png')
      if (ref) mo[k] = ref
    }
    return { doc: d, masks: mo }
  }

  /**
   * «Del med menigheten»: kopi av en egen mal. Din mal forblir privat. Er malen delt før (samme `src`), blir det en ny
   * versjon av den delte malen i stedet for en kopi til (L6).
   */
  async publishTpl(p: PdEntry): Promise<void> {
    const S = this.d.sharedTpls
    if (!S?.available()) return
    this.set({ busy: 'share' })
    try {
      const st = await this.d.repo.open(p.id)
      const { doc, masks } = await this.forChurch(st.doc, st.masks)
      const e: SharedPd = { id: uid('s'), name: p.name, cat: p.cat ?? '', w: st.doc.w, h: st.doc.h, thumb: st.thumb.length < 60000 ? st.thumb : '', doc, masks, by: S.by(), updated: this.now(), ver: 1, src: p.id }
      let again = false
      const l = await S.mutate((list) => {
        const r = publishInto(list, e, this.now(), 40)
        again = r.again
        return r.list
      })
      if (this.alive) this.set({ sharedTpls: l })
      this.flash(again ? 'Malen var delt fra før. Menigheten har fått en ny versjon av den.' : 'Malen er delt med menigheten. Alle medlemmer kan bruke og oppdatere den.')
    } catch (x) {
      this.flash((x as Error)?.message === 'full' ? 'Menigheten har 40 delte maler, som er maks. Slett en først.' : 'Malen kunne ikke deles. Prøv igjen.')
    }
    if (this.alive) this.set({ busy: '' })
  }

  /** Bruk en delt mal: åpnes som et nytt, eget prosjekt (bildene hentes inn i Dine medier). */
  async useSharedTpl(e: SharedPd): Promise<void> {
    const S = this.d.sharedTpls
    if (!S?.available()) return
    this.set({ busy: 'load' })
    try {
      const d: PdDoc = structuredClone(e.doc)
      const local = new Map<string, string>()
      for (const L of [...d.layers, ...(d.back?.layers ?? [])]) {
        if (L.type !== 'image' || !L.src?.startsWith('ch:')) continue
        const ref = L.src
        if (!local.has(ref)) {
          const b = await S.blob(ref).catch(() => null)
          local.set(ref, b ? await this.d.putImage(b, 'Delt mal.png') : '')
        }
        L.src = local.get(ref) || null
      }
      const masks: Record<string, string> = {}
      for (const [k, ref] of Object.entries(e.masks ?? {})) {
        const b = await S.blob(ref).catch(() => null)
        if (b) masks[k] = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b) })
      }
      this.dropMedia()
      this.savedMasks.clear()
      await this.loadMedia(d, masks)
      if (!this.alive) return
      this.set({ busy: '' })
      // kopien husker den delte malen og versjonen (L6: «Ny versjon finnes»)
      this.openDoc({ ...d, id: uid('p'), updated: this.now(), from: originOf(e) }, null, false)
      this.set({ sharedFrom: { id: e.id, name: e.name } })
      this.queueSave()
    } catch {
      if (this.alive) {
        this.set({ busy: '' })
        this.flash('Malen kunne ikke åpnes.')
      }
    }
  }

  /** «Oppdater delt mal»: endringene i prosjektet blir den delte malen, synlig for alle medlemmer. */
  async updateSharedTpl(): Promise<void> {
    const S = this.d.sharedTpls
    const sf = this.s.sharedFrom
    const cur = this.s.doc
    if (!S?.available() || !sf || !cur) return
    this.set({ busy: 'share' })
    try {
      const { doc, masks } = await this.forChurch(cur, await this.masksOf(cur))
      const thumb = this.thumbOf(cur)
      const l = await S.mutate((list) => {
        if (!list.some((x) => x.id === sf.id)) throw new Error('missing')
        return list.map((x) => (x.id === sf.id ? bump(x, { doc, masks, w: cur.w, h: cur.h, thumb: thumb.length < 60000 ? thumb : x.thumb, by: S.by() || x.by }, this.now()) : x))
      })
      if (this.alive) {
        this.set({ sharedTpls: l })
        // prosjektet er nå selve den nye versjonen
        const ne = l.find((x) => x.id === sf.id)
        if (ne && this.s.doc && this.s.doc.id === cur.id) {
          this.set({ doc: { ...this.s.doc, from: originOf(ne) } })
          this.queueSave()
        }
      }
      this.flash('Malen er oppdatert for menigheten.')
    } catch (x) {
      this.flash((x as Error)?.message === 'missing' ? 'Malen finnes ikke lenger hos menigheten (den kan være slettet).' : 'Malen kunne ikke oppdateres. Prøv igjen.')
    }
    if (this.alive) this.set({ busy: '' })
  }

  async delSharedTpl(e: SharedPd): Promise<void> {
    const S = this.d.sharedTpls
    if (!S?.available() || !await this.d.confirm('Slette den delte malen «{name}» for hele menigheten?', { name: e.name })) return
    try {
      const l = await S.mutate((list) => list.filter((x) => x.id !== e.id))
      if (this.alive) this.set({ sharedTpls: l })
    } catch {
      this.flash('Malen kunne ikke slettes. Prøv igjen.')
    }
  }

  /** «Ny versjon finnes» (L6): den delte malen kopien kom fra, når den har en nyere versjon som ikke er skjult. */
  newerOf(p: Pick<PdEntry, 'id' | 'from'>): SharedPd | null {
    return newerFor(p.from, this.s.sharedTpls, this.s.keptVer[p.id])
  }

  /** «Behold»: kopien beholdes som den er, og meldingen skjules for denne versjonen. */
  keepVersion(p: Pick<PdEntry, 'id' | 'from'>): void {
    const e = this.newerOf(p)
    if (!e) return
    const keptVer = { ...this.s.keptVer, [p.id]: e.ver ?? 1 }
    this.d.storage.set('photodesign.keptver', JSON.stringify(keptVer))
    this.set({ keptVer })
  }

  /** «Oppdater»: ny kopi fra den nye versjonen. Den gamle kopien beholdes uendret (meldingen skjules på den). */
  async updateCopy(p: Pick<PdEntry, 'id' | 'from'>): Promise<void> {
    const e = this.newerOf(p)
    if (!e) return
    this.keepVersion(p)
    await this.useSharedTpl(e)
  }

  async saveTpl(): Promise<void> {
    const d = this.s.doc
    if (!d) return
    const cat = this.catNow()
    if (this.s.entries.filter((p) => p.tpl && p.cat === cat).length >= 5) {
      this.flash('Maks 5 maler per kategori. Slett en mal først.')
      return
    }
    const nm = (await this.d.prompt('Navn på malen', d.name || '') ?? '').trim().slice(0, 60)
    if (!nm) return
    await this.saveNow()
    try {
      const doc: PdDoc = { ...structuredClone(d), id: uid('p'), name: nm, updated: this.now() }
      await this.d.repo.save(null, { doc, masks: await this.masksOf(d), thumb: this.thumbOf(d), tpl: { cat } })
      this.flash('Malen er lagret.')
      void this.refresh()
    } catch {
      this.flash('Kunne ikke lagre. Nettleseren kan være full.')
    }
  }

  // ---------- historikk ----------

  private snap(): Snapshot {
    return { doc: this.s.doc as PdDoc, masks: new Map(this.M.masks) }
  }

  push(key?: string): void {
    const t = this.now()
    if (key && this.hk === key && t - this.ht < 900) {
      this.ht = t
      return
    }
    this.hk = key ?? null
    this.ht = t
    if (!this.s.doc) return
    this.past.push(this.snap())
    const dropped = this.past.length > 60 ? [this.past.shift() as Snapshot] : []
    dropped.push(...this.future)
    this.future = []
    this.freeDropped(dropped)
  }

  /**
   * Campaign: tar vare på angre-historikken for siden som forlates, så Ctrl+Z virker når brukeren kommer tilbake til den.
   * De siste sidene holder, færre når det er malt mye på masker (historikken har masker i full størrelse i minnet).
   */
  private keepHistory(): void {
    const { doc, projectId, view } = this.s
    if (this.standalone || !doc || !projectId || view !== 'edit') return
    this.kept.delete(projectId)
    if (this.past.length || this.future.length) this.kept.set(projectId, { past: this.past, future: this.future, sig: pdSig(syncBatch(doc)) })
    const masks = () => new Set([...this.kept.values()].flatMap((h) => [...h.past, ...h.future].flatMap((x) => [...x.masks.values()].map((m) => m.c)))).size
    while (this.kept.size > 6 || (this.kept.size > 1 && masks() > 16)) {
      const [k, old] = this.kept.entries().next().value as [string, { past: Snapshot[]; future: Snapshot[] }]
      this.kept.delete(k)
      this.freeDropped([...old.past, ...old.future])
    }
  }

  /** Henter historikken for siden igjen – bare når innholdet er nøyaktig det historikken gjelder (ikke byttet layout e.l.). */
  private takeHistory(doc: PdDoc, id: string | null): void {
    const h = id ? this.kept.get(id) : undefined
    if (!id || !h) return
    this.kept.delete(id)
    if (h.sig !== pdSig(syncBatch(doc))) {
      this.freeDropped([...h.past, ...h.future])
      return
    }
    this.past = h.past
    this.future = h.future
    // bilder som bare finnes i angrestegene (f.eks. et bilde som ble slettet), må lastes på nytt
    const seen = new Set<string>()
    const layers = [...h.past, ...h.future].flatMap((s) => [...s.doc.layers, ...(s.doc.back?.layers ?? [])]).filter((L) => {
      const k = L.type === 'image' ? L.src : L.type === 'text' ? `${L.fillSrc ?? ''}|${imageRefOf(L.textStyle) ?? ''}` : ''
      if (!k || k === '|' || seen.has(k)) return false
      seen.add(k)
      return true
    })
    if (layers.length) void this.loadMedia({ ...doc, layers, back: null }, {}).then(() => this.alive && this.set((s) => ({ hist: s.hist + 1 })))
  }

  /**
   * Masker (lerreter i bildets størrelse, ett nytt per penselstrøk) i angresteg som faller ut av historikken, frigjøres
   * straks når ingen annen tilstand bruker dem – Safari gir dem ellers først tilbake ved søppeltømming.
   */
  private freeDropped(snaps: Snapshot[]): void {
    if (!snaps.length) return
    const keep = new Set<HTMLCanvasElement>()
    for (const m of this.M.masks.values()) keep.add(m.c)
    for (const s of [...this.past, ...this.future]) for (const m of s.masks.values()) keep.add(m.c)
    for (const s of snaps) for (const m of s.masks.values()) if (!keep.has(m.c)) freeCanvas(m.c)
  }

  setDoc(fn: (d: PdDoc) => PdDoc, key?: string | false): void {
    if (!this.s.doc) return
    if (key !== false) this.push(key)
    this.set((s) => (s.doc ? { doc: { ...syncFront(fn(s.doc)), updated: this.now() }, hist: s.hist + 1 } : null))
    this.queueSave()
  }

  patchL(id: string, o: Partial<PdLayer> | ((L: PdLayer) => Partial<PdLayer>), key?: string): void {
    this.setDoc((d) => ({ ...d, layers: d.layers.map((L) => {
      if (L.id !== id) return L
      const p = typeof o === 'function' ? o(L) : o
      // malens forløp følger formen når størrelsen endres (tallfelt, streker …), se resizedPaint
      const q = p as { w?: number; h?: number; paint?: unknown }
      const fit = L.type === 'shape' && !('paint' in p) && (q.w != null || q.h != null) ? resizedPaint(L, q.w ?? L.w, q.h ?? L.h) : {}
      return { ...L, ...p, ...fit } as PdLayer
    }) }), key)
  }

  private restore(sn: Snapshot) {
    this.M.masks = sn.masks
    // bildeserie: selve serien (bilder, valg) angres ikke – bare justeringene på bildet som er åpent
    const cb = this.s.doc?.batch
    const doc = cb && sn.doc.batch ? { ...sn.doc, batch: cb } : sn.doc
    this.set((s) => ({ doc, sel: doc.layers.some((L) => L.id === s.sel) ? s.sel : null, hist: s.hist + 1 }))
    this.queueSave()
  }

  /** Før en draing: tilstanden som Escape går tilbake til (se Editor.track). */
  beginGesture(): { sn: Snapshot; n: number; f: number } {
    return { sn: this.snap(), n: this.past.length, f: this.future.length }
  }

  /** Escape under draing: alt går tilbake til før draingen, uten angresteg. */
  cancelGesture(g: { sn: Snapshot; n: number; f: number }): void {
    this.past.length = Math.min(this.past.length, g.n)
    this.restore(g.sn)
    this.hk = null
  }

  undo(): void {
    const p = this.past.pop()
    if (!p) return
    this.future.push(this.snap())
    this.restore(p)
    this.hk = null
  }

  redo(): void {
    const f = this.future.pop()
    if (!f) return
    this.past.push(this.snap())
    this.restore(f)
    this.hk = null
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }

/** Stilen fontpopupen viser for tekstlaget (eldre lag: lagets egne verdier). */
  textStyleOf(L: TextLayer): TextStyle {
    if (L.textStyle) return L.textStyle
    let effect: Partial<TextStyle['effect']> | null = null
    const p = L.paint?.find((x) => x.k === 'lin' || x.k === 'rad' || x.k === 'con')
    const st = p && 'st' in p ? p.st : null
    if (L.fillSrc) effect = { type: 'imagefill', image: L.fillSrc }
    else if (st?.length) effect = { type: 'gradient', color: st[0]?.[1] ?? L.color, color2: st[st.length - 1]?.[1] ?? L.color, p: { angle: p?.k === 'lin' ? cssAngle(p.x1, p.y1, p.x2, p.y2) : 180 } }
    else if ((L.grunge ?? 0) > 0) effect = { type: 'grunge', color: '#000000', p: { wear: Math.round((L.grunge ?? 0) * 100) } }
    else if ((L.strokeW ?? 0) > 0) effect = { type: 'outline', color: L.strokeC || '#000000', p: { width: outlineWidth(L.strokeW * 2, L.size) } }
    else if (L.shadows?.[0]) effect = { type: 'glow', color: L.shadows[0].c }
    const ts = legacyTextStyle({ align: L.align, valign: 'middle', lh: L.lh, ls: (L.ls || 0) / Math.max(1, L.size), ...pdFace(L), effect })
    if (L.arc) ts.shape = { ...ts.shape, type: 'arc', amount: Math.sign(L.arc) * Math.max(10, Math.min(100, Math.round((100 * 600) / Math.abs(L.arc)))) }
    return ts
  }

  /**
   * Fontpopupen og tekstverktøylinjen: ny stil (samme vei for begge, én tilstand).
   * - Lag med stil: stilen lagres uendret; `weight`/`italic` på laget følger stilen (N-03).
   * - Eldre lag (T1): endres bare størrelse, justering, linje-/bokstavavstand, fet eller kursiv, skrives det til lagets
   *   egne felt (grunnlinjen `bl` og bokstavavstanden følger størrelsen). Laget forblir eldre; `bl`, slitt tekst,
   *   forløp, skygger, bakgrunnsboks og bue står urørt. Ellers konverteres laget som før (verdiene som nå ligger i
   *   stilen, tas bort); ville det miste noe (T3), spørres brukeren først (Avbryt = ingen endring).
   */
  setTextStyle(id: string, ts: TextStyle): void {
    const L0 = this.s.doc?.layers.find((l) => l.id === id)
    if (L0?.type === 'text' && !L0.textStyle) {
      const lp = legacyPatch(L0, this.textStyleOf(L0), ts, { lsPx: true, valign: false })
      if (lp) {
        if (Object.keys(lp).length) this.patchL(id, lp as Partial<PdLayer>, 'ts:' + id)
        return
      }
      if (pdLossy(L0)) return whenYes(this.d.confirm('Teksten er fra en mal og har egenskaper (for eksempel slitt overflate, fargeforløp, skygger eller bakgrunnsboks) som endres eller ikke kan beholdes med denne endringen. Fortsette? Du kan angre etterpå.'), () => this.putTextStyle(id, ts))
    }
    this.putTextStyle(id, ts)
  }

  private putTextStyle(id: string, ts: TextStyle): void {
    this.patchL(id, (L) => {
      if (L.type !== 'text') return {}
      const clear: Partial<TextLayer> = L.textStyle ? {} : { strokeW: 0, paint: null, fillSrc: null, grunge: 0, arc: 0, ...(L.shadows?.length ? { shadows: null } : {}) }
      const by = convertShift(L, ts)
      return { ...clear, ...styleWeight(ts), ...(by.x || by.y ? { x: L.x + by.x, y: L.y + by.y } : {}), textStyle: ts } as Partial<PdLayer>
    }, 'ts:' + id)
  }

  /** Designets bilde til «Bruk bildet i designet» (Bildefyll): bakgrunnsbildet/første bilde i dokumentet. */
  designImage(): string | null {
    const d = this.s.doc
    const im = d?.layers.find((l) => l.type === 'image' && !!l.src && !l.hidden)
    return im?.type === 'image' ? im.src : null
  }

  /**
   * Font valgt i fontpopupen (navn og bredde). Eldre lag (Q2T-03): tykkelse og kursiv settes til det den nye fonten
   * faktisk har (nærmeste tykkelse med samme fet-status, kursiv bare med ekte kursiv) – ellers ville nettleseren tegnet
   * falsk fet/kursiv, og B/I viste «på» for en stil fonten ikke har. Størrelse, avstand, farge osv. urørt. Lag med stil:
   * bare font/bredde (stilens fet/kursiv tegnes bare når fonten har snittet).
   */
  setTextFont(id: string, p0: { font: string; stretch?: number }): void {
    this.patchL(id, (L) => {
      if (L.type !== 'text') return {}
      const p = resolveFontPatch(L, p0)
      if (L.textStyle) return p as Partial<PdLayer>
      const f = pdFace({ font: p.font, weight: L.weight, italic: L.italic })
      return { ...p, ...(f.weight !== L.weight ? { weight: f.weight } : {}), ...(!!L.italic !== f.italic ? { italic: f.italic } : {}) } as Partial<PdLayer>
    })
  }

  /** Forhåndsvisning i fontpopupen (null = valgt font igjen). Lagres aldri. */
  previewFont(id: string, font: FontEntry | null): void {
    const cur = this.s.fontPreview
    if (!font ? !cur : cur?.id === id && cur.font.id === font.id) return
    this.set({ fontPreview: font ? { id, font } : null })
  }

  /** Bilde til Bildefyll (lastet opp i popupen): lagres i Dine medier som de andre bildene, gir nøkkelen. */
  async storeFillImage(b: Blob): Promise<string | null> {
    try {
      const E = await loadImg(b)
      const key = await this.d.putImage(b, (b as File).name || 'bildefyll')
      this.M.media.set(key, E)
      return key
    } catch {
      this.flash('Bildet kunne ikke leses.')
      return null
    }
  }

  selL(): PdLayer | null {
    const d = this.s.doc
    return (d && d.layers.find((L) => L.id === this.s.sel)) || null
  }

  // ---------- lag ----------

  addLayer(L: PdLayer): void {
    this.setDoc((d) => ({ ...d, layers: [...d.layers, L] }))
    this.set({ sel: L.id, multi: [], tool: 'move', tab: 'layer' })
  }

  /** Nytt tekstlag. `o.font`: standardfonten fra menighetens merkevareprofil (L3), ellers lagets vanlige font. */
  addText(o: { font?: string | null } = {}): void {
    const d = this.s.doc
    if (!d) return
    const m = Math.min(d.w, d.h)
    const tl = textLayer({ text: this.d.t('Skriv her'), x: d.w / 2, y: d.h / 2, size: Math.round(m * 0.08), color: this.s.newCol || (d.bg && /^#(f|e|d)/i.test(d.bg) ? '#111111' : '#ffffff'), ...(o.font ? { font: o.font } : {}) })
    // nye tekstlag bruker fontpopupens stil (tegnes med <StyledText>) med samme oppsett som før
    if (tl.type === 'text') tl.textStyle = this.textStyleOf(tl)
    this.addLayer(tl)
    if (!this.s.narrow) this.onNewText?.(tl.id)
  }

  /** Arbeidsflaten åpner den nye teksten for skriving med en gang (bare PC; på mobil ligger feltet i panelet). */
  private onNewText: ((id: string) => void) | null = null

  /** Melder inn den som åpner ny tekst for skriving; svaret melder av igjen. */
  listenNewText(fn: (id: string) => void): () => void {
    this.onNewText = fn
    return () => { if (this.onNewText === fn) this.onNewText = null }
  }

  /** Tekst som limes inn utenfra (Word, e-post, nettside), blir et eget tekstlag som får plass i bildet. */
  addPastedText(text: string, o: { font?: string | null } = {}): void {
    const d = this.s.doc
    if (!d || d.batch) return
    const f = fitPasted(text, d.w, d.h)
    const tl = textLayer({ x: d.w / 2, y: d.h / 2, text: f.text, size: f.size, color: this.s.newCol || (d.bg && /^#(f|e|d)/i.test(d.bg) ? '#111111' : '#ffffff'), ...(o.font ? { font: o.font } : {}) })
    if (tl.type === 'text') tl.textStyle = this.textStyleOf(tl)
    this.addLayer(tl)
    this.flash(wasCut(text) ? 'Teksten var lang, så bare de første 2000 tegnene er limt inn.' : 'Teksten er limt inn som et tekstlag.')
  }

  addShape(kind: string): void {
    const d = this.s.doc
    if (!d) return
    const m = Math.min(d.w, d.h)
    const rounded = kind === 'rounded'
    const k = rounded ? 'rect' : kind
    const ar = SHAPE_AR[kind] ?? 1
    const nm = rounded ? 'Avrundet rektangel' : (SHAPES.find((x) => x[0] === kind)?.[1] ?? 'Form')
    this.addLayer(shapeLayer({ kind: k, name: this.d.t(nm as Phrase), x: d.w / 2, y: d.h / 2, w: m * 0.4, h: kind === 'line' ? Math.max(4, m * 0.012) : m * 0.4 * ar, ...(rounded ? { radius: Math.round(m * 0.04) } : {}), ...(this.s.newCol ? { fill: this.s.newCol } : {}) }))
  }

  /** Korn over hele bildet (fase 4; materialets .grain: overlegg, 55 %). Styrken er lagets gjennomsiktighet. */
  addGrain(): void {
    const d = this.s.doc
    if (!d) return
    this.addLayer(shapeLayer({ name: this.d.t('Korn'), kind: 'rect', x: d.w / 2, y: d.h / 2, w: d.w, h: d.h, fill: 'rgba(0,0,0,0)', pat: 'grain', paint: patternPaint('grain', '#ffffff', d.w, d.h), blend: 'overlay', op: 0.55 }))
  }

  /** QR-kode (samme løsning som i Loop Studio): et kvadrat; innholdet skrives i panelet. */
  addQr(): void {
    const d = this.s.doc
    if (!d) return
    const m = Math.round(Math.min(d.w, d.h) * 0.28)
    this.addLayer(shapeLayer({ kind: 'qr', name: this.d.t('QR-kode'), x: d.w / 2, y: d.h / 2, w: m, h: m, fill: 'rgba(0,0,0,0)', qr: newQr() }))
  }

  /** Endrer QR-koden og lager den på nytt (biblioteket lastes første gang). */
  async setQr(id: string, p: Partial<QrSpec>): Promise<void> {
    const L = this.s.doc?.layers.find((x) => x.id === id)
    if (L?.type !== 'shape' || !L.qr) return
    const prev = L.qr
    const key = 'qr:' + id + ':' + Object.keys(p).join(',')
    this.patchL(id, { qr: { ...prev, ...p } }, key)
    const n = await updateQr(prev, p)
    const cur = this.s.doc?.layers.find((x) => x.id === id)
    if (cur?.type === 'shape' && cur.qr) this.patchL(id, { qr: { ...cur.qr, url: n.url, rows: n.rows } }, key)
  }

  addGrad(): void {
    const d = this.s.doc
    if (!d) return
    this.addLayer(shapeLayer({ name: this.d.t('Toning'), kind: 'rect', x: d.w / 2, y: d.h / 2, w: d.w, h: d.h, fill: 'rgba(0,0,0,0)', fill2: this.s.newCol || '#000000', gAng: 180 }))
  }

  addGlow(): void {
    const d = this.s.doc
    if (!d) return
    const m = Math.min(d.w, d.h)
    this.addLayer(glowLayer({ name: this.d.t('Lys'), x: d.w / 2, y: d.h / 2, w: m * 0.9, h: m * 0.9, color: this.s.newCol || '#f5b82c' }))
  }

  /** Farge på et lag; med «Koblede farger» endres alle lag (og bakgrunnen) med samme farge. */
  setCol(L: PdLayer | null, key: string, v: string, hk?: string): void {
    if (!L) return
    const old = String((L as unknown as Record<string, unknown>)[key] ?? '').toLowerCase()
    if (this.s.linkCol && HEX.test(old)) {
      const K = ['color', 'fill', 'fill2', 'strokeC', 'barColor', 'tint']
      this.setDoc((d) => ({
        ...d,
        bg: String(d.bg ?? '').toLowerCase() === old ? v : d.bg,
        bg2: String(d.bg2 ?? '').toLowerCase() === old ? v : (d.bg2 ?? null),
        layers: d.layers.map((q) => {
          const o: Record<string, string> = {}
          const r = q as unknown as Record<string, unknown>
          for (const k of K) if (String(r[k] ?? '').toLowerCase() === old) o[k] = v
          return Object.keys(o).length ? ({ ...q, ...o } as PdLayer) : q
        }),
      }), hk)
    } else this.patchL(L.id, { [key]: v } as Partial<PdLayer>, hk)
  }

  setNewCol(v: string | null): void {
    if (v) this.d.storage.set('photodesign.newcol', v)
    else this.d.storage.remove('photodesign.newcol')
    this.set({ newCol: v })
  }

  setVig(o: Partial<Vig>, k?: string): void {
    this.setDoc((q) => ({ ...q, vig: { on: false, amt: 0.6, size: 0.55, color: '#000000', top: false, ...(q.vig ?? {}), ...o } }), k)
  }

  /**
   * «Fjern tomme kanter» (F-26/F-27): ikke-destruktivt. Den tette rammen rundt innholdet i det **synlige utsnittet**
   * (med masken) blir nytt felt og nytt utsnitt i samme skala – ingen ny fil, originalen og masken beholdes, og
   * «Vis hele bildet» viser originalen igjen. Før lagde den en ny PNG av hele bildet og satte utsnittet tilbake, så en
   * beskjæring brukeren hadde gjort, forsvant. Samme regel som Thumbnail (shared/image/trim.ts).
   */
  async trimEdges(): Promise<void> {
    const L = this.selL()
    if (!L || L.type !== 'image' || !L.src) return
    const E = this.M.media.get(L.src)
    if (!E) return
    const r = cover(E.w, E.h, L.w, L.h, L.cz, L.cx, L.cy)
    const s = r.s
    const vis = { x: Math.max(0, r.sx), y: Math.max(0, r.sy), w: Math.min(E.w, r.sx + r.sw) - Math.max(0, r.sx), h: Math.min(E.h, r.sy + r.sh) - Math.max(0, r.sy) }
    let b: ReturnType<typeof opaqueBox>
    try {
      b = opaqueBox(E.img, E.w, E.h, vis, { mask: this.M.masks.get(L.id)?.c ?? null, alpha: 8 })
    } catch {
      this.flash('Bildet kunne ikke leses.')
      return
    }
    if (!b) {
      this.flash('Bildet er helt gjennomsiktig.')
      return
    }
    // feltet viser allerede bare innholdet (og ikke mer enn bildet)
    const tight = b.x - vis.x < 1 && b.y - vis.y < 1 && vis.x + vis.w - (b.x + b.w) < 1 && vis.y + vis.h - (b.y + b.h) < 1
    if (tight && r.sw <= E.w + 1 && r.sh <= E.h + 1) {
      this.flash('Bildet har ingen tomme kanter.')
      return
    }
    // ny midte i lagets akser (speiling og rotasjon som før), samme skala s
    const ox = (b.x + b.w / 2 - (r.sx + r.sw / 2)) * s * (L.flipX ? -1 : 1)
    const oy = (b.y + b.h / 2 - (r.sy + r.sh / 2)) * s * (L.flipY ? -1 : 1)
    const a = ((L.rot || 0) * Math.PI) / 180
    const mxs = (E.w - b.w) / 2
    const mys = (E.h - b.h) / 2
    this.patchL(L.id, {
      w: b.w * s, h: b.h * s,
      x: L.x + ox * Math.cos(a) - oy * Math.sin(a), y: L.y + ox * Math.sin(a) + oy * Math.cos(a),
      cz: 1 / Math.max(b.w / E.w, b.h / E.h),
      cx: mxs > 0.01 ? clamp((b.x - mxs) / mxs, -1, 1) : 0,
      cy: mys > 0.01 ? clamp((b.y - mys) / mys, -1, 1) : 0,
      focus: null, srcW: E.w, srcH: E.h,
    })
    this.flash('Tomme kanter er fjernet.')
  }

  showWhole(): void {
    const L = this.selL()
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!L || L.type !== 'image' || !E) return
    const k = Math.max(L.w, L.h) / Math.max(E.w, E.h)
    this.patchL(L.id, { w: E.w * k, h: E.h * k, cz: 1, cx: 0, cy: 0, focus: null, srcW: E.w, srcH: E.h })
  }

  /**
   * Et nytt bilde (fil, utklippstavle, Dine medier eller Fellesmappe). Legges inn i bildeplassen under punktet,
   * i en valgt tom bildeplass, ellers i malens første tomme bildeplass (uten at noe er valgt), og først når det ikke
   * finnes noen, som nytt lag. Før ble bildet alltid et nytt lag øverst når bildeplassen ikke var valgt: det dekket
   * malens tekst, og bildeplassen ble stående tom. `src` = allerede lagret i Dine medier. En logo (`opt.logo`, fra
   * «Logo → Fellesmappe») blir alltid et eget lag – den fyller aldri malens bildeplass (targetSlot).
   */
  async addBlob(blob: Blob, name: string, at: Pt | null = null, src?: string, replace?: string, opt: { logo?: boolean } = {}): Promise<void> {
    const d = this.s.doc
    if (!d) return
    // i en bildeserie blir bildet et nytt bilde i serien, ikke et lag
    if (d.batch) return this.addBatchFiles([{ blob, name }])
    const sel0 = this.s.sel // valget da bildet ble valgt; lasting og lagring tar tid
    // det siste valget for samme mål vinner: et stort bilde som blir ferdig etter et nyere (mindre) valg, skal ikke
    // overskrive det (før kunne «Bytt bilde» to ganger raskt ende med det første bildet)
    // bare ved «Bytt bilde» (et bestemt lag); flere bilder som legges til samtidig, skal alle komme med
    const target = replace ?? ''
    const seq = (this.addSeq.get(target) ?? 0) + 1
    this.addSeq.set(target, seq)
    const stale = () => !!target && this.addSeq.get(target) !== seq
    if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type || '')) {
      this.flash('Bruk PNG, JPG, WebP eller GIF.')
      return
    }
    if (blob.size > 60e6) {
      this.flash('Bildet er for stort (maks 60 MB).')
      return
    }
    let E: MediaEntry
    try {
      E = await loadImg(blob)
    } catch {
      this.flash('Bildet kunne ikke leses.')
      return
    }
    if (stale()) return
    const key = src ?? (await this.d.putImage(blob, name || 'bilde'))
    this.M.media.set(key, E)
    if (stale()) return
    const doc = this.s.doc
    if (!doc) return
    const rep = replace ? doc.layers.find((q) => q.id === replace) : undefined
    // bilde i teksten (fase 4): bildet fyller bokstavene i tekstlaget
    if (rep?.type === 'text') {
      if (rep.textStyle) this.setTextStyle(rep.id, { ...normalizeStyle(rep.textStyle), effect: { ...normalizeStyle(rep.textStyle).effect, type: 'imagefill', image: key } })
      else this.patchL(rep.id, { fillSrc: key })
      return
    }
    const ph = targetSlot(doc, { replace: rep, at: !!at, hit: at ? hit(doc, at[0], at[1]) : null, sel: this.selL(), ...(opt.logo ? { logo: true } : {}) })
    const nm = String(name || this.d.t('Bilde')).replace(/\.[a-z0-9]+$/i, '').slice(0, 40)
    if (ph && ph.type === 'image') {
      // N-02: bytte av bilde beholder zoom og motivpunkt (samme form → identisk utsnitt); tom plass midtstilles som før
      const oldE = ph.src ? this.M.media.get(ph.src) : undefined
      const crop = replaceCrop(ph, oldE ? { w: oldE.w, h: oldE.h } : null, { w: E.w, h: E.h })
      // det forrige bildet beholdes (Angre), men mellomlagrene frigjøres
      if (ph.src && ph.src !== key) dropCaches(oldE)
      this.patchL(ph.id, { src: key, ...crop, name: ph.src ? ph.name : nm, mask: null })
      this.M.masks.delete(ph.id)
      void this.refitImage(ph.id)
      // har brukeren valgt et annet lag mens bildet ble behandlet, beholdes det valget (før forsvant f.eks. tekstfeltet)
      if (this.s.sel === sel0) this.set({ sel: ph.id })
      return
    }
    const s = Math.min((doc.w * 0.8) / E.w, (doc.h * 0.8) / E.h, 1e9)
    this.addLayer(imageLayer({ name: nm, src: key, x: at ? at[0] : doc.w / 2, y: at ? at[1] : doc.h / 2, w: E.w * s, h: E.h * s, srcW: E.w, srcH: E.h }))
  }

  /** Måler bildet på nytt og velger utsnitt, tekstfarge og toning (samme angresteg). true = tittelen står bak motivet. */
  private fitText(id: string, cut: MediaEntry | null, crop: boolean, keep = false): boolean | null {
    const d = this.s.doc
    const L = d?.layers.find((q): q is ImageLayer => q.id === id && q.type === 'image')
    const E = L?.src ? this.M.media.get(L.src) : undefined
    if (!d || !E) return null
    try {
      const T = titleOver(d, id)
      const r = refit(d, id, probeOf(E, cut), T ? inkOf(d, T) : null, { crop, keep })
      this.setDoc(() => r.doc, false)
      return r.behind
    } catch {
      // målingen feilet (minne): bildet står, og malens farger beholdes
      return null
    }
  }

  /** Nytt format eller nye farger (`keep`) i en fotomal: teksten måles mot bildet på nytt, så den alltid er lett å lese. */
  private refitFormat(keep = false): void {
    const d = this.s.doc
    if (!d || !d.layers.some((q) => (q.type === 'shape' && !!q.tone) || (q.type === 'text' && !!q.autoC))) return
    const L = d.layers.find((q): q is ImageLayer => q.type === 'image' && !isFront(q) && !!q.src && !!titleOver(d, q.id))
    if (!L) return
    const F = frontOf(d, L.id)
    const cut = F?.cutSrc === L.src && F.src ? this.M.media.get(F.src) ?? null : null
    this.fitText(L.id, cut, !keep, keep)
  }

  /**
   * Nytt bilde i en mal: utsnittet, tekstfargen og toningen velges på nytt, og motivet klippes ut med AI når malen har
   * tittelen bak det. Hører til samme angresteg som byttet. Uten utklipp står teksten foran bildet.
   */
  private async refitImage(id: string, shared = false, text?: string): Promise<void> {
    const get = () => this.s.doc?.layers.find((q): q is ImageLayer => q.id === id && q.type === 'image')
    const L = get()
    const E = L?.src ? this.M.media.get(L.src) : undefined
    const d0 = this.s.doc
    if (!L || !E || !d0) return
    const smart = d0.layers.some((q) => (q.type === 'shape' && !!q.tone) || (q.type === 'text' && !!q.autoC))
    const mine = d0.layers.some((q) => isFront(q) && q.cutOf === id && q.own)
    const wants = !!frontOf(d0, id)
    if (!smart && !wants) return
    const src = L.src
    if (smart && !shared) this.fitText(id, null, true)
    if (!wants) return
    if (this.s.busy || !this.d.cutout) return
    const gen = this.aiGen
    this.set({ busy: 'model', pct: 0 })
    try {
      const b = baseOf(E, 2048)
      const m = await this.d.cutout(b, 'subject', (phase, pct) => this.alive && this.set({ busy: phase, pct }))
      if (gen !== this.aiGen || !this.alive || get()?.src !== src) return
      if (!m) {
        this.flash(mine ? 'Fant ikke noe tydelig motiv i bildet. Trykk «Velg objekt …» for å velge selv.' : 'Fant ikke noe tydelig motiv i bildet. Teksten står foran.')
        return
      }
      const key = await this.putCut(baseOf(E, 2048), m)
      if (!key || gen !== this.aiGen || !this.alive || get()?.src !== src) return
      const put = (d: PdDoc): PdDoc => ({ ...d, layers: d.layers.map((q) => (isFront(q) && q.cutOf === id && !(q.src && q.cutSrc === src) ? { ...q, src: key, cutSrc: src, picked: false, clean: true } : q)) })
      this.setDoc(put, false)
      const cut = this.M.media.get(key) as MediaEntry
      // brukeren har valgt selv: utsnittet og valget står, og bare fargene tilpasses
      if (this.fitText(id, cut, !mine && smart, mine) === false) this.flash('Motivet dekker for mye av ordet, så teksten står foran bildet.')
      else if (mine) this.noteMiss(id, cut, text)
    } catch (e) {
      if (e instanceof CancelledError) return
      this.flash('Motivet kunne ikke klippes ut nå. Teksten står foran bildet.')
    } finally {
      if (this.alive) this.set({ busy: '', pct: 0 })
      // bildet ble byttet mens motivet ble klippet ut: det nye bildet får sitt eget utklipp
      const now = get()?.src
      if (this.alive && gen === this.aiGen && now && now !== src) {
        void this.refitImage(id, shared, text)
      } else if (this.alive && mine && this.s.doc?.layers.some((q) => isFront(q) && q.cutOf === id && !q.src)) {
        // avbrutt eller mislykket: tekster uten ferdig motiv står foran, og valget kan gjøres på nytt
        this.setDoc((q) => ({ ...q, layers: q.layers.filter((x) => !(isFront(x) && x.cutOf === id && !x.src && x.own)) }), false)
      }
    }
  }

  /** Motivet som bilde i Dine medier: bildets egne bildepunkter, med masken som gjennomsiktighet. */
  private async putCut(b: HTMLCanvasElement, m: HTMLCanvasElement): Promise<string | null> {
    const c = cutWith(b, m)
    const blob = await encode(c, { type: 'png', transparent: true })
    const cut = await loadImg(blob)
    const key = await this.d.putImage(blob, this.d.t('Motiv') + '.png')
    this.M.media.set(key, cut)
    return key
  }

  /** Teksten og objektet møtes ikke: si fra, ellers ser det ut som om valget ikke virker. */
  private noteMiss(id: string, cut: MediaEntry, text?: string): void {
    const d = this.s.doc
    const L = d?.layers.find((q): q is ImageLayer => q.id === id && q.type === 'image')
    const E = L?.src ? this.M.media.get(L.src) : undefined
    const T = d && (text ? d.layers.find((q): q is TextLayer => q.id === text && q.type === 'text') : titleOver(d, id))
    if (!d || !L || !E || !T) return
    try {
      if (!touches(probeOf(E, cut), L, inkOf(d, T))) this.flash('Teksten og objektet møtes ikke ennå. Flytt teksten inntil objektet.')
    } catch {
      // målingen feilet: bare en hjelpetekst
    }
  }

  /** Hovedmotivet som er klippet ut i denne økten (bildet → utklippet). */
  private cuts = new Map<string, { src: string; clean: boolean }>()

  /** Er det motivet selv som fjernes fra bildet? Da har teksten ikke noe å stå bak. */
  private coversCut(id: string, remove: Uint8ClampedArray, W: number, H: number): boolean {
    const d = this.s.doc
    const F = d && frontOf(d, id)
    const cut = F?.src ? this.M.media.get(F.src) : undefined
    if (!cut) return false
    const k = Math.min(1, 256 / Math.max(W, H))
    const c = mk(Math.round(W * k), Math.round(H * k))
    const g = c.getContext('2d', { willReadFrequently: true })
    if (!g) return false
    g.drawImage(cut.img, 0, 0, c.width, c.height)
    const px = g.getImageData(0, 0, c.width, c.height).data
    let n = 0, hit = 0
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      if ((px[(y * c.width + x) * 4 + 3] ?? 0) < 128) continue
      n++
      if (remove[Math.floor(y / k) * W + Math.floor(x / k)]) hit++
    }
    return hit > n * 0.3
  }

  /** Foran, bak et objekt eller av, for én tekst. */
  depth(id: string): Depth {
    const d = this.s.doc
    const T = d?.layers.find((q): q is TextLayer => q.id === id && q.type === 'text')
    return d && T ? depthOf(d, T) : 'front'
  }

  /** Finnes «Velg objekt» her? */
  get canPick(): boolean {
    return !!this.d.selectObject
  }

  /** Ligger teksten over et bilde, så valget gir mening? */
  hasBase(id: string): boolean {
    return !!this.s.doc && !!baseOfText(this.s.doc, id)
  }

  /** Tekstene som ligger over bildet (valgene vises også når bildet er valgt). */
  textsOver(id: string): TextLayer[] {
    const d = this.s.doc
    return d ? d.layers.filter((q): q is TextLayer => q.type === 'text' && !q.hidden && !!String(q.text).trim() && baseOfText(d, q.id)?.id === id) : []
  }

  /** «Foran», «Bak objekt» eller «Av» for teksten. Bak: hovedmotivet klippes ut første gang, og gjenbrukes av de andre tekstene. */
  async setTextDepth(id: string, depth: Depth): Promise<void> {
    const d = this.s.doc
    if (!d || (depth === 'behind' && this.s.busy)) return
    if (depth !== 'behind') {
      const F = frontFor(d, id)
      if (F?.src && F.cutSrc && !F.picked) this.cuts.set(F.cutSrc, { src: F.src, clean: !!F.clean })
      const cut = F?.src ? this.M.media.get(F.src) ?? null : null
      this.setDoc((q) => setDepth(q, id, depth))
      // teksten står nå på motivet: malens tekstfarge og toning måles på nytt, så den er lett å lese
      if (F && depth === 'front' && d.layers.some((q) => q.id === id && q.type === 'text' && !!q.autoC)) this.fitText(F.cutOf, cut, false, true)
      return
    }
    const B = baseOfText(d, id)
    if (!B) {
      this.flash('Legg teksten over et bilde først.')
      return
    }
    if (this.depth(id) === 'behind') return
    const ready = d.layers.filter(isFront).filter((F) => F.cutOf === B.id && F.src && F.cutSrc === B.src)
    const F = ready.find((q) => !q.picked) ?? ready[0]
    if (F) {
      this.setDoc((q) => setDepth(q, id, 'behind', F))
      const cut = this.M.media.get(F.src as string)
      if (cut) this.noteMiss(B.id, cut, id)
      return
    }
    // klippet ut før (slått av og på igjen): samme utklipp brukes
    const had = B.src ? this.cuts.get(B.src) : undefined
    const old = had ? this.M.media.get(had.src) : undefined
    if (had && old) {
      this.setDoc((q) => setDepth(q, id, 'behind', { ...this.newFront(B), ...had, cutSrc: B.src }))
      this.noteMiss(B.id, old, id)
      return
    }
    this.setDoc((q) => setDepth(q, id, 'behind', this.newFront(B)))
    await this.refitImage(B.id, true, id)
  }

  private newFront(B: ImageLayer): Front {
    return { ...imageLayer({ name: this.d.t('Motiv foran teksten'), src: null, cutSrc: null, locked: true }), cutOf: B.id, own: true }
  }

  /** «Velg objekt …»: brukeren trykker på det teksten skal stå bak, og kan rette kanten med penselen. */
  openPickBehind(id: string): void {
    const d = this.s.doc
    const B = d && baseOfText(d, id)
    const E = B?.src ? this.M.media.get(B.src) : undefined
    if (!d || !B || !E || this.s.maskEdit || this.s.busy) return
    const image = baseOf(E, 2048)
    // som «Fjern objekt»: det som er merket (rødt) er objektet, så 0 i masken = foran teksten
    const mask = new Uint8ClampedArray(image.width * image.height).fill(255)
    const F = frontFor(d, id)
    const cut = F?.src && F.cutSrc === B.src && F.cutOf === B.id ? this.M.media.get(F.src) : undefined
    if (cut) {
      const t = mk(image.width, image.height)
      const g = t.getContext('2d', { willReadFrequently: true })
      if (g) {
        g.drawImage(cut.img, 0, 0, t.width, t.height)
        const px = g.getImageData(0, 0, t.width, t.height).data
        for (let i = 0; i < mask.length; i++) mask[i] = 255 - (px[i * 4 + 3] ?? 0)
      }
    }
    this.set({ maskEdit: { id: B.id, image, mask, purpose: 'behind', text: id } })
  }

  private async applyBehind(): Promise<void> {
    const edit = this.s.maskEdit
    const d = this.s.doc
    const B = d?.layers.find((q): q is ImageLayer => q.id === edit?.id && q.type === 'image')
    if (!edit?.text || !d || !B || this.s.busy) return
    const id = edit.text
    if (!edit.mask.some((v) => v < 128)) {
      this.flash('Trykk på det teksten skal stå bak.')
      return
    }
    const src = B.src
    const m = mk(edit.image.width, edit.image.height)
    const g = m.getContext('2d')
    if (!g) return
    const px = g.createImageData(m.width, m.height)
    for (let i = 0; i < edit.mask.length; i++) px.data[i * 4 + 3] = 255 - (edit.mask[i] ?? 0)
    g.putImageData(px, 0, 0)
    this.set({ busy: 'run', maskEdit: null })
    try {
      const key = await this.putCut(edit.image, this.d.cutEdge ? await this.d.cutEdge(edit.image, m) : m)
      const now = this.s.doc?.layers.find((q) => q.id === B.id)
      if (!key || !this.alive || now?.type !== 'image' || now.src !== src) return
      this.setDoc((q) => setDepth(q, id, 'behind', { ...this.newFront(now), src: key, cutSrc: src, picked: true, clean: true }))
      const cut = this.M.media.get(key)
      if (cut) this.noteMiss(B.id, cut, id)
    } catch (e) {
      if (e instanceof CancelledError) return
      this.flash('Motivet kunne ikke klippes ut nå. Teksten står foran bildet.')
    } finally {
      if (this.alive) this.set({ busy: '', pct: 0 })
    }
  }

  /** Et bilde som deles inn når ingen prosjekt er åpent: lag et tomt prosjekt først. */
  get canIsolate(): boolean {
    return !!this.d.isolate
  }

  /** «Isoler motiv …» på et bildelag: resultatet erstatter bildet i laget (Angre tar originalen tilbake). */
  async isolateLayer(id: string): Promise<void> {
    const L = this.s.doc?.layers.find((q) => q.id === id)
    if (!L || L.type !== 'image' || !L.src || !this.d.isolate) return
    const blob = await this.d.openMedia(L.src)
    if (!blob) return
    this.d.isolate(blob, L.name || 'bilde', (png, name) => void this.addBlob(png, name, null, undefined, id))
  }

  receive(blob: Blob, name: string): void {
    if (this.s.view === 'edit') void this.addBlob(blob, name)
    else {
      this.create('blank')
      setTimeout(() => void this.addBlob(blob, name), 60)
    }
  }

  /** Et nytt, tomt prosjekt i en bestemt størrelse (en åpnet PDF-side eller Photoshop-fil). */
  private openAs(name: string, w: number, h: number, layers: PdLayer[], media: Map<string, MediaEntry>): void {
    const k = Math.min(1, 8000 / Math.max(w, h))
    const d = tplDoc(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), 'blank', null, this.now())
    d.name = name.replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || this.d.t('Uten navn')
    d.bg = null
    d.layers = layers.map((L) => ('w' in L ? { ...L, x: L.x * k, y: L.y * k, w: L.w * k, h: L.h * k } : L))
    const pc = this.s.projCat
    if (pc && this.s.cats.includes(pc)) d.cat = pc
    this.dropMedia()
    for (const [key, E] of media) this.M.media.set(key, E)
    this.openDoc(d, null, true)
  }

  /** Bildet som et eget prosjekt i bildets størrelse. A4, A5 og A3 får formatets nøyaktige mål. */
  async openImage(blob: Blob, name: string, ok: () => boolean = () => true): Promise<void> {
    const E = await loadImg(blob)
    const src = await this.d.putImage(blob, name)
    const f = FORMATS.find((x) => x.mm && Math.abs(x.w - E.w) <= 4 && Math.abs(x.h - E.h) <= 4)
    // har brukeren åpnet noe annet imens, blir det stående
    if (!ok()) return
    const w = f?.w ?? E.w
    const h = f?.h ?? E.h
    this.openAs(name, w, h, [imageLayer({ name: name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40), src, x: w / 2, y: h / 2, w, h, srcW: E.w, srcH: E.h })], new Map([[src, E]]))
  }

  /** Photoshop-fil: hvert lag blir et bildelag på samme plass. Lagene lagres i Dine medier før prosjektet åpnes. `ok` spørres rett før byttet. */
  async openPsd(name: string, w: number, h: number, plan: PsdPlan, ok: () => Promise<boolean>): Promise<boolean> {
    const media = new Map<string, MediaEntry>()
    const layers: PdLayer[] = []
    const groups = new Map<number, string>()
    for (const [i, L] of plan.layers.entries()) {
      const blob = await pixelsToPng(L.px)
      const E = await loadImg(blob)
      const src = await this.d.putImage(blob, `${L.name || `Lag ${i + 1}`}.png`)
      media.set(src, E)
      let grp: string | null = null
      if (L.group !== null) {
        grp = groups.get(L.group) ?? uid('g')
        groups.set(L.group, grp)
      }
      layers.push(imageLayer({ name: (L.name || `${this.d.t('Bilde')} ${i + 1}`).slice(0, 40), src, x: L.left + E.w / 2, y: L.top + E.h / 2, w: E.w, h: E.h, srcW: E.w, srcH: E.h, op: L.op, blend: L.blend, hidden: L.hidden, ...(grp ? { grp } : {}) }))
    }
    if (!(await ok())) return false
    this.openAs(name, w, h, layers, media)
    return true
  }

  openPicker(kind: 'media' | 'cloud', target: PickerTarget = {}, start?: 'faste' | 'ressurser' | 'felles' | 'samarbeid'): void {
    this.set({ picker: { kind, target, ...(start ? { start } : {}) }, logoOpen: false })
  }

  closePicker(): void {
    this.set({ picker: null })
  }

  private copyOf(L: PdLayer): PdLayer {
    const n = { ...structuredClone(L), id: uid(L.type[0]), name: `${L.name} ${this.d.t('kopi')}`, x: L.x + 30, y: L.y + 30, grp: null } as PdLayer
    const m = this.M.masks.get(L.id)
    if (m && n.type === 'image') {
      const c = mk(m.c.width, m.c.height)
      c.getContext('2d')?.drawImage(m.c, 0, 0)
      this.M.masks.set(n.id, { c, v: 1 })
      n.mask = uid('k')
    }
    return n
  }

/** Utklipp for lag (Ctrl/⌘+C, X, V – som i Thumbnail Studio, Figma og Canva). Se layer-clip.ts. */
  private get clip(): LayerClip | null {
    return layerClip(this.d.owner?.() ?? '')
  }

  /** Kopierer (eller klipper ut) de valgte lagene. Gir false når ingenting er valgt. */
  copyLayers(cut: boolean): boolean {
    const set = new Set(this.selIds())
    const ls = this.s.doc ? withFronts(this.s.doc, set) : []
    if (!ls.length) return false
    const items = ls.map((L) => {
      const m = this.M.masks.get(L.id)
      let mask: HTMLCanvasElement | null = null
      if (m && L.type === 'image') {
        mask = mk(m.c.width, m.c.height)
        mask.getContext('2d')?.drawImage(m.c, 0, 0)
      }
      return { L: structuredClone(L), mask }
    })
    const stamp = newStamp('photo')
    setLayerClip({ owner: this.d.owner?.() ?? '', stamp, items, into: null, n: 0 })
    claimClipboard(stamp, ls.flatMap((L) => (L.type === 'text' && L.text ? [L.text] : [])).join('\n'))
    // bildeserien: bildet hører til serien og klippes ikke ut
    if (cut && !this.s.doc?.batch) this.del()
    return true
  }

  hasClip(): boolean {
    return !!this.clip && !this.s.doc?.batch
  }

  /** Merket på utklippstavlen for lagene som kan limes inn (null = ingen). */
  clipStamp(): string | null {
    return this.hasClip() ? (this.clip?.stamp ?? null) : null
  }

  /** Limer inn kopierte lag (samme sted på en annen side, ellers litt forskjøvet) og velger dem. */
  pasteLayers(): void {
    const clip = this.clip
    const doc = this.s.doc
    if (!clip || !doc || doc.batch) return
    const off = nextOffset(clip, doc.id, new Set(doc.layers.map((L) => L.id)))
    const { dx, dy } = intoView(clip.items.map(({ L }) => ({ x: L.x + off, y: L.y + off })), doc.w, doc.h)
    const gm: Record<string, string> = {}
    const from = new Map<string, string>()
    const out = clip.items.map(({ L, mask }) => {
      const n = { ...structuredClone(L), id: uid(L.type[0]), x: L.x + off + dx, y: L.y + off + dy, grp: L.grp ? (gm[L.grp] ?? (gm[L.grp] = uid('g'))) : null } as PdLayer
      if (mask && n.type === 'image') {
        const c = mk(mask.width, mask.height)
        c.getContext('2d')?.drawImage(mask, 0, 0)
        this.M.masks.set(n.id, { c, v: 1 })
        n.mask = uid('k')
      }
      from.set(n.id, L.id)
      return n
    })
    this.setDoc((d) => addCopies(d, out, from))
    this.setSel(out.filter((n) => !isFront(n)).map((n) => n.id))
    // fra et annet prosjekt eller en annen side: bildene er ikke lastet her ennå
    void this.loadMedia({ ...doc, layers: out, back: null }, {}).then(() => this.alive && this.set({ hist: this.s.hist + 1 }))
  }

  dup(): void {
    const ids = this.selIds()
    if (!ids.length) return
    const gm: Record<string, string> = {}
    const from = new Map<string, string>()
    const out = (this.s.doc ? withFronts(this.s.doc, new Set(ids)) : []).map((L) => {
      const n = this.copyOf(L)
      from.set(n.id, L.id)
      if (L.grp && ids.length > 1) n.grp = gm[L.grp] ?? (gm[L.grp] = uid('g'))
      return n
    })
    if (!out.length) return
    this.setDoc((d) => addCopies(d, out, from))
    this.setSel(out.filter((n) => !isFront(n)).map((n) => n.id))
  }

  del(): void {
    // låste lag slettes ikke (lås dem opp først), som i Photoshop og Canva
    const all = this.selIds()
    const lockedN = all.filter((id) => this.s.doc?.layers.find((L) => L.id === id)?.locked).length
    const ids = new Set(all.filter((id) => !this.s.doc?.layers.find((L) => L.id === id)?.locked))
    if (lockedN) this.flash('Låste lag slettes ikke. Lås dem opp først.')
    if (!ids.size) return
    this.setDoc((d) => ({ ...d, layers: d.layers.filter((L) => !ids.has(L.id)) }))
    this.set({ sel: null, multi: [], tool: 'move' })
  }

  /** «Slett alle» (TB-7204A6): alle lag som ikke er låst, etter bekreftelse. Kan angres. */
  async delAll(): Promise<void> {
    const d = this.s.doc
    if (!d?.layers.length) return
    // motivet foran en tekst er låst, men følger bildet og teksten
    const free = d.layers.filter((L) => !L.locked)
    const mine = d.layers.filter((L) => !isHelper(L))
    if (!free.length) {
      this.flash('Låste lag slettes ikke. Lås dem opp først.')
      return
    }
    if (!await this.d.confirm('Slette alle {n} lag? Du kan angre med Ctrl+Z.', { n: free.length })) return
    this.setDoc((dd) => ({ ...dd, layers: dd.layers.filter((L) => L.locked) }))
    this.set({ sel: null, multi: [], tool: 'move' })
    if (free.length < mine.length) this.flash('Låste lag slettes ikke. Lås dem opp først.')
  }

  /** Velg alle lag (for f.eks. «Slett valgte» på mobil, der Shift-klikk ikke finnes). */
  selAll(): void {
    const d = this.s.doc
    if (d?.layers.length) this.setSel(d.layers.filter((L) => !isHelper(L)).map((L) => L.id))
  }

  delLayer(id: string): void {
    if (this.s.doc?.layers.find((x) => x.id === id)?.locked) {
      this.flash('Låste lag slettes ikke. Lås dem opp først.')
      return
    }
    this.setDoc((dd) => ({ ...dd, layers: dd.layers.filter((x) => x.id !== id) }))
    if (this.s.sel === id) this.set({ sel: null, multi: [], tool: 'move' })
  }

  /** Dra et lag i laglisten oppå et annet. */
  reorder(from: string, to: string): void {
    if (from === to) return
    this.setDoc((dd) => {
      const a = dd.layers.slice()
      const fi = a.findIndex((x) => x.id === from)
      if (fi < 0) return dd
      const [m] = a.splice(fi, 1)
      const ti = a.findIndex((x) => x.id === to)
      if (m) a.splice(ti + 1, 0, m)
      return { ...dd, layers: a }
    })
  }

  /** Til fremst (øverst) eller bakerst (nederst) i lagrekkefølgen (Photoshop / Figma). */
  moveToEnd(id: string, end: 'front' | 'back'): void {
    this.setDoc((d) => {
      const L = d.layers.find((q) => q.id === id)
      if (!L) return d
      const rest = d.layers.filter((q) => q.id !== id)
      return { ...d, layers: end === 'front' ? [...rest, L] : [L, ...rest] }
    })
  }

  move(id: string, dir: 1 | -1): void {
    this.setDoc((d) => {
      const a = d.layers.slice()
      const i = a.findIndex((L) => L.id === id)
      let j = i + dir
      while (a[j] && isHelper(a[j] as PdLayer)) j += dir
      if (i < 0 || j < 0 || j >= a.length) return d
      const t = a[i] as PdLayer
      a[i] = a[j] as PdLayer
      a[j] = t
      return { ...d, layers: a }
    })
  }

  // ---------- flervalg og grupper ----------

  selIds(): string[] {
    const S = this.s
    if (S.sel) return [S.sel]
    const d = S.doc
    if (!d || S.multi.length < 2) return []
    const has = new Set(d.layers.map((L) => L.id))
    const m = S.multi.filter((id) => has.has(id))
    return m.length > 1 ? m : []
  }

  setSel(ids: string[]): void {
    const u = [...new Set(ids)]
    this.set({ sel: u.length === 1 ? (u[0] ?? null) : null, multi: u.length > 1 ? u : [], tool: 'move' })
  }

  grpOf(L: PdLayer): string[] {
    return L.grp ? (this.s.doc?.layers ?? []).filter((q) => q.grp === L.grp && !q.locked && !q.hidden).map((q) => q.id) : [L.id]
  }

  group(): void {
    const ids = this.selIds()
    if (ids.length < 2) return
    const g = uid('g')
    const set = new Set(ids)
    this.setDoc((d) => ({ ...d, layers: d.layers.map((L) => (set.has(L.id) ? { ...L, grp: g } : L)) }))
    this.flash('Lagene er gruppert. De flyttes og skaleres nå sammen.')
  }

  ungroup(): void {
    const d = this.s.doc
    if (!d) return
    const sel = this.selIds()
    const gs = new Set(d.layers.filter((L) => sel.includes(L.id) && L.grp).map((L) => L.grp))
    if (!gs.size) return
    this.setDoc((q) => ({ ...q, layers: q.layers.map((L) => (gs.has(L.grp) ? { ...L, grp: null } : L)) }))
    this.flash('Gruppen er delt opp.')
  }

  centerSel(): void {
    const d = this.s.doc
    if (!d) return
    const set = new Set(this.selIds())
    const b = bounds(d.layers.filter((L) => set.has(L.id)))
    const dx = d.w / 2 - (b.x0 + b.x1) / 2
    const dy = d.h / 2 - (b.y0 + b.y1) / 2
    this.setDoc((q) => ({ ...q, layers: q.layers.map((L) => (set.has(L.id) && !L.locked ? { ...L, x: L.x + dx, y: L.y + dy } : L)) }))
  }

  nudge(dx: number, dy: number): void {
    const set = new Set(this.selIds())
    this.setDoc((d) => ({ ...d, layers: d.layers.map((q) => (set.has(q.id) && !q.locked ? { ...q, x: q.x + dx, y: q.y + dy } : q)) }), 'nudge')
  }

  selectAll(): void {
    this.setSel((this.s.doc?.layers ?? []).filter((q) => !q.locked && !q.hidden).map((q) => q.id))
  }

  /** Klikk i laglisten (Shift/Ctrl = legg til eller fjern). */
  clickLayer(id: string, add: boolean): void {
    if (add) {
      const cur = this.selIds()
      this.setSel(cur.includes(id) ? cur.filter((i) => i !== id) : [...cur, id])
    } else this.setSel([id])
  }

  // ---------- scene: dra, ramme, skaler ----------

  sc(): number {
    return this.s.fit * this.s.zoom
  }

  setFit(f: number): void {
    if (Math.abs(f - this.s.fit) > 1e-4) this.set({ fit: f })
  }

  private marquee(p0: Pt, base: string[], onClick?: () => void): Interaction {
    let moved = false
    return {
      move: (p) => {
        if (!moved && Math.hypot(p[0] - p0[0], p[1] - p0[1]) < 4 / this.sc()) return
        moved = true
        this.set({ marq: [p0[0], p0[1], p[0], p[1]] })
      },
      cancel: () => this.set({ marq: null }),
      up: () => {
        const m = this.s.marq
        this.set({ marq: null })
        if (!moved || !m) {
          if (onClick) onClick()
          else this.setSel(base)
          return
        }
        const x0 = Math.min(m[0], m[2])
        const x1 = Math.max(m[0], m[2])
        const y0 = Math.min(m[1], m[3])
        const y1 = Math.max(m[1], m[3])
        const ids = base.slice()
        for (const L of this.s.doc?.layers ?? []) {
          if (L.locked || L.hidden) continue
          const b = bounds([L])
          if (b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1) ids.push(...this.grpOf(L))
        }
        this.setSel(ids)
      },
    }
  }

  /** `copy` (Alt+dra): originalene blir liggende, og kopiene dras. Kopiene lages først når dragningen er i gang. */
  private dragMany(ids: string[], p0: Pt, copy = false): Interaction | null {
    const d = this.s.doc
    if (!d) return null
    const set = new Set(ids)
    let orig = new Map<string, Pt>()
    for (const L of d.layers) if (set.has(L.id) && !L.locked) orig.set(L.id, [L.x, L.y])
    if (!orig.size) return null
    const b0 = bounds(d.layers.filter((L) => orig.has(L.id)))
    const P = snapPrep(d, [...(copy ? [] : orig.keys()), ...d.layers.filter(isHelper).map((L) => L.id)])
    let moved = false
    let still = false
    return {
      move: (p, ev) => {
        let dx = p[0] - p0[0]
        let dy = p[1] - p0[1]
        if (!moved && Math.hypot(dx, dy) < 2 / this.sc()) return
        if (!moved) {
          moved = true
          this.push()
          if (copy) orig = this.cloneInPlace(new Set(orig.keys()))
        }
        const sn = snapAt(d, P, { x0: b0.x0 + dx, x1: b0.x1 + dx, y0: b0.y0 + dy, y1: b0.y1 + dy }, 7 / this.sc(), 2 / this.sc(), !snapActive(!copy && ev.altKey))
        dx += sn.dx
        dy += sn.dy
        still = Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05
        this.set((s) => (s.doc ? {
          doc: { ...s.doc, layers: s.doc.layers.map((q) => {
            const o = orig.get(q.id)
            return o ? { ...q, x: Math.round((o[0] + dx) * 10) / 10, y: Math.round((o[1] + dy) * 10) / 10 } : q
          }) },
          guides: sn,
          hist: s.hist + 1,
        } : null))
      },
      up: () => {
        this.set({ guides: null })
        // kopien havnet nøyaktig oppå originalen (skjelven Alt+klikk): ingen usynlig dobbel
        const back = copy && moved && still ? this.past.pop() : null
        if (back) {
          this.restore(back)
          this.hk = null
          this.setSel(ids)
        } else if (moved) this.queueSave()
      },
    }
  }

  /** Kopier av lagene på samme sted (Alt+dra), valgt og øverst. Gir plasseringen til kopiene. Angresteget er lagt av den som kaller. */
  private cloneInPlace(ids: ReadonlySet<string>): Map<string, Pt> {
    const gm: Record<string, string> = {}
    const from = new Map<string, string>()
    const all = (this.s.doc ? withFronts(this.s.doc, ids) : []).map((L) => {
      const n = { ...this.copyOf(L), x: L.x, y: L.y, grp: L.grp ? (gm[L.grp] ?? (gm[L.grp] = uid('g'))) : null } as PdLayer
      from.set(n.id, L.id)
      return n
    })
    const out = all.filter((L) => !isFront(L))
    this.set((s) => (s.doc ? { doc: addCopies(s.doc, all, from) } : null))
    this.setSel(out.map((L) => L.id))
    return new Map(out.map((L) => [L.id, [L.x, L.y] as Pt]))
  }

  /** Trykk utenfor dokumentet: ramme for å velge (eller fjern valget). */
  stageDown(p: Pt, add: boolean, touch: boolean): Interaction | null {
    if (!this.s.doc) return null
    this.set({ expOpen: false })
    if (touch) {
      // fjernes når fingeren slippes (et trykk), ikke ved nedtrykk – så et knip eller en rulling beholder valget
      return { move: () => undefined, up: () => this.setSel([]), cancel: () => undefined }
    }
    return this.marquee(p, add ? this.selIds() : [])
  }

  /** Trykk i dokumentet: pensel, utsnitt, velg/flytt eller ramme. */
  wrapDown(p: Pt, add: boolean, alt: boolean): Interaction | null {
    const S = this.s
    const d = S.doc
    if (!d) return null
    this.set({ expOpen: false })
    const sl = this.selL()
    if (S.tool === 'brush' && sl?.type === 'image' && sl.src) return this.brushStart(sl, p, alt)
    if (S.tool === 'crop' && sl?.type === 'image' && sl.src && !sl.locked) {
      const lp = toLocal(sl, p[0], p[1])
      if (Math.abs(lp[0]) <= sl.w / 2 && Math.abs(lp[1]) <= sl.h / 2) return this.cropDrag(sl, p)
    }
    let L = hit(d, p[0], p[1])
    if (L?.locked) L = null
    const cur = this.selIds()
    if (!L) return this.marquee(p, add ? cur : [])
    const g = this.grpOf(L)
    const inSel = g.every((id) => cur.includes(id))
    if (add) return this.marquee(p, cur, () => this.setSel(inSel ? cur.filter((id) => !g.includes(id)) : [...cur, ...g]))
    const ids = inSel && cur.length > 1 ? cur : g
    const copy = alt && !d.batch
    if (ids.length === 1) {
      if (L.id !== S.sel) this.setSel([L.id])
      return this.dragMany([L.id], p, copy)
    }
    this.setSel(ids)
    return this.dragMany(ids, p, copy)
  }

  /** Effektlaget dras i markøren sin. */
  fxPinDown(id: string, p: Pt): Interaction | null {
    if (id !== this.s.sel) this.set({ sel: id, multi: [], tool: 'move', tab: 'layer' })
    return this.dragMany([id], p)
  }

  /** Håndtak: hjørne (skaler), side (bredde/høyde) eller rotasjon. */
  /**
   * Beskjæringshåndtak (verktøyet «Beskjær» på et bildelag): bildet står stille på lerretet (samme skala og plassering),
   * og bare kanten eller hjørnet som dras flytter seg – som i Photoshop og Canva. Rammen kan ikke dras forbi bildets
   * kanter. Fungerer for roterte og speilede bilder (regnes i lagets egne akser).
   */
  /**
   * Beskjæringsform for et bildelag (CROP_SHAPES). «Sirkel» gjør også rammen kvadratisk rundt samme midte, med bildet
   * stående stille (samme skala), så resultatet blir en ekte sirkel.
   */
  setCropShape(id: string, kind: string): void {
    const L = this.s.doc?.layers.find((q) => q.id === id)
    if (!L || L.type !== 'image' || L.locked) return
    const E = L.src ? this.M.media.get(L.src) : undefined
    // valgt form vinner over malens egne hjørner
    let o: Partial<ImageLayer> = { cshape: kind, ...(L.radii?.length ? { radii: null } : {}) }
    if (kind === 'ellipse' && E && Math.abs(L.w - L.h) > 0.5) {
      const r0 = cover(E.w, E.h, L.w, L.h, L.cz, L.cx, L.cy)
      const s = r0.s
      const side = Math.min(L.w, L.h)
      const v = side / s
      const x0 = clamp(r0.sx + r0.sw / 2 - v / 2, 0, E.w - v)
      const y0 = clamp(r0.sy + r0.sh / 2 - v / 2, 0, E.h - v)
      const mxs = (E.w - v) / 2
      const mys = (E.h - v) / 2
      o = { ...o, w: side, h: side, cz: Math.max(1, s / Math.max(side / E.w, side / E.h)), cx: mxs > 0.01 ? clamp((x0 - mxs) / mxs, -1, 1) : 0, cy: mys > 0.01 ? clamp((y0 - mys) / mys, -1, 1) : 0 }
    }
    this.patchL(id, o as Partial<PdLayer>, 'cshape')
  }

  private cropHandle(L: ImageLayer, kind: 'corner' | 'edgeX' | 'edgeY', hx: number, hy: number): Interaction | null {
    const E = L.src ? this.M.media.get(L.src) : undefined
    if (!E) return null
    this.push()
    const r0 = cover(E.w, E.h, L.w, L.h, L.cz, L.cx, L.cy)
    const s = r0.s
    const a = ((L.rot || 0) * Math.PI) / 180
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const fx = L.flipX ? -1 : 1
    const fy = L.flipY ? -1 : 1
    // rammen i lagets akser (bildets egne akser når laget er speilet), og kildepunktet for hver kant
    const toSrcX = (lx: number) => r0.sx + (lx * fx + L.w / 2) / s
    const toSrcY = (ly: number) => r0.sy + (ly * fy + L.h / 2) / s
    const min = 8 / s
    const keep = !!L.cshape && L.cshape !== 'rect' && L.cshape !== 'rounded'
    const ar = L.w / Math.max(1, L.h)
    // kildepunktene for de faste kantene (motsatt side av håndtaket)
    const fixX = toSrcX(hx > 0 ? -L.w / 2 : L.w / 2)
    const fixY = toSrcY(hy > 0 ? -L.h / 2 : L.h / 2)
    return {
      move: (p) => {
        const dx = p[0] - L.x
        const dy = p[1] - L.y
        const lx = dx * ca + dy * sa
        const ly = -dx * sa + dy * ca
        // kantene i lagets akser: den som dras følger pekeren, den motsatte står fast
        let left = -L.w / 2
        let right = L.w / 2
        let top = -L.h / 2
        let bottom = L.h / 2
        if (kind !== 'edgeY') {
          if (hx > 0) right = lx
          else left = lx
        }
        if (kind !== 'edgeX') {
          if (hy > 0) bottom = ly
          else top = ly
        }
        // form (snakkeboble, sirkel, stjerne …): rammen beholder sideforholdet, så formen ikke strekkes (som Canvas rammer)
        if (keep) {
          if (kind === 'edgeX') {
            const h = (right - left) / ar
            top = -h / 2
            bottom = h / 2
          } else if (kind === 'edgeY') {
            const w = (bottom - top) * ar
            left = -w / 2
            right = w / 2
          } else {
            const f = Math.max((right - left) / L.w, (bottom - top) / L.h)
            if (hx > 0) right = left + L.w * f
            else left = right - L.w * f
            if (hy > 0) bottom = top + L.h * f
            else top = bottom - L.h * f
          }
        }
        // til bildets kildepiksler, innenfor bildet og med minste størrelse
        let x0 = Math.min(toSrcX(left), toSrcX(right))
        let x1 = Math.max(toSrcX(left), toSrcX(right))
        let y0 = Math.min(toSrcY(top), toSrcY(bottom))
        let y1 = Math.max(toSrcY(top), toSrcY(bottom))
        x0 = Math.max(0, x0)
        x1 = Math.min(E.w, Math.max(x1, x0 + min))
        y0 = Math.max(0, y0)
        y1 = Math.min(E.h, Math.max(y1, y0 + min))
        if (keep) {
          // bildekanten stoppet én side: krymp den andre tilsvarende, mot den faste kanten (eller midten)
          const cw = x1 - x0
          const chh = y1 - y0
          if (cw / chh > ar) {
            const nw = chh * ar
            if (kind === 'edgeY') { const m = (x0 + x1) / 2; x0 = m - nw / 2; x1 = m + nw / 2 } else if (Math.abs(x0 - fixX) < Math.abs(x1 - fixX)) x1 = x0 + nw
            else x0 = x1 - nw
          } else if (cw / chh < ar) {
            const nh = cw / ar
            if (kind === 'edgeX') { const m = (y0 + y1) / 2; y0 = m - nh / 2; y1 = m + nh / 2 } else if (Math.abs(y0 - fixY) < Math.abs(y1 - fixY)) y1 = y0 + nh
            else y0 = y1 - nh
          }
        }
        const w = (x1 - x0) * s
        const h = (y1 - y0) * s
        // ny midte i lagets akser, så tilbake til lerretet
        const mx = (((x0 + x1) / 2 - r0.sx) * s - L.w / 2) * fx
        const my = (((y0 + y1) / 2 - r0.sy) * s - L.h / 2) * fy
        const cz = s / Math.max(w / E.w, h / E.h)
        const vw = w / s
        const vh = h / s
        const mxs = (E.w - vw) / 2
        const mys = (E.h - vh) / 2
        const o = {
          w, h,
          x: L.x + mx * ca - my * sa,
          y: L.y + mx * sa + my * ca,
          cz: Math.max(1, cz),
          cx: mxs > 0.01 ? clamp((x0 - mxs) / mxs, -1, 1) : 0,
          cy: mys > 0.01 ? clamp((y0 - mys) / mys, -1, 1) : 0,
        }
        this.set((st) => (st.doc ? { doc: { ...st.doc, layers: st.doc.layers.map((q) => (q.id === L.id ? ({ ...q, ...o } as PdLayer) : q)) }, hist: st.hist + 1 } : null))
      },
      up: () => this.queueSave(),
    }
  }

  handleDown(kind: 'corner' | 'edgeX' | 'edgeY' | 'rot', sx: number, sy: number): Interaction | null {
    const L = this.selL()
    if (!L) return null
    // beskjæring: rammen kuttes, bildet står stille (ikke skalering)
    if (kind !== 'rot' && this.s.tool === 'crop' && L.type === 'image' && L.src && !L.locked) return this.cropHandle(L, kind, sx, sy)
    this.push()
    const dm = dims(L)
    const w0 = dm.w
    const h0 = dm.h
    const a = ((L.rot || 0) * Math.PI) / 180
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const rot = (x: number, y: number): Pt => [x * ca - y * sa, x * sa + y * ca]
    const fixW = rot((-sx * w0) / 2, (-sy * h0) / 2)
    const O: Pt = [L.x + fixW[0], L.y + fixW[1]]
    const size0 = L.type === 'text' ? L.size : 0
    return {
      move: (p, ev) => {
        let o: Partial<PdLayer> & Record<string, unknown>
        if (kind === 'rot') {
          let ang = (Math.atan2(p[1] - L.y, p[0] - L.x) * 180) / Math.PI + 90
          ang = (((ang % 360) + 540) % 360) - 180
          const sn = Math.round(ang / 15) * 15
          if (ev.shiftKey || Math.abs(ang - sn) < 3) ang = sn
          o = { rot: Math.round(ang * 10) / 10 }
        } else {
          const lx = (p[0] - O[0]) * ca + (p[1] - O[1]) * sa
          const ly = -(p[0] - O[0]) * sa + (p[1] - O[1]) * ca
          let nw = kind === 'edgeY' ? w0 : Math.max(8, lx * sx)
          let nh = kind === 'edgeX' ? h0 : Math.max(8, ly * sy)
          if (kind === 'corner' && (L.type === 'text' || (L.type === 'image' ? !ev.shiftKey : ev.shiftKey))) {
            const f = Math.max(nw / w0, nh / h0)
            nw = w0 * f
            nh = h0 * f
          }
          const c2 = rot(kind === 'edgeY' ? 0 : (sx * nw) / 2, kind === 'edgeX' ? 0 : (sy * nh) / 2)
          const C: Pt = [O[0] + c2[0], O[1] + c2[1]]
          const st = (v: number) => Math.max(0.05, Math.min(20, v))
          if (L.type !== 'text') o = { w: nw, h: nh, x: C[0], y: C[1], ...(L.type === 'shape' ? resizedPaint(L, nw, nh) : {}) }
          else if (kind === 'edgeX' && fixedW(L)) {
            // fast tekstbredde: siden flytter kanten og teksten brytes på nytt; toppen av boksen står stille
            const bw = Math.max(L.size, Math.round(nw / (L.tsx || 1)))
            const h1 = textBox({ ...L, bw }).h
            const m = rot((sx * bw * (L.tsx || 1)) / 2, (h1 - h0) / 2)
            o = { bw, x: O[0] + m[0], y: O[1] + m[1] }
          } else if (kind === 'edgeX') o = { tsx: st(((L.tsx || 1) * nw) / w0), x: C[0], y: C[1] }
          else if (kind === 'edgeY') o = { tsy: st(((L.tsy || 1) * nh) / h0), x: C[0], y: C[1] }
          else {
            const size = Math.max(6, Math.round(((size0 * nw) / w0) * 10) / 10)
            const k = size / size0
            o = { size, x: C[0], y: C[1], ...(L.bw ? { bw: L.bw * k } : {}), ...(L.jw ? { jw: L.jw * k } : {}), ...(L.paint?.length ? { paint: scalePaintsXY(L.paint, k, k, k) } : {}) }
          }
        }
        this.set((s) => (s.doc ? { doc: { ...s.doc, layers: s.doc.layers.map((q) => (q.id === L.id ? ({ ...q, ...o } as PdLayer) : q)) }, hist: s.hist + 1 } : null))
      },
      up: () => this.queueSave(),
    }
  }

  /** Skalerer alle valgte lag likt ut fra motsatt hjørne (hjørne) eller strekker dem (side). */
  groupScaleDown(sx: number, sy: number): Interaction | null {
    const d = this.s.doc
    if (!d) return null
    const set = new Set(this.selIds())
    const Ls = d.layers.filter((L) => set.has(L.id) && !L.locked)
    if (!Ls.length) return null
    this.push()
    const b = bounds(Ls)
    const O: Pt = [sx < 0 ? b.x1 : sx > 0 ? b.x0 : (b.x0 + b.x1) / 2, sy < 0 ? b.y1 : sy > 0 ? b.y0 : (b.y0 + b.y1) / 2]
    const bw = Math.max(1, b.x1 - b.x0)
    const bh = Math.max(1, b.y1 - b.y0)
    const orig = new Map(Ls.map((L) => [L.id, L]))
    const K = ['size', 'w', 'h', 'strokeW', 'radius', 'ls', 'barH', 'bw', 'jw']
    const uni = !!(sx && sy)
    return {
      move: (p) => {
        const rx = Math.max(0.02, ((p[0] - O[0]) * sx) / bw)
        const ry = Math.max(0.02, ((p[1] - O[1]) * sy) / bh)
        const fx = uni ? Math.max(rx, ry) : sx ? rx : 1
        const fy = uni ? fx : sy ? ry : 1
        this.set((s) => (s.doc ? {
          doc: { ...s.doc, layers: s.doc.layers.map((q) => {
            const L = orig.get(q.id)
            if (!L) return q
            const src = L as unknown as Record<string, unknown>
            const o: Record<string, unknown> = { x: O[0] + (L.x - O[0]) * fx, y: O[1] + (L.y - O[1]) * fy }
            if (uni) {
              for (const k of K) if (typeof src[k] === 'number') o[k] = (src[k] as number) * fx
              // lik skalering: hele designet følger med (også mønstre og egne hjørner)
              if ((L.type === 'shape' || L.type === 'text') && L.paint?.length) o.paint = scalePaintsXY(L.paint, fx, fx, fx)
              if ((L.type === 'shape' || L.type === 'image') && L.radii?.length) o.radii = L.radii.map((r) => r * fx)
            } else {
              const a = ((L.rot || 0) * Math.PI) / 180
              const c = Math.cos(a)
              const n = Math.sin(a)
              const ku = Math.hypot(fx * c, fy * n)
              const kv = Math.hypot(fx * n, fy * c)
              if (L.type === 'text') {
                o.tsx = Math.min(20, (L.tsx || 1) * ku)
                o.tsy = Math.min(20, (L.tsy || 1) * kv)
              } else {
                o.w = L.w * ku
                o.h = L.h * kv
                if (L.type === 'shape') Object.assign(o, resizedPaint(L, L.w * ku, L.h * kv))
              }
            }
            return { ...q, ...o } as PdLayer
          }) },
          hist: s.hist + 1,
        } : null))
      },
      up: () => this.queueSave(),
    }
  }

  private cropDrag(L: ImageLayer, p0: Pt): Interaction | null {
    const E = L.src ? this.M.media.get(L.src) : undefined
    if (!E) return null
    const r = cover(E.w, E.h, L.w, L.h, L.cz, 0, 0)
    const mx = ((E.w - r.sw) / 2) * r.s
    const my = ((E.h - r.sh) / 2) * r.s
    const cx0 = L.cx || 0
    const cy0 = L.cy || 0
    const a = (-(L.rot || 0) * Math.PI) / 180
    this.push()
    return {
      move: (p) => {
        const dx = p[0] - p0[0]
        const dy = p[1] - p0[1]
        const lx = (dx * Math.cos(a) - dy * Math.sin(a)) * (L.flipX ? -1 : 1)
        const ly = (dx * Math.sin(a) + dy * Math.cos(a)) * (L.flipY ? -1 : 1)
        // også når bildet er zoomet ut (mindre enn rammen, negativ margin): flytt det innenfor rammen
        const o = { cx: Math.abs(mx) > 0.5 ? clamp(cx0 - lx / mx, -1, 1) : 0, cy: Math.abs(my) > 0.5 ? clamp(cy0 - ly / my, -1, 1) : 0 }
        this.set((s) => (s.doc ? { doc: { ...s.doc, layers: s.doc.layers.map((q) => (q.id === L.id ? { ...q, ...o } : q)) }, hist: s.hist + 1 } : null))
      },
      up: () => this.queueSave(),
    }
  }

  // ---------- maske og pensel ----------

  private maskFor(L: ImageLayer, fresh: boolean): MaskCanvas | null {
    const E = L.src ? this.M.media.get(L.src) : undefined
    if (!E) return null
    const b = baseOf(E, 2048)
    const old = this.M.masks.get(L.id)
    const c = mk(b.width, b.height)
    const g = c.getContext('2d')
    if (g && old && !fresh) g.drawImage(old.c, 0, 0, c.width, c.height)
    else if (g && !fresh) {
      g.fillStyle = '#fff'
      g.fillRect(0, 0, c.width, c.height)
    }
    return { c, v: (old?.v ?? 0) + 1 }
  }

  private commitMask(L: ImageLayer, m: MaskCanvas | null): void {
    this.push()
    if (m) this.M.masks.set(L.id, m)
    else this.M.masks.delete(L.id)
    this.setDoc((d) => ({ ...d, layers: d.layers.map((q) => (q.id === L.id ? { ...q, mask: m ? uid('k') : null } : q)) }), false)
  }

  private brushStart(L: ImageLayer, p0: Pt, alt: boolean): Interaction | null {
    const E = L.src ? this.M.media.get(L.src) : undefined
    const S = this.s
    if (!E) return null
    this.push()
    const m = this.maskFor(L, false)
    if (!m) return null
    this.M.masks.set(L.id, m)
    const g = m.c.getContext('2d')
    if (!g) return null
    const k = m.c.width / E.w
    const r = cover(E.w, E.h, L.w, L.h, L.cz, L.cx, L.cy)
    const rad = Math.max(1, (S.brush.size / 2 / r.s) * k)
    const hard = S.brush.hard
    const toM = (p: Pt): Pt => {
      const lp = toLocal(L, p[0], p[1])
      let u = lp[0] / L.w + 0.5
      let v = lp[1] / L.h + 0.5
      if (L.flipX) u = 1 - u
      if (L.flipY) v = 1 - v
      return [(r.sx + u * r.sw) * k, (r.sy + v * r.sh) * k]
    }
    const dab = (x: number, y: number, erase: boolean) => {
      const gr = g.createRadialGradient(x, y, rad * hard * 0.98, x, y, rad)
      const col = erase ? '0,0,0' : '255,255,255'
      gr.addColorStop(0, `rgba(${col},1)`)
      gr.addColorStop(1, `rgba(${col},0)`)
      g.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
      g.fillStyle = gr
      g.beginPath()
      g.arc(x, y, rad, 0, Math.PI * 2)
      g.fill()
    }
    let last = toM(p0)
    const er0 = S.brush.mode === 'erase'
    dab(last[0], last[1], er0 !== alt)
    m.v++
    this.set((s) => ({ hist: s.hist + 1 }))
    return {
      move: (p, ev) => {
        const mm = toM(p)
        const dist = Math.hypot(mm[0] - last[0], mm[1] - last[1])
        const st = Math.max(1, rad / 4)
        const n = Math.ceil(dist / st)
        const er = er0 !== ev.altKey
        for (let i = 1; i <= n; i++) dab(last[0] + ((mm[0] - last[0]) * i) / n, last[1] + ((mm[1] - last[1]) * i) / n, er)
        last = mm
        m.v++
        this.set((s) => ({ brushXY: p, hist: s.hist + 1 }))
      },
      up: () => {
        g.globalCompositeOperation = 'source-over'
        this.setDoc((d) => ({ ...d, layers: d.layers.map((q) => (q.id === L.id ? { ...q, mask: uid('k') } : q)) }), false)
      },
    }
  }

  /**
   * «Finjuster masken» (felles maskeredigering, samme som Isolate Subject): bildet i maskens oppløsning og masken som
   * alfa (uten maske: alt synlig). «Bruk» skriver masken tilbake til laget med angre, som penselen.
   */
  openMaskEdit(): void {
    const L = this.selL()
    if (!L || L.type !== 'image' || !L.src || this.s.maskEdit) return
    const E = this.M.media.get(L.src)
    if (!E) {
      this.flash('Legg inn et bilde først.')
      return
    }
    const image = baseOf(E, 2048)
    const W = image.width
    const H = image.height
    const mask = new Uint8ClampedArray(W * H).fill(255)
    const old = this.M.masks.get(L.id)
    if (old) {
      const t = mk(W, H)
      const g = t.getContext('2d', { willReadFrequently: true })
      if (g) {
        g.drawImage(old.c, 0, 0, W, H)
        const d = g.getImageData(0, 0, W, H).data
        for (let i = 0; i < W * H; i++) mask[i] = d[i * 4 + 3] ?? 0
      }
    }
    this.set({ maskEdit: { id: L.id, image, mask, purpose: 'cut' } })
  }

  applyMaskEdit(): void {
    const e = this.s.maskEdit
    const L = e && this.s.doc?.layers.find((q) => q.id === e.id)
    if (!e || !L || L.type !== 'image') return
    if (e.purpose === 'remove') return void this.runRemove('ai')
    if (e.purpose === 'local') return this.applyLocMask()
    if (e.purpose === 'behind') return void this.applyBehind()
    const m = this.maskFor(L, true)
    const g = m?.c.getContext('2d')
    if (m && g) {
      const W = m.c.width
      const H = m.c.height
      // masken er laget i samme oppløsning (baseOf 2048); ellers skaleres den
      const src = mk(e.image.width, e.image.height)
      const sg = src.getContext('2d')
      if (sg) {
        const id = sg.createImageData(src.width, src.height)
        for (let i = 0; i < e.mask.length; i++) {
          id.data[i * 4] = 255
          id.data[i * 4 + 1] = 255
          id.data[i * 4 + 2] = 255
          id.data[i * 4 + 3] = e.mask[i] ?? 0
        }
        sg.putImageData(id, 0, 0)
        g.clearRect(0, 0, W, H)
        g.drawImage(src, 0, 0, W, H)
      }
      this.commitMask(L, m)
    }
    this.set({ maskEdit: null })
  }

  /** Øker ved avbrudd: et resultat som blir ferdig etterpå, brukes ikke. */
  private aiGen = 0

  /** «Avbryt» mens AI-en jobber. */
  cancelAi(): void {
    this.aiGen++
    this.d.cancelAi?.()
  }

  closeMaskEdit(): void {
    if (this.s.fillBusy) {
      this.cancelAi()
      return
    }
    this.set({ maskEdit: null })
  }

  /** «Fjern objekt …»: merk objektet (rødt) med pensel, former eller «Velg objekt»; så fylles det med AI eller gjøres uskarpt. */
  openRemove(): void {
    const L = this.selL()
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!L || L.type !== 'image' || !E || this.s.maskEdit) {
      if (!E) this.flash('Legg inn et bilde først.')
      return
    }
    const image = baseOf(E, 2048)
    this.set({ maskEdit: { id: L.id, image, mask: new Uint8ClampedArray(image.width * image.height).fill(255), purpose: 'remove' } })
  }

  /**
   * Fjerner det merkede området i bildet: `ai` = fyll med AI (LaMa rekonstruerer bakgrunnen; uten AI-støtte brukes
   * innholdsbevisst utfylling, og det sies fra), `blur` = gjør bare området uskarpt (eget, valgfritt verktøy).
   * Bildet behandles i full oppløsning og blir et nytt bilde i laget (Angre henter originalen tilbake).
   */
  async runRemove(mode: 'ai' | 'blur'): Promise<void> {
    const e = this.s.maskEdit
    const L = e && this.s.doc?.layers.find((q) => q.id === e.id)
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!e || !L || L.type !== 'image' || !E || this.s.fillBusy) return
    // full oppløsning (begrenset bare av hva nettleseren klarer å tegne)
    const full = baseOf(E, Math.max(E.w, E.h))
    const W = full.width
    const H = full.height
    const g = full.getContext('2d', { willReadFrequently: true })
    if (!g) return
    // det merkede (rødt = maske 0 i redigeringen) skalert opp til bildet
    const sm = mk(e.image.width, e.image.height)
    const sg = sm.getContext('2d')
    if (!sg) return
    const id = sg.createImageData(sm.width, sm.height)
    let any = 0
    for (let i = 0; i < e.mask.length; i++) {
      const v = 255 - (e.mask[i] ?? 255)
      id.data[i * 4 + 3] = v
      if (v > 127) any++
    }
    if (!any) {
      this.flash('Merk det som skal fjernes først (mal med «Fjern», eller bruk «Velg objekt»).')
      return
    }
    sg.putImageData(id, 0, 0)
    const big = mk(W, H)
    const bg = big.getContext('2d', { willReadFrequently: true })
    if (!bg) return
    bg.drawImage(sm, 0, 0, W, H)
    const md = bg.getImageData(0, 0, W, H).data
    const remove = new Uint8ClampedArray(W * H)
    for (let i = 0; i < remove.length; i++) remove[i] = (md[i * 4 + 3] ?? 0) > 127 ? 255 : 0
    const rgba = g.getImageData(0, 0, W, H).data
    const gen = this.aiGen
    this.set({ fillBusy: { phase: 'run', pct: 0 } })
    try {
      let out: Uint8ClampedArray = rgba
      let note: Phrase | null = null
      if (mode === 'blur') blurArea(out, W, H, remove, 60, defaultGrow(W, H))
      else {
        if (!this.d.aiFill) throw new Error('fill')
        const r = await this.d.aiFill(rgba, W, H, remove, { grow: defaultGrow(W, H), seed: 7, ai: true }, (phase, pct) => this.set({ fillBusy: { phase, pct } }))
        out = r.rgba
        if (r.method !== 'ai') note = r.why === 'device' ? 'AI-fylling støttes ikke på denne enheten – området er fylt med omgivelsene (innholdsbevisst).' : 'AI-modellen kunne ikke lastes – området er fylt med omgivelsene (innholdsbevisst).'
      }
      const c = mk(W, H)
      c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(out), W, H), 0, 0)
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, W * H > 12e6 ? 'image/jpeg' : 'image/png', 0.95))
      if (!blob) throw new Error('blob')
      const src = await this.d.putImage(blob, `${L.name || 'bilde'}-fjernet.${blob.type === 'image/png' ? 'png' : 'jpg'}`)
      this.M.media.set(src, await loadImg(blob))
      if (gen !== this.aiGen) return
      const gone = mode === 'ai' && this.coversCut(L.id, remove, W, H)
      this.setDoc((d) => { const n = { ...d, layers: d.layers.map((q) => (q.id === L.id ? { ...q, src } as PdLayer : q)) }; return gone ? n : keepCuts(n, L.id, src) })
      this.set({ maskEdit: null })
      this.flash(note ?? (mode === 'blur' ? 'Området er gjort uskarpt. Angre henter originalen tilbake.' : 'Objektet er fjernet og bakgrunnen fylt inn med AI. Angre henter originalen tilbake.'))
    } catch (e) {
      if (!(e instanceof CancelledError)) this.flash('Kunne ikke fjerne objektet. Prøv et mindre område.')
    } finally {
      this.set({ fillBusy: null })
    }
  }

  /** «Klonepensel …»: kopier fra ett sted i bildet til et annet, i bildets egen oppløsning. */
  openClone(): void {
    const L = this.selL()
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!L || L.type !== 'image' || !E) {
      this.flash('Legg inn et bilde først.')
      return
    }
    if (L.locked || this.s.clone || this.s.maskEdit) return
    this.set({ clone: { id: L.id, image: baseOf(E, Math.max(E.w, E.h)) } })
  }

  closeClone(): void {
    if (this.s.busy !== 'share') this.set({ clone: null })
  }

  /** Resultatet blir et nytt bilde i laget (utsnitt, justeringer og maske beholdes; Angre henter det forrige). */
  async applyClone(out: HTMLCanvasElement): Promise<void> {
    const e = this.s.clone
    const L = e && this.s.doc?.layers.find((q) => q.id === e.id)
    if (!e || !L || L.type !== 'image' || this.s.busy) return
    const before = L.src
    this.set({ busy: 'share' })
    try {
      const png = out.width * out.height <= 12e6 || hasAlpha(out)
      const blob = await new Promise<Blob | null>((res) => out.toBlob(res, png ? 'image/png' : 'image/jpeg', 0.95))
      if (!blob) throw new Error('blob')
      const E = await loadImg(blob)
      const src = await this.d.putImage(blob, `${L.name || 'bilde'}-retusjert.${png ? 'png' : 'jpg'}`)
      this.M.media.set(src, E)
      // er laget byttet eller slettet imens, røres det ikke
      const now = this.s.doc?.layers.find((q) => q.id === e.id)
      if (now?.type === 'image' && now.src === before) this.setDoc((d) => keepCuts({ ...d, layers: d.layers.map((q) => (q.id === e.id ? { ...q, src } as PdLayer : q)) }, e.id, src))
      this.set({ clone: null })
    } catch {
      this.flash('Kunne ikke lagre bildet. Nettleseren kan være full.')
    } finally {
      this.set({ busy: '' })
    }
  }

  /** Pikselmaske for en lokal justering: mal (eller «Velg objekt») området som skal justeres. `i` = endre en eksisterende. */
  openLocMask(i: number | null = null): void {
    const L = this.selL()
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!L || L.type !== 'image' || !E || this.s.maskEdit) {
      if (!E) this.flash('Legg inn et bilde først.')
      return
    }
    const image = baseOf(E, 2048)
    const W = image.width
    const H = image.height
    const mask = new Uint8ClampedArray(W * H).fill(255)
    const pm = i !== null ? L.dev?.loc?.[i]?.pm : undefined
    const M = pm ? decodeMask(pm) : null
    if (M) {
      for (let y = 0; y < H; y++) {
        const my = Math.min(M.h - 1, Math.floor((y * M.h) / H)) * M.w
        for (let x = 0; x < W; x++) mask[y * W + x] = 255 - (M.a[my + Math.min(M.w - 1, Math.floor((x * M.w) / W))] ?? 0)
      }
    }
    this.set({ maskEdit: { id: L.id, image, mask, purpose: 'local', ...(i !== null ? { loc: i } : {}) } })
  }

  private applyLocMask(): void {
    const e = this.s.maskEdit
    if (!e) return
    const a = new Uint8ClampedArray(e.mask.length)
    let any = false
    for (let i = 0; i < a.length; i++) {
      a[i] = 255 - (e.mask[i] ?? 255)
      if ((a[i] ?? 0) > 8) any = true
    }
    if (!any) {
      this.flash('Mal over området justeringen skal gjelde (rødt), eller bruk «Velg objekt».')
      return
    }
    const pm = encodeMask(a, e.image.width, e.image.height)
    if (e.loc !== undefined) this.setLoc(e.id, e.loc, { pm })
    else this.addPxLoc(e.id, pm)
    this.set({ maskEdit: null })
  }

  private addPxLoc(id: string, pm: string): void {
    this.patchL(id, (q) => (q.type === 'image' ? { dev: cleanDev({ ...DEV, ...q.dev, loc: [...(q.dev?.loc ?? []), { k: 'px' as const, ...LOC, pm, exp: 30 }] }) } : {}))
  }

  /** AI-maske: motivet (objektmodellen) blir en pikselmaske for en lokal justering (Snu = alt unntatt motivet). */
  async addLocSubject(id: string): Promise<void> {
    const L = this.s.doc?.layers.find((q) => q.id === id)
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!L || L.type !== 'image' || !E || this.s.busy) return
    const src = baseOf(E, 1024)
    const gen = this.aiGen
    this.set({ busy: 'model' })
    try {
      const m = await this.d.cutout(src, 'object', (phase, pct) => this.set({ busy: phase, pct }))
      if (gen !== this.aiGen || !this.s.doc?.layers.some((q) => q.id === id && q.type === 'image' && q.src === L.src)) return
      const g = m?.getContext('2d', { willReadFrequently: true })
      if (!m || !g) {
        this.flash('Fant ikke noe tydelig motiv i bildet.')
        return
      }
      const d = g.getImageData(0, 0, m.width, m.height).data
      const a = new Uint8ClampedArray(m.width * m.height)
      for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] ?? 0
      this.addPxLoc(id, encodeMask(a, m.width, m.height))
      this.flash('Motivet er valgt med AI. Juster eksponering, kontrast, metning eller temperatur – «Snu» justerer alt unntatt motivet.')
    } catch (e) {
      if (!(e instanceof CancelledError)) this.flash('AI-modellen kunne ikke lastes. Prøv igjen, eller mal masken selv.')
    } finally {
      this.set({ busy: '', pct: 0 })
    }
  }

  selectInMask(x: number, y: number): Promise<Uint8ClampedArray | null> {
    const e = this.s.maskEdit
    return e && this.d.selectObject ? this.d.selectObject(e.image, x, y) : Promise.resolve(null)
  }

  invertMask(): void {
    const L = this.selL()
    if (!L || L.type !== 'image' || !L.src) return
    const c0 = this.M.masks.get(L.id)
    const m = this.maskFor(L, true)
    const g = m?.c.getContext('2d')
    if (!m || !g) return
    g.fillStyle = '#fff'
    g.fillRect(0, 0, m.c.width, m.c.height)
    if (c0) {
      g.globalCompositeOperation = 'destination-out'
      g.drawImage(c0.c, 0, 0, m.c.width, m.c.height)
    } else g.clearRect(0, 0, m.c.width, m.c.height)
    this.commitMask(L, m)
  }

  clearMask(): void {
    const L = this.selL()
    if (!L || L.type !== 'image' || !this.M.masks.has(L.id)) return
    this.commitMask(L, null)
  }

  async cut(kind: 'person' | 'object'): Promise<void> {
    const L = this.selL()
    if (!L || L.type !== 'image' || !L.src || this.s.busy) return
    const E = this.M.media.get(L.src)
    if (!E) return
    const gen = this.aiGen
    this.set({ busy: 'model', pct: 0 })
    try {
      const b = baseOf(E, 2048)
      const m = await this.d.cutout(b, kind, (phase, pct) => this.alive && this.set({ busy: phase, pct }))
      if (gen !== this.aiGen) return
      if (!m) {
        this.flash('Fant ikke noe tydelig motiv. Prøv den andre modellen eller bruk penselen.')
        return
      }
      // laget kan være slettet, ha fått et annet bilde, eller et annet prosjekt åpnet mens AI-en jobbet
      if (!this.s.doc?.layers.some((q) => q.id === L.id && q.type === 'image' && q.src === L.src)) return
      this.commitMask(L, { c: m, v: (this.M.masks.get(L.id)?.v ?? 0) + 1 })
      this.flash('Motivet er klippet ut. Bruk penselen for å rette opp.')
    } catch (e) {
      if (e instanceof CancelledError) return
      this.flash(e instanceof Error && e.name === 'StallError' ? 'AI-en stoppet opp. Prøv igjen.' : typeof navigator !== 'undefined' && navigator.onLine === false ? 'Du er frakoblet. Første gang må AI-modellen lastes ned.' : 'Klarte ikke å klippe ut motivet i denne nettleseren.')
    } finally {
      if (this.alive) this.set({ busy: '', pct: 0 })
    }
  }

  // ---------- kurve ----------

  setCurve(id: string, pts: [number, number][] | null, key?: string, ch: CurveKey = 'curve'): void {
    this.patchL(id, (q) => (q.type === 'image' ? { adj: { ...q.adj, [ch]: pts } } : {}), key)
  }

  /** Avansert framkalling (engine/develop.ts, bare i Avansert modus). Nøytral verdi fjerner feltet helt. */
  setDev(id: string, k: DevKey, v: number, key?: string): void {
    this.patchL(id, (q) => (q.type === 'image' ? { dev: cleanDev({ ...DEV, ...q.dev, [k]: v }) } : {}), key)
  }

  resetDev(id: string): void {
    this.patchL(id, { dev: null })
  }

  /**
   * Objektivkorreksjon «Auto»: kromatisk aberrasjon og vignettering anslås fra originalbildet (engine/lens.ts). Fortegning
   * krever objektivprofiler og settes for hånd. Retur: om noe ble funnet.
   */
  autoLens(id: string): boolean {
    const L = this.s.doc?.layers.find((q) => q.id === id)
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!L || L.type !== 'image' || !E) return false
    const c = baseOf(E, 1600)
    const g = c.getContext('2d', { willReadFrequently: true })
    if (!g) return false
    const a = autoLens(g.getImageData(0, 0, c.width, c.height))
    this.patchL(id, (q) => (q.type === 'image' ? { dev: cleanDev({ ...DEV, ...q.dev, lcar: a.car, lcab: a.cab, lvig: a.vig, lvigm: a.vigm }) } : {}))
    this.flash(a.car || a.cab || a.vig ? 'Objektivkorreksjonen er anslått fra bildet. Juster gjerne videre.' : 'Fant ingen tydelige fargekanter eller mørke hjørner i bildet.')
    return !!(a.car || a.cab || a.vig)
  }

  /** Lokale justeringer (gradientmasker): legg til, endre (patch) og slett. */
  addLoc(id: string, k: LocalAdj['k']): void {
    this.patchL(id, (q) => (q.type === 'image' ? { dev: cleanDev({ ...DEV, ...q.dev, loc: [...(q.dev?.loc ?? []), { k, ...LOC, ...(k === 'lin' ? { y: 0.3, r: 0.4, a: 90, inv: true, exp: -40 } : k === 'spot' ? { r: 0.15, f: 0.5, sx: 0.65, sy: 0.5 } : { exp: 30 }) }] }) } : {}))
  }

  setLoc(id: string, i: number, patch: Partial<LocalAdj> | null, key?: string): void {
    this.patchL(id, (q) => {
      if (q.type !== 'image') return {}
      const loc = [...(q.dev?.loc ?? [])]
      if (!loc[i]) return {}
      if (patch) loc[i] = { ...loc[i]!, ...patch }
      else loc.splice(i, 1)
      return { dev: cleanDev({ ...DEV, ...q.dev, loc }) }
    }, key)
  }

  /** Bildelagene som er valgt (det aktive og ev. flere med Shift), i lagrekkefølge. */
  selImages(): Extract<PdLayer, { type: 'image' }>[] {
    const ids = new Set([this.s.sel, ...this.s.multi].filter(Boolean))
    return (this.s.doc?.layers ?? []).filter((L): L is Extract<PdLayer, { type: 'image' }> => L.type === 'image' && ids.has(L.id) && !!L.src && this.M.media.has(L.src))
  }

  /**
   * HDR-sammenslåing av 2–5 valgte bilder av samme motiv med ulik eksponering (eksponeringsfusjon, engine/develop.ts).
   * Resultatet blir et nytt bilde (som PNG i Dine medier); originalene røres ikke.
   */
  async hdrMerge(): Promise<void> {
    const Ls = this.selImages().slice(0, 5)
    if (Ls.length < 2) { this.flash('Velg 2–5 bilder av samme motiv med ulik eksponering (Shift-klikk).'); return }
    const Es = Ls.map((L) => this.M.media.get(L.src!)!)
    const k = Math.min(1, 2400 / Math.max(Es[0]!.w, Es[0]!.h))
    const W = Math.max(1, Math.round(Es[0]!.w * k)), H = Math.max(1, Math.round(Es[0]!.h * k))
    const ims = Es.map((E) => {
      const c = mk(W, H), g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(baseOf(E, Math.max(W, H)), 0, 0, W, H)
      return g.getImageData(0, 0, W, H)
    })
    const out = mk(W, H)
    const px = hdrMerge(ims)
    out.getContext('2d')!.putImageData(new ImageData(px.data, W, H), 0, 0)
    const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/png'))
    if (!blob) return
    this.set({ sel: null, multi: [] })
    await this.addBlob(blob, 'HDR.png')
    this.flash('HDR-bildet er lagt til som nytt bilde.')
  }

  // ---------- panorama ----------

  /**
   * «Panorama …»: åpner dialogen. Et panoramalag åpnes med oppskriften sin (redigerbart); er flere bilder valgt, blir de
   * kildebildene; ellers starter dialogen tom (bilder legges til der).
   */
  openPano(): void {
    const L = this.selL()
    if (L?.type === 'image' && L.pano) {
      this.set({ pano: { layerId: L.id, srcs: [...L.pano.srcs], names: [...L.pano.names], recipe: L.pano } })
      return
    }
    const Ls = this.selImages()
    this.set({ pano: { layerId: null, srcs: Ls.length > 1 ? Ls.map((x) => x.src!) : [], names: Ls.length > 1 ? Ls.map((x) => x.name) : [], recipe: null } })
  }

  closePano(): void {
    this.set({ pano: null })
  }

  /** Legger bilder til panoramaet (lagres i Dine medier, som andre bilder). */
  async panoAdd(files: { blob: Blob; name: string }[]): Promise<void> {
    const add: { src: string; name: string }[] = []
    for (const f of files) {
      if (!/^image\/(png|jpeg|webp)$/.test(f.blob.type || '')) { this.flash('Bruk PNG, JPG, WebP eller GIF.'); continue }
      if (f.blob.size > 60e6) { this.flash('Bildet er for stort (maks 60 MB).'); continue }
      try {
        const src = await this.d.putImage(f.blob, f.name || 'bilde')
        if (!this.M.media.has(src)) this.M.media.set(src, await loadImg(f.blob))
        add.push({ src, name: String(f.name || 'Bilde').replace(/\.[a-z0-9]+$/i, '').slice(0, 40) })
      } catch {
        this.flash('Bildet kunne ikke leses.')
      }
    }
    const P = this.s.pano
    if (!P || !add.length) return
    this.set({ pano: { ...P, srcs: [...P.srcs, ...add.map((x) => x.src)], names: [...P.names, ...add.map((x) => x.name)] } })
  }

  panoRemove(i: number): void {
    const P = this.s.pano
    if (!P) return
    this.set({ pano: { ...P, srcs: P.srcs.filter((_, k) => k !== i), names: P.names.filter((_, k) => k !== i) } })
  }

  /** Kildebildet (lastes fra Dine medier ved behov). */
  async panoMedia(src: string): Promise<MediaEntry | null> {
    const have = this.M.media.get(src)
    if (have) return have
    const b = await this.d.openMedia(src).catch(() => null)
    if (!b) return null
    try {
      const E = await loadImg(b)
      this.M.media.set(src, E)
      return E
    } catch {
      return null
    }
  }

  /** Vannrett synsvinkel (radianer) fra EXIF, når brennvidden i 35 mm-ekvivalent finnes; ellers null. */
  async panoFov(src: string): Promise<number | null> {
    const E = await this.panoMedia(src)
    if (!E?.url) return null
    try {
      const x = readExif(await (await fetch(E.url)).arrayBuffer())
      const mm = x?.focal35 ?? NaN
      if (!(mm > 4 && mm < 400)) return null
      // 35 mm-film er 36 mm bred; et liggende bilde har den lange siden vannrett
      const long = 36, wide = E.w >= E.h
      return 2 * Math.atan((wide ? long : (long * E.w) / E.h) / 2 / mm)
    } catch {
      return null
    }
  }

  /**
   * «Bruk»: panoramaet blir et bildelag med oppskriften. Redigeres et panorama, byttes bildet i laget; ellers legges det
   * til som nytt lag – eller (ingen åpent prosjekt) det blir et nytt prosjekt i panoramaets egen størrelse.
   */
  async applyPano(blob: Blob, recipe: PanoRecipe, size: { w: number; h: number }): Promise<void> {
    const P = this.s.pano
    if (!P) return
    const src = await this.d.putImage(blob, 'Panorama')
    const PE = await loadImg(blob)
    this.M.media.set(src, PE)
    if (!this.s.doc) {
      // nytt prosjekt: lerretet får panoramaets størrelse (lengste side høyst 12 000 px), bildet fyller det
      const k = Math.min(1, 12000 / Math.max(size.w, size.h))
      const W = Math.max(1, Math.round(size.w * k)), H = Math.max(1, Math.round(size.h * k))
      const d = tplDoc(W, H, 'blank', this.schemeFor('blank'), this.now())
      d.name = this.d.t('Panorama')
      d.layers = [...d.layers, imageLayer({ name: this.d.t('Panorama'), src, x: W / 2, y: H / 2, w: W, h: H, pano: recipe, srcW: PE.w, srcH: PE.h })]
      this.set({ pano: null })
      this.openDoc(d, null, true)
      return
    }
    if (P.layerId && this.s.doc.layers.some((q) => q.id === P.layerId)) {
      const L = this.s.doc.layers.find((q) => q.id === P.layerId)!
      if (L.type === 'image' && L.src && L.src !== src) dropCaches(this.M.media.get(L.src))
      // samme høyde i laget; bredden følger det nye forholdet
      const h = L.type === 'image' ? L.h : 600
      const id = P.layerId
      this.patchL(id, { src, pano: recipe, w: (h * size.w) / size.h, h, cz: 1, cx: 0, cy: 0, focus: null, srcW: PE.w, srcH: PE.h })
      void this.refitImage(id)
    } else {
      const doc = this.s.doc
      const sc = Math.min((doc.w * 0.9) / size.w, (doc.h * 0.9) / size.h)
      this.addLayer(imageLayer({ name: this.d.t('Panorama'), src, x: doc.w / 2, y: doc.h / 2, w: size.w * sc, h: size.h * sc, pano: recipe, srcW: PE.w, srcH: PE.h }))
    }
    this.set({ pano: null })
    this.flash('Panoramaet er lagt inn.')
  }

  /** EXIF-metadata for bildelaget (fra originalfilen, bare JPEG har EXIF). */
  async exifOf(id: string): Promise<Exif | null> {
    const L = this.s.doc?.layers.find((q) => q.id === id)
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!E?.url) return null
    try {
      const r = await fetch(E.url)
      return readExif(await r.arrayBuffer())
    } catch {
      return null
    }
  }

  /** Histogram for bildelaget (raw = originalen). Null uten bilde. */
  histOfLayer(id: string, raw = false): Histogram | null {
    const L = this.s.doc?.layers.find((q) => q.id === id)
    const E = L?.type === 'image' && L.src ? this.M.media.get(L.src) : undefined
    if (!L || L.type !== 'image' || !E) return null
    return histOf(E, raw ? null : { ...ADJ, ...L.adj }, raw ? null : cleanDev(L.dev))
  }

  /** Auto-tone ut fra originalens histogram: eksponering, hvit- og svartpunkt (fargene røres ikke). */
  autoTone(id: string): void {
    const h = this.histOfLayer(id, true)
    if (!h) return
    const t = autoTone(h)
    this.patchL(id, (q) => (q.type === 'image' ? { adj: { ...q.adj, exp: t.exp }, dev: cleanDev({ ...DEV, ...q.dev, whites: t.whites, blacks: t.blacks }) } : {}))
  }

  private devClip: { adj: Adj; look: string; dev: Dev | null } | null = null
  /** Kopier framkalling (justeringer, look og avansert) fra et bildelag … */
  copyDev(id: string): void {
    const L = this.s.doc?.layers.find((q) => q.id === id)
    if (L?.type !== 'image') return
    this.devClip = { adj: { ...ADJ, ...L.adj }, look: L.look || 'none', dev: cleanDev(L.dev) }
    this.set({ devClip: true })
    this.flash('Framkallingen er kopiert.')
  }

  /** … og lim den inn på et annet (bildet, utsnittet og masken beholdes). */
  pasteDev(id: string): void {
    const c = this.devClip
    if (!c) return
    this.patchL(id, (q) => (q.type === 'image' ? { adj: { ...c.adj }, look: c.look, dev: c.dev ? { ...c.dev } : null } : {}))
    this.flash('Framkallingen er limt inn.')
  }

  /** Før/etter: viser bildelaget uten justeringer og framkalling mens knappen holdes inne (endrer ikke prosjektet). */
  setBefore(id: string | null): void {
    if ((this.M.before ?? null) === id) return
    this.M.before = id
    this.set((s) => ({ hist: s.hist + 1 }))
  }

  setAdj(id: string, k: keyof Adj, v: number, key?: string): void {
    this.patchL(id, (q) => (q.type === 'image' ? { adj: { ...q.adj, [k]: v } } : {}), key)
  }

  applyLook(id: string, k: string, o: Partial<Adj>): void {
    this.patchL(id, { look: k, adj: { ...ADJ, ...o } })
  }

  // ---------- format, bakside og utfallende ----------

  changeFormat(f: Format): void {
    const d = this.s.doc
    if (!d || (d.w === f.w && d.h === f.h)) return
    const of = FORMATS.find((x) => x.w === d.w && x.h === d.h)
    const rename = of && d.name === this.d.t(of.l as Phrase) ? this.d.t(f.l as Phrase) : null
    const r = changeFormat(d, f, this.fmtBase, rename)
    this.fmtBase = r.base
    this.setDoc(() => r.doc)
    const same = r.doc.w === r.base.w && r.doc.h === r.base.h
    if (!same) {
      this.refitFormat()
      if (this.s.doc) this.fmtBase = { ...r.base, after: formatKey(this.s.doc) }
    }
    this.set({ zoom: 1 })
  }

  toggleBleed(): void {
    const d = this.s.doc
    if (!d) return
    const on = !d.bleed
    this.setDoc((q) => ({ ...q, bleed: on, layers: bleedLayers(q.layers, q.w, q.h, on), back: q.back ? { ...q.back, layers: bleedLayers(q.back.layers, q.w, q.h, on) } : (q.back ?? null) }))
    this.flash(on ? 'Bakgrunner og former som går helt ut til kanten, er forlenget 3 mm ut i utfallende område.' : 'Utfallende er slått av.')
  }

  async toggleBack(): Promise<void> {
    const d = this.s.doc
    if (!d) return
    if (d.back) {
      if (!await this.d.confirm('Fjerne baksiden?')) return
      this.setDoc((q) => (q.side === 'back' && q.back ? { ...q, bg: q.back.bg, layers: q.back.layers, back: null, side: 'front' } : { ...q, back: null, side: 'front' }))
      this.set({ sel: null, multi: [] })
    } else this.setDoc((q) => ({ ...q, back: { bg: q.bg, layers: [] }, side: q.side ?? 'front' }))
  }

  showSide(k: 'front' | 'back'): void {
    const d = this.s.doc
    if (!d?.back || (d.side ?? 'front') === k) return
    this.setDoc((q) => (q.back ? { ...q, bg: q.back.bg, layers: q.back.layers, back: { bg: q.bg, layers: q.layers }, side: k } : q))
    this.set({ sel: null, multi: [], tool: 'move' })
  }

  // ---------- bakgrunn ----------

  fillOf(d: PdDoc): Fill {
    if (d.fill) return d.fill
    const c = d.bg && HEX.test(d.bg) ? d.bg : null
    if (!c) return { mode: 'none', stops: [{ c: '#1a2b4c', p: 0 }, { c: '#080808', p: 1 }] }
    return d.bg2 ? { mode: 'linear', angle: d.bgAng == null ? 135 : d.bgAng, stops: [{ c, p: 0 }, { c: d.bg2, p: 1 }] } : { mode: 'solid', stops: [{ c, p: 0 }, { c: '#080808', p: 1 }] }
  }

  /** Endrer bakgrunnsfyllet. `key`: endringer med samme nøkkel blir ett steg i Angre (glidere); null = eget steg. */
  putFill(p: Partial<Fill>, key: string | null = 'fill'): void {
    this.setDoc((q) => {
      const cur = this.fillOf(q)
      const nf: Fill = { angle: 135, ...cur, mode: cur.mode, stops: fillStops(cur), ...p }
      const s0 = fillStops(nf)
      return { ...q, fill: nf, bg: nf.mode === 'none' ? null : ((s0.slice().sort((x, y) => x.p - y.p)[0])?.c ?? null), bg2: null }
    }, key ?? undefined)
  }

  // ---------- effekter ----------

  /** Åpner effektvelgeren (bare i Avansert modus). */
  openFx(): void {
    if (!this.s.adv || !this.s.doc) return
    this.set({ fxOpen: true, fxPick: null })
  }

  /** Forhåndsvis et forhåndsvalg: erstatter forrige forhåndsvisning (aldri ekstra lag). Synligheten beholdes. */
  previewFx(pr: FX.Preset): void {
    const d = this.s.doc
    if (!d) return
    const K = FX.KINDS[pr.fx]
    const name = pr.custom ? pr.name : `${this.d.t((pr.look ?? K?.l ?? '') as Phrase)}${pr.pal ? ` · ${this.d.t(pr.pal as Phrase)}` : ''}`
    const op = this.s.fxPick?.op ?? 1
    this.set((s) => ({ fxPick: { ...(FX.fxLayer(pr, d.w, d.h, name) as FxLayer), op }, hist: s.hist + 1 }))
  }

  setFxPickOp(op: number): void {
    const p = this.s.fxPick
    if (p) this.set((s) => ({ fxPick: { ...p, op: clamp(op, 0, 1) }, hist: s.hist + 1 }))
  }

  /** «Legg til effekt»: forhåndsvisningen blir et vanlig, redigerbart lag (med angre). */
  confirmFx(): void {
    const p = this.s.fxPick
    if (!p) return
    if (p.preset) FX.pushRecent(p.preset)
    this.set({ fxOpen: false, fxPick: null })
    this.addLayer({ ...p })
  }

  /** «Avbryt»: forhåndsvisningen forsvinner; prosjektet er uendret. */
  cancelFx(): void {
    if (!this.s.fxOpen && !this.s.fxPick) return
    this.set((s) => ({ fxOpen: false, fxPick: null, hist: s.hist + 1 }))
  }

  addFx(pr: FX.Preset): void {
    const d = this.s.doc
    if (!d) return
    FX.pushRecent(pr.id)
    const K = FX.KINDS[pr.fx]
    const name = pr.custom ? pr.name : `${this.d.t((pr.look ?? K?.l ?? '') as Phrase)}${pr.pal ? ` · ${this.d.t(pr.pal as Phrase)}` : ''}`
    this.addLayer(FX.fxLayer(pr, d.w, d.h, name) as FxLayer)
  }

  toggleAdv(): void {
    const on = !this.s.adv
    FX.setAdvanced(on)
    // avanserte paneler lukkes når Avansert slås av (prosjektet og lagene er urørt)
    this.set((s) => (on ? { adv: on } : { adv: on, fxOpen: false, fxPick: null, hist: s.hist + 1 }))
  }

  // ---------- bildeserie (batchredigering) ----------

  private bq: Promise<void> = Promise.resolve()
  private bqN = 0
  private goTok = 0
  private goTo: number | null = null
  /** Filmstripen: originalminiatyrene (innlastet) og ferdig justerte miniatyrer per bilde. */
  private tRaw = new Map<string, MediaEntry | 'load'>()
  private tOut = new Map<string, { k: string; url: string }>()

  /** Ny, tom bildeserie (eget prosjekt). */
  createBatch(): void {
    this.dropMedia()
    this.openDoc(batchDoc(this.d.t('Bildeserie'), this.now()), null, true)
  }

  private setBatch(fn: (b: Batch) => Batch): void {
    this.setDoc((q) => (q.batch ? { ...q, batch: fn(q.batch) } : q), false)
  }

  /** Bildene i serien med innstillingene til bildet som er åpent (lagret eller ikke). */
  batchItems(): BatchItem[] {
    const d = this.s.doc
    return d?.batch ? (syncBatch(d).batch?.items ?? []) : []
  }

  /** Legger bilder til serien (ett og ett, i kø; grensesnittet låses ikke). */
  addBatchFiles(files: { blob: Blob; name: string }[]): Promise<void> {
    const d = this.s.doc
    if (!d?.batch || !files.length) return this.bq
    const room = BATCH_MAX - d.batch.items.length - this.bqN
    const list = files.slice(0, Math.max(0, room))
    if (list.length < files.length) this.flash('En bildeserie kan ha opptil {n} bilder.', { n: BATCH_MAX })
    if (!list.length) return this.bq
    this.bqN += list.length
    const j = this.s.bx
    const job: BatchJob = j?.kind === 'import' && !j.end ? j : { kind: 'import', done: 0, total: 0, failed: [], end: false }
    this.set({ bx: { ...job, total: job.total + list.length } })
    const id = d.id
    this.bq = this.bq.then(() => this.importBatch(id, list))
    return this.bq
  }

  private async importBatch(docId: string, list: { blob: Blob; name: string }[]): Promise<void> {
    for (const f of list) {
      let ok = false
      const name = String(f.name || this.d.t('Bilde')).slice(0, 180)
      if (this.alive && this.s.doc?.id === docId && /^image\/(png|jpeg|webp|gif)$/.test(f.blob.type || '') && f.blob.size <= 60e6) {
        try {
          const E = await loadImg(f.blob)
          let keep = false
          try {
            const [w, h] = fitSide(E.w, E.h)
            const k = THUMB / Math.max(w, h)
            const tc = mk(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)))
            tc.getContext('2d')?.drawImage(E.img, 0, 0, tc.width, tc.height)
            const thumb = tc.toDataURL('image/jpeg', 0.78)
            const src = await this.d.putImage(f.blob, name)
            const cur = this.s.doc
            if (this.alive && cur?.batch && cur.id === docId) {
              const it: BatchItem = { id: uid('b'), src, name, w, h, adj: { ...ADJ }, look: 'none', dev: null, thumb }
              const first = !cur.batch.items.length
              this.setBatch((b) => ({ ...b, items: [...b.items, it] }))
              if (first) {
                keep = true
                this.show(0, E)
              }
              ok = true
            }
          } finally {
            if (!keep) URL.revokeObjectURL(E.url)
          }
        } catch {
          // bildet kunne ikke leses eller lagres: står i oppsummeringen
        }
      }
      this.bqN--
      if (!this.alive) return
      this.set((s) => (s.bx?.kind === 'import' ? { bx: { ...s.bx, done: s.bx.done + 1, failed: ok ? s.bx.failed : [...s.bx.failed, name] } } : null))
      await new Promise((r) => setTimeout(r, 0)) // gi grensesnittet luft mellom bildene
    }
    if (this.bqN === 0 && this.alive) {
      const j = this.s.bx
      if (j?.kind !== 'import') return
      this.set({ bx: { ...j, end: true } })
      const ok = j.done - j.failed.length
      if (j.failed.length) this.flash('{ok} bilder er lagt til. {f} kunne ikke leses (bruk PNG, JPG, WebP eller GIF, maks 60 MB).', { ok, f: j.failed.length })
      else this.flash('{ok} bilder er lagt til i serien.', { ok })
    }
  }

  /** Viser bilde nr. i: innstillingene for bildet som var åpent, skrives tilbake først (ingenting går tapt). */
  private show(i: number, E?: MediaEntry): void {
    const cur = this.s.doc
    if (!cur?.batch) return
    const d = syncBatch(cur)
    const b = d.batch as Batch
    const it = b.items[i]
    if (!it) return
    this.goTo = null
    // bare bildet som er åpent, holdes i full størrelse
    for (const [k, e] of this.M.media) {
      if (k === it.src && (!E || e === E)) continue
      URL.revokeObjectURL(e.url)
      this.M.media.delete(k)
    }
    if (E) this.M.media.set(it.src, E)
    this.M.masks.clear()
    const L = batchLayer(it)
    // angre gjelder bildet som er åpent; historikken for forrige bilde tas ikke med
    this.past = []
    this.future = []
    this.hk = null
    this.set((s) => ({ doc: { ...d, w: it.w, h: it.h, layers: [L], batch: { ...b, active: i }, updated: this.now() }, sel: L.id, multi: [], tool: 'move', tab: s.tab === 'cut' ? 'color' : s.tab, zoom: 1, hist: s.hist + 1 }))
    this.queueSave()
  }

  /** Åpner bilde nr. i i serien (originalen lastes først når den trengs). */
  async batchGo(i: number): Promise<void> {
    const d = this.s.doc
    const b = d?.batch
    const it = b?.items[i]
    if (!d || !b || !it || (i === b.active && d.layers.length && this.goTo == null)) return
    const tok = ++this.goTok
    this.goTo = i
    let E = this.M.media.get(it.src)
    if (!E) {
      try {
        const bl = await this.d.openMedia(it.src)
        if (bl) E = await loadImg(bl)
      } catch {
        E = undefined
      }
      if (tok !== this.goTok || !this.alive || this.s.doc?.batch?.items[i]?.id !== it.id) {
        if (E) URL.revokeObjectURL(E.url)
        return
      }
      if (!E) this.flash('Bildet {name} kunne ikke lastes.', { name: it.name })
    }
    this.show(i, E)
  }

  /** Forrige (−1) eller neste (+1) bilde. */
  batchStep(dx: number): void {
    const b = this.s.doc?.batch
    if (!b?.items.length) return
    const from = this.goTo ?? b.active
    const i = clamp(from + dx, 0, b.items.length - 1)
    if (i !== from) void this.batchGo(i)
  }

  batchSel(id: string, on?: boolean): void {
    this.setBatch((b) => {
      const has = b.sel.includes(id)
      const want = on ?? !has
      return want === has ? b : { ...b, sel: want ? [...b.sel, id] : b.sel.filter((x) => x !== id) }
    })
  }

  batchSelAll(on: boolean): void {
    this.setBatch((b) => ({ ...b, sel: on ? b.items.map((x) => x.id) : [] }))
  }

  private batchTargets(): Set<string> | null {
    const sel = new Set(this.s.doc?.batch?.sel ?? [])
    if (sel.size) return sel
    this.flash('Velg bildene først (avkrysningsboksene i filmstripen).')
    return null
  }

  /** Bruker et forhåndsvalg (look) på de valgte bildene. Bildet som er åpent, kan angres som vanlig. */
  batchApplyLook(k: string): void {
    const lk = LOOKS.find((x) => x[0] === k)
    const sel = this.batchTargets()
    const d = this.s.doc
    if (!lk || !sel || !d?.batch) return
    const act = d.batch.items[d.batch.active]
    this.setBatch((b) => ({ ...b, items: b.items.map((it) => (sel.has(it.id) ? { ...it, adj: { ...ADJ, ...lk[2] }, look: k } : it)) }))
    const L = d.layers.find((q) => q.type === 'image')
    if (act && L && sel.has(act.id)) this.applyLook(L.id, k, lk[2])
    this.flash('«{look}» er brukt på {n} bilder.', { look: this.d.t(lk[1] as Phrase), n: sel.size })
  }

  /** Kopierer alle innstillingene (justeringer, look, kurver, framkalling) fra bildet som er åpent, til de valgte. */
  batchCopyToSel(): void {
    const sel = this.batchTargets()
    const d = this.s.doc
    if (!sel || !d?.batch) return
    const b = syncBatch(d).batch as Batch
    const from = b.items[b.active]
    if (!from) return
    sel.delete(from.id)
    if (!sel.size) {
      this.flash('Velg bildene som skal få innstillingene (ikke bare bildet som er åpent).')
      return
    }
    this.setBatch((bb) => ({ ...bb, items: bb.items.map((it) => (sel.has(it.id) ? { ...it, adj: structuredClone(from.adj), look: from.look, dev: from.dev ? { ...from.dev } : null } : it)) }))
    this.flash('Innstillingene er kopiert til {n} bilder.', { n: sel.size })
  }

  /**
   * Sletter de valgte bildene fra serien (etter bekreftelse): de forsvinner fra serien, filmstripen og eksporten.
   * Originalfilene på enheten røres ikke. Slettes bildet som er åpent, åpnes nærmeste gjenværende bilde.
   */
  async batchDelSel(): Promise<void> {
    const d0 = this.s.doc
    const sel = new Set(d0?.batch?.sel ?? [])
    if (!d0?.batch || !sel.size) return
    if (!await this.d.confirm('Slette {n} bilder fra bildeserien?\nRedigeringene forsvinner. Originalfilene på enheten slettes ikke.', { n: sel.size })) return
    const d1 = this.s.doc
    if (!d1?.batch) return
    const d = syncBatch(d1)
    const b = d.batch as Batch
    const act = b.items[b.active]
    const items = b.items.filter((it) => !sel.has(it.id))
    for (const id of sel) {
      this.tRaw.delete(id)
      this.tOut.delete(id)
    }
    this.past = []
    this.future = []
    this.hk = null
    if (act && !sel.has(act.id)) {
      // bildet som er åpent, er igjen: bare nummeret kan ha endret seg
      this.setDoc(() => ({ ...d, batch: { items, active: items.findIndex((x) => x.id === act.id), sel: [] } }), false)
    } else {
      for (const e of this.M.media.values()) URL.revokeObjectURL(e.url)
      this.dropMedia()
      const next = Math.min(b.active - b.items.slice(0, b.active).filter((x) => sel.has(x.id)).length, items.length - 1)
      this.setDoc(() => ({ ...d, w: 1080, h: 1080, layers: [], batch: { items, active: Math.max(0, next), sel: [] } }), false)
      this.set({ sel: null })
      if (items.length) void this.batchGo(Math.max(0, next))
    }
    this.flash(items.length ? '{n} bilder er slettet fra serien.' : 'Alle bildene er slettet. Legg til nye bilder for å fortsette.', { n: sel.size })
  }

  /** Nullstiller de valgte bildene til originalen. */
  batchResetSel(): void {
    const sel = this.batchTargets()
    const d = this.s.doc
    if (!sel || !d?.batch) return
    const act = d.batch.items[d.batch.active]
    this.setBatch((b) => ({ ...b, items: b.items.map((it) => (sel.has(it.id) ? { ...it, adj: { ...ADJ }, look: 'none', dev: null } : it)) }))
    const L = d.layers.find((q) => q.type === 'image')
    if (act && L && sel.has(act.id)) this.patchL(L.id, { adj: { ...ADJ }, look: 'none', dev: null })
    this.flash('{n} bilder er nullstilt.', { n: sel.size })
  }

  /** Miniatyren i filmstripen: originalen, eller (for et redigert bilde) originalminiatyren med bildets innstillinger. */
  batchThumb(it: BatchItem): string {
    if (!it.thumb || !isEdited(it)) return it.thumb
    const k = JSON.stringify([it.adj, it.dev])
    const o = this.tOut.get(it.id)
    if (o?.k === k) return o.url
    const E = this.tRaw.get(it.id)
    if (!E) {
      this.tRaw.set(it.id, 'load')
      const im = new Image()
      im.src = it.thumb
      im.decode().then(() => {
        this.tRaw.set(it.id, { img: im, w: im.naturalWidth, h: im.naturalHeight, url: '', cache: new Map() })
        if (this.alive) this.set((s) => ({ tver: s.tver + 1 }))
      }, () => this.tRaw.delete(it.id))
    }
    if (!E || E === 'load') return o?.url ?? it.thumb
    const c = mk(E.w, E.h)
    const g = c.getContext('2d')
    if (!g) return it.thumb
    const doc: PdDoc = { id: 't', name: '', w: E.w, h: E.h, bg: null, layers: [batchLayer({ ...it, src: 't', w: E.w, h: E.h })], created: 0, updated: 0 }
    render(g, doc, 1, { media: new Map([['t', E]]), masks: new Map() }, { full: true, noPh: true })
    const url = c.toDataURL('image/jpeg', 0.8)
    this.tOut.set(it.id, { k, url })
    return url
  }

  /** Ett bilde i serien i full oppløsning med egne innstillinger. */
  private async itemBlob(E: MediaEntry, it: BatchItem, fmt: PState['bfmt']): Promise<Blob | null> {
    if (it.w * it.h > 64e6) return null
    const c = mk(it.w, it.h)
    try {
      const g = c.getContext('2d')
      if (!g) return null
      const doc: PdDoc = { id: 'x', name: '', w: it.w, h: it.h, bg: fmt === 'jpg' ? '#ffffff' : null, layers: [batchLayer(it)], created: 0, updated: 0 }
      render(g, doc, 1, { media: new Map([[it.src, E]]), masks: new Map() }, { full: true, noPh: true })
      // felles eksportmodul (samme koding som før for JPEG/PNG; WebP blir PNG der nettleseren ikke kan lage WebP)
      return await encode(c, { type: fmt === 'jpg' ? 'jpeg' : fmt, quality: 0.92 }).catch(() => null)
    } finally {
      freeCanvas(c)
    }
  }

  /**
   * «Eksporter alle som ZIP»: hvert bilde tegnes med egne innstillinger i full oppløsning, ett om gangen (bare ett
   * bilde i minnet). Bilder som feiler, hoppes over og står i oppsummeringen. → ZIP-filen (null = ingenting å laste ned).
   */
  async batchZip(): Promise<Blob | null> {
    const cur = this.s.doc
    if (!cur?.batch || this.s.busy) return null
    const items = (syncBatch(cur).batch as Batch).items
    if (!items.length) {
      this.flash('Bildeserien er tom. Legg til bilder først.')
      return null
    }
    const fmt = this.s.bfmt
    const z = new ZipWriter()
    const failed: string[] = []
    this.set({ busy: 'exp', bx: { kind: 'export', done: 0, total: items.length, failed: [], end: false } })
    try {
      for (const [i, it] of items.entries()) {
        try {
          let E = this.M.media.get(it.src)
          const own = !E
          if (!E) {
            const bl = await this.d.openMedia(it.src)
            if (!bl) throw new Error('missing')
            E = await loadImg(bl)
          }
          try {
            const blob = await this.itemBlob(E, it, fmt)
            if (!blob) throw new Error('render')
            await z.add(exportName(it.name, extOf(blob, fmt)), blob)
          } finally {
            if (own) URL.revokeObjectURL(E.url)
          }
        } catch {
          failed.push(it.name)
        }
        if (!this.alive) return null
        this.set({ bx: { kind: 'export', done: i + 1, total: items.length, failed: [...failed], end: false } })
        await new Promise((r) => setTimeout(r, 0))
      }
    } finally {
      if (this.alive) this.set((s) => ({ busy: '', bx: s.bx ? { ...s.bx, end: true } : null }))
    }
    if (!z.count) {
      this.flash('Ingen av bildene kunne eksporteres.')
      return null
    }
    if (failed.length) this.flash('{ok} av {n} bilder er eksportert. {f} feilet.', { ok: z.count, n: items.length, f: failed.length })
    else this.flash('Alle {n} bildene er eksportert.', { n: items.length })
    return z.blob()
  }

  // ---------- eksport ----------

  sidesOf(d: PdDoc): { bg: string | null; layers: PdLayer[] }[] {
    const cur = { bg: d.bg, layers: d.layers }
    if (!d.back) return [cur]
    return d.side === 'back' ? [d.back, cur] : [cur, d.back]
  }

  fname(): string {
    const d = this.s.doc
    // N-01: innebygd i Campaign heter filen som siden (Story 1, Story 2 …), ikke som dokumentet (formatnavnet)
    const base = fileSlug(this.d.fileBase?.(this.s.projectId) || d?.name || 'bilde')
    // WebP som nettleseren ikke kunne lage, ble PNG (outBlob): filnavnet følger filen
    const ext = this.outPng && this.s.exp.fmt === 'webp' ? 'png' : this.s.exp.fmt
    return `${base}.${ext}`
  }

  /** Siste outBlob ga PNG i stedet for WebP (eldre Safari). */
  private outPng = false

  /**
   * Bildelag som må forstørres mye i valgt eksportskala (kildebildet har for få bildepunkter): varsel i
   * eksportmenyen, eksporten stoppes ikke. Samme utsnitt som tegningen (cover i engine/render.ts).
   */
  lowRes(): LowResItem[] {
    const d = this.s.doc
    if (!d) return []
    const items: LowResItem[] = []
    for (const L of d.layers) {
      if (L.type !== 'image' || L.hidden || !(L.op > 0) || !L.src) continue
      const E = this.M.media.get(L.src)
      if (!E?.w || !E.h) continue
      const dm = dims(L)
      items.push({ name: L.name || this.d.t('Bilde'), factor: upscale(E.w, E.h, dm.w, dm.h, this.s.exp.scale, 'cover', L.cz || 1) })
    }
    return lowResLayers(items)
  }

  /** Det som mangler i filen (F-10): tomme bildeplasser, bilder som ikke kunne hentes, og fontene som må lastes. PDF har begge sider. */
  missing(): { missing: Missing; fonts: FontUse[] } {
    const d = this.s.doc
    const both = this.s.exp.fmt === 'pdf'
    return d ? { missing: pdMissing(d, both, (x) => this.M.media.has(x), this.d.t('Bilde')), fonts: pdFonts(d, both) } : { missing: NO_MISSING, fonts: [] }
  }

  /**
   * Bildet i valgt format og skala, gjennom den felles eksportkøen (én tung eksport om gangen, avbryt og nytt forsøk).
   * PNG/JPG kodes som før; WebP blir PNG der nettleseren ikke kan lage WebP (fname følger). null = ingen fil (meldt).
   */
  async outBlob(): Promise<Blob | null> {
    const d = this.s.doc
    if (d) await docFonts(d) // eksporten tegner med fontene, ikke reservefonten
    if (!d) return null
    const x = this.s.exp
    const s = x.scale
    this.outPng = false
    if (d.w * s * d.h * s > 64e6) {
      this.flash('For stort. Velg 1×.')
      return null
    }
    const type: ExportType = x.fmt === 'jpg' ? 'jpeg' : x.fmt === 'webp' || x.fmt === 'tiff' ? x.fmt : 'png'
    try {
      return await exportQueue.run({
        name: this.fname(), format: x.fmt.toUpperCase(),
        task: async (ctx) => {
          const c = mk(d.w * s, d.h * s)
          try {
            const g = c.getContext('2d')
            if (!g) return null
            await pdStyledReady(d, s, this.M)
            render(g, d, s, this.M, { full: true, noPh: true, transparent: x.fmt !== 'jpg' && x.t })
            // mellomlagrene i full oppløsning trengs ikke lenger (iOS: grensen for samlet lerretsminne)
            releaseLarge(this.M.media)
            // JPG: på dokumentets bakgrunn (hvit uten bakgrunn), som før
            const r = await encodeResult(c, { type, quality: 0.92, ...(type === 'jpeg' ? { background: d.bg || '#ffffff' } : {}), signal: ctx.signal, onProgress: ctx.progress })
            if (r.fallback) {
              this.outPng = true
              ctx.rename(this.fname())
              ctx.note(tr('no', 'Nettleseren kan ikke lage WebP. Filen ble lagret som PNG.'))
            }
            return r.blob
          } finally {
            freeCanvas(c)
          }
        },
      }).then((b) => {
        if (this.outPng) this.flash('Nettleseren kan ikke lage WebP. Filen ble lagret som PNG.')
        return b
      })
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') this.flash('Eksporten ble avbrutt.')
      else if (x.fmt === 'jpg') this.flash('Bildet er for stort for denne enheten. Prøv PDF trykk.')
      else this.flash(s > 1 ? 'For stort for denne enheten. Velg 1×.' : 'Bildet er for stort for denne enheten. Prøv JPG eller PDF trykk.')
      return null
    }
  }

  async printPdf(): Promise<Blob | null> {
    const d = this.s.doc
    if (!d) return null
    await docFonts(d) // PDF-en tegner med fontene, ikke reservefonten
    await pdStyledReady(d, 1, this.M)
    return printPDF(this.sidesOf(d), d, this.M, { bleed: !!d.bleed })
  }

  // ---------- diverse ----------

  ui(p: Partial<Pick<PState, 'fmt' | 'cw' | 'ch' | 'tool' | 'tab' | 'brush' | 'zoom' | 'exp' | 'expOpen' | 'ltab' | 'fillOpen' | 'linkCol' | 'dragOver' | 'brushXY' | 'narrow' | 'shapesOpen' | 'logoOpen' | 'fxCat' | 'fxQ' | 'fxN' | 'fxPal' | 'fxStr' | 'fxCk' | 'sel' | 'multi' | 'bfmt' | 'ctx'>>): void {
    this.set(p)
  }

  setDocName(v: string): void {
    this.setDoc((q) => ({ ...q, name: v.slice(0, 80) }), 'name')
  }

  bump(): void {
    this.set((s) => ({ hist: s.hist + 1 }))
  }

  /** Grenser for flere lag (til markeringsboksen). */
  boundsOf(ids: string[]): Bounds {
    const set = new Set(ids)
    return bounds((this.s.doc?.layers ?? []).filter((L) => set.has(L.id)))
  }
}
