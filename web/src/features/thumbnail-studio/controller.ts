import { whenYes, type Answer } from '../../shared/ui/dialogs'
import { resolveFontPatch } from '../../components/text/font-width'
import { CancelledError } from '../isolate-subject/engine/segment-client'
import { claimClipboard, newStamp } from '../../shared/lib/app-clipboard'
import { wasCut } from '../../shared/lib/paste-text'
import { createStore, type Store } from '../../shared/lib/store'
import { hasSnitt, weightsOf } from '../../shared/fonts/catalog'
import { snapActive } from '../../shared/lib/snap'
import { idle } from '../../shared/lib/idle'
import { same, type SharedSetup } from '../../services/shared-setup'
import { bump, newerFor, originOf, parseKept, publishInto, type Kept } from '../../services/shared-versions'
import { cleanCategory, cleanDoc, DEFAULT_CATS, type Category, type Template } from './engine/backup'
import type { ThumbRemote, ThumbReport } from './repo'
import { rescueAdopt, rescueClear, rescueClearIf, rescueEntries, rescueKey, rescuePut, sigOf as rescueSig } from '../cloud-projects/rescue'
import { mergeThumb } from './merge'

/** Signaturen nødlageret sammenligner med (malens innhold og navn). */
const tsSig = (doc: Doc, name: string): string => rescueSig({ doc, name })
import { COMBOS, ink, luma, profileOf, recolor } from './engine/colors'
import { CUSTOM_START, type ThemeValue } from '../../shared/templates/theme'
import type { ImageCache } from './engine/images'
import { base, BASE_KEYS, layout, LAYOUT_KEYS, type BaseKey } from './engine/layouts'
import { sigOf, sigsOf, swapLayout } from './engine/swap-layout'
import { LAYOUT_CAT, LAYOUT_LIST, LIBRARY, type LibItem } from './engine/library'
import { LIB_CATS, loadLibrary, type LibTemplate } from './engine/templates'
import { resizedPaint, scalePaintsXY, type Paint } from './engine/paint'
import { clone, countImgs, FONTS, H, imgLimit, L, MAX_IMG, MAX_TPL, uid, W, type Background, type Doc, type ImageLayer, type Layer, type ShapeLayer, type Vignette } from './engine/model'
import { barBox, convertPlace, ensureFonts, hit, type Renderer } from './engine/render'
import { extOf, type ExportType } from '../../shared/export/encode'
import { lowResLayers, upscale, type LowResItem } from '../../shared/export/lowres'
import type { FontUse, Missing } from '../../shared/export/missing'
import { imageRefOf } from '../../components/fontpicker/images'
import type { LayerExportSpec } from '../../shared/export/layer-export'
import { thumbLayerSpec } from './engine/layer-export'
import { legacyClear, thumbLossy, thumbTextStyle } from './engine/styled'
import { fontLoads, legacyPatch, nearestWeight, styleWeight } from '../../components/text/legacy-style'
import type { FontEntry } from '../../components/fontpicker/FontPicker.jsx'
import { normalizeStyle, type TextStyle } from '../../components/fontpicker/TextStyle.jsx'
import type { Phrase, Vars } from './texts'
import { newQr, updateQr, type QrSpec } from '../../shared/qr/qr'

export type View = 'home' | 'cat' | 'edit'
export interface Loc { cat?: string; tpl?: string; base?: string }
const locKey = (l: Loc) => `${l.cat ?? ''}|${l.tpl ?? ''}|${l.base ?? ''}`
export type Msg = { p: Phrase; v?: Vars; raw?: false } | { p: string; raw: true }
export interface CropBox { cL: number; cT: number; cR: number; cB: number }

/**
 * Ny boks for et beskjært bildelag: utsnittet n legges der det vises nå (samme skala), så resultatet er nøyaktig det
 * valgte området. Regnes i lagets egne koordinater (før rotasjon/speiling rundt midten) og flyttes så tilbake.
 */
export function cropPlacement(l: { x: number; y: number; w: number; h: number; rot?: number; flipX?: boolean; flipY?: boolean; fit?: string; zoom?: number; px?: number; py?: number; flip?: boolean; cL?: number; cT?: number; cR?: number; cB?: number }, nw: number, nh: number, n: CropBox) {
  const o = { cL: l.cL || 0, cT: l.cT || 0, cR: l.cR || 0, cB: l.cB || 0 }
  const iwO = nw * (1 - o.cL - o.cR)
  const ihO = nh * (1 - o.cT - o.cB)
  const sc = (l.fit === 'contain' ? Math.min(l.w / iwO, l.h / ihO) : Math.max(l.w / iwO, l.h / ihO)) * (l.zoom || 1)
  const dw = iwO * sc
  const dh = ihO * sc
  const dx = (l.w - dw) * (l.px ?? 0.5)
  const dy = (l.h - dh) * (l.py ?? 0.5)
  const w = nw * (1 - n.cL - n.cR) * sc
  const h = nh * (1 - n.cT - n.cB) * sc
  // venstre kant av utsnittet i laget (speilet bilde: regnet fra høyre)
  const lx = l.flip ? dx + dw - (nw * (1 - n.cR) - nw * o.cL) * sc : dx + (nw * n.cL - nw * o.cL) * sc
  const ly = dy + (nh * n.cT - nh * o.cT) * sc
  // midten av utsnittet i forhold til lagets midte, så speiling og rotasjon rundt midten
  let ox = lx + w / 2 - l.w / 2
  let oy = ly + h / 2 - l.h / 2
  if (l.flipX) ox = -ox
  if (l.flipY) oy = -oy
  const a = ((l.rot || 0) * Math.PI) / 180
  const cx = l.x + l.w / 2 + ox * Math.cos(a) - oy * Math.sin(a)
  const cy = l.y + l.h / 2 + ox * Math.sin(a) + oy * Math.cos(a)
  const W = Math.max(10, Math.round(w))
  const H = Math.max(10, Math.round(h))
  return { x: Math.round(cx - W / 2), y: Math.round(cy - H / 2), w: W, h: H, zoom: 1, px: 0.5, py: 0.5 }
}
export type PanelKey = 'add' | 'layers' | 'canvas' | 'props'
export interface ColumnLayout { cols: PanelKey[][]; tabs: boolean[] }
export type AddTarget = { mode: 'add'; logo?: boolean } | { mode: 'replace'; id: string } | { mode: 'bg' } | { mode: 'textfill'; id: string }
/** Felt som endres på ett lag (typen avgjøres av laget). */
export type LayerPatch = { x?: number; y?: number; w?: number; h?: number } & Record<string, unknown>
export type Picker = { kind: 'media' | 'cloud'; target: AddTarget } | null

/** En mal som er delt med menigheten (TB-A43E52): alle medlemmer kan hente, redigere og oppdatere den. */
export interface SharedTpl { id: string; catId: string; name: string; doc: Doc; thumb: string; by: string; updated: number; /** Versjon (mangler = 1) og malen den ble delt fra (L6). */ ver?: number; src?: string }

/** Send mal til et medlem (TB-09177E). */
export interface Peer { id: string; name: string }
export interface Incoming { id: string; name: string; from_name: string; created_at: string }

export interface State {
  /** Mottatte maler som venter på svar (✓ godta / ✕ avslå). */
  inbox: Incoming[]
  /** «Send»-dialogen: malen som sendes og medlemmene man kan sende til (null = henter). */
  sendFor: { tpl: Template; peers: Peer[] | null; busy: boolean } | null
  /** Menighetens delte maler (null = ikke hentet / ikke tilgjengelig). */
  sharedTpls: SharedTpl[] | null
  /** Versjoner som ble tatt vare på ved en konflikt (se KeptVersion). */
  kept: KeptVersion[]
  /** Malen fra menigheten som er åpnet i editoren («Oppdater for menigheten» lagrer tilbake). */
  sharedEdit: { id: string; name: string } | null
  /** «Behold»: egne maler der en nyere versjon av den delte malen er skjult (mal-id → versjon). */
  keptVer: Kept
  ready: boolean
  view: View
  cats: Category[]
  tpls: Template[]
  catId: string | null
  editCats: boolean
  doc: Doc | null
  tplId: string | null
  tplName: string
  dirty: boolean
  /** S-P-03: samme mal endret i en annen fane; mine er alt lagret som kopi. */
  tsConflict: ThumbReport['conflicts'] | null
  baseEdit: boolean
  layoutId: string
  sel: string | null
  multi: string[]
  barSel: string | null
  hist: string[]
  fut: string[]
  gx: number[]
  gy: number[]
  msg: Msg | null
  ai: { id: string; phase: 'model' | 'run'; pct: number } | null
  /** «Finjuster utklippet»: originalen og masken som redigeres (felles maskeredigering). */
  maskEdit: { id: string; image: HTMLCanvasElement; mask: Uint8ClampedArray; busy: boolean } | null
  exp: boolean
  expRes: '1080' | '4k'
  expFmt: 'png' | 'jpg' | 'webp' | 'tiff'
  expT: boolean
  expBusy: boolean
  expSize: number | null
  save: boolean
  logoOpen: boolean
  shapeOpen: boolean
  libOpen: boolean
  busyImg: boolean
  zoom: number
  cropId: string | null
  cropBox: CropBox
  narrow: boolean
  autoSave: boolean
  adv: boolean
  autoAt: string
  newOpen: boolean
  newMode: 'new' | 'apply'
  newPal: string
  /** Egne farger (bakgrunn, tekst, aksent) når newPal = 'custom' (felles fargevelger, shared/templates). */
  newCustom: [string, string, string] | null
  /** Ferdige maler i «Ny mal» (fase 3): valgt kategori og malene (null = ikke lastet ennå). */
  libCat: string
  lib: LibTemplate[] | null
  palOpen: boolean
  previews: Record<string, string>
  /** Høyreklikkmenyen; `id` = laget som ble høyreklikket (null = tom flate). */
  ctx: { x: number; y: number; p: { x: number; y: number }; on: boolean; id?: string | null } | null
  viewMenu: boolean
  layoutMode: string
  customLayout: ColumnLayout | null
  lcOpen: boolean
  lcDraft: { cols: PanelKey[][]; tabs: boolean[] } | null
  colTab: Record<number, PanelKey>
  addColor: string | null
  dropOn: string | null
  backupBusy: boolean
  sharedReady: boolean
  sharedExists: boolean
  picker: Picker
  /** Øker når et bilde er lastet (miniatyrer i panelet tegnes på nytt). */
  tick: number
  /** Fonten som forhåndsvises på lerretet mens musen holdes over den i fontpopupen (lagres aldri). */
  fontPreview: { id: string; font: FontEntry } | null
}

export interface Deps {
  /** Livets Ord-standardene («Kveldsbibelskole») bare for menigheter som fantes før (churches.legacy_defaults). Standard: ja. */
  legacyDefaults?: boolean
  images: ImageCache
  renderer: Renderer
  /** Kategorier og maler i brukerens database. */
  repo: {
    loadCats(): Promise<Category[] | null>
    saveCats(c: readonly Category[]): Promise<void>
    listTpls(): Promise<Template[]>
    saveTpls(t: readonly Template[]): Promise<Template[]>
    /** S-P-03: hva siste lagring møtte fra andre faner (valgfritt; null = vanlig lagring). */
    takeReport?(): ThumbReport | null
    catsAfterMerge?(): Promise<Category[] | null>
    /** Standardkategoriene som vises når ingenting er lagret (grunnlaget for sammenslåing ved første lagring). */
    assumeCats?(cats: readonly Category[]): void
    resolveConflicts?(c: ThumbReport['conflicts'], choice: 'both' | 'mine' | 'theirs'): Promise<Map<string, string>>
    watch?(fn: (m: ThumbRemote) => void): () => void
    changedElsewhere?(): Promise<boolean>
    /** Malen slik den sist ble lest eller lagret (ikke det som venter på lagring). */
    savedOf?(id: string): { doc: Doc; name: string } | null
  }
  /** Åpner filvelgeren for et nytt bilde. */
  pickFile(target: AddTarget): void
  /** Legger et bilde i Dine medier. → kilde `m:<id>`. */
  putImage(file: Blob, name: string): Promise<string>
  /** Fjerner bakgrunnen (AI) og lagrer resultatet som ny versjon. → ny kilde. */
  // «Finjuster utklippet» (felles maskeredigering): åpne original + maske, lagre ny versjon, velg objekt med AI
  maskEdit?: {
    open(orig: string, cut: string): Promise<{ image: HTMLCanvasElement; mask: Uint8ClampedArray }>
    save(orig: string, image: HTMLCanvasElement, mask: Uint8ClampedArray): Promise<string>
    select(image: HTMLCanvasElement, x: number, y: number): Promise<Uint8ClampedArray | null>
  }
  cutout(src: string, kind: 'person' | 'object', onProgress: (phase: 'model' | 'run', pct: number) => void): Promise<string>
  /** Avbryter AI-utklippet som pågår (cutout avvises med CancelledError). */
  cancelAi?(): void
  /** Henter et bilde fra en annen kilde (f.eks. menighetens filer, ch:) inn i Dine medier (m:), så AI-utklipp og finjustering virker. */
  toLocal?(src: string): Promise<string | null>
  /** «Isoler motiv …»: hele Isolate Subject i en popup med bildet; `apply` får PNG-en ved «Ferdig – sett inn». */
  isolate?(src: string, apply: (png: Blob, name: string) => void): void
  /** Menighetens felles kategorier (null uten ConnectHub). */
  shared: SharedSetup<{ cats: unknown[] }> | null
  /** Beskjed mellom faner i samme nettleser om at kategoriene (grunnoppsettene) er lagret. */
  catsBus?: { post(): void; listen(fn: () => void): () => void } | undefined
  /** Deler et lokalt bilde i Fellesmappe. → `ch:<id>`. */
  shareImage(src: string): Promise<string>
  /** Send mal til et medlem i menigheten (TB-09177E); mangler uten ConnectHub. */
  shares?: {
    available(): boolean
    peers(): Promise<Peer[]>
    send(to: string, name: string, payload: Record<string, unknown>): Promise<unknown>
    incoming(): Promise<Incoming[]>
    respond(id: string, accept: boolean): Promise<{ name: string; payload?: Record<string, unknown> }>
  }
  /** Menighetens delte maler (church_settings «thumbstudio:tpls»); null uten menighet. */
  sharedTpls?: {
    available(): boolean
    list(): Promise<SharedTpl[]>
    /** fn(liste) → ny liste, lagret på nyeste versjon (prøver igjen ved samtidige endringer). */
    mutate(fn: (l: SharedTpl[]) => SharedTpl[]): Promise<SharedTpl[]>
    /** Navnet til den som deler (vises på kortet). */
    by(): string
  }
  storage: { get(k: string): string | null; set(k: string, v: string): void }
  confirm(p: Phrase, v?: Vars): Answer
  /** Ulagrede endringer fra sist: true = hent, false = forkast, null = ikke svart (endringene skal bli liggende). Mangler den, brukes `confirm`. */
  rescue?(p: Phrase, v?: Vars): Answer
  /** Går ut med ulagrede endringer: lagre, ikke lagre eller bli. Uten den brukes `confirm`. */
  askLeave?(): Promise<'save' | 'discard' | 'stay'>
  prompt(p: Phrase, def: string): string | null | Promise<string | null>
  /** Oversatt tekst (navn på grunnoppsett o.l. som lagres). */
  t(p: Phrase, v?: Vars): string
  /** Huskes i adressen (gjenopprettes ved omlasting). */
  onLocation(loc: { cat?: string; tpl?: string; base?: string }, replace: boolean): void
  now?: () => number
}

const AUTO_KEY = 'thumbstudio.autosave'
/** Avansert modus (avanserte bildejusteringer); standardvisningen er uendret når den er av. */
const ADV_KEY = 'thumbstudio.advanced'
const LAYOUT_KEY = 'thumbstudio.layout'
const CUSTOM_KEY = 'thumbstudio.layoutCustom'
const CLIP_KEY = 'thumbstudio.clip'
/**
 * Grunnoppsett som er lagret lokalt, men ennå ikke bekreftet lagret hos menigheten: `{ church, v }` der `v` er
 * menighetsversjonen endringen bygde på. Ved oppstart beholdes da den lokale (nyere) versjonen i stedet for å bli
 * overskrevet av menighetens eldre kopi.
 */
const UNSYNCED_KEY = 'thumbstudio.catsUnsynced'
/** Sist sette versjon av menighetens kategorier (versjon og data): grunnlaget for sammenslåing ved oppstart. */
const SEEN_KEY = 'thumbstudio.catsSeen'
/** En versjon som tapte en sammenslåing og ikke fikk plass som eget grunnoppsett (tas vare på på enheten). */
const CONFLICT_KEY = 'thumbstudio.catsConflict'

/** Innholdsavtrykk av et lagret dokument (huskes per objekt; lagrede grunnoppsett byttes ut, de endres ikke på stedet). */
const sigs = new WeakMap<object, string>()
export function docSig(d: Doc): string {
  let v = sigs.get(d)
  if (v) return v
  const s = JSON.stringify(d)
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i)
    a = Math.imul(a ^ ch, 0x01000193)
    b = Math.imul(b ^ ch, 0x5bd1e995) ^ (b >>> 13)
  }
  v = (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36)
  sigs.set(d, v)
  return v
}
export const PANELS: readonly PanelKey[] = ['add', 'layers', 'canvas', 'props']
export const PRESETS: Record<string, ColumnLayout> = {
  std: { cols: [['add', 'layers'], ['canvas'], ['props']], tabs: [false, false, false] },
  cols: { cols: [['add'], ['layers'], ['canvas'], ['props']], tabs: [false, false, false, false] },
  tabs: { cols: [['add', 'layers'], ['canvas'], ['props']], tabs: [true, false, false] },
  right: { cols: [['canvas'], ['add', 'layers'], ['props']], tabs: [false, true, false] },
  mirror: { cols: [['props'], ['canvas'], ['add', 'layers']], tabs: [false, false, false] },
  side: { cols: [['canvas'], ['add', 'layers', 'props']], tabs: [false, true] },
}
export const ZOOMS = [1, 1.25, 1.5, 2, 3, 4]

export function validLayout(Lx: unknown): ColumnLayout | null {
  const o = Lx as { cols?: unknown; tabs?: unknown } | null
  if (!o || !Array.isArray(o.cols)) return null
  const cols = o.cols.slice(0, 5).map((c: unknown) => (Array.isArray(c) ? c.filter((k): k is PanelKey => PANELS.includes(k as PanelKey)) : []))
  const all = cols.flat()
  if (all.length !== 4 || PANELS.some((k) => !all.includes(k))) return null
  const tabs = Array.isArray(o.tabs) ? o.tabs : []
  return { cols, tabs: cols.map((_, i) => !!tabs[i]) }
}

/** Nye gruppemerker for kopierte lag: lag som var i samme gruppe, havner i samme nye gruppe. */
function regroup(): (g: string | null | undefined) => string | null {
  const m = new Map<string, string>()
  return (g) => {
    if (!g) return null
    const n = m.get(g) ?? uid()
    m.set(g, n)
    return n
  }
}

export function gbox(ls: readonly { x: number; y: number; w: number; h: number }[]): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const l of ls) {
    x0 = Math.min(x0, l.x)
    y0 = Math.min(y0, l.y)
    x1 = Math.max(x1, l.x + l.w)
    y1 = Math.max(y1, l.y + l.h)
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 }
}

/** Lagene i laglisten: øverst i bildet først, koblede lag rett under laget de hører til. */
export function rowOrder(d: Doc): [Layer, boolean][] {
  const rev = d.layers.slice().reverse()
  const kid = (l: Layer) => !!l.link && l.link !== l.id && d.layers.some((p) => p.id === l.link && !p.link)
  const out: [Layer, boolean][] = []
  for (const l of rev) {
    if (kid(l)) continue
    out.push([l, false])
    for (const k of rev) if (k.link === l.id && kid(k)) out.push([k, true])
  }
  return out
}

interface Drag {
  kids: { id: string; x: number; y: number }[]
  mode: 'move' | 'resize'
  id: string
  p0: { x: number; y: number }
  l0: { x: number; y: number; w: number; h: number; rot: number; type?: string }
  group: { id: string; x: number; y: number }[] | null
  h: string | null
  keep: boolean
  moved: boolean
  snap: string
  /** Malens forløp ved starten av skaleringen (formen skaleres fra det, uten avrundingsfeil). */
  paint: Paint[] | null
  /** Alt+dra: originalene blir liggende, og kopiene dras. */
  copy: boolean
}

/**
 * Thumbnail Studio: tilstand og handlinger (samme oppførsel som media-lab/src/pages/thumbnail-studio/logic.js).
 * Grensesnittet leser `state` og kaller metodene; ingen bilder eller binærdata ligger i React-tilstand.
 */
/** Skissen kunne ikke lages (vises som melding med «Prøv igjen»). */
export const PREV_ERR = 'err:'

/** En ferdig mal i det samlede biblioteket (oppsett eller designsamlingen). */
/** Usynket lokal endring av kategoriene: versjonen den bygde på, når, og kategoriene som er endret (med «før»). */
interface Unsynced { church: string; v: number; at: number; edits: Record<string, Category | null> }

/** En versjon av et grunnoppsett som tapte en konflikt og ikke fikk plass i kategorien (tas vare på på enheten). */
export interface KeptVersion { id: string; at: number; catId: string; catName: string; name: string; doc: Doc }

export interface ReadyTpl { id: string; key: string; name: string; desc: string; cat: string; order: number; doc: () => Doc; lib?: LibTemplate }

export class ThumbController {
  readonly state: Store<State>
  private d: Deps
  private alive = true
  private lastKey: string | null = null
  private lastAt = 0
  private pendLink: string | null = null
  private drag: Drag | null = null
  private clip: { layers: Layer[]; stamp?: string } | null = null
  /** Hvor mange ganger det samme er limt inn i det som er åpent (hver kopi forskyves litt mer). */
  private pasted = { key: '-', n: 0 }
  private msgTimer: ReturnType<typeof setTimeout> | undefined
  private autoTimer: ReturnType<typeof setTimeout> | undefined
  private autoBusy = false
  private autoWarned = false
  private sharedTimer: ReturnType<typeof setTimeout> | undefined
  private refMap = new Map<string, string>()
  private sizeKey = ''
  private expCache: { key: string; b: Blob; doc: Doc } | null = null
  private pfCat: Category | null = null
  private pf: { colors: string[]; fonts: string[] } = { colors: [], fonts: [] }
  private bmCat: Category | null = null
  private bm: Record<string, Layer> = {}
  private pendFile: Blob | null = null
  private offImg: (() => void) | null = null
  private offStyled: (() => void) | null = null
  private unwatch: (() => void) | null = null
  /** Siste persistTpls feilet (QL-03). */
  private persistFailed = false
  private stopShared: (() => void) | null = null
  private offBus: (() => void) | null = null
  private now: () => number
  private quiet = false
  private lastLoc = ''

  /** Grunnoppsettene som tilbys: «Kveldsbibelskole» bare med Livets Ord-standardene. */
  baseKeys(): BaseKey[] {
    return BASE_KEYS.filter((b) => b !== 'kbs' || this.d.legacyDefaults !== false)
  }

  constructor(deps: Deps) {
    this.d = deps
    this.now = deps.now ?? Date.now
    this.offBus = deps.catsBus?.listen(() => void this.reloadCats()) ?? null
    const st = deps.storage
    const lm = st.get(LAYOUT_KEY)
    const custom = (() => {
      try {
        return validLayout(JSON.parse(st.get(CUSTOM_KEY) ?? 'null'))
      } catch {
        return null
      }
    })()
    this.state = createStore<State>({
      sharedTpls: null, sharedEdit: null, keptVer: parseKept(st.get('thumbstudio.keptver')), inbox: [], sendFor: null,
      ready: false, view: 'home', cats: [], tpls: [], catId: null, editCats: false, doc: null, tplId: null, tplName: '', dirty: false, tsConflict: null,
      baseEdit: false, layoutId: 'main', sel: null, multi: [], barSel: null, hist: [], fut: [], gx: [], gy: [], msg: null, ai: null, maskEdit: null,
      exp: false, expRes: '1080', expFmt: 'png', expT: false, expBusy: false, expSize: null, save: false, logoOpen: false, shapeOpen: false,
      libOpen: false, busyImg: false, zoom: 1, cropId: null, cropBox: { cL: 0, cT: 0, cR: 0, cB: 0 }, narrow: false,
      autoSave: st.get(AUTO_KEY) === '1', adv: st.get(ADV_KEY) === '1', autoAt: '', newOpen: false, newMode: 'new', newPal: 'default', newCustom: null, libCat: LIB_CATS[0], lib: null, palOpen: false, previews: {}, kept: [],
      ctx: null, viewMenu: false, layoutMode: lm === 'custom' && !custom ? 'std' : (lm ?? 'std'), customLayout: custom, lcOpen: false,
      lcDraft: null, colTab: {}, addColor: null, dropOn: null, backupBusy: false, sharedReady: false, sharedExists: false, picker: null, tick: 0, fontPreview: null,
    })
    let bt: ReturnType<typeof setTimeout> | undefined
    this.offImg = deps.images.onLoad(() => {
      clearTimeout(bt)
      bt = setTimeout(() => this.alive && this.set((s) => ({ tick: s.tick + 1 })), 80)
    })
    // tekst med fontpopupens stil: panelet (størrelsen «Tilpass til boksen» gir) oppdateres når bildet er ferdig
    if (deps.renderer) deps.renderer.palette = () => this.profile().colors
    this.offStyled = deps.renderer?.onStyled?.(() => {
      clearTimeout(bt)
      bt = setTimeout(() => this.alive && this.set((s) => ({ tick: s.tick + 1 })), 80)
    }) ?? null
    // S-P-03: varsler fra andre faner og ved fokus
    this.unwatch = deps.repo?.watch?.((m) => void this.onRemote(m)) ?? null
  }

  get s(): State {
    return this.state.get()
  }

  private set(p: Partial<State> | ((s: State) => Partial<State> | null)) {
    this.state.set((s) => {
      const patch = typeof p === 'function' ? p(s) : p
      return patch ? { ...s, ...patch } : s
    })
    this.afterChange()
  }

  dispose(): void {
    // QL-07: ulagrede endringer tas vare på i nødlageret før editoren ryddes bort (alle veier ut)
    this.rescueNow()
    this.alive = false
    // malskissene (blob:-adresser) frigjøres når verktøyet lukkes – før ble de liggende i minnet til siden ble lastet på nytt
    for (const b of this.blobs) URL.revokeObjectURL(b)
    this.blobs = []
    this.lastPrev.clear()
    clearTimeout(this.msgTimer)
    clearTimeout(this.autoTimer)
    clearTimeout(this.sharedTimer)
    this.offImg?.()
    this.offStyled?.()
    this.unwatch?.()
    this.stopShared?.()
    this.offBus?.()
    // en lagret endring som ventet på å bli sendt til menigheten, sendes nå – før ble den forkastet, og neste åpning
    // hentet menighetens eldre grunnoppsett tilbake (og la det over det lokale)
    if (this.syncQueued) void this.syncShared()
  }

  // ---------- oppstart ----------

  async init(loc: { cat?: string; tpl?: string; base?: string }, legacyImport?: () => Promise<{ cats: Category[] | null; added: number }>): Promise<void> {
    let cats = await this.d.repo.loadCats().catch(() => null)
    let tpls = await this.d.repo.listTpls().catch(() => [] as Template[])
    if (legacyImport) {
      const r = await legacyImport().catch(() => {
        this.flash('Malene fra forrige versjon kunne ikke hentes nå. De ligger urørt og prøves igjen neste gang du åpner verktøyet.')
        return { cats: null, added: 0 }
      })
      if (r.added || (r.cats && !cats)) {
        if (r.cats && !cats) {
          cats = r.cats
          await this.d.repo.saveCats(cats).catch(() => undefined)
        }
        tpls = await this.d.repo.listTpls().catch(() => tpls)
        if (r.added) this.flash('{n} maler er hentet fra forrige versjon av Thumbnail Studio.', { n: r.added })
      }
    }
    if (!this.alive) return
    if (!cats) {
      cats = clone(DEFAULT_CATS.filter((x) => this.baseKeys().includes(x.base)))
      this.d.repo.assumeCats?.(cats)
    }
    this.set({ ready: true, cats, tpls })
    this.set({ kept: this.loadKept() })
    void this.loadInbox()
    this.restore(loc)
    void this.initShared()
  }

  private restore(loc: Loc) {
    this.quiet = true
    try {
      const c = loc.cat ? this.s.cats.find((x) => x.id === loc.cat) : null
      if (!c) return
      this.set({ view: 'cat', catId: c.id })
      if (loc.base) {
        this.editBase(loc.base)
        return
      }
      const t = loc.tpl ? this.s.tpls.find((x) => x.id === loc.tpl && x.catId === c.id) : null
      if (t) this.enterEdit(clone(t.doc), t.id, t.name)
      else void this.offerNewRescue(c.id)
    } finally {
      this.quiet = false
      this.location(true)
    }
  }

  /**
   * Nettleserens tilbake/fram: viser visningen adressen peker på (ett nivå om gangen: mal → kategori → start).
   * Ulagrede endringer lagres først når det går; ellers spørres det.
   */
  async followLocation(loc: Loc): Promise<void> {
    if (!this.s.ready || locKey(loc) === this.lastLoc) return
    if (this.s.view === 'edit' && this.s.dirty) {
      const r = await this.saveForUpdate()
      if (r === false && !await this.d.confirm('Du har endringer som ikke er lagret. Gå tilbake likevel?')) {
        this.lastLoc = ''
        this.location()
        return
      }
    }
    if (!this.alive) return
    this.set({ view: 'home', baseEdit: false, doc: null, hist: [], fut: [], sel: null, multi: [], dirty: false, exp: false, save: false, newOpen: false, cropId: null, ctx: null, picker: null })
    this.restore(loc)
  }

  /** Visningen i adressen. Hvert nivå (start, kategori, mal) er et eget steg i historikken. */
  private location(replace = false) {
    if (this.quiet) return
    const s = this.s
    const loc: Loc = s.view === 'edit' && s.catId
      ? { cat: s.catId, ...(s.baseEdit ? { base: s.layoutId || 'main' } : { tpl: s.tplId ?? 'new' }) }
      : s.view === 'cat' && s.catId ? { cat: s.catId } : {}
    const key = locKey(loc)
    if (key === this.lastLoc) return
    this.lastLoc = key
    this.d.onLocation(loc, replace)
  }

  // ---------- felles grunnoppsett (ConnectHub) ----------

  private async initShared() {
    const sh = this.d.shared
    if (!sh?.available) return
    try {
      const data = await sh.load()
      if (!this.alive) return
      // Ingen synk før menighetens versjon er hentet og forsont med det som er lagret lokalt (adoptShared). Lokale
      // lagringer gjort i mellomtiden står i merket «ikke synket» og forsones her.
      this.adoptShared(data, true)
      this.set({ sharedReady: true, sharedExists: !!data })
      this.stopShared = sh.watch()
    } catch {
      this.flash('Menighetens grunnoppsett kunne ikke hentes. Du ser ditt eget oppsett på denne enheten.')
    }
  }

  /** Menighetens kategorier som `Category[]` (samme rensing som før). */
  private churchCats(data: { cats?: unknown } | null): Category[] {
    const raw = Array.isArray(data?.cats) ? data.cats.slice(0, 30) : []
    return raw.map((c) => cleanCategory(c, () => null)).filter((c): c is Category => !!c)
  }

  /** Kategoriene i menighetens form (bare ch:-bilder, uten asset:-lag): grunnlaget for alle sammenligninger. */
  private norm(cats: readonly Category[]): Category[] {
    return this.churchCats(this.sharedData(cats))
  }

  /**
   * Menighetens versjon kommer inn (ved oppstart, fra en annen bruker, eller sammenslått av SharedSetup). Uten usynkede
   * lokale endringer gjelder den som før. Med slike: er menigheten uendret siden de ble gjort, gjelder den lokale og
   * sendes. Ellers forsones de kategori for kategori (reconcile) – bare kategoriene brukeren faktisk har endret.
   */
  private adoptShared(data: { cats?: unknown } | null, initial: boolean): void {
    const sh = this.d.shared
    const church = sh?.church?.id ?? ''
    const mark = this.unsynced()
    if (!sh || !mark || mark.church !== church) {
      if (mark) this.setUnsynced(null)
      if (data) this.applyShared(data, initial)
      if (sh && data) this.setSeen(sh.version, data)
      return
    }
    if (!data || mark.v === sh.version) {
      // ingen andre har lagret siden: den lokale versjonen er den nyeste
      this.queueSync()
      return
    }
    const theirs = this.churchCats(data)
    const theirAt = Date.parse(sh.info?.at ?? '') || 0
    const r = this.reconcile(theirs, this.s.cats, mark.edits, mark.at > theirAt)
    this.set({ cats: r.cats })
    for (const c of r.cats) {
      if (c.baseDoc) void this.d.images.loadAll(c.baseDoc)
      for (const l of c.layouts ?? []) void this.d.images.loadAll(l.doc)
    }
    if (this.s.newOpen) void this.genReady(this.shown)
    void this.d.repo.saveCats(r.cats).then(() => this.d.catsBus?.post(), () => this.flash('Klarte ikke å lagre.'))
    this.setSeen(sh.version, data)
    if (r.kept.length) this.keep(r.kept)
    // det som nå avviker fra menighetens versjon, er brukerens (forsonte) endringer: de sendes
    // (lokale kategorier med maler som ikke er delt, holdes utenfor som før)
    const edits = Object.fromEntries(Object.entries(this.editsBetween(theirs, r.cats)).filter(([id]) => id in mark.edits || theirs.some((c) => c.id === id)))
    if (Object.keys(edits).length) {
      this.setUnsynced({ church, v: sh.version, at: mark.at, edits })
      this.queueSync()
    } else this.setUnsynced(null)
    // én melding vises som vanlig; flere settes sammen, så ingen av dem skjules
    const [one] = r.notes
    if (r.notes.length === 1 && one) this.flash(one.p, one.v)
    else if (r.notes.length) this.flashRaw(r.notes.map((x) => this.d.t(x.p, x.v)).join(' '))
    else if (!initial) this.flash('Grunnoppsettet er oppdatert med endringer fra menigheten.')
  }

  /**
   * Forsoning av menighetens kategorier (`theirs`) med de lokale (`mine`). Bare kategorier i `edits` (endret lokalt
   * siden sist synk; verdien er kategorien slik den var før endringen, i menighetens form, eller null = fantes ikke):
   * - uendret hos menigheten siden «før» → den lokale gjelder;
   * - slettet hos menigheten → kategorien gjenopprettes med de lokale endringene (og brukeren får vite det);
   * - slettet lokalt, men endret hos menigheten → beholdes (og brukeren får vite det);
   * - endret begge steder → den nyeste lagringen gjelder, og hvert grunnoppsett den andre har endret ulikt, legges
   *   til som eget grunnoppsett; er det ikke plass, tas det vare på på enheten (listet på kategorisiden).
   * Alle andre kategorier er menighetens. Lokale kategorier med maler som ikke er delt ennå, beholdes som før.
   */
  private reconcile(theirs: Category[], mine: Category[], edits: Record<string, Category | null>, mineWins: boolean): { cats: Category[]; kept: KeptVersion[]; notes: { p: Phrase; v?: Vars }[] } {
    const notes: { p: Phrase; v?: Vars }[] = []
    const kept: KeptVersion[] = []
    const ids = new Set(theirs.map((c) => c.id))
    const out: Category[] = theirs.slice()
    for (const c of mine) if (!ids.has(c.id) && !(c.id in edits) && this.s.tpls.some((t) => t.catId === c.id)) out.push(c)
    const docsOf = (c: Category) => [{ id: 'main', name: c.baseName || this.d.t('Grunnoppsett'), doc: c.baseDoc ?? null }, ...(c.layouts ?? []).map((l) => ({ id: l.id, name: l.name, doc: l.doc }))]
    const docIn = (c: Category | null | undefined, id: string) => (c ? (docsOf(c).find((x) => x.id === id)?.doc ?? null) : null)
    const eq = (a: unknown, b: unknown) => same(a ?? null, b ?? null)
    let copies = 0
    for (const id of Object.keys(edits)) {
      const B = edits[id] ?? null
      const Mo = mine.find((c) => c.id === id) ?? null
      const M = Mo ? (this.norm([Mo])[0] ?? null) : null
      const T = theirs.find((c) => c.id === id) ?? null
      const at = out.findIndex((c) => c.id === id)
      if (!Mo && !T) continue
      if (!Mo && T) {
        // slettet her: står ved lag hvis menigheten ikke har endret kategorien siden
        if (B && eq(T, B)) out.splice(at, 1)
        else notes.push({ p: 'Kategorien «{name}» ble ikke slettet, fordi en annen i menigheten har endret den.', v: { name: T.name } })
        continue
      }
      if (Mo && !T) {
        out.push(Mo)
        if (B) notes.push({ p: 'Kategorien «{name}» var slettet av en annen i menigheten, men du hadde endringer i den som ikke var sendt. Den er gjenopprettet med endringene dine. Slett den igjen hvis den ikke skal være med.', v: { name: Mo.name } })
        continue
      }
      if (!Mo || !M || !T) continue
      if (eq(M, T) || (B && eq(T, B))) {
        out[at] = Mo
        continue
      }
      if (B && eq(M, B)) continue
      // endret begge steder: den nyeste gjelder, og den andres avvikende grunnoppsett tas vare på
      const winner = mineWins ? Mo : T
      const loserN = mineWins ? T : M
      const loserO = mineWins ? T : Mo
      const winN = mineWins ? M : T
      const label = this.d.t(mineWins ? 'menighetens versjon' : 'din versjon')
      const extra: { id: string; name: string; doc: Doc }[] = []
      for (const ld of docsOf(loserN)) {
        if (!ld.doc) continue
        if (eq(ld.doc, docIn(winN, ld.id))) continue
        if (B && eq(ld.doc, docIn(B, ld.id))) continue
        extra.push({ id: 'l' + uid(), name: `${ld.name} (${label})`.slice(0, 40), doc: clone(docIn(loserO, ld.id) ?? ld.doc) })
      }
      const room = Math.max(0, 4 - (winner.layouts ?? []).length)
      const fit = extra.slice(0, room)
      for (const e of extra.slice(room)) kept.push({ id: uid(), at: this.now(), catId: id, catName: winner.name, name: e.name, doc: e.doc })
      copies += fit.length
      out[at] = fit.length ? { ...winner, layouts: [...(winner.layouts ?? []), ...fit] } : winner
    }
    if (copies) notes.push({ p: 'Grunnoppsettet ble endret både her og av andre i menigheten. Endringene er slått sammen: den nyeste lagringen gjelder, og den andre versjonen er lagt til som eget grunnoppsett i kategorien ({n}).', v: { n: copies } })
    if (kept.length) notes.push({ p: '{n} versjoner av grunnoppsettet fikk ikke plass i kategorien. De er tatt vare på på denne enheten og står under «Tatt vare på» på kategorisiden.', v: { n: kept.length } })
    return { cats: out, kept, notes }
  }

  /** Kategoriene som avviker mellom `base` (menighetens form) og `cats`, med versjonen fra `base` (null = fantes ikke). */
  private editsBetween(base: Category[], cats: readonly Category[]): Record<string, Category | null> {
    const n = this.norm(cats)
    const out: Record<string, Category | null> = {}
    for (const c of n) {
      const b = base.find((x) => x.id === c.id) ?? null
      if (!b || !same(b, c)) out[c.id] = b
    }
    for (const b of base) if (!n.some((c) => c.id === b.id)) out[b.id] = b
    return out
  }

  /** Nyere felles kategorier fra menigheten (egne kategorier med maler beholdes til de deles). */
  applyShared(data: { cats?: unknown }, initial: boolean, merged = false): void {
    void merged
    // usynkede lokale endringer (også når SharedSetup har slått sammen ved samtidig lagring): forsones, legges ikke over
    if (!initial && this.unsynced()) return this.adoptShared(data, false)
    const shared = this.churchCats(data)
    const ids = new Set(shared.map((c) => c.id))
    const keep = this.s.cats.filter((c) => !ids.has(c.id) && this.s.tpls.some((t) => t.catId === c.id))
    const cats = shared.concat(keep)
    for (const c of cats) {
      if (c.baseDoc) void this.d.images.loadAll(c.baseDoc)
      for (const l of c.layouts ?? []) void this.d.images.loadAll(l.doc)
    }
    this.set({ cats })
    // «Ny mal» står åpen: grunnoppsett som er endret, får ny skisse straks (nøkkelen følger innholdet)
    if (this.s.newOpen) void this.genReady(this.shown)
    void this.d.repo.saveCats(cats).catch(() => undefined)
    if (!initial) this.flash('Grunnoppsettet er oppdatert med endringer fra menigheten.')
  }

  // ---------- versjoner som ble tatt vare på ved en konflikt ----------

  /** Tatt vare på (fikk ikke plass som eget grunnoppsett) for en kategori. */
  keptOf(catId: string | null): KeptVersion[] {
    return this.s.kept.filter((k) => k.catId === catId)
  }

  private keep(list: KeptVersion[]): void {
    const all = [...this.s.kept, ...list]
    this.set({ kept: all })
    this.saveKept(all)
  }

  private saveKept(all: KeptVersion[]): void {
    try {
      this.d.storage.set(CONFLICT_KEY, JSON.stringify(all))
    } catch {
      this.flash('Klarte ikke å lagre. Lagringsplassen kan være full.')
    }
  }

  private loadKept(): KeptVersion[] {
    try {
      const r = JSON.parse(this.d.storage.get(CONFLICT_KEY) || '[]') as unknown
      if (!Array.isArray(r)) return []
      const out: KeptVersion[] = []
      for (const x of r as Record<string, unknown>[]) {
        // eldre form (e70fbd6): hele kategorier som tapte – hvert grunnoppsett blir én oppføring
        if (x && typeof x.id === 'string' && 'base' in x && !('catId' in x)) {
          const c = cleanCategory(x, () => null)
          if (!c) continue
          if (c.baseDoc) out.push({ id: uid(), at: 0, catId: c.id, catName: c.name, name: c.baseName || this.d.t('Grunnoppsett'), doc: c.baseDoc })
          for (const l of c.layouts ?? []) out.push({ id: uid(), at: 0, catId: c.id, catName: c.name, name: l.name, doc: l.doc })
          continue
        }
        const doc = cleanDoc(x?.doc, () => null)
        if (x && typeof x.id === 'string' && typeof x.catId === 'string' && doc) out.push({ id: x.id, at: Number(x.at) || 0, catId: x.catId, catName: String(x.catName ?? ''), name: String(x.name ?? ''), doc })
      }
      return out
    } catch {
      return []
    }
  }

  /** Legger en versjon som ble tatt vare på, inn igjen som eget grunnoppsett i kategorien. */
  restoreKept(k: KeptVersion): void {
    const c = this.s.cats.find((x) => x.id === k.catId)
    if (!c) {
      this.flash('Kategorien finnes ikke lenger. Lag en ny kategori, så kan du legge versjonen inn der.')
      return
    }
    if ((c.layouts ?? []).length >= 4) {
      this.flash('Høyst 5 grunnoppsett per kategori. Slett et først.')
      return
    }
    void this.persistCats(this.s.cats.map((x) => (x.id === c.id ? { ...x, layouts: [...(x.layouts ?? []), { id: 'l' + uid(), name: k.name.slice(0, 40), doc: clone(k.doc) }] } : x))).then((ok) => {
      if (!ok) return
      const rest = this.s.kept.filter((x) => x.id !== k.id)
      this.set({ kept: rest })
      this.saveKept(rest)
      this.flash('Versjonen er lagt til som eget grunnoppsett i kategorien.')
    })
  }

  async dropKept(k: KeptVersion): Promise<void> {
    if (!await this.d.confirm('Slette den lagrede versjonen «{name}»? Den kan ikke hentes tilbake.', { name: k.name })) return
    const rest = this.s.kept.filter((x) => x.id !== k.id)
    this.set({ kept: rest })
    this.saveKept(rest)
  }

  private sharedDoc(doc: Doc | null | undefined): Doc | null {
    if (!doc) return null
    const ok = (v: string | null | undefined) => (typeof v === 'string' && v.startsWith('ch:') ? v : null)
    const d = clone(doc)
    d.layers = d.layers.filter((l) => !(l.type === 'image' && l.src?.startsWith('asset:'))).map((l) => (l.type === 'image' && (l.src || l.orig) ? { ...l, src: ok(l.src), orig: null } : l.type === 'text' && l.fillSrc ? { ...l, fillSrc: ok(l.fillSrc) } : l))
    d.bg = { ...d.bg, src: ok(d.bg.src), orig: null }
    return d
  }

  sharedData(cats: readonly Category[]): { cats: unknown[] } {
    return {
      cats: cats.map((c) => ({
        id: c.id, name: c.name, desc: c.desc || '', base: c.base, baseDoc: this.sharedDoc(c.baseDoc), baseName: c.baseName ?? '',
        defaultLayout: c.defaultLayout ?? '', layouts: (c.layouts ?? []).map((l) => ({ id: l.id, name: l.name, doc: this.sharedDoc(l.doc) })),
      })),
    }
  }

  /** Lokale bilder i grunnoppsettene lastes opp til Fellesmappe og erstattes med referanser. */
  /** Et dokument klart for menigheten: lokale bilder lastes opp én gang (refMap) og byttes med «ch:»-referanser. */
  private async churchDoc(doc: Doc): Promise<Doc> {
    const conv = async (v: string): Promise<string> => {
      if (!v.startsWith('m:') && !v.startsWith('db:')) return v
      const have = this.refMap.get(v)
      if (have) return have
      const ref = await this.d.shareImage(v)
      this.refMap.set(v, ref)
      return ref
    }
    const d = clone(doc)
    for (const l of d.layers) {
      if (l.type === 'image' && l.src && !l.src.startsWith('ch:') && !l.src.startsWith('asset:')) { l.src = await conv(l.src); l.orig = null }
      if (l.type === 'text' && l.fillSrc && !l.fillSrc.startsWith('ch:')) l.fillSrc = await conv(l.fillSrc)
    }
    if (d.bg.src && !d.bg.src.startsWith('ch:')) d.bg = { ...d.bg, src: await conv(d.bg.src), orig: null }
    return this.sharedDoc(d) ?? d
  }

  // ---------- send mal til et medlem (TB-09177E) ----------

  sharesOn(): boolean {
    return !!this.d.shares?.available()
  }

  async loadInbox(): Promise<void> {
    const S = this.d.shares
    if (!S?.available()) return
    try {
      const l = await S.incoming()
      if (this.alive) this.set({ inbox: l })
    } catch {
      // ikke tilgjengelig (f.eks. uten menighet) – ingenting vises
    }
  }

  async openSend(t: Template): Promise<void> {
    const S = this.d.shares
    if (!S?.available()) return
    this.set({ sendFor: { tpl: t, peers: null, busy: false } })
    try {
      const peers = await S.peers()
      if (this.alive && this.s.sendFor?.tpl.id === t.id) this.set({ sendFor: { tpl: t, peers, busy: false } })
    } catch {
      if (this.alive) this.set({ sendFor: null })
      this.flash('Klarte ikke å hente medlemmene. Prøv igjen.')
    }
  }

  closeSend(): void {
    if (!this.s.sendFor?.busy) this.set({ sendFor: null })
  }

  /** Sender en kopi av malen; bildene ligger i menighetens filer, så mottakeren ser dem. */
  async sendTo(peer: Peer): Promise<void> {
    const S = this.d.shares
    const sf = this.s.sendFor
    if (!S?.available() || !sf || sf.busy) return
    this.set({ sendFor: { ...sf, busy: true } })
    try {
      const doc = await this.churchDoc(sf.tpl.doc)
      const thumb = await this.d.renderer.snapshot(doc, 240, false).catch(() => '')
      await S.send(peer.id, sf.tpl.name, { doc, thumb, catId: sf.tpl.catId })
      if (this.alive) this.set({ sendFor: null })
      this.flash('Malen er sendt til {name}. Vedkommende får et varsel og kan godta eller avslå.', { name: peer.name })
    } catch {
      if (this.alive) this.set({ sendFor: { ...sf, busy: false } })
      this.flash('Malen kunne ikke sendes. Prøv igjen.')
    }
  }

  /** ✓ godta: malen legges blant dine maler (i samme kategori hvis den finnes). ✕ avslå: avsenderen får beskjed. */
  async respondShare(it: Incoming, accept: boolean): Promise<void> {
    const S = this.d.shares
    if (!S?.available()) return
    const cat0 = this.s.cats[0]?.id ?? null
    if (accept && cat0 && this.tplsOf(this.s.catId ?? cat0).length >= MAX_TPL && this.s.cats.every((k) => this.tplsOf(k.id).length >= MAX_TPL)) {
      this.flash('Alle kategoriene har 5 maler. Slett en mal før du godtar.')
      return
    }
    try {
      const r = await S.respond(it.id, accept)
      if (this.alive) this.set({ inbox: this.s.inbox.filter((x) => x.id !== it.id) })
      if (!accept) {
        this.flash('Malen er avslått.')
        return
      }
      const p = r.payload ?? {}
      const doc = cleanDoc(p.doc, () => null)
      if (!doc) throw new Error('doc')
      const want = typeof p.catId === 'string' ? p.catId : ''
      const ok = (id: string) => this.s.cats.some((k) => k.id === id) && this.tplsOf(id).length < MAX_TPL
      const catId = ok(want) ? want : this.s.cats.find((k) => ok(k.id))?.id
      if (!catId) throw new Error('full')
      const t: Template = { id: 'new-' + uid(), catId, name: String(r.name || it.name).slice(0, 60), doc, thumb: typeof p.thumb === 'string' ? p.thumb : '', updated: this.now() }
      await this.persistTpls([...this.s.tpls, t])
      this.flash('Malen «{name}» er lagt til blant dine maler.', { name: t.name })
    } catch {
      this.flash('Klarte ikke å hente malen. Prøv igjen.')
      void this.loadInbox()
    }
  }

  // ---------- maler delt med menigheten (TB-A43E52) ----------

  sharedTplsOn(): boolean {
    return !!this.d.sharedTpls?.available()
  }

  async loadSharedTpls(): Promise<void> {
    const S = this.d.sharedTpls
    if (!S?.available()) return
    try {
      const l = await S.list()
      if (this.alive) this.set({ sharedTpls: l })
    } catch {
      // vises ikke; prøves igjen neste gang kategorien åpnes
    }
  }

  /** «Del med menigheten»: kopi av malen (bildene i menighetens filer). Den personlige malen beholdes. */
  async publishTpl(t: Template): Promise<void> {
    const S = this.d.sharedTpls
    if (!S?.available()) return
    try {
      const doc = await this.churchDoc(t.doc)
      const thumb = await this.d.renderer.snapshot(doc, 240, false).catch(() => '')
      // L6: `src` = din mal; deles den igjen, blir det en ny versjon av den delte malen i stedet for en kopi til
      const e: SharedTpl = { id: 's' + uid(), catId: t.catId, name: t.name, doc, thumb, by: S.by(), updated: this.now(), ver: 1, src: t.id }
      let again = false
      const l = await S.mutate((list) => {
        const r = publishInto(list, e, this.now(), 40)
        again = r.again
        return r.list
      })
      if (this.alive) this.set({ sharedTpls: l })
      this.flash(again ? 'Malen var delt fra før. Menigheten har fått en ny versjon av den.' : 'Malen er delt med menigheten. Alle medlemmer kan hente og redigere den.')
    } catch (x) {
      this.flash((x as Error)?.message === 'full' ? 'Menigheten har 40 delte maler, som er maks. Slett en først.' : 'Malen kunne ikke deles. Prøv igjen.')
    }
  }

  /** Åpne en delt mal: endringer lagres for menigheten med «Oppdater for menigheten», eller privat som egen mal. */
  openSharedTpl(e: SharedTpl): void {
    this.enterEdit(clone(e.doc), null, e.name)
    this.set({ sharedEdit: { id: e.id, name: e.name } })
  }

  async updateSharedTpl(): Promise<void> {
    const S = this.d.sharedTpls
    const se = this.s.sharedEdit
    const cur = this.s.doc
    if (!S?.available() || !se || !cur) return
    try {
      const doc = await this.churchDoc(cur)
      const thumb = await this.d.renderer.snapshot(doc, 240, false).catch(() => '')
      const name = String(this.s.tplName || '').trim().slice(0, 60) || se.name
      const l = await S.mutate((list) => {
        if (!list.some((x) => x.id === se.id)) throw new Error('missing')
        return list.map((x) => (x.id === se.id ? bump(x, { name, doc, thumb, by: S.by() || x.by }, this.now()) : x))
      })
      if (this.alive) this.set({ sharedTpls: l, sharedEdit: { id: se.id, name }, dirty: false })
      this.flash('Malen er oppdatert for menigheten.')
    } catch (x) {
      this.flash((x as Error)?.message === 'missing' ? 'Malen finnes ikke lenger hos menigheten (den kan være slettet). Lagre den som egen mal.' : 'Malen kunne ikke oppdateres. Prøv igjen.')
    }
  }

  /** «Hent som egen mal»: kopi blant dine personlige maler i kategorien. */
  fetchSharedTpl(e: SharedTpl): boolean {
    if (this.tplsOf(e.catId).length >= MAX_TPL) {
      this.flash('Maks 5 maler per kategori. Slett en mal for å lage en ny.')
      return false
    }
    // kopien husker den delte malen og versjonen (L6: «Ny versjon finnes»)
    const n: Template = { id: 'new-' + uid(), catId: e.catId, name: e.name, doc: clone(e.doc), thumb: e.thumb, updated: this.now(), from: originOf(e) }
    void this.persistTpls([...this.s.tpls, n])
    this.flash('Malen er hentet som din egen mal.')
    return true
  }

  /** «Ny versjon finnes» (L6): den delte malen en egen mal er hentet fra, når den har en nyere versjon som ikke er skjult. */
  newerOf(t: Pick<Template, 'id' | 'from'>): SharedTpl | null {
    return newerFor(t.from, this.s.sharedTpls, this.s.keptVer[t.id])
  }

  /** «Behold»: malen beholdes som den er, og meldingen skjules for denne versjonen. */
  keepVersion(t: Pick<Template, 'id' | 'from'>): void {
    const e = this.newerOf(t)
    if (!e) return
    const keptVer = { ...this.s.keptVer, [t.id]: e.ver ?? 1 }
    this.d.storage.set('thumbstudio.keptver', JSON.stringify(keptVer))
    this.set({ keptVer })
  }

  /** «Oppdater»: henter den nye versjonen som en ny egen mal. Den gamle beholdes uendret (meldingen skjules på den). */
  updateCopy(t: Pick<Template, 'id' | 'from'>): void {
    const e = this.newerOf(t)
    if (!e) return
    if (this.fetchSharedTpl(e)) this.keepVersion(t)
  }

  async delSharedTpl(e: SharedTpl): Promise<void> {
    const S = this.d.sharedTpls
    if (!S?.available() || !await this.d.confirm('Slette den delte malen «{name}» for hele menigheten?', { name: e.name })) return
    try {
      const l = await S.mutate((list) => list.filter((x) => x.id !== e.id))
      if (this.alive) this.set({ sharedTpls: l })
    } catch {
      this.flash('Malen kunne ikke slettes. Prøv igjen.')
    }
  }

  /**
   * Lokale bilder (m:, db:) i grunnoppsettene lastes opp til menighetens filer én gang (refMap), og referansene byttes
   * ut i de GJELDENDE kategoriene etter opplastingen. Før ble resultatet bygd på kategoriene fra da opplastingen startet,
   * så et grunnoppsett brukeren lagret mens bildene ble lastet opp, ble overskrevet av den eldre versjonen.
   */
  private async uploadLocalRefs(cats: Category[]): Promise<Category[]> {
    const local = (v: string | null | undefined): v is string => !!v && (v.startsWith('m:') || v.startsWith('db:'))
    const refsOf = (doc: Doc | null | undefined): string[] => {
      if (!doc) return []
      const out: string[] = []
      for (const l of doc.layers) {
        if (l.type === 'image' && local(l.src)) out.push(l.src)
        if (l.type === 'text' && local(l.fillSrc)) out.push(l.fillSrc)
      }
      if (local(doc.bg.src)) out.push(doc.bg.src)
      return out
    }
    for (const c of cats) {
      for (const v of [...refsOf(c.baseDoc), ...(c.layouts ?? []).flatMap((l) => refsOf(l.doc))]) {
        if (this.refMap.has(v)) continue
        const ref = await this.d.shareImage(v)
        this.refMap.set(v, ref)
        await this.d.images.load(ref)
      }
    }
    // referansene settes inn i kategoriene slik de er NÅ (et dokument uten noe å bytte beholdes uendret)
    let changed = false
    const has = (v: string | null | undefined): v is string => local(v) && this.refMap.has(v)
    const swap = (doc: Doc | null | undefined): Doc | null => {
      if (!doc) return doc ?? null
      if (!doc.layers.some((l) => (l.type === 'image' && has(l.src)) || (l.type === 'text' && has(l.fillSrc))) && !has(doc.bg.src)) return doc
      changed = true
      const d = clone(doc)
      for (const l of d.layers) {
        if (l.type === 'image' && has(l.src)) {
          l.src = this.refMap.get(l.src) as string
          l.orig = null
        }
        if (l.type === 'text' && has(l.fillSrc)) l.fillSrc = this.refMap.get(l.fillSrc) as string
      }
      if (has(d.bg.src)) d.bg = { ...d.bg, src: this.refMap.get(d.bg.src) as string, orig: null }
      return d
    }
    const out = this.s.cats.map((c) => {
      const baseDoc = swap(c.baseDoc)
      const layouts = c.layouts?.map((l) => ({ ...l, doc: swap(l.doc) ?? l.doc }))
      return { ...c, baseDoc, ...(layouts ? { layouts } : {}) }
    })
    if (!changed) return this.s.cats
    this.set({ cats: out })
    await this.d.repo.saveCats(out).then(() => this.d.catsBus?.post(), () => undefined)
    return out
  }

  /**
   * En lokal endring av kategoriene (grunnoppsett) skal til menigheten. Merket «ikke synket» skrives FØR den lokale
   * lagringen (og dermed før «lagret» vises), med menighetsversjonen endringen bygger på: den kjente versjonen når
   * menighetens versjon er hentet, ellers den sist sette (eller -1 = ukjent). Merket overlever lukking og omlasting.
   */
  private markUnsynced(before: readonly Category[], after: readonly Category[]): void {
    const sh = this.d.shared
    if (!sh?.available) return
    const church = sh.church?.id ?? ''
    const old = this.unsynced()
    const m = old && old.church === church ? old : null
    const seen = this.seen()
    const known = seen && seen.church === church ? this.churchCats(seen.data) : null
    // «før» for en kategori: menighetens sist sette versjon (hvis kjent), ellers slik den var lokalt før endringen
    const nb = this.norm(before)
    const na = this.norm(after)
    const edits = { ...(m?.edits ?? {}) }
    for (const id of new Set([...nb.map((c) => c.id), ...na.map((c) => c.id)])) {
      if (id in edits) continue
      const b = nb.find((c) => c.id === id) ?? null
      const a = na.find((c) => c.id === id) ?? null
      if (b && a && same(a, b)) continue
      edits[id] = known ? (known.find((c) => c.id === id) ?? null) : b
    }
    const v = m ? m.v : this.s.sharedReady ? sh.version : seen && seen.church === church ? seen.v : -1
    this.setUnsynced({ church, v, at: this.now(), edits })
  }

  /** Endringen er lagret lokalt; den sendes til menigheten etter en kort pause (raske endringer samles). */
  private queueShared() {
    const sh = this.d.shared
    if (!sh) return
    this.syncSeq++
    // menighetens versjon hentes fortsatt: merket er skrevet, og initShared tar det når hentingen er ferdig
    if (!this.s.sharedReady) return
    this.queueSync()
  }

  private queueSync() {
    clearTimeout(this.sharedTimer)
    this.syncQueued = true
    this.sharedTimer = setTimeout(() => void this.syncShared(), 900)
  }

  /** Sender kategoriene (med grunnoppsettene) til menigheten. */
  private async syncShared(): Promise<void> {
    const sh = this.d.shared
    if (!sh) return
    this.syncQueued = false
    clearTimeout(this.sharedTimer)
    const seq = this.syncSeq
    let cats = this.s.cats
    try {
      cats = await this.uploadLocalRefs(cats)
    } catch {
      this.flash('Et bilde i grunnoppsettet kunne ikke deles. Det vises bare på denne enheten.')
    }
    const first = !sh.exists
    const data = this.sharedData(cats)
    const ok = await sh.save(data, 0)
    if (ok) {
      this.setSeen(sh.version, sh.base ?? data)
      const m = this.unsynced()
      // ingen nyere endring i mellomtiden: menigheten har den nyeste versjonen. Ellers bygger de nyere endringene nå på
      // versjonen vi nettopp lagret (før: merket sto på den gamle versjonen, og neste oppstart la menighetens over).
      if (seq === this.syncSeq) this.setUnsynced(null)
      else if (m) this.setUnsynced({ ...m, v: sh.version, edits: this.editsBetween(this.norm(cats), this.s.cats) })
    }
    if (ok && first && sh.exists) {
      this.set({ sharedExists: true })
      this.flash('Grunnoppsettet er nå felles for menigheten. Andre i menigheten ser endringene.')
    }
  }

  private syncQueued = false
  private syncSeq = 0

  private unsynced(): Unsynced | null {
    try {
      const r = JSON.parse(this.d.storage.get(UNSYNCED_KEY) || 'null') as { church?: unknown; v?: unknown; at?: unknown; edits?: unknown } | null
      if (!r || typeof r.church !== 'string' || typeof r.v !== 'number') return null
      // eldre merke uten «edits» (e70fbd6): alle lokale kategorier regnes som endret, med ukjent «før»
      const edits: Record<string, Category | null> = {}
      if (r.edits && typeof r.edits === 'object') {
        for (const [id, c] of Object.entries(r.edits as Record<string, unknown>)) edits[id] = c ? cleanCategory(c, () => null) : null
      } else for (const c of this.s.cats) edits[c.id] = null
      return { church: r.church, v: r.v, at: typeof r.at === 'number' ? r.at : 0, edits }
    } catch {
      return null
    }
  }

  private setUnsynced(m: Unsynced | null): void {
    this.d.storage.set(UNSYNCED_KEY, m ? JSON.stringify(m) : '')
  }

  /** Sist sette versjon hos menigheten (versjon og data), grunnlaget for sammenslåing ved oppstart. */
  private seen(): { church: string; v: number; data: { cats?: unknown } } | null {
    try {
      const r = JSON.parse(this.d.storage.get(SEEN_KEY) || 'null') as { church?: unknown; v?: unknown; data?: unknown } | null
      return r && typeof r.church === 'string' && typeof r.v === 'number' && r.data && typeof r.data === 'object' ? { church: r.church, v: r.v, data: r.data as { cats?: unknown } } : null
    } catch {
      return null
    }
  }

  private setSeen(v: number, data: { cats?: unknown }): void {
    try {
      this.d.storage.set(SEEN_KEY, JSON.stringify({ church: this.d.shared?.church?.id ?? '', v, data }))
    } catch {
      // full lagringsplass: sammenslåing ved oppstart får da ukjent grunnlag (alt som er ulikt, regnes som endret)
    }
  }

  // ---------- meldinger og lagring ----------

  flash(p: Phrase, v?: Vars): void {
    this.set({ msg: v ? { p, v } : { p } })
    clearTimeout(this.msgTimer)
    this.msgTimer = setTimeout(() => this.alive && this.set({ msg: null }), 4200)
  }

  /** Ferdig oversatt melding (f.eks. fra felles grunnoppsett). */
  flashRaw(text: string): void {
    this.set({ msg: { p: text, raw: true } })
    clearTimeout(this.msgTimer)
    this.msgTimer = setTimeout(() => this.alive && this.set({ msg: null }), 4200)
  }

  cat(): Category | null {
    return this.s.cats.find((c) => c.id === this.s.catId) ?? null
  }

  tplsOf(id: string | null): Template[] {
    return this.s.tpls.filter((t) => t.catId === id)
  }

  private persistCats(cats: Category[]): Promise<boolean> {
    // merket «ikke synket» skrives før den lokale lagringen, så en lukking/omlasting aldri mister endringen stille
    this.markUnsynced(this.s.cats, cats)
    this.set({ cats })
    if (this.s.newOpen) void this.genReady(this.shown)
    this.queueShared()
    return this.d.repo.saveCats(cats).then(
      async () => {
        this.catsUnsaved = false
        this.d.catsBus?.post()
        // S-P-03: kategoriene var også endret i en annen fane: begge tatt med
        const merged = await this.d.repo.catsAfterMerge?.()
        if (merged && this.alive) {
          const rep = this.d.repo.takeReport?.()
          this.set({ cats: merged })
          if (this.s.newOpen) void this.genReady(this.shown)
          this.flash(rep?.cats.some((x) => x) ? 'Kategorier var også endret i en annen fane. Dine endringer er brukt der begge endret det samme.' : 'Endringer fra en annen fane er tatt med.')
        }
        return true
      },
      () => {
        this.catsUnsaved = true
        this.flash('Klarte ikke å lagre.')
        return false
      },
    )
  }

  /** Siste lagring av kategoriene feilet: endringene finnes bare her, og en ny lesing må ikke erstatte dem. */
  private catsUnsaved = false

  /** En annen fane har lagret kategoriene (grunnoppsett): les dem på nytt, så skisse og «Ny mal» følger med. */
  private async reloadCats(): Promise<void> {
    if (this.catsUnsaved) return
    const before = this.s.cats
    const cats = await this.d.repo.loadCats().catch(() => null)
    if (!this.alive || !cats || !this.s.ready) return
    // endret her mens lesingen pågikk: den lagringen slår sammen begge fanenes endringer (repo.saveCats)
    if (this.s.cats !== before || this.catsUnsaved) return
    this.set({ cats })
    if (this.s.newOpen) void this.genReady(this.shown)
  }

  private async persistTpls(tpls: Template[]): Promise<Template[]> {
    this.persistFailed = false
    this.set({ tpls })
    try {
      const saved = await this.d.repo.saveTpls(tpls)
      if (this.alive) this.set({ tpls: saved })
      const rep = this.d.repo.takeReport?.() ?? null
      if (rep && this.alive) this.afterPersist(rep, saved)
      // QL-01: en nødlagret mal slettes bare når nøyaktig det innholdet nå er lagret (andre maler røres ikke)
      // … og bare denne fanens egne oppføringer (QL-05)
      for (const t of saved) {
        const sig = tsSig(t.doc, t.name)
        rescueClearIf(rescueKey(`ts.${t.id}`), sig)
        rescueClearIf(rescueKey('ts.new'), sig)
      }
      return saved
    } catch {
      this.persistFailed = true
      // S-P-04: lagringen feilet – malen som er åpen, tas vare på i nødlageret og tilbys neste gang
      if (this.rescueNow(true)) this.flash('Klarte ikke å lagre. Endringene er tatt vare på i nettleseren og tilbys neste gang du åpner malen.')
      else this.flash('Klarte ikke å lagre. Lagringsplassen kan være full.')
      return tpls
    }
  }

  // ---------- samtidighet (S-P-03 / S-T-01): samme maler i flere faner ----------

  /** Lagringen møtte andre fanes endringer: vis det lagrede, si fra, og still konfliktvalget (mine er alt lagret som kopi). */
  private afterPersist(rep: ThumbReport, saved: Template[]): void {
    const S = this.s
    if (S.view === 'edit' && S.tplId && rep.merged.includes(S.tplId)) {
      const t = saved.find((x) => x.id === S.tplId)
      if (t) this.set({ doc: clone(t.doc), tplName: t.name, hist: [], fut: [], sel: null, multi: [] })
    }
    if (rep.conflicts.length) this.set({ tsConflict: rep.conflicts })
    if (rep.kept.length) this.flash('Ikke slettet: «{names}» ble endret i en annen fane.', { names: rep.kept.join('», «') })
    else if (rep.revived.length) this.flash('«{names}» var slettet i en annen fane og er lagret på nytt.', { names: rep.revived.join('», «') })
    else if (rep.merged.length) this.flash('Endringer fra en annen fane er tatt med.')
  }

  /** Brukerens valg i konfliktdialogen. «Behold begge» = fortsett i kopien. */
  async resolveTsConflict(choice: 'both' | 'mine' | 'theirs'): Promise<void> {
    const list = this.s.tsConflict
    if (!list || !this.d.repo.resolveConflicts) return
    this.set({ tsConflict: null })
    if (choice === 'both') {
      this.flash('Begge er beholdt: dine endringer ligger i kopien «(min versjon)».')
      return
    }
    try {
      await this.d.repo.resolveConflicts(list, choice)
      const tpls = await this.d.repo.listTpls()
      if (!this.alive) return
      this.set({ tpls })
      // editoren: fra kopien til originalen (med mine eller deres endringer)
      const c = list.find((x) => x.copyId === this.s.tplId)
      const t = c ? tpls.find((x) => x.id === c.originalId) : null
      if (c && t) this.set({ tplId: t.id, tplName: t.name, doc: clone(t.doc), hist: [], fut: [], sel: null, multi: [], dirty: false })
      this.flash(choice === 'mine' ? 'Dine endringer er brukt.' : 'Endringene fra den andre fanen er brukt.')
    } catch {
      this.set({ tsConflict: list })
      this.flash('Klarte ikke å lagre. Lagringsplassen kan være full.')
    }
  }

  /** Varsel fra en annen fane eller fokus: uten egne endringer lastes malene på nytt; ellers slås de sammen ved lagring. */
  private async onRemote(m: ThumbRemote): Promise<void> {
    if (!this.alive || this.s.tsConflict) return
    if (m.type === 'focus' && !(await this.d.repo.changedElsewhere?.())) return
    const S = this.s
    if (S.view === 'edit' && S.dirty) {
      if (S.autoSave && this.autoOk()) await this.autoRun()
      else this.flash('Malene er endret i en annen fane. Endringene slås sammen når du lagrer.')
      return
    }
    const tpls = await this.d.repo.listTpls().catch(() => null)
    if (!tpls || !this.alive || this.s.dirty) return
    this.set({ tpls })
    const now = this.s
    if (now.view === 'edit' && now.tplId && !now.baseEdit) {
      const t = tpls.find((x) => x.id === now.tplId)
      if (!t) {
        this.set({ view: 'cat', doc: null, tplId: null, hist: [], fut: [], sel: null, multi: [] })
        this.flash('Malen ble slettet i en annen fane.')
      } else if (JSON.stringify(t.doc) !== JSON.stringify(now.doc) || t.name !== now.tplName) {
        this.set({ doc: clone(t.doc), tplName: t.name, hist: [], fut: [], sel: null, multi: [], dirty: false })
        this.flash('Malen er oppdatert med endringer fra en annen fane.')
      }
    }
  }

  // ---------- kategorier og grunnoppsett ----------

  openCat(id: string): void {
    this.set({ view: 'cat', catId: id, editCats: false })
    this.location()
    void this.offerNewRescue(id)
    void this.loadSharedTpls()
    void this.loadInbox()
  }

  /**
   * Rett fra startsiden til en mal, eller til «Ny mal» i kategorien. Går gjennom kategorien, så tilbake-knappen virker som
   * før. Hentet brukeren tilbake en mal som ikke var lagret, står den åpen, og da åpnes ingenting oppå den.
   */
  fromHome(catId: string, tpl?: Template): void {
    this.openCat(catId)
    if (this.s.view !== 'cat') return
    if (tpl) this.openTpl(tpl)
    else this.newFromBase()
  }

  goHome(): void {
    this.set({ view: 'home' })
    this.location()
    void this.loadInbox()
  }

  layoutsOf(c: Category | null): { id: string; name: string; doc: Doc | null }[] {
    if (!c) return []
    return [{ id: 'main', name: c.baseName || this.d.t('Grunnoppsett'), doc: c.baseDoc ?? null }, ...(c.layouts ?? []).filter((l) => l?.id && l.doc)]
  }

  defaultLayoutId(c: Category | null): string {
    return c?.defaultLayout && (c.layouts ?? []).some((l) => l.id === c.defaultLayout) ? c.defaultLayout : 'main'
  }

  layoutDoc(c: Category | null, id: string): Doc {
    if (c && id && id !== 'main') {
      const l = (c.layouts ?? []).find((x) => x.id === id)
      if (l?.doc) return clone(l.doc)
    }
    return c?.baseDoc ? clone(c.baseDoc) : base(c ? c.base : 'blank')
  }

  catBase(c: Category | null): Doc {
    return this.layoutDoc(c, this.defaultLayoutId(c))
  }

  editBase(id = 'main'): void {
    const c = this.cat()
    if (!c) return
    this.set({ layoutId: id })
    this.enterEdit(this.layoutDoc(c, id), null, this.layoutsOf(c).find((l) => l.id === id)?.name ?? '', true)
  }

  addLayout(): void {
    const c = this.cat()
    if (!c) return
    if ((c.layouts ?? []).length >= 4) {
      this.flash('Høyst 5 grunnoppsett per kategori. Slett et først.')
      return
    }
    const id = 'l' + uid()
    const name = `${this.d.t('Grunnoppsett')} ${(c.layouts ?? []).length + 2}`
    void this.persistCats(this.s.cats.map((x) => (x.id === c.id ? { ...x, layouts: [...(x.layouts ?? []), { id, name, doc: this.catBase(c) }] } : x)))
    this.flash('Nytt grunnoppsett er laget som en kopi av standardoppsettet. Trykk «Rediger» for å tilpasse det.')
  }

  async renameLayout(c: Category, l: { id: string; name: string }): Promise<void> {
    const v = await this.d.prompt('Nytt navn på grunnoppsettet:', l.name)
    if (v == null) return
    const name = v.trim().slice(0, 40)
    if (!name) return
    void this.persistCats(this.s.cats.map((x) => (x.id !== c.id ? x : l.id === 'main' ? { ...x, baseName: name } : { ...x, layouts: (x.layouts ?? []).map((y) => (y.id === l.id ? { ...y, name } : y)) })))
  }

  setDefaultLayout(c: Category, id: string): void {
    void this.persistCats(this.s.cats.map((x) => (x.id === c.id ? { ...x, defaultLayout: id === 'main' ? '' : id } : x)))
    this.flash('Standard grunnoppsett for kategorien er endret. Nye maler starter fra det.')
  }

  async delLayout(c: Category, l: { id: string; name: string }): Promise<void> {
    if (l.id === 'main' || !await this.d.confirm('Slette grunnoppsettet «{name}»?\n\nDet slettes for hele menigheten. Maler som allerede er laget fra det, beholdes.', { name: l.name })) return
    void this.persistCats(this.s.cats.map((x) => (x.id === c.id ? { ...x, layouts: (x.layouts ?? []).filter((y) => y.id !== l.id), defaultLayout: x.defaultLayout === l.id ? '' : (x.defaultLayout ?? '') } : x)))
  }

  async resetBase(): Promise<void> {
    const c = this.cat()
    if (!c || !await this.d.confirm('Tilbakestille grunnoppsettet til standard?')) return
    void this.persistCats(this.s.cats.map((x) => (x.id === c.id ? { ...x, baseDoc: null } : x)))
  }

  async saveBase(quiet = false): Promise<void> {
    const c = this.cat()
    const ref = this.s.doc
    if (!c || !ref) return
    const doc = clone(ref)
    const lid = this.s.layoutId || 'main'
    const ok = await this.persistCats(this.s.cats.map((x) => (x.id !== c.id ? x : lid === 'main' ? { ...x, baseDoc: doc } : { ...x, layouts: (x.layouts ?? []).map((y) => (y.id === lid ? { ...y, doc } : y)) })))
    if (!this.alive) return
    // feilet lagringen, står «Klarte ikke å lagre.» igjen og endringen er fortsatt ulagret
    if (!ok) return
    if (this.s.doc === ref) this.set({ dirty: false })
    if (!quiet) this.flash('Grunnoppsettet er lagret. Nye maler starter herfra.')
  }

  setCat(id: string, patch: Partial<Category>): void {
    void this.persistCats(this.s.cats.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }

  /** Bytter kategoriens standardoppsett; et lagret grunnoppsett erstattes bare etter bekreftelse. → false når det ble avbrutt. */
  async setCatBase(c: Category, key: Category['base']): Promise<boolean> {
    if (c.baseDoc && !await this.d.confirm('Bytte grunnoppsett? Ditt lagrede grunnoppsett for kategorien blir erstattet.')) return false
    this.setCat(c.id, { base: key, baseDoc: null })
    return true
  }

  toggleEditCats(): void {
    this.set((s) => ({ editCats: !s.editCats }))
  }

  addCat(): void {
    void this.persistCats([...this.s.cats, { id: uid(), name: 'Ny kategori', desc: '', base: 'blank' }])
    this.set({ editCats: true })
  }

  async delCat(c: Category): Promise<void> {
    const n = this.tplsOf(c.id).length
    if (!await this.d.confirm(n ? 'Slette kategorien «{name}»?\nMalene i kategorien slettes også ({n}).' : 'Slette kategorien «{name}»?', { name: c.name, n })) return
    void this.persistCats(this.s.cats.filter((x) => x.id !== c.id))
    void this.persistTpls(this.s.tpls.filter((t) => t.catId !== c.id))
  }

  // ---------- maler ----------

  enterEdit(doc: Doc, tplId: string | null, name: string, baseEdit = false, noOffer = false): void {
    // et utklipp som pågår, hører til malen som forlates (en kopi har samme lag-id-er)
    if (this.s.ai) this.cancelAi()
    this.bmCat = null
    this.pasted = { key: '-', n: 0 }
    this.set({ view: 'edit', baseEdit, doc, tplId, tplName: name, dirty: false, sel: null, multi: [], hist: [], fut: [], ai: null, exp: false, save: false, logoOpen: false, zoom: 1 })
    // S-P-04/QL-02: ulagrede endringer fra forrige økt tilbys på alle veier inn i editoren
    if (!baseEdit && !noOffer) void this.offerRescue(tplId)
    void ensureFonts(doc)
    void this.d.images.loadAll(doc)
    this.location()
    if (this.pendFile) {
      const f = this.pendFile
      this.pendFile = null
      void this.addFile(f, { mode: 'add' })
    }
  }

  // ---------- nødlagring (S-P-04): lukking, omlasting og lagringsfeil ----------

  /** Ulagrede endringer i malen som er åpen, skrives synkront til nettleserens nødlager. → false = ingenting / ikke plass. */
  rescueNow(force = false): boolean {
    const S = this.s
    if (S.view !== 'edit' || !S.doc || S.baseEdit || (!S.dirty && !force)) return false
    const name = String(S.tplName || '')
    // QL-05: egen nøkkel per fane; grunnlaget (malen slik fanen sist leste eller lagret den) følger med
    // grunnlaget er det som faktisk er lagret (listen i minnet kan alt ha det som feilet ved lagring)
    const base = S.tplId ? (this.d.repo?.savedOf?.(S.tplId) ?? null) : null
    return rescuePut(rescueKey(`ts.${S.tplId ?? 'new'}`), { doc: S.doc, name, catId: S.catId, tplId: S.tplId, base }, tsSig(S.doc, name))
  }

  /**
   * Tilbyr ulagrede endringer i malen som nettopp ble åpnet (alle veier inn i editoren: fra listen, etter omlasting,
   * ny mal). Er nøyaktig det innholdet allerede lagret, ryddes oppføringen stille; ellers spørres brukeren.
   */
  private async offerRescue(tplId: string | null): Promise<void> {
    type R = { doc: Doc; name: string; catId: string | null; tplId: string | null; base?: { doc: Doc; name: string } | null }
    for (const { key, r } of rescueEntries<R>(`ts.${tplId ?? 'new'}`)) {
      if (!r.data.doc || !Array.isArray(r.data.doc.layers)) continue
      const t = tplId ? this.s.tpls.find((x) => x.id === tplId) : null
      // nøyaktig dette innholdet er allerede lagret: ryddes stille (aldri på grunnlag av tidspunkt)
      if (t && r.sig && r.sig === tsSig(t.doc, t.name)) {
        rescueClear(key)
        continue
      }
      const q = (this.d.rescue ?? this.d.confirm)('Det finnes endringer i malen som ikke ble lagret ({when}). Vil du hente dem tilbake?', { when: new Date(r.at).toLocaleString() })
      const yes = q instanceof Promise ? await q : q
      // ikke svart, eller malen er forlatt imens: endringene ligger til neste gang
      if (yes === null || !this.alive || this.s.view !== 'edit' || this.s.tplId !== tplId) return
      if (!yes) {
        rescueClear(key)
        continue
      }
      const cur = this.s.doc
      let doc = r.data.doc
      let name = r.data.name || this.s.tplName
      let asCopy = false
      if (cur && r.data.base && t) {
        // lagret noen annen etter at endringene ble gjort: slås sammen; konflikt = endringene blir en ny mal (kopi)
        const m = mergeThumb({ ...r.data.base, catId: t.catId, thumb: '' }, { doc: r.data.doc, name: r.data.name, catId: t.catId, thumb: '' }, { doc: cur, name: this.s.tplName, catId: t.catId, thumb: '' })
        if (m.conflicts.length) asCopy = true
        else {
          doc = m.tpl.doc
          name = m.tpl.name
        }
      }
      if (asCopy) {
        this.set({ tplId: null, tplName: `${name} (gjenopprettet)`.slice(0, 60), doc, hist: [], fut: [], dirty: true })
        this.flash('Endringene kolliderte med en nyere lagring og er hentet tilbake som en ny mal. Lagre for å beholde den.')
      } else {
        this.set((s) => ({ doc, tplName: name, hist: s.doc ? [...s.hist, JSON.stringify(s.doc)].slice(-60) : s.hist, dirty: true }))
        this.flash('Endringene er hentet tilbake. Lagre for å beholde dem.')
      }
      // endringene står nå i editoren, men er ikke lagret: oppføringen flyttes til denne fanen og ryddes først ved lagring
      rescueAdopt(key, `ts.${this.s.tplId ?? 'new'}`)
      return
    }
  }

  /** QL-02: en ny mal som aldri ble lagret, men tatt vare på da fanen ble lukket, tilbys når kategorien åpnes. */
  private async offerNewRescue(catId: string): Promise<void> {
    if (this.s.view === 'edit') return
    for (const { key, r } of rescueEntries<{ doc: Doc; name: string; catId: string | null; tplId: string | null }>('ts.new')) {
      if (!r.data.doc || !Array.isArray(r.data.doc.layers)) continue
      if (r.data.catId && r.data.catId !== catId && this.s.cats.some((k) => k.id === r.data.catId)) continue
      const q = (this.d.rescue ?? this.d.confirm)('Det finnes en ny mal som ikke ble lagret ({when}). Vil du hente den tilbake?', { when: new Date(r.at).toLocaleString() })
      const yes = q instanceof Promise ? await q : q
      if (yes === null || !this.alive || this.s.view !== 'cat' || this.s.catId !== catId) return
      if (!yes) {
        rescueClear(key)
        continue
      }
      this.enterEdit(clone(r.data.doc), null, r.data.name || '', false, true)
      this.set({ dirty: true })
      this.flash('Endringene er hentet tilbake. Lagre for å beholde dem.')
      rescueAdopt(key, 'ts.new')
      return
    }
  }

  openTpl(t: Template): void {
    this.enterEdit(clone(t.doc), t.id, t.name)
    this.set({ sharedEdit: null })
  }

  newFromBase(): void {
    const c = this.cat()
    if (!c) return
    if (this.tplsOf(c.id).length >= MAX_TPL) {
      this.flash('Maks 5 maler per kategori. Slett en mal for å lage en ny.')
      return
    }
    this.set({ newOpen: true, newMode: 'new', newPal: 'default', palOpen: false })
    void this.genPrev(c)
    void this.openLib()
  }

  openLayouts(): void {
    const c = this.cat()
    if (!c || !this.s.doc) return
    this.set({ newOpen: true, newMode: 'apply', newPal: 'default', palOpen: false, logoOpen: false, shapeOpen: false })
    void this.genPrev(c)
    void this.openLib()
  }

  // ---------- ferdige maler fra designsamlingen (fase 3) ----------

  private async openLib() {
    try {
      const lib = this.s.lib ?? (await loadLibrary())
      if (!this.alive) return
      if (!this.s.lib) this.set({ lib })
    } catch {
      this.flash('Klarte ikke å hente de ferdige malene. Prøv igjen.')
    }
  }

  /** Alle ferdige maler (kategori, søk og sortering i det felles malbiblioteket). */
  libList(): LibTemplate[] {
    return this.s.lib ?? []
  }

  setLibCat(cat: string): void {
    this.set({ libCat: cat })
  }

  /** Valgt fargetema i «Ny mal» (null = Standard). */
  theme(): ThemeValue {
    const k = this.s.newPal || 'default'
    return k === 'default' ? null : k === 'custom' ? { k: 'custom', c: this.s.newCustom ?? CUSTOM_START } : { k }
  }

  private themeKey(): string {
    return JSON.stringify(this.theme())
  }

  setTheme(v: ThemeValue): void {
    this.set((s) => ({ newPal: v?.k ?? 'default', newCustom: v?.k === 'custom' ? (v.c ?? s.newCustom) : s.newCustom, palOpen: false }))
    // grunnoppsettene øverst og de synlige kortene i biblioteket, i én kø (den forrige avbrytes)
    const c = this.cat()
    void c
    void this.genReady(this.shown)
  }

  /**
   * Alle ferdige maler i ett bibliotek: de ferdige oppsettene (Stor krok, To personer …) og designsamlingen, med felles
   * kategorier (READY_CATS). «Ny mal» (grunnoppsett og blank) og «Egne maler» står utenfor biblioteket.
   */
  readyList(c: Category): ReadyTpl[] {
    const lay = LAYOUT_LIST.filter((o) => o.k !== 'blank').map((o, i): ReadyTpl => ({
      id: o.k, key: 'lay:' + o.k + ':' + c.name, name: this.d.t(o.name as Phrase), desc: this.d.t(o.desc as Phrase), cat: LAYOUT_CAT[o.k] ?? 'Generell video', order: i,
      doc: () => {
        const d = layout(o.k)
        for (const l of d.layers) if (l.type === 'text' && String(l.text).startsWith('Kategori')) l.text = c.name + l.text.slice(8)
        return d
      },
    }))
    const lib = (this.s.lib ?? []).map((t, i): ReadyTpl => ({ id: t.code, key: 'lib:' + t.code, name: t.name, desc: t.desc, cat: t.cat, order: lay.length + i, doc: () => clone(t.doc), lib: t }))
    return [...lay, ...lib]
  }

  /** Skissen i valgt tema; mens den lages vises forrige skisse av samme mal (ingen blinking ved fargebytte). */
  /** Bilde av kategoriens standardoppsett til startsiden (tomt ved feil). */
  catPicture(c: Category): Promise<string> {
    return this.d.renderer.snapshot(this.layoutDoc(c, this.defaultLayoutId(c)), 480, false).catch(() => '')
  }

  readyPreviewOf(x: { key: string }): string | undefined {
    return this.s.previews[x.key + '|' + this.themeKey()] ?? this.lastPrev.get(x.key)
  }

  libPreviewOf(t: LibTemplate): string | undefined {
    return this.readyPreviewOf({ key: 'lib:' + t.code })
  }

  /** Siste skisse per mal (uansett tema) og rekkefølgen blob-adressene ble laget i (eldste frigjøres over taket). */
  private lastPrev = new Map<string, string>()
  private blobs: string[] = []
  private pend: Record<string, string> = {}
  private pendRaf = 0
  private shown: { key: string; doc: () => Doc }[] = []
  private prevRun = 0

  /** Nye skisser legges inn samlet én gang per bilde (ikke én oppdatering av hele dialogen per skisse). */
  private putPrev(key: string, base: string, img: string): void {
    // en ny versjon av et grunnoppsett: skissene av de eldre versjonene fjernes (de skal aldri vises igjen)
    this.dropStale(base)
    this.pend[key] = img
    if (img && img !== PREV_ERR) this.lastPrev.set(base, img)
    if (img.startsWith('blob:')) {
      this.blobs.push(img)
      if (this.blobs.length > 600) {
        const old = this.blobs.shift()!
        // fjernes bare når den ikke lenger vises som siste skisse
        if (![...this.lastPrev.values()].includes(old)) {
          URL.revokeObjectURL(old)
          this.set((st) => ({ previews: Object.fromEntries(Object.entries(st.previews).filter(([, v]) => v !== old)) }))
        }
      }
    }
    if (this.pendRaf) return
    const flush = () => {
      this.pendRaf = 0
      const p = this.pend
      this.pend = {}
      if (this.alive) this.set((st) => ({ previews: { ...st.previews, ...p } }))
    }
    this.pendRaf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flush) : (setTimeout(flush, 16) as unknown as number)
  }

  /**
   * Skisser for malene som vises nå (biblioteket melder bare de synlige kortene). Et nytt tema eller en ny liste avbryter
   * den forrige køen straks, så raske fargebytter ikke hoper seg opp; skisser som finnes fra før gjenbrukes.
   */
  async genReady(list: { key: string; doc: () => Doc }[]): Promise<void> {
    // ÉN kø for «Ny mal»: kategoriens grunnoppsett først, så de synlige kortene i biblioteket. Før avbrøt bibliotekets
    // melding køen for grunnoppsettene (ny run), så de ble stående på «Lager skisse …».
    const lib = list.filter((x) => !x.key.startsWith('base:'))
    this.shown = lib
    const c = this.cat()
    list = [...(c && this.s.newOpen ? this.baseItems(c) : []), ...lib]
    const run = ++this.prevRun
    const tk = this.themeKey()
    const th = this.theme()
    const ph = (role: string | null) => this.d.t(role === 'person' ? 'Legg til person' : 'Legg til bilde')
    for (const x of list) {
      const key = x.key + '|' + tk
      if (this.s.previews[key] != null || this.pend[key] != null) continue
      await idle()
      if (!this.alive || !this.s.newOpen || run !== this.prevRun) return
      let img = ''
      try {
        const d = x.doc()
        const doc = th ? recolor(d, th) : d
        const R = this.d.renderer
        img = R.snapshotUrl ? await R.snapshotUrl(doc, 480, true, ph) : await R.snapshot(doc, 480, true, ph)
      } catch {
        // feilet: kortet viser en melding med «Prøv igjen»; resten av køen fortsetter
        img = PREV_ERR
      }
      if (!this.alive || !this.s.newOpen || run !== this.prevRun) {
        if (img.startsWith('blob:')) URL.revokeObjectURL(img)
        return
      }
      this.putPrev(key, x.key, img)
    }
  }

  /** Ny skisse for en mal som feilet (knappen «Prøv igjen» på kortet). */
  retryPrev(base: string): void {
    const key = base + '|' + this.themeKey()
    this.set((st) => {
      const pv = { ...st.previews }
      delete pv[key]
      return { previews: pv }
    })
    void this.genReady(this.shown)
  }

  /** Velg en ferdig mal fra biblioteket (i valgt fargetema). */
  pickReady(c: Category, x: ReadyTpl): void {
    if (x.lib) return this.pickLib(c, x.lib)
    this.pickNew(c, { doc: () => {
      const th = this.theme()
      const d = x.doc()
      return th ? recolor(d, th) : d
    } })
  }

  /** Eldre navn (designsamlingen alene). */
  async genLibPrev(list: LibTemplate[]): Promise<void> {
    return this.genReady(list.map((t) => ({ key: 'lib:' + t.code, doc: () => clone(t.doc) })))
  }

  /** Ny mal (eller nytt oppsett) fra en ferdig mal: en kopi med egne lag-ID-er. */
  pickLib(c: Category, t: LibTemplate): void {
    this.pickNew(c, { doc: () => {
      const th = this.theme()
      const d = th ? recolor(clone(t.doc), th) : clone(t.doc)
      for (const l of d.layers) l.id = uid()
      // flere bildefelt enn grensen på 5 (trl-22: 12 portretter): grensen blir antall felt i malen
      const n = d.layers.filter((l) => l.type === 'image').length + d.layers.filter((l) => l.type === 'text' && 'fillSrc' in l).length
      if (n > MAX_IMG) d.slots = n
      return d
    } })
  }

  closeNew(): void {
    this.set({ newOpen: false, palOpen: false })
  }

  /** Valgene i «Ny mal» / «Bytt oppsett»: kategoriens grunnoppsett (standard først), blank og standardoppsettene. */
  newList(c: Category): { k: string; name: string; desc: string; translate: boolean; doc: () => Doc }[] {
    const th = this.theme()
    const def = this.defaultLayoutId(c)
    const ls = this.layoutsOf(c)
    const bases = [...ls.filter((l) => l.id === def), ...ls.filter((l) => l.id !== def)].map((l) => ({
      k: 'base:' + l.id, name: l.name + (l.id === def ? ' · ' + this.d.t('standard') : ''), desc: 'Felles grunnoppsett for kategorien', translate: false, doc: () => this.layoutDoc(c, l.id),
    }))
    const lay = (k: string) => () => {
      const d = layout(k)
      for (const l of d.layers) if (l.type === 'text' && String(l.text).startsWith('Kategori')) l.text = c.name + l.text.slice(8)
      return d
    }
    const std = LAYOUT_LIST.filter((o) => o.k === 'blank').map((o) => ({ k: o.k, name: o.name, desc: o.desc, translate: true, doc: lay(o.k) }))
    return [...bases, ...std].map((o) => ({ ...o, doc: () => {
      const d = o.doc()
      return !th || o.k === 'blank' ? d : recolor(d, th)
    } }))
  }


  previewOf(c: Category, k: string): string | undefined {
    return this.readyPreviewOf({ key: this.startKey(c, k) })
  }

  /**
   * Skissenøkkelen for et kort under «Start fra». For et grunnoppsett inneholder den et avtrykk av nøyaktig det
   * dokumentet `layoutDoc` (og dermed «Ny mal») bruker. En lagret endring – fra editoren, «Tilbakestill», ny standard
   * eller menigheten – gir derfor en ny nøkkel og en ny skisse; den gamle skissen kan ikke vises for en nyere versjon.
   */
  startKey(c: Category, k: string): string {
    if (!k.startsWith('base:')) return k + ':' + c.id
    const id = k.slice(5)
    const own = id !== 'main' ? (c.layouts ?? []).find((x) => x.id === id)?.doc : null
    const src = own ?? c.baseDoc ?? null
    return k + ':' + c.id + '@' + (src ? docSig(src) : 'std-' + c.base)
  }

  /** Grunnoppsettene i «Ny mal» som elementer i skissekøen (nøkkel per kategori og versjon). */
  private baseItems(c: Category): { key: string; doc: () => Doc }[] {
    return this.layoutsOf(c).map((l) => ({ key: this.startKey(c, 'base:' + l.id), doc: () => this.layoutDoc(c, l.id) }))
  }

  /** Skisser av eldre versjoner av samme grunnoppsett fjernes (og blob-adressene frigjøres) når en nyere er laget. */
  private dropStale(cur: string): void {
    const at = cur.indexOf('@')
    if (!cur.startsWith('base:') || at < 0) return
    const pre = cur.slice(0, at + 1)
    const old = (k: string) => k.startsWith(pre) && k.split('|')[0] !== cur
    const urls = new Set<string>()
    for (const [k, v] of this.lastPrev) {
      if (!old(k)) continue
      urls.add(v)
      this.lastPrev.delete(k)
    }
    for (const k of Object.keys(this.pend)) if (old(k)) delete this.pend[k]
    const stale = Object.entries(this.s.previews).filter(([k]) => old(k))
    for (const [, v] of stale) urls.add(v)
    if (stale.length) this.set((st) => ({ previews: Object.fromEntries(Object.entries(st.previews).filter(([k]) => !old(k))) }))
    for (const u of urls) {
      if (!u.startsWith('blob:')) continue
      URL.revokeObjectURL(u)
      this.blobs = this.blobs.filter((b) => b !== u)
    }
  }

  private async genPrev(c: Category) {
    void c
    await this.genReady(this.shown)
  }


  setPal(k: string): void {
    this.setTheme(k === 'default' ? null : k === 'custom' ? { k: 'custom', c: this.s.newCustom ?? CUSTOM_START } : { k })
  }

  togglePal(): void {
    this.set((s) => ({ palOpen: !s.palOpen }))
  }

  pickNew(c: Category, o: { doc: () => Doc }): void {
    if (this.s.newMode === 'apply') {
      this.set({ newOpen: false })
      this.applyLayout(o.doc())
      return
    }
    const n = this.tplsOf(c.id).length + 1
    this.set({ newOpen: false })
    // S-T-01: oppsettets lag merkes når malen lages, så «Bytt oppsett» bare bytter lag som bevislig er oppsettets
    const d = o.doc()
    d.layoutSigs = sigsOf(d)
    this.enterEdit(d, null, `${c.name} ${n}`)
  }

  /**
   * Bytter oppsett (S-T-01, engine/swap-layout.ts): oppsettets lag byttes; brukerens egne lag beholdes, bilder i felt
   * følger med til ledige felt med beskjæring og utsnitt, og personbilde/navn/tema uten plass legges til side og settes
   * inn igjen i et senere oppsett. Ett angresteg; meldingen sier hva som ble beholdt og lagt til side.
   */
  applyLayout(nd: Doc): void {
    const cur = this.s.doc
    if (!cur) return
    const dims = (src: string) => {
      const e = this.d.images.get(src)
      return e ? { w: e.img.naturalWidth, h: e.img.naturalHeight } : null
    }
    const { doc: n, report: r } = swapLayout(cur, nd, { dims, known: this.layoutLayers(), bases: this.s.cats.flatMap((c) => [c.baseDoc, ...(c.layouts ?? []).map((x) => x?.doc)]).filter((x): x is Doc => !!x) })
    this.edit((d) => {
      d.bg = n.bg
      d.vig = n.vig
      d.layers = n.layers
      if (n.lay) d.lay = n.lay
      else delete d.lay
      d.layoutSigs = n.layoutSigs
      if (n.slots) d.slots = n.slots
      else delete d.slots
    })
    this.bmCat = null
    this.set({ sel: null, multi: [], barSel: null })
    void this.d.images.loadAll({ ...cur, ...n })
    const parts: string[] = [this.d.t('Oppsettet er byttet.')]
    if (r.kept) parts.push(this.d.t('{n} egne lag er beholdt der de var.', { n: r.kept }))
    if (r.parkedImages) parts.push(this.d.t('{n} bilder fikk ikke felt og ligger der de var; de settes inn i neste oppsett med ledige felt.', { n: r.parkedImages }))
    if (r.parkedRoles.includes('person')) parts.push(this.d.t('Oppsettet har ikke personfelt: personbildet er lagt til side nederst til høyre og settes inn igjen i neste oppsett med personfelt.'))
    if (r.parkedRoles.some((x) => x !== 'person')) parts.push(this.d.t('Navn eller tema er beholdt som egen tekst (oppsettet har ikke plass til dem).'))
    if (r.restored.length) parts.push(this.d.t('Innhold som var lagt til side, er satt inn igjen.'))
    if (parts.length === 1) this.flash('Oppsettet er byttet. Trykk angre for å gå tilbake.')
    else this.flashRaw([...parts, this.d.t('Trykk angre for å gå tilbake.')].join(' '))
  }

  /** Lag i kjente oppsett (signatur → bildefeltets standardutsnitt), så swapLayout kjenner igjen oppsettets lag i eldre dokumenter. */
  private layoutLayers(): Map<string, Pick<ImageLayer, 'fit' | 'px' | 'py' | 'zoom'> | null> {
    const m = new Map<string, Pick<ImageLayer, 'fit' | 'px' | 'py' | 'zoom'> | null>()
    const add = (d: Doc | null | undefined) => {
      for (const l of d?.layers ?? []) {
        const k = sigOf(l)
        if (!m.get(k)) m.set(k, l.type === 'image' ? { fit: l.fit, px: l.px, py: l.py, zoom: l.zoom } : null)
      }
    }
    for (const k of LAYOUT_KEYS) add(layout(k))
    for (const k of BASE_KEYS) add(base(k))
    for (const c of this.s.cats) {
      add(c.baseDoc)
      for (const x of c.layouts ?? []) add(x?.doc)
    }
    for (const t of this.s.lib ?? []) add(t.doc)
    return m
  }

  async leaveEdit(): Promise<void> {
    clearTimeout(this.autoTimer)
    if (this.s.dirty && this.s.autoSave && this.autoOk() && !this.autoBusy) await this.autoRun()
    if (!this.alive) return
    if (this.s.dirty) {
      const a = this.d.askLeave ? await this.d.askLeave() : await this.d.confirm('Du har endringer som ikke er lagret. Gå tilbake likevel?') ? 'discard' : 'stay'
      if (a === 'stay' || !this.alive || this.s.view !== 'edit') return
      if (a === 'save') {
        // menighetens mal: brukeren velger selv mellom «Oppdater for menigheten» og en egen kopi
        if (this.s.sharedEdit) {
          this.set({ save: true })
          return
        }
        if ((await this.saveForUpdate()) === false) this.flash('Maks 5 maler per kategori.')
        // ikke lagret (full kategori eller feil): bli i editoren, så ingenting går tapt
        if (!this.alive || this.s.dirty) return
      }
    }
    this.set({ view: 'cat', baseEdit: false, doc: null, hist: [], fut: [], sel: null, dirty: false, exp: false, save: false, sharedEdit: null })
    this.location()
    void this.loadSharedTpls()
  }

  dupTpl(t: Template): void {
    if (this.tplsOf(t.catId).length >= MAX_TPL) {
      this.flash('Maks 5 maler per kategori.')
      return
    }
    const n: Template = { ...clone(t), id: 'new-' + uid(), name: `${t.name} (${this.d.t('kopi')})`, updated: this.now() }
    const list = this.s.tpls.slice()
    list.splice(list.findIndex((x) => x.id === t.id) + 1, 0, n)
    void this.persistTpls(list)
  }

  async delTpl(t: Template): Promise<void> {
    if (!await this.d.confirm('Slette malen «{name}»? Du kan hente den tilbake fra papirkurven i 30 dager.', { name: t.name })) return
    void this.persistTpls(this.s.tpls.filter((x) => x.id !== t.id))
  }

  /** mode: 'new', 'over' (denne malen) eller ID-en til malen som skal overskrives. */
  async doSave(mode: string, quiet = false): Promise<void> {
    // to raske trykk på «Lagre som ny» skal gi én mal
    if (mode !== 'new' || quiet) return this.saveTpl(mode, quiet)
    if (this.savingNew) return
    this.savingNew = true
    try {
      await this.saveTpl(mode, quiet)
    } finally {
      this.savingNew = false
    }
  }

  private savingNew = false

  private async saveTpl(mode: string, quiet: boolean): Promise<void> {
    const S = this.s
    const ref = S.doc
    if (!ref) return
    const name = String(S.tplName || '').trim().slice(0, 60) || this.d.t('Uten navn')
    const thumb = await this.d.renderer.snapshot(ref, 480, false).catch(() => '')
    let tpls = this.s.tpls.slice()
    let id: string
    if (mode === 'new') {
      if (this.tplsOf(S.catId).length >= MAX_TPL) {
        if (!quiet) this.flash('Maks 5 maler per kategori.')
        return
      }
      id = 'new-' + uid()
      tpls.push({ id, catId: S.catId ?? '', name, doc: clone(ref), thumb, updated: this.now() })
    } else {
      id = mode === 'over' ? (S.tplId ?? '') : mode
      tpls = tpls.map((t) => (t.id === id ? { ...t, name, doc: clone(ref), thumb, updated: this.now() } : t))
    }
    const idx = tpls.findIndex((t) => t.id === id)
    const saved = await this.persistTpls(tpls)
    // QL-03: feilet lagringen, er malen ikke lagret: ingen «Malen er lagret», og den er fortsatt ulagret
    if (this.persistFailed) return
    const finalId = saved[idx]?.id ?? id
    if (!this.alive) return
    this.set((s) => ({ tplId: finalId, tplName: name, dirty: s.doc === ref ? false : s.dirty, save: quiet ? s.save : false }))
    // hele tilstanden denne fanen viser, er lagret: fanens egen nødlagring for malen er overflødig
    if (this.s.doc === ref) {
      rescueClear(rescueKey(`ts.${finalId}`))
      if (mode === 'new' || id !== finalId) rescueClear(rescueKey('ts.new'))
    }
    this.location(true)
    if (!quiet) this.flash('Malen er lagret.')
  }

  /** Lagrer det som er åpent (før verktøybytte eller ny versjon). → false når det ikke var mulig (full kategori). */
  async saveForUpdate(): Promise<boolean | null> {
    const S = this.s
    if (S.view !== 'edit' || !S.doc || !S.dirty) return null
    if (S.baseEdit) {
      await this.saveBase(true)
      return true
    }
    if (S.tplId) {
      await this.doSave('over', true)
      return true
    }
    if (this.tplsOf(S.catId).length < MAX_TPL) {
      await this.doSave('new', true)
      return true
    }
    return false
  }

  // ---------- autolagring ----------

  autoOk(): boolean {
    const S = this.s
    return S.view === 'edit' && !!S.doc && (S.baseEdit || !!S.tplId || this.tplsOf(S.catId).length < MAX_TPL)
  }

  private afterChange() {
    const S = this.state.get()
    if (S.view !== 'edit') return
    clearTimeout(this.autoTimer)
    if (!S.autoSave || !S.dirty || S.save || S.exp || S.cropId || this.autoBusy) return
    this.autoTimer = setTimeout(() => void this.autoRun(), 1500)
  }

  private async autoRun() {
    const S = this.s
    if (!this.alive || !S.autoSave || !S.dirty || this.autoBusy) return
    if (!this.autoOk()) {
      if (!this.autoWarned) {
        this.autoWarned = true
        this.flash('Autolagring venter: kategorien har 5 maler. Slett en mal eller lagre over en eksisterende.')
      }
      return
    }
    this.autoBusy = true
    try {
      if (S.baseEdit) await this.saveBase(true)
      else await this.doSave(S.tplId ? 'over' : 'new', true)
    } catch {
      // prøves igjen ved neste endring
    } finally {
      this.autoBusy = false
    }
    if (this.alive) {
      const t = new Date(this.now())
      this.set({ autoAt: `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` })
    }
  }

  toggleAdv(): void {
    const on = !this.s.adv
    this.d.storage.set(ADV_KEY, on ? '1' : '0')
    this.set({ adv: on })
  }

  toggleAuto(): void {
    const on = !this.s.autoSave
    this.d.storage.set(AUTO_KEY, on ? '1' : '0')
    this.autoWarned = false
    this.set({ autoSave: on, autoAt: '' })
    if (on) this.flash(this.s.baseEdit ? 'Autolagring er på. Grunnoppsettet lagres automatisk.' : 'Autolagring er på. Malen lagres automatisk mens du jobber.')
  }

  setTplName(v: string): void {
    this.set({ tplName: v.slice(0, 60), dirty: true })
  }

  // ---------- redigering ----------

  edit(fn: (d: Doc) => void, key?: string): void {
    const now = this.now()
    const co = !!key && key === this.lastKey && now - this.lastAt < 900
    this.lastKey = key ?? null
    this.lastAt = now
    this.set((s) => {
      if (!s.doc) return null
      const d = clone(s.doc)
      fn(d)
      return { doc: d, hist: co ? s.hist : [...s.hist, JSON.stringify(s.doc)].slice(-60), fut: co ? s.fut : [], dirty: true }
    })
  }

  /**
   * Fontpopupen og tekstverktøylinjen: ny stil for tekstlaget (samme vei for begge, én tilstand).
   * - Lag med stil: stilen lagres uendret; `weight`/`italic` på laget følger stilen (N-03).
   * - Eldre lag (T1): endres bare størrelse, plassering, linje-/bokstavavstand, fet eller kursiv, skrives det til lagets
   *   egne felt – laget forblir eldre, og malens øvrige egenskaper står urørt. Ellers konverteres laget som før; ville
   *   konverteringen miste noe (T3), spørres brukeren først (Avbryt = ingen endring).
   */
  setTextStyle(id: string, ts: TextStyle): void {
    const l = this.layer(id)
    if (!l || l.type !== 'text') return
    if (!l.textStyle) {
      const lp = legacyPatch(l, thumbTextStyle(l), ts, { lsPx: false, valign: true })
      if (lp) {
        if (Object.keys(lp).length) this.setL(id, lp as LayerPatch, 'ts:' + id)
        return
      }
      if (thumbLossy(l)) return whenYes(this.d.confirm('Teksten har egenskaper fra malen (for eksempel fargeforløp, kontur eller bilde i bokstavene) som ikke kan beholdes med denne endringen. Fortsette? Du kan angre etterpå.'), () => this.putTextStyle(id, ts))
    }
    this.putTextStyle(id, ts)
  }

  private putTextStyle(id: string, ts: TextStyle): void {
    const l = this.layer(id)
    if (!l || l.type !== 'text') return
    // teksten blir stående der den var når laget får stilen (samme angresteg)
    this.setL(id, { ...legacyClear(l), ...styleWeight(ts), ...(l.textStyle ? {} : convertPlace(l)), textStyle: ts }, 'ts:' + id)
  }

  /** Stilen popupen viser for laget (eldre lag: lagets egne verdier). */
  textStyleOf(id: string): TextStyle | null {
    const l = this.layer(id)
    return l && l.type === 'text' ? thumbTextStyle(l) : null
  }

  /**
   * Bilde i bokstavene (Dine medier, fil): tekst med fontpopupens stil får det som Bildefyll i stilen; eldre tekstlag
   * (malens bildefelt i teksten) som før. `null` fjerner bildet.
   */
  setTextFill(id: string, src: string | null): void {
    const l = this.layer(id)
    if (!l || l.type !== 'text') return
    if (!l.textStyle) {
      this.setL(id, { fillSrc: src })
      return
    }
    const st = normalizeStyle(l.textStyle)
    this.setTextStyle(id, { ...l.textStyle, effect: { ...st.effect, ...(src ? { type: 'imagefill' } : {}), image: src ?? '' } } as TextStyle)
  }

  /** Font valgt i fontpopupen (navn og bredde). Eldre tekstlag: tykkelse og kursiv tilpasses fonten som før. */
  setTextFont(id: string, p: { font: string; stretch?: number }): void {
    const l = this.layer(id)
    if (!l || l.type !== 'text') return
    const patch: LayerPatch = resolveFontPatch(l, p)
    if (!l.textStyle) {
      // eldre lag tegnes med lagets tykkelse: nærmeste tykkelse fonten har, med samme fet-status (F-17; før: tilfeldig
      // nr. 4 i listen). Kursiv bare når fonten har ekte kursiv (ingen simulering). Størrelse, avstand, farge osv. urørt.
      patch.weight = nearestWeight(l.weight, [...this.weights(p.font)])
      if (l.italic && !hasSnitt(p.font, 'i')) patch.italic = false
    }
    // lag med stil: bare font og bredde endres; fet/kursiv i stilen beholdes og tegnes når fonten har snittet
    this.setL(id, patch)
  }

  /** Designets bilde til «Bruk bildet i designet» (Bildefyll): bakgrunnsbildet, ellers det første bildet i malen. */
  designImage(): string | null {
    const d = this.s.doc
    if (!d) return null
    if (d.bg.type === 'image' && d.bg.src) return d.bg.src
    const im = d.layers.find((l) => l.type === 'image' && l.src && !l.hidden)
    return im?.type === 'image' ? im.src : null
  }

  /** Forhåndsvisning i fontpopupen: fonten vises midlertidig på lerretet (null = valgt font igjen). Lagres aldri. */
  previewFont(id: string, font: FontEntry | null): void {
    const cur = this.s.fontPreview
    if (!font ? !cur : cur?.id === id && cur.font.id === font.id) return
    this.set({ fontPreview: font ? { id, font } : null })
  }

  /** Bilde til Bildefyll (lastet opp i popupen): lagres i Dine medier som de andre bildene, gir referansen. */
  async storeFillImage(b: Blob): Promise<string | null> {
    try {
      if (typeof createImageBitmap === 'function') (await createImageBitmap(b)).close()
      const src = await this.d.putImage(b, (b as File).name || 'bildefyll')
      await this.d.images.load(src)
      return src
    } catch {
      this.flash('Klarte ikke å lese bildet. Prøv JPG eller PNG.')
      return null
    }
  }

  setL(id: string, patch: LayerPatch, key?: string): void {
    this.edit((d) => {
      const l = d.layers.find((x) => x.id === id)
      if (!l) return
      const dx = patch.x != null ? patch.x - l.x : 0
      const dy = patch.y != null ? patch.y - l.y : 0
      // malens forløp følger formen når bredde eller høyde endres
      const fit = l.type === 'shape' && !('paint' in patch) && (patch.w != null || patch.h != null) ? resizedPaint(l, patch.w ?? l.w, patch.h ?? l.h) : {}
      Object.assign(l, patch, fit)
      if (dx || dy) for (const k of d.layers) if (k.link === id && k.id !== id) {
        k.x += dx
        k.y += dy
      }
    }, key ?? id + ':' + Object.keys(patch).join(','))
  }

  setBg(patch: Partial<Background>): void {
    this.edit((d) => Object.assign(d.bg, patch), 'bg:' + Object.keys(patch).join(','))
  }

  setVig(patch: Partial<Vignette>): void {
    this.edit((d) => Object.assign(d.vig, patch), 'vig:' + Object.keys(patch).join(','))
  }

  /** Valget uten lag som ikke finnes lenger (etter Angre, Gjør om og Escape). */
  private keepSel(): void {
    this.set((s) => {
      const has = (id: string | null) => !!id && !!s.doc?.layers.some((l) => l.id === id)
      if ((!s.sel || has(s.sel)) && s.multi.every(has)) return null
      const m = s.multi.filter(has)
      return { sel: has(s.sel) ? s.sel : (m[m.length - 1] ?? null), multi: m.length > 1 ? m : [], barSel: null }
    })
  }

  undo(): void {
    this.lastKey = null
    this.set((s) => {
      const last = s.hist[s.hist.length - 1]
      return last && s.doc ? { doc: JSON.parse(last) as Doc, hist: s.hist.slice(0, -1), fut: [JSON.stringify(s.doc), ...s.fut].slice(0, 60), dirty: true } : null
    })
    this.keepSel()
  }

  redo(): void {
    this.lastKey = null
    this.set((s) => {
      const next = s.fut[0]
      return next && s.doc ? { doc: JSON.parse(next) as Doc, fut: s.fut.slice(1), hist: [...s.hist, JSON.stringify(s.doc)].slice(-60), dirty: true } : null
    })
    this.keepSel()
  }

  select(id: string | null, shift = false): void {
    if (shift && id) this.toggleMulti(id)
    else this.set({ sel: id, multi: [], barSel: null, logoOpen: false, shapeOpen: false })
  }

  selectBar(id: string): void {
    this.set({ sel: id, multi: [], barSel: id })
  }

  layer(id: string | null): Layer | null {
    return (id && this.s.doc?.layers.find((x) => x.id === id)) || null
  }

  private rootOf(id: string): Layer | null {
    const d = this.s.doc
    const l = d?.layers.find((x) => x.id === id)
    if (!d || !l) return null
    const p = l.link ? d.layers.find((x) => x.id === l.link) : null
    return p ?? l
  }

  addLayer(l: Layer): void {
    const pid = this.pendLink
    this.pendLink = null
    const P = pid ? this.rootOf(pid) : null
    if (P) {
      l.link = P.id
      const line = l.type === 'shape' && l.kind === 'line'
      const back = (l.type === 'shape' && !line) || l.type === 'glow'
      if (l.type === 'text' || line) {
        l.x = P.x
        l.w = P.w
        l.y = Math.round(P.y + P.h + (line ? 12 : 16))
      } else if (l.w && l.h) {
        l.x = Math.round(P.x + P.w / 2 - l.w / 2)
        l.y = Math.round(P.y + P.h / 2 - l.h / 2)
      }
      this.edit((d) => {
        const i = d.layers.findIndex((x) => x.id === P.id)
        d.layers.splice(i < 0 ? d.layers.length : back ? i : i + 1, 0, l)
      })
    } else this.edit((d) => {
      d.layers.push(l)
    })
    this.set({ sel: l.id, multi: [], logoOpen: false, shapeOpen: false, libOpen: false, barSel: null })
  }

  addText(): string {
    const l0 = L('text', { text: this.d.t('Ny tekst'), x: 660, y: 460, w: 600, h: 160 })
    // nye tekstlag bruker fontpopupens stil (tegnes med <StyledText>) med samme oppsett som før
    const l = { ...l0, textStyle: thumbTextStyle(l0) }
    this.addLayer(l)
    if (!this.s.narrow) this.onNewText?.(l.id)
    return l.id
  }

  /** Arbeidsflaten åpner den nye teksten for skriving med en gang (bare PC; på mobil ligger feltet i panelet). */
  private onNewText: ((id: string) => void) | null = null

  /** Melder inn den som åpner ny tekst for skriving; svaret melder av igjen. */
  listenNewText(fn: (id: string) => void): () => void {
    this.onNewText = fn
    return () => { if (this.onNewText === fn) this.onNewText = null }
  }

  /** Tekst som limes inn utenfra (Word, e-post, nettside), blir et eget tekstlag; teksten krympes så den får plass. */
  addPastedText(text: string): void {
    const n = Math.max(text.split('\n').length, Math.ceil(text.length / 45))
    const h = Math.min(920, Math.max(160, n * 105))
    const l0 = L('text', { text, x: 260, y: Math.round((H - h) / 2), w: 1400, h })
    this.addLayer({ ...l0, textStyle: thumbTextStyle(l0) })
    this.flash(wasCut(text) ? 'Teksten var lang, så bare de første 2000 tegnene er limt inn.' : 'Teksten er limt inn som et tekstlag.')
  }

  addGlow(): void {
    this.addLayer(L('glow', { color: '#f5b800' }))
  }

  /** Legger til et element koblet til laget det ble sluppet på. */
  addLinked(kind: string, pid: string): void {
    this.pendLink = pid
    if (kind === 'text') this.addText()
    else if (kind === 'image') this.openPicker('file', { mode: 'add' })
    else if (kind === 'line') this.addShape('line')
    else if (kind === 'glow') this.addGlow()
    else if (kind === 'shape') this.set({ shapeOpen: true, logoOpen: false })
    else if (kind === 'logo') this.set({ logoOpen: true, shapeOpen: false })
    else this.pendLink = null
  }

  clearPendingLink(): void {
    this.pendLink = null
  }

  linkTo(cid: string, tid: string): void {
    if (cid === tid) return
    const P = this.rootOf(tid)
    if (!P) return
    if (P.id === cid) {
      this.flash('Et lag kan ikke kobles til sitt eget underlag.')
      return
    }
    this.edit((d) => {
      for (const x of d.layers) if (x.id === cid || x.link === cid) x.link = P.id
    })
    this.set({ sel: cid, multi: [], barSel: null })
    this.flash('Lagene er koblet sammen.')
  }

  unlink(id: string): void {
    this.setL(id, { link: null })
    this.flash('Laget er koblet fra.')
  }

  /** QR-kode (samme løsning som i Loop Studio): et kvadrat nede til høyre; innholdet skrives i panelet. */
  addQr(): void {
    this.addLayer(L('shape', { kind: 'qr', name: this.d.t('QR-kode'), x: 1500, y: 660, w: 340, h: 340, fill: 'rgba(0,0,0,0)', qr: newQr() }))
  }

  /** Endrer QR-koden og lager den på nytt (biblioteket lastes første gang). */
  async setQr(id: string, p: Partial<QrSpec>): Promise<void> {
    const l = this.s.doc?.layers.find((x) => x.id === id)
    if (l?.type !== 'shape' || !l.qr) return
    const prev = l.qr
    this.setL(id, { qr: { ...prev, ...p } }, 'qr:' + id + ':' + Object.keys(p).join(','))
    const n = await updateQr(prev, p)
    const cur = this.s.doc?.layers.find((x) => x.id === id)
    if (cur?.type === 'shape' && cur.qr) this.setL(id, { qr: { ...cur.qr, url: n.url, rows: n.rows } }, 'qr:' + id + ':' + Object.keys(p).join(','))
  }

  addShape(kind: ShapeLayer['kind']): void {
    const c = this.addCol()
    const p: Partial<ShapeLayer> = { kind, fill: c }
    if (kind === 'line') Object.assign(p, { x: 660, y: 536, w: 600, h: 8, radius: 0 })
    else if (kind === 'ellipse') Object.assign(p, { x: 800, y: 380, w: 320, h: 320 })
    else Object.assign(p, { x: 760, y: 390, w: 400, h: 300, radius: kind === 'rounded' ? 40 : 0 })
    this.addLayer(L('shape', p))
  }

  addCol(): string {
    return this.s.addColor ?? this.profile().colors[0] ?? '#ffffff'
  }

  setAddColor(c: string): void {
    if (/^#[0-9a-f]{6}$/i.test(c)) this.set({ addColor: c.toLowerCase() })
  }

  /** Aksentfargen nye elementer fra «Flere elementer» får: en profilfarge som syns mot bakgrunnen. */
  presetCol(): string {
    if (this.s.addColor) return this.s.addColor
    const d = this.s.doc
    const bg = d ? (d.bg.type === 'gradient' ? d.bg.c1 : d.bg.color) : '#111111'
    const lb = luma(bg)
    const ok = (c: string) => /^#[0-9a-f]{6}$/i.test(c) && Math.abs(luma(c) - lb) > 70 && !['#ffffff', '#000000'].includes(c.toLowerCase())
    return this.profile().colors.find(ok) ?? (lb > 150 ? '#2563eb' : '#f5b800')
  }

  addPreset(it: LibItem): void {
    this.pendLink = null
    if (it.mode && it.mode !== 'back') {
      this.addShape(it.mode as ShapeLayer['kind'])
      return
    }
    if (!it.make) return
    const a = this.presetCol()
    const ls = it.make(a, ink(a)).map(([type, p]) => L(type, p))
    const root = ls[0]
    if (!root) return
    for (const l of ls.slice(1)) l.link = root.id
    this.edit((d) => {
      if (it.mode === 'back') d.layers.splice(0, 0, ...ls)
      else d.layers.push(...ls)
    })
    this.set({ sel: root.id, multi: [], logoOpen: false, shapeOpen: false, barSel: null })
  }

  detachBar(id: string): void {
    const l = this.layer(id)
    const b = barBox(l)
    if (!l || l.type !== 'text' || !b) return
    const nl = L('shape', { kind: 'line', x: b.x, y: b.y, w: b.w, h: b.h, rot: b.rot, radius: 0, fill: l.barColor, op: l.op })
    this.edit((d) => {
      const i = d.layers.findIndex((x) => x.id === id)
      const t = d.layers[i]
      if (!t || t.type !== 'text') return
      t.bar = false
      d.layers.splice(i + 1, 0, nl)
    })
    this.set({ sel: nl.id, multi: [], barSel: null })
    this.flash('Understreken er nå et eget lag og følger ikke lenger teksten.')
  }

  delLayer(id: string): void {
    this.edit((d) => {
      d.layers = d.layers.filter((x) => x.id !== id)
      for (const x of d.layers) if (x.link === id) x.link = null
    })
    this.set({ sel: null, multi: [] })
  }

  /** Velger alle lag som kan endres (ikke låste eller skjulte). */
  selectAll(): void {
    const ids = (this.s.doc?.layers ?? []).filter((l) => !l.lock && !l.hidden).map((l) => l.id)
    this.set({ sel: ids[ids.length - 1] ?? null, multi: ids.length > 1 ? ids : [], barSel: null })
  }

  /** Dupliserer det som er valgt (ett eller flere lag). */
  dupSel(): void {
    const ids = this.selIds()
    if (ids.length < 2) {
      if (ids[0]) this.dupLayer(ids[0])
      return
    }
    const map = new Map(ids.map((id) => [id, uid()]))
    const grp = regroup()
    this.edit((d) => {
      d.layers.push(...d.layers.filter((l) => map.has(l.id)).map((l) => ({ ...clone(l), id: map.get(l.id) ?? uid(), x: l.x + 40, y: l.y + 40, role: null, link: l.link ? (map.get(l.link) ?? l.link) : null, grp: grp(l.grp) })))
    })
    const out = [...map.values()]
    this.set({ sel: out[out.length - 1] ?? null, multi: out, barSel: null })
  }

  dupLayer(id: string): void {
    const nid = uid()
    this.edit((d) => {
      const i = d.layers.findIndex((x) => x.id === id)
      const src = d.layers[i]
      if (!src) return
      const c = clone(src)
      c.id = nid
      c.x += 40
      c.y += 40
      c.role = null
      c.grp = null
      d.layers.splice(i + 1, 0, c)
    })
    this.set({ sel: nid, multi: [] })
  }

  moveZ(id: string, dir: 1 | -1): void {
    this.edit((d) => {
      const i = d.layers.findIndex((x) => x.id === id)
      const j = i + dir
      const a = d.layers[i]
      const b = d.layers[j]
      if (i < 0 || !a || !b) return
      d.layers[i] = b
      d.layers[j] = a
    })
  }

  // ---------- kopier og lim inn (også mellom maler og faner) ----------

  /** Merket på utklippstavlen for lagene som kan limes inn (null = ingen). */
  clipStamp(): string | null {
    return this.getClip().length ? this.readClip()?.stamp || 'thumb' : null
  }

  private readClip(): { layers?: unknown; stamp?: string } | null {
    let c: { layers?: unknown; stamp?: string } | null = null
    try {
      c = JSON.parse(this.d.storage.get(CLIP_KEY) ?? 'null') as { layers?: unknown; stamp?: string } | null
    } catch {
      c = null
    }
    return c && Array.isArray(c.layers) ? c : this.clip
  }

  getClip(): Layer[] {
    const c = this.readClip()
    return c && Array.isArray(c.layers) ? (c.layers as Layer[]).filter((l) => l && ['text', 'image', 'shape', 'glow'].includes(l.type)).slice(0, 120) : []
  }

  selIds(): string[] {
    const m = this.s.multi
    return m.length > 1 ? m.slice() : this.s.sel ? [this.s.sel] : []
  }

  copyLayers(cut: boolean): boolean {
    const d = this.s.doc
    const ids = this.selIds()
    if (!d || !ids.length) return false
    const pick = d.layers.filter((l) => ids.includes(l.id) || (!!l.link && ids.includes(l.link)))
    const stamp = newStamp('thumb')
    const clip = { v: 1, t: this.now(), stamp, layers: clone(pick) }
    this.pasted = { key: '-', n: 0 }
    this.clip = clip
    this.d.storage.set(CLIP_KEY, JSON.stringify(clip))
    claimClipboard(stamp, pick.flatMap((l) => (l.type === 'text' && l.text ? [l.text] : [])).join('\n'))
    if (cut) {
      const gone = pick.map((l) => l.id)
      this.edit((dd) => {
        dd.layers = dd.layers.filter((x) => !gone.includes(x.id))
        for (const x of dd.layers) if (x.link && gone.includes(x.link)) x.link = null
      })
      this.set({ sel: null, multi: [], barSel: null })
      this.flash(pick.length > 1 ? 'Lagene er klippet ut.' : 'Laget er klippet ut.')
    } else this.flash(pick.length > 1 ? 'Lagene er kopiert. Lim inn med Ctrl/Cmd + V på hvilken som helst side.' : 'Laget er kopiert. Lim inn med Ctrl/Cmd + V på hvilken som helst side.')
    return true
  }

  pasteLayers(at: { x: number; y: number } | null): void {
    const d = this.s.doc
    const src = this.getClip()
    if (!d || !src.length) {
      this.flash('Ingenting å lime inn. Kopier et lag først.')
      return
    }
    const map: Record<string, string> = {}
    for (const l of src) map[l.id] = uid()
    const b = gbox(src)
    const same = src.some((l) => d.layers.some((x) => x.id === l.id))
    // samme lag limt inn flere ganger: hver kopi litt lenger ned til høyre, så de ikke ligger oppå hverandre
    const key = this.readClip()?.stamp ?? ''
    this.pasted = this.pasted.key === key ? { key, n: this.pasted.n + 1 } : { key, n: same ? 1 : 0 }
    let dx = 40 * this.pasted.n
    let dy = dx
    if (at) {
      dx = Math.round(at.x - (b.x + b.w / 2))
      dy = Math.round(at.y - (b.y + b.h / 2))
    }
    const roles = new Set(d.layers.map((l) => l.role).filter(Boolean))
    const grp = regroup()
    const add = src.map((l) => {
      const c = clone(l)
      c.id = map[l.id] ?? uid()
      c.link = l.link ? (map[l.link] ?? null) : null
      c.grp = grp(l.grp)
      c.x = Math.round(c.x + dx)
      c.y = Math.round(c.y + dy)
      if (c.role && roles.has(c.role)) c.role = null
      return c
    })
    for (const l of add) if (l.type === 'image' && l.src) void this.d.images.load(l.src)
    this.edit((dd) => {
      dd.layers.push(...add)
    })
    const newIds = new Set(Object.values(map))
    const top = add.filter((l) => !l.link || !newIds.has(l.link)).map((l) => l.id)
    this.set(top.length > 1 ? { sel: top[0] ?? null, multi: top, barSel: null, ctx: null } : { sel: top[0] ?? add[0]?.id ?? null, multi: [], barSel: null, ctx: null })
    this.flash(add.length > 1 ? 'Lagene er limt inn.' : 'Laget er limt inn.')
  }

  flipSel(axis: 'x' | 'y'): void {
    const ids = this.selIds()
    if (!ids.length) return
    this.edit((d) => {
      for (const l of d.layers) {
        if (!ids.includes(l.id)) continue
        if (axis === 'x' && l.type === 'image') l.flip = !l.flip
        else if (axis === 'x') l.flipX = !l.flipX
        else l.flipY = !l.flipY
      }
    })
  }

  // ---------- grupper ----------

  toggleMulti(id: string): void {
    this.set((s) => {
      const m = s.multi.length > 1 ? s.multi.slice() : s.sel ? [s.sel] : []
      const i = m.indexOf(id)
      if (i >= 0) m.splice(i, 1)
      else m.push(id)
      return { multi: m.length > 1 ? m : [], sel: m.length ? (m[m.length - 1] ?? null) : null, logoOpen: false }
    })
  }

  /** Lagene i samme gruppe (laget selv når det ikke er gruppert). */
  grpOf(l: Layer): string[] {
    return l.grp ? (this.s.doc?.layers ?? []).filter((x) => x.id === l.id || (x.grp === l.grp && !x.lock && !x.hidden)).map((x) => x.id) : [l.id]
  }

  private setSel(ids: readonly string[], last?: string): void {
    const u = [...new Set(ids)]
    this.set({ sel: last && u.includes(last) ? last : (u[u.length - 1] ?? null), multi: u.length > 1 ? u : [], logoOpen: false, shapeOpen: false, barSel: null })
  }

  /** Er det som er valgt, én hel gruppe? */
  isGrouped(ids: readonly string[] = this.selIds()): boolean {
    const g = this.layer(ids[0] ?? null)?.grp
    return !!g && ids.every((id) => this.layer(id)?.grp === g)
  }

  group(): void {
    const ids = this.selIds()
    if (ids.length < 2) return
    const g = uid()
    this.edit((d) => {
      for (const l of d.layers) if (ids.includes(l.id)) l.grp = g
    })
    this.flash('Lagene er gruppert. De velges, flyttes og skaleres nå sammen.')
  }

  ungroup(): void {
    const gs = new Set(this.selIds().map((id) => this.layer(id)?.grp).filter(Boolean))
    if (!gs.size) return
    this.edit((d) => {
      for (const l of d.layers) if (l.grp && gs.has(l.grp)) l.grp = null
    })
    this.flash('Gruppen er delt opp.')
  }

  moveGroup(dx: number, dy: number): void {
    const ids = this.s.multi
    if (!dx && !dy) return
    this.edit((d) => {
      for (const l of d.layers) {
        if ((ids.includes(l.id) || (!!l.link && ids.includes(l.link) && !ids.includes(l.id))) && !l.lock) {
          l.x += dx
          l.y += dy
        }
      }
    }, 'gmove')
  }

  delGroup(): void {
    const ids = this.s.multi
    this.edit((d) => {
      d.layers = d.layers.filter((l) => !ids.includes(l.id))
      for (const x of d.layers) if (x.link && ids.includes(x.link)) x.link = null
    })
    this.set({ sel: null, multi: [] })
  }

  scaleGroup(k: number): void {
    const ids = this.s.multi
    const b = gbox((this.s.doc?.layers ?? []).filter((l) => ids.includes(l.id)))
    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2
    const r = (v: number) => Math.round(v * 100) / 100
    this.edit((d) => {
      for (const l of d.layers) {
        if (!ids.includes(l.id)) continue
        const nw = l.w * k
        const nh = l.h * k
        const ncx = cx + (l.x + l.w / 2 - cx) * k
        const ncy = cy + (l.y + l.h / 2 - cy) * k
        l.x = Math.round(ncx - nw / 2)
        l.y = Math.round(ncy - nh / 2)
        l.w = Math.round(nw)
        l.h = Math.round(nh)
        if (l.type === 'text') {
          l.size = Math.max(6, Math.round(l.size * k))
          // fontpopupens størrelse (når den er valgt der) skaleres likt
          const ts = l.textStyle ? normalizeStyle(l.textStyle) : null
          if (l.textStyle && ts?.size) l.textStyle = { ...l.textStyle, size: Math.max(6, Math.round(ts.size * k)) }
          l.barH = Math.max(1, r(l.barH * k))
        }
        if (l.type === 'image') {
          l.radius = r(l.radius * k)
          l.border = r(l.border * k)
        }
        if (l.type === 'shape') {
          l.radius = r(l.radius * k)
          l.stroke = r(l.stroke * k)
        }
        if ((l.type === 'shape' || l.type === 'text') && l.paint?.length) l.paint = scalePaintsXY(l.paint, k, k, k)
        if ((l.type === 'shape' || l.type === 'image') && l.radii?.length) l.radii = l.radii.map((v) => r(v * k))
      }
    }, 'gscale')
  }

  // ---------- grunnoppsettets plassering ----------

  private baseMap(): Record<string, Layer> {
    const c = this.cat()
    if (!c || this.s.doc?.lay) return {}
    if (this.bmCat !== c) {
      this.bmCat = c
      const m: Record<string, Layer> = {}
      for (const b of this.catBase(c).layers) m[b.id] = b
      this.bm = m
    }
    return this.bm
  }

  baseFor(l: Layer): Layer | null {
    const m = this.baseMap()
    if (m[l.id]) return m[l.id] ?? null
    const d = this.s.doc
    if (!d) return null
    const same = d.layers.filter((x) => x.type === l.type && !m[x.id])
    const i = same.indexOf(l)
    const bs = Object.values(m).filter((b) => b.type === l.type && !d.layers.some((x) => x.id === b.id))
    return i >= 0 && i < bs.length ? (bs[i] ?? null) : null
  }

  movedFromBase(l: Layer): boolean {
    const b = this.baseFor(l)
    return !!b && (['x', 'y', 'w', 'h', 'rot'] as const).some((k) => Math.round(b[k] || 0) !== Math.round(l[k] || 0))
  }

  resetPos(id: string): void {
    const l = this.layer(id)
    const b = l && this.baseFor(l)
    if (!b) return
    this.setL(id, { x: b.x, y: b.y, w: b.w, h: b.h, rot: b.rot || 0 }, 'reset:' + id)
    this.flash('Laget er flyttet tilbake til grunnoppsettet.')
  }

  /** Grunnoppsettets farger og fonter (vises først i fargevelgere og fontlisten). */
  profile(): { colors: string[]; fonts: string[] } {
    const c = this.cat()
    if (!c) return { colors: [], fonts: [] }
    if (this.pfCat !== c) {
      this.pfCat = c
      this.pf = profileOf(this.catBase(c))
    }
    return this.pf
  }

  weights(font: string): readonly number[] {
    // appens egne fonter som før; fonter fra biblioteket: vektene fonten faktisk har (ingen kunstig fet)
    return FONTS.find((f) => f[0] === font)?.[1] ?? weightsOf(font) ?? [400, 700]
  }

  // ---------- zoom ----------

  setZoom(z: number): void {
    this.set({ zoom: Math.max(1, Math.min(4, z)) })
  }

  zoomIn(): void {
    const z = this.s.zoom
    this.setZoom(ZOOMS.find((x) => x > z + 0.001) ?? 4)
  }

  zoomOut(): void {
    const z = this.s.zoom
    this.setZoom([...ZOOMS].reverse().find((x) => x < z - 0.001) ?? 1)
  }

  // ---------- dra og endre størrelse på lerretet ----------

  /** Trykk på lerretet (p i 1920 × 1080). */
  pointerDown(p: { x: number; y: number }, shift: boolean, alt = false): boolean {
    const d = this.s.doc
    if (!d) return false
    const cur = this.layer(this.s.sel)
    const m = this.s.multi
    if (shift) {
      const t = hit(d.layers, p)
      if (!t) return false
      const g = this.grpOf(t)
      if (g.length < 2) this.toggleMulti(t.id)
      else {
        const now = this.selIds()
        this.setSel(g.every((id) => now.includes(id)) ? now.filter((id) => !g.includes(id)) : [...now, ...g])
      }
      return false
    }
    const gm = m.length > 1 ? hit(d.layers.filter((x) => m.includes(x.id)), p) : null
    const target = gm ?? (cur && !cur.lock && !cur.hidden && hit([cur], p) ? cur : hit(d.layers, p))
    if (!target) {
      this.set({ sel: null, multi: [], logoOpen: false, shapeOpen: false, barSel: null })
      return false
    }
    // et lag i en gruppe: hele gruppen velges (ett lag alene: dobbeltklikk eller laglisten)
    if (!gm && target !== cur) {
      const g = this.grpOf(target)
      if (g.length > 1) this.setSel(g, target.id)
    }
    this.begin('move', target, p, null, alt)
    return true
  }

  handleDown(p: { x: number; y: number }, h: string): boolean {
    const l = this.layer(this.s.sel)
    if (!l || l.lock) return false
    this.begin('resize', l, p, h)
    return true
  }

  private begin(mode: 'move' | 'resize', l: Layer, p: { x: number; y: number }, h: string | null, copy = false) {
    const d = this.s.doc
    if (!d) return
    const m = this.s.multi
    const inG = mode === 'move' && m.length > 1 && m.includes(l.id)
    const gl = inG ? d.layers.filter((x) => m.includes(x.id) && !x.lock) : null
    const gb = gl?.length ? gbox(gl) : null
    const mv = gb && gl ? gl.map((x) => x.id) : [l.id]
    const kids = mode === 'move' ? d.layers.filter((x) => x.link && mv.includes(x.link) && !mv.includes(x.id) && !x.lock).map((x) => ({ id: x.id, x: x.x, y: x.y })) : []
    this.drag = {
      copy, kids, mode, id: l.id, p0: p, h, keep: l.type === 'image', moved: false, snap: JSON.stringify(d),
      paint: mode === 'resize' && l.type === 'shape' && l.paint?.length ? clone(l.paint) : null,
      l0: gb ? { ...gb, rot: 0 } : { x: l.x, y: l.y, w: l.w, h: l.h, rot: l.rot || 0, type: l.type },
      group: gb && gl ? gl.map((x) => ({ id: x.id, x: x.x, y: x.y })) : null,
    }
    if (!inG && (this.s.sel !== l.id || m.length)) this.set({ sel: l.id, multi: [], logoOpen: false, shapeOpen: false, barSel: null })
  }

  /** Alt+dra er i gang: kopier (med koblede lag) legges øverst på samme sted, og draingen fortsetter med dem. */
  private cloneDragged(g: Drag) {
    const map = new Map([g.id, ...(g.group ?? []).map((q) => q.id), ...g.kids.map((q) => q.id)].map((id) => [id, uid()]))
    const to = (id: string) => map.get(id) ?? id
    const grp = regroup()
    const single = !g.group
    this.set((s) => {
      if (!s.doc) return null
      const d = clone(s.doc)
      d.layers.push(...d.layers.filter((l) => map.has(l.id)).map((l) => ({ ...clone(l), id: to(l.id), role: null, link: l.link ? to(l.link) : null, grp: single ? null : grp(l.grp) })))
      return { doc: d, sel: s.sel ? to(s.sel) : null, multi: s.multi.map(to), barSel: null }
    })
    g.id = to(g.id)
    g.group = g.group?.map((q) => ({ ...q, id: to(q.id) })) ?? null
    g.kids = g.kids.map((q) => ({ ...q, id: to(q.id) }))
  }

  /** k = antall bildepunkter per skjermpunkt (terskel for hjelpelinjer og for når et trykk blir et drag). */
  pointerMove(p: { x: number; y: number }, k: number, alt: boolean, shift: boolean): void {
    const g = this.drag
    const doc = this.s.doc
    if (!g || !doc) return
    const dx = p.x - g.p0.x
    const dy = p.y - g.p0.y
    const L0 = g.l0
    if (!g.moved && Math.hypot(dx, dy) < 3 * k) return
    if (!g.moved) {
      g.moved = true
      const snap = g.snap
      this.lastKey = null
      this.set((s) => ({ hist: [...s.hist, snap].slice(-60), fut: [], dirty: true }))
      if (g.copy) this.cloneDragged(g)
    }
    let patch: { x: number; y: number; w?: number; h?: number }
    let gx: number[] = []
    let gy: number[] = []
    if (g.mode === 'move') {
      let x = L0.x + dx
      let y = L0.y + dy
      const th = 8 * k
      if (snapActive(alt && !g.copy)) {
        const xs = [0, W / 2, W]
        const ys = [0, H / 2, H]
        for (const o of doc.layers) {
          if (o.id === g.id || g.group?.some((q) => q.id === o.id) || g.kids.some((q) => q.id === o.id) || o.hidden || o.type === 'glow') continue
          xs.push(o.x, o.x + o.w / 2, o.x + o.w)
          ys.push(o.y, o.y + o.h / 2, o.y + o.h)
        }
        const offs = (s: number) => [0, s / 2, s]
        const snap = (pos: number, size: number, cs: number[]) => {
          let b: number | null = null
          for (const f of offs(size)) for (const c of cs) {
            const dd = c - (pos + f)
            if (Math.abs(dd) < th && (b === null || Math.abs(dd) < Math.abs(b))) b = dd
          }
          return b
        }
        const hits = (pos: number, size: number, cs: number[], lim: number) => {
          const out: number[] = []
          for (const f of offs(size)) for (const c of cs) if (Math.abs(c - (pos + f)) < 0.5 && c > 0 && c < lim && !out.includes(c)) out.push(c)
          return out
        }
        const bx = snap(x, L0.w, xs)
        if (bx !== null) x += bx
        const by = snap(y, L0.h, ys)
        if (by !== null) y += by
        gx = hits(x, L0.w, xs, W)
        gy = hits(y, L0.h, ys, H)
      }
      patch = { x: Math.round(x), y: Math.round(y) }
    } else {
      const hd = g.h ?? 'br'
      const sx = hd[1] === 'l' ? -1 : 1
      const sy = hd[0] === 't' ? -1 : 1
      const a = (-L0.rot * Math.PI) / 180
      const ldx = dx * Math.cos(a) - dy * Math.sin(a)
      const ldy = dx * Math.sin(a) + dy * Math.cos(a)
      const mn = L0.type === 'shape' ? 1 : 20
      let w = Math.max(mn, L0.w + sx * ldx)
      let h = Math.max(mn, L0.h + sy * ldy)
      if (g.keep !== shift) {
        const r = L0.w / L0.h
        if (w / h > r) h = w / r
        else w = h * r
      }
      const b = (L0.rot * Math.PI) / 180
      const ox = (sx * (w - L0.w)) / 2
      const oy = (sy * (h - L0.h)) / 2
      const cx = L0.x + L0.w / 2 + ox * Math.cos(b) - oy * Math.sin(b)
      const cy = L0.y + L0.h / 2 + ox * Math.sin(b) + oy * Math.cos(b)
      patch = { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w: Math.round(w), h: Math.round(h) }
    }
    this.set((s) => {
      if (!s.doc) return null
      const d = clone(s.doc)
      const ox = patch.x - L0.x
      const oy = patch.y - L0.y
      if (g.group) {
        for (const q of g.group) {
          const l = d.layers.find((x) => x.id === q.id)
          if (l) {
            l.x = q.x + ox
            l.y = q.y + oy
          }
        }
      } else {
        const l = d.layers.find((x) => x.id === g.id)
        if (l) Object.assign(l, patch, g.paint && patch.w != null && patch.h != null ? resizedPaint({ w: L0.w, h: L0.h, paint: g.paint }, patch.w, patch.h) : {})
      }
      for (const q of g.kids) {
        const kk = d.layers.find((x) => x.id === q.id)
        if (kk) {
          kk.x = q.x + ox
          kk.y = q.y + oy
        }
      }
      return { doc: d, gx, gy }
    })
  }

  pointerHit(p: { x: number; y: number }): Layer | null {
    return this.s.doc ? hit(this.s.doc.layers, p) : null
  }

  /** Høyreklikkmenyen (kopier, lim inn, speil, dupliser, slett). `one` (laglisten): bare laget, ikke hele gruppen. */
  openContext(x: number, y: number, p: { x: number; y: number }, t: Layer | null, one = false): void {
    const m = this.s.multi
    if (t && !(m.length > 1 && m.includes(t.id)) && this.s.sel !== t.id) this.setSel(one ? [t.id] : this.grpOf(t), t.id)
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1920
    const vh = typeof window !== 'undefined' ? window.innerHeight : 1080
    this.set({ ctx: { x: Math.min(x, vw - 220), y: Math.min(y, vh - 260), p, on: !!t || this.selIds().length > 0, id: t?.id ?? null } })
  }

  /** Lagbildet for lagmenyens «Kopier som bilde» / «Last ned som …» (engine/layer-export.ts). Tegnes fra en kopi. */
  layerSpec(ids: readonly string[]): LayerExportSpec | null {
    return this.s.doc && ids.length ? thumbLayerSpec(this.s.doc, ids, this.d.renderer, this.d.images) : null
  }

  /** Navnet på malen (til filnavnet for lagbildet). */
  docName(): string {
    return this.s.tplName || this.cat()?.name || ''
  }

  /** «Forrige visning» (Alt+0): settes av arbeidsflaten (useStageNav), brukes av høyreklikkmenyen. */
  viewBack: () => void = () => undefined
  viewSel: () => void = () => undefined
  setViewSel(fn: () => void): void {
    this.viewSel = fn
  }
  setViewBack(fn: () => void): void {
    this.viewBack = fn
  }

  /** Før en draing: dokumentet og historikken som Escape går tilbake til. */
  beginGesture(): { doc: string; n: number; fut: string[] } | null {
    return this.s.doc ? { doc: JSON.stringify(this.s.doc), n: this.s.hist.length, fut: this.s.fut } : null
  }

  /** Escape under draing: alt går tilbake til før draingen, uten angresteg (som i Photoshop og Figma). */
  cancelGesture(g: { doc: string; n: number; fut: string[] } | null): void {
    this.pointerUp()
    if (!g) return
    this.set((s) => ({ doc: JSON.parse(g.doc) as Doc, hist: s.hist.slice(0, g.n), fut: g.fut }))
    this.keepSel()
  }

  pointerUp(): void {
    const g = this.drag
    this.drag = null
    // kopien havnet nøyaktig oppå originalen (skjelven Alt+klikk): ingen usynlig dobbel
    const at = g?.copy && g.moved ? this.layer(g.id) : null
    const from = g?.group?.find((q) => q.id === g.id) ?? g?.l0
    if (g && at && from && at.x === from.x && at.y === from.y) {
      this.set((s) => ({ doc: JSON.parse(g.snap) as Doc, hist: s.hist.slice(0, -1) }))
      this.keepSel()
    }
    this.lastKey = null
    if (this.s.gx.length || this.s.gy.length) this.set({ gx: [], gy: [] })
  }

  // ---------- bilder ----------

  /** Hvor neste bilde skal: dialogene «Dine medier» / «Fellesmappe», eller filvelgeren (håndteres av grensesnittet). */
  openPicker(kind: 'file' | 'media' | 'cloud', target: AddTarget): AddTarget {
    this.set({ logoOpen: false, shapeOpen: false, libOpen: false, picker: kind === 'file' ? null : { kind, target } })
    if (kind === 'file') this.d.pickFile(target)
    return target
  }

  closePicker(): void {
    this.pendLink = null
    this.set({ picker: null })
  }

  /** Et bilde fra Dine medier eller Fellesmappe (allerede lagret): `src` er `m:<id>` eller `ch:<id>`. */
  async placeExisting(src: string, t: AddTarget): Promise<void> {
    this.set({ picker: null })
    const probe = this.s.doc
    if (!probe) return
    if (t.mode === 'add' && src.startsWith('m:') && countImgs(probe) >= imgLimit(probe) && !this.hasSrc(probe, src)) {
      this.flash('Maks 5 bilder per mal. Fjern et bilde først.')
      return
    }
    await this.d.images.load(src)
    if (!this.alive) return
    this.placeSrc(src, t)
  }

  private hasSrc(d: Doc, src: string): boolean {
    return d.layers.some((l) => l.type === 'image' && l.src === src) || d.bg.src === src
  }

  private placeSrc(src: string, t: AddTarget) {
    if (t.mode === 'add') {
      const en = this.d.images.get(src)
      const iw = en ? en.img.naturalWidth : 4
      const ih = en ? en.img.naturalHeight : 3
      const k = Math.min((t.logo ? 520 : 900) / iw, (t.logo ? 300 : 700) / ih)
      const w = Math.round(iw * k)
      const h = Math.round(ih * k)
      this.addLayer(L('image', { src, x: Math.round(960 - w / 2), y: Math.round(540 - h / 2), w, h, fit: t.logo ? 'contain' : 'cover' }))
    } else if (t.mode === 'replace') this.setL(t.id, { src, orig: null })
    else if (t.mode === 'textfill') this.setTextFill(t.id, src)
    else this.setBg({ src, orig: null, type: 'image' })
  }

  /** Et nytt bilde fra disken eller utklippstavlen: legges i Dine medier og brukes i malen. */
  async addFile(f: Blob, t: AddTarget): Promise<void> {
    if (!/^image\/(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.type || '') || f.size > 40 * 1024 * 1024) {
      this.flash('Velg et bilde (JPG, PNG eller WebP, maks 40 MB).')
      return
    }
    const doc = this.s.doc
    if (!doc) {
      this.pendFile = f
      this.flash('Velg en mal, så legges bildet inn.')
      return
    }
    const probe = clone(doc)
    if (t.mode === 'replace' || t.mode === 'textfill') {
      const l = probe.layers.find((x) => x.id === t.id)
      if (l?.type === 'image') l.src = null
      if (l?.type === 'text') {
        l.fillSrc = null
        if (l.textStyle?.effect) l.textStyle = { ...l.textStyle, effect: { ...l.textStyle.effect, image: '' } }
      }
    }
    if (t.mode === 'bg') probe.bg.src = null
    if (countImgs(probe) >= imgLimit(probe)) {
      this.flash('Maks 5 bilder per mal. Fjern et bilde først.')
      return
    }
    this.set({ busyImg: true })
    let src: string
    try {
      // et ødelagt bilde avvises før det lagres i Dine medier (ellers ble det et tomt bildelag uten beskjed)
      if (typeof createImageBitmap === 'function') (await createImageBitmap(f)).close()
      src = await this.d.putImage(f, (f as File).name || 'bilde')
      if (!(await this.d.images.load(src))) throw new Error('bildet kan ikke vises')
    } catch {
      this.set({ busyImg: false })
      this.flash('Klarte ikke å lese bildet. Prøv JPG eller PNG.')
      return
    }
    if (!this.alive) return
    this.set({ busyImg: false })
    this.placeSrc(src, t)
  }

  /** «Isoler motiv …» på et bilde (lag eller bakgrunn): resultatet erstatter bildet (Angre tar det tilbake). */
  isolateSrc(src: string, t: AddTarget): void {
    this.d.isolate?.(src, (png) => void this.addFile(png, t))
  }

  get canIsolate(): boolean {
    return !!this.d.isolate
  }

  /** Øker ved hver kjøring og ved avbrudd: et resultat fra en eldre kjøring brukes aldri. */
  private aiGen = 0

  async runAI(id: string, kind: 'person' | 'object'): Promise<void> {
    if (this.s.ai) return
    const l = this.layer(id)
    if (!l || l.type !== 'image' || !l.src || !this.canCutout(l.src)) return
    const gen = ++this.aiGen
    const old = () => !this.alive || gen !== this.aiGen
    this.set({ ai: { id, phase: 'model', pct: 0 } })
    try {
      // bilder fra menighetens filer o.l. hentes først inn i Dine medier (TB-7EB53A: valget manglet for slike bilder)
      const from = l.src.startsWith('m:') ? l.src : await this.d.toLocal?.(l.src)
      if (old()) return
      if (!from) throw new Error('src')
      const src = await this.d.cutout(from, kind, (phase, pct) => !old() && this.set({ ai: { id, phase, pct } }))
      await this.d.images.load(src)
      if (old()) return
      const cur = this.layer(id)
      // bildet i laget er byttet eller laget er slettet mens AI-en jobbet: utklippet hører ikke til her
      if (cur?.type !== 'image' || cur.src !== l.src) return this.set({ ai: null })
      this.setL(id, { src, orig: (cur.orig?.startsWith('m:') && cur.orig) || from })
      this.set({ ai: null })
      this.flash('Bakgrunnen er fjernet. Under «Beskjær» kan du kutte bildet.')
    } catch (e) {
      if (old()) return
      this.set({ ai: null })
      if (e instanceof CancelledError) return
      this.flash(e instanceof Error && e.name === 'StallError' ? 'AI-en stoppet opp. Prøv igjen.' : typeof navigator !== 'undefined' && navigator.onLine === false ? 'Du er frakoblet. Første gang må AI-modellen lastes ned.' : 'Klarte ikke å fjerne bakgrunnen. Prøv et annet bilde eller en nyere nettleser.')
    }
  }

  /** «Avbryt» mens bakgrunnen fjernes. */
  cancelAi(): void {
    this.aiGen++
    if (this.s.ai) this.set({ ai: null })
    this.d.cancelAi?.()
  }

  /** Kan bakgrunnen fjernes? Egne bilder (m:) alltid; andre bilder når de kan hentes inn i Dine medier. */
  canCutout(src: string | null | undefined): boolean {
    return !!src && (src.startsWith('m:') || (!!this.d.toLocal && src.startsWith('ch:')))
  }

  // ---------- finjuster utklippet ----------

  /** Åpner maskeredigeringen for et utklipp (laget med AI eller tidligere finjustert). Originalen tas vare på. */
  async openMaskEdit(id: string): Promise<void> {
    const l = this.layer(id)
    const me = this.d.maskEdit
    if (!me || !l || l.type !== 'image' || !l.src || !l.orig || this.s.maskEdit) return
    try {
      const { image, mask } = await me.open(l.orig, l.src)
      if (this.alive) this.set({ maskEdit: { id, image, mask, busy: false } })
    } catch {
      if (this.alive) this.flash('Klarte ikke å åpne utklippet.')
    }
  }

  /** «Bruk»: originalen med den redigerte masken lagres som ny versjon og brukes i laget. */
  async applyMaskEdit(): Promise<void> {
    const e = this.s.maskEdit
    const me = this.d.maskEdit
    const l = e && this.layer(e.id)
    if (!e || !me || !l || l.type !== 'image' || !l.orig || e.busy) return
    this.set({ maskEdit: { ...e, busy: true } })
    try {
      const src = await me.save(l.orig, e.image, e.mask)
      await this.d.images.load(src)
      if (!this.alive) return
      this.setL(e.id, { src, orig: l.orig })
      this.set({ maskEdit: null })
      this.flash('Utklippet er oppdatert.')
    } catch {
      if (!this.alive) return
      this.set({ maskEdit: { ...e, busy: false } })
      this.flash('Klarte ikke å lagre utklippet. Nettleseren kan være full.')
    }
  }

  closeMaskEdit(): void {
    if (!this.s.maskEdit?.busy) this.set({ maskEdit: null })
  }

  selectInMask(x: number, y: number): Promise<Uint8ClampedArray | null> {
    const e = this.s.maskEdit
    return e && this.d.maskEdit ? this.d.maskEdit.select(e.image, x, y) : Promise.resolve(null)
  }

  // ---------- beskjæring ----------

  openCrop(id: string): void {
    const l = this.layer(id)
    if (!l || l.type !== 'image' || !l.src || !this.d.images.get(l.src)) return
    this.set({ cropId: id, cropBox: { cL: l.cL || 0, cT: l.cT || 0, cR: l.cR || 0, cB: l.cB || 0 }, sel: id, multi: [] })
  }

  setCropBox(b: CropBox): void {
    this.set({ cropBox: b })
  }

  closeCrop(apply: boolean): void {
    const S = this.s
    if (apply && S.cropId) this.applyCropTo(S.cropId, S.cropBox)
    this.set({ cropId: null })
  }

  /** «Fjern tomme kanter» i beskjæringsdialogen: innenfor rammen som står i dialogen nå (F-27). */
  cropTrim(): void {
    const l = this.layer(this.s.cropId)
    const t = l?.type === 'image' ? this.d.renderer.alphaBox(l.src, this.s.cropBox) : null
    if (t) this.set({ cropBox: t })
    else this.flash('Bildet har ingen gjennomsiktige kanter å fjerne.')
  }

  trim(id: string): void {
    const l = this.layer(id)
    if (!l || l.type !== 'image' || !l.src) return
    // F-27: innenfor lagets gjeldende beskjæring (før ble hele originalen trimmet, og beskjæringen forsvant)
    const b = this.d.renderer.alphaBox(l.src, { cL: l.cL, cT: l.cT, cR: l.cR, cB: l.cB })
    if (!b) {
      this.flash('Bildet har ingen gjennomsiktige kanter å fjerne.')
      return
    }
    this.applyCropTo(id, b)
    this.flash('Tomme kanter er fjernet.')
  }

  /**
   * Beskjærer slik at resultatet viser nøyaktig utsnittet som ble valgt (TB-F7323D). Før ble bare utsnittet byttet: med
   * «Fyll» (cover) ble et utsnitt med et annet sideforhold enn boksen skalert til å fylle boksen, og kantene ble kuttet
   * bort på nytt – derfor forsvant deler av personen. Nå legges boksen rundt utsnittet der det står i bildet, med samme
   * skala (som «Vis hele» gjorde før), også med rotasjon og speiling. zoom/px/py nullstilles, så hele utsnittet vises.
   */
  applyCropTo(id: string, nIn: Partial<CropBox>): void {
    const l = this.layer(id)
    if (!l || l.type !== 'image') return
    const en = this.d.images.get(l.src)
    const n = { cL: nIn.cL || 0, cT: nIn.cT || 0, cR: nIn.cR || 0, cB: nIn.cB || 0 }
    let patch: LayerPatch = n
    const nw = en?.img.naturalWidth ?? 0
    const nh = en?.img.naturalHeight ?? 0
    if (nw && nh) patch = { ...n, ...cropPlacement(l, nw, nh, n) }
    this.setL(id, patch, `crop:${id}:${this.now()}`)
  }

  // ---------- eksport ----------

  openExport(): void {
    this.set({ exp: true, sel: null, multi: [] })
    void this.calcSize()
  }

  closeExport(): void {
    if (!this.s.expBusy) this.set({ exp: false })
  }

  setExport(p: Partial<Pick<State, 'expRes' | 'expFmt' | 'expT'>>): void {
    const next = { ...p }
    if (next.expFmt === 'jpg') next.expT = false
    this.set(next)
    void this.calcSize()
  }

  private expKey(): { key: string; scale: number; type: ExportType; transparent: boolean } {
    const S = this.s
    // gjennomsiktig bakgrunn: alle formater med alfa (PNG, WebP, TIFF), ikke JPG
    const transparent = S.expT && S.expFmt !== 'jpg'
    return { key: `${S.expRes}|${S.expFmt}|${transparent ? 1 : 0}`, scale: S.expRes === '4k' ? 2 : 1, type: S.expFmt === 'jpg' ? 'jpeg' : S.expFmt, transparent }
  }

  /**
   * Bildelag som må forstørres mye i valgt oppløsning (kildebildet har for få bildepunkter): de gir et varsel i
   * eksportvinduet, men eksporten stoppes ikke. Samme utsnitt og skalering som tegningen (drawFit i engine/render.ts).
   */
  lowRes(): LowResItem[] {
    const doc = this.s.doc
    if (!doc) return []
    const scale = this.s.expRes === '4k' ? 2 : 1
    const cl = (v: number | undefined) => Math.max(0, Math.min(0.95, +(v ?? 0) || 0))
    const items: LowResItem[] = []
    for (const l of doc.layers) {
      if (l.type !== 'image' || l.hidden || !(l.op > 0) || !l.src) continue
      if (l.x >= W || l.y >= H || l.x + l.w <= 0 || l.y + l.h <= 0) continue
      const e = this.d.images.get(l.src)
      const nw = e?.img.naturalWidth ?? 0
      const nh = e?.img.naturalHeight ?? 0
      if (!nw || !nh) continue
      const left = cl(l.cL)
      const top = cl(l.cT)
      const right = Math.min(cl(l.cR), 0.95 - left)
      const bottom = Math.min(cl(l.cB), 0.95 - top)
      const f = upscale(nw * (1 - left - right), nh * (1 - top - bottom), l.w, l.h, scale, l.fit, l.zoom)
      items.push({ name: l.name || (l.role === 'person' ? 'Person' : 'Bilde'), factor: f })
    }
    return lowResLayers(items)
  }

  /** Det som mangler i filen (F-10): tomme bildeplasser, bilder som ikke kunne hentes, og fontene som må lastes. */
  missing(): { missing: Missing; fonts: FontUse[] } {
    const missing: Missing = { empty: [], lost: [] }
    const fonts: FontUse[] = []
    const S = this.s
    const bg = S.doc?.bg
    // bakgrunnsbildet er med i filen når bakgrunnen ikke er gjennomsiktig
    if (bg?.type === 'image' && bg.src && !(S.expT && S.expFmt !== 'jpg') && this.d.images.failed(bg.src)) missing.lost.push(this.d.t('Bakgrunn'))
    /** Lagets grenser (med rotasjon) når bildeflaten. */
    const inside = (l: Layer): boolean => {
      const a = ((l.rot || 0) * Math.PI) / 180
      const hw = (Math.abs(l.w * Math.cos(a)) + Math.abs(l.h * Math.sin(a))) / 2
      const hh = (Math.abs(l.w * Math.sin(a)) + Math.abs(l.h * Math.cos(a))) / 2
      const cx = l.x + l.w / 2
      const cy = l.y + l.h / 2
      return cx + hw > 0 && cx - hw < W && cy + hh > 0 && cy - hh < H
    }
    for (const l of this.s.doc?.layers ?? []) {
      if (l.hidden || !(l.op > 0) || !inside(l)) continue
      if (l.type === 'text') {
        if (!String(l.text || '').trim()) continue
        fonts.push(...fontLoads(l))
        const src = imageRefOf(l.textStyle) ?? (l.textStyle ? null : l.fillSrc)
        if (src && this.d.images.failed(src)) missing.lost.push(l.name || this.d.t('Tekst'))
      } else if (l.type === 'image') {
        const name = l.name || this.d.t(l.role === 'person' ? 'Person' : 'Bilde')
        if (!l.src) missing.empty.push(name)
        else if (this.d.images.failed(l.src)) missing.lost.push(name)
      }
    }
    return { missing, fonts }
  }

  async calcSize(): Promise<void> {
    const doc = this.s.doc
    if (!doc) return
    const k = this.expKey()
    this.sizeKey = k.key
    this.set({ expSize: null })
    try {
      const b = await this.d.renderer.exportBlob(doc, k.scale, k.type, { transparent: k.transparent })
      if (!this.alive || this.sizeKey !== k.key || !b) return
      this.expCache = { key: k.key, b, doc }
      this.set({ expSize: b.size })
    } catch {
      // størrelsen vises ikke
    }
  }

  /** Bildet i valgt oppløsning og format (gjenbruker det som ble laget for størrelsen). */
  async exportBlob(o: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<Blob> {
    const S = this.s
    if (!S.doc) throw new Error('doc')
    const k = this.expKey()
    const b = this.expCache && this.expCache.key === k.key && this.expCache.doc === S.doc ? this.expCache.b : await this.d.renderer.exportBlob(S.doc, k.scale, k.type, { transparent: k.transparent, ...o })
    if (!b) throw new Error('blob')
    return b
  }

  /** Filnavnet; med filen får navnet endelsen filen faktisk har (PNG når nettleseren ikke kan lage WebP). */
  exportName(b?: Blob): string {
    const S = this.s
    const ext = b ? extOf(b, S.expFmt) : S.expFmt
    return `${slug(S.tplName || this.cat()?.name || '')}-${S.expRes === '4k' ? '4k' : '1080p'}.${ext}`
  }

  setExpBusy(v: boolean): void {
    this.set({ expBusy: v })
  }

  // ---------- visning (kolonner) ----------

  layoutOf(m: string): ColumnLayout {
    if (m === 'custom') return this.s.customLayout ?? PRESETS.std as ColumnLayout
    return PRESETS[m] ?? (PRESETS.std as ColumnLayout)
  }

  setLayout(m: string): void {
    this.d.storage.set(LAYOUT_KEY, m)
    this.set({ layoutMode: m, viewMenu: false })
  }

  openLc(): void {
    const cur = this.layoutOf(this.s.layoutMode || 'std')
    this.set({ viewMenu: false, lcOpen: true, lcDraft: { cols: [0, 1, 2, 3, 4].map((i) => (cur.cols[i] ?? []).slice()), tabs: [0, 1, 2, 3, 4].map((i) => !!cur.tabs[i]) } })
  }

  lcFrom(preset: string): void {
    const P = PRESETS[preset]
    if (!P) return
    this.set({ lcDraft: { cols: [0, 1, 2, 3, 4].map((i) => (P.cols[i] ?? []).slice()), tabs: [0, 1, 2, 3, 4].map((i) => !!P.tabs[i]) } })
  }

  lcMove(key: PanelKey, slot: number, before: PanelKey | null): void {
    this.set((s) => {
      if (!s.lcDraft) return null
      const cols = s.lcDraft.cols.map((c) => c.filter((k) => k !== key))
      const col = cols[slot]
      if (!col) return null
      const at = before ? col.indexOf(before) : -1
      if (at >= 0) col.splice(at, 0, key)
      else col.push(key)
      return { lcDraft: { cols, tabs: s.lcDraft.tabs.slice() } }
    })
  }

  lcShift(key: PanelKey, dir: 'left' | 'right' | 'up' | 'down'): void {
    const d = this.s.lcDraft
    if (!d) return
    const si = d.cols.findIndex((c) => c.includes(key))
    const col = d.cols[si] ?? []
    const i = col.indexOf(key)
    if (dir === 'left' || dir === 'right') {
      const t = si + (dir === 'left' ? -1 : 1)
      if (t >= 0 && t <= 4) this.lcMove(key, t, null)
      return
    }
    const j = i + (dir === 'up' ? -1 : 1)
    if (j < 0 || j >= col.length) return
    this.set((s) => {
      if (!s.lcDraft) return null
      const c = s.lcDraft.cols.map((x) => x.slice())
      const cc = c[si] as PanelKey[]
      const tmp = cc[i] as PanelKey
      cc[i] = cc[j] as PanelKey
      cc[j] = tmp
      return { lcDraft: { cols: c, tabs: s.lcDraft.tabs } }
    })
  }

  lcTabs(slot: number, on: boolean): void {
    this.set((s) => (s.lcDraft ? { lcDraft: { cols: s.lcDraft.cols, tabs: s.lcDraft.tabs.map((t, i) => (i === slot ? on : t)) } } : null))
  }

  lcApply(): void {
    const d = this.s.lcDraft
    if (!d) return
    const keep = d.cols.map((c, i) => [c, !!d.tabs[i] && c.length > 1] as const).filter((x) => x[0].length)
    const Lx = validLayout({ cols: keep.map((x) => x[0]), tabs: keep.map((x) => x[1]) })
    if (!Lx) return
    this.d.storage.set(CUSTOM_KEY, JSON.stringify(Lx))
    this.d.storage.set(LAYOUT_KEY, 'custom')
    this.set({ customLayout: Lx, layoutMode: 'custom', lcOpen: false, lcDraft: null })
    this.flash('Din egen visning er lagret og brukes neste gang også.')
  }

  // ---------- sikkerhetskopi ----------

  replaceAll(cats: Category[], tpls: Template[]): Promise<void> {
    this.set({ cats })
    void this.d.repo.saveCats(cats).catch(() => undefined)
    this.queueShared()
    return this.persistTpls(tpls).then(() => undefined)
  }

  /** Kategori for en mal fra en prosjektpakke (.mlproj): samme kategori hvis den finnes og har plass, ellers første med plass. */
  packageCat(catId: string): string {
    const room = (id: string) => this.s.cats.some((k) => k.id === id) && this.tplsOf(id).length < MAX_TPL
    if (room(catId)) return catId
    return this.s.cats.find((k) => room(k.id))?.id ?? this.s.cats[0]?.id ?? catId
  }

  /** Henter malene på nytt fra lageret (etter import av en prosjektpakke). */
  /** Oversikten på startsiden: én eller flere maler endret i samme lagring. → false når det ikke ble lagret (listen er da som før). */
  async editTpls(fn: (tpls: Template[]) => Template[]): Promise<boolean> {
    await this.persistTpls(fn(this.s.tpls.slice()))
    const ok = !this.persistFailed
    if (!ok) await this.reloadTpls()
    return ok
  }

  async reloadTpls(): Promise<void> {
    const tpls = await this.d.repo.listTpls().catch(() => null)
    if (tpls && this.alive) this.set({ tpls })
  }

  setBackupBusy(v: boolean): void {
    this.set({ backupBusy: v })
  }

  /** Enkle felt grensesnittet setter direkte (menyer, dialoger). */
  ui(p: Partial<Pick<State, 'viewMenu' | 'lcOpen' | 'lcDraft' | 'ctx' | 'save' | 'logoOpen' | 'shapeOpen' | 'libOpen' | 'narrow' | 'colTab' | 'dropOn' | 'barSel' | 'sel' | 'multi'>>): void {
    this.set(p)
  }

  /** Et bilde som deles inn (lim inn, «Åpne i …»): legges i malen, eller venter til en mal er åpen. */
  receive(f: Blob): void {
    if (this.s.view === 'edit' && this.s.doc) void this.addFile(f, { mode: 'add' })
    else {
      this.pendFile = f
      this.flash('Velg en mal, så legges bildet inn.')
    }
  }

  get hasCombos(): boolean {
    return COMBOS.length > 0
  }

  get library(): typeof LIBRARY {
    return LIBRARY
  }
}

export function slug(s: string): string {
  return String(s || '').toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'thumbnail'
}
