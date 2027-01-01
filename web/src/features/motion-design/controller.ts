import { CancelledError } from '../isolate-subject/engine/segment-client'
import type { FontEntry } from '../../components/fontpicker/FontPicker.jsx'
import type { TextStyle } from '../../components/fontpicker/TextStyle.jsx'
import { legacyTextStyle } from '../../components/fontpicker/styled-layer'
import { setMdPreview, setMdResolve } from './engine/render'
import { cleanTheme, paletteOfTheme, type ThemeValue } from '../../shared/templates/theme'
import type { ToolId } from '../../domain/tool'
import { loadFonts } from '../../shared/fonts/loader'
import { bitmapImages, blobBitmap, closePic } from '../../shared/lib/blob-image'
import { claimClipboard, newStamp } from '../../shared/lib/app-clipboard'
import { createStore, type Store } from '../../shared/lib/store'
import { idle } from '../../shared/lib/idle'
import { DN_STD } from './engine/denoise'
import { envelope, type Envelope } from './engine/long'
import { cutPauses, findPauses, lostSubs, PAUSE_STD, type PauseOpts } from './engine/pauses'
import { needed, usesPerson } from './engine/person'
import { heavy, makeProxy, ProxyNote } from './engine/proxy'
import { PersonMasks, type PersonState } from './person-masks'
import { proxyDbName, proxyDel, proxyGet, proxyIds, proxyPut } from '../../infrastructure/idb/proxy-db'
import { localDataWiped } from '../../infrastructure/local-user'
import { LiveDenoise } from './engine/denoise-live'
import { AudioGapError, AudioNote, exportAudio, type AudioFormat } from './engine/export-audio'
import { audioStats, beats, clearAudioCache, freeLong, pcm, toWav, wave } from './engine/audio'
import { canEncode, exportMp4 } from './engine/export'
import {
  clamp, clipDur, colorClip, coverCrop, create, frameOverlay, exportSize, fixLanes, fmtEta, fmtT, FONTS, FORMATS, fromSrt, layout, mediaClip, mixOf, music, normalize,
  audioDur, contentDur, ovDur, overlay, srcTime, TEMPLATES, text, toSrt, TRANS, totalDur, uid, usedMedia, voiced, duckAt,
  LAYER_LABEL, LAYER_ROW, layerKey, type LayerType,
  type Clip, type Format, type Media, type MediaClip, type Music, type Overlay, type Project, type Sub, type SubAt, type TextItem, type TrackKey, SUBSTYLE,
} from './engine/model'
import { retext, retime, subAt, withLook } from './engine/subs'
import { chapterList } from './engine/chapters'
import { cdAfter, cdBefore, cdStart, moveLane, shiftLayers, spanOf, splitOv, splitSub, trimAt, withKf, type EditResult } from './engine/edit'
import { FX_DEFS, newEffect, type Effect, type FxKind } from './engine/fx'
import { analyse, minClip, syncProject, type MotionStyle } from './engine/musicsync'
import { resizeProject } from './engine/length'
import { keyAt, scaleKeys, upsertKey, valAt, type Ease, type Key, type Keys, type KfKind } from './engine/kf'
import { pack, unpack } from './engine/packfile'
import { boxFrac, drawFrame, type MediaEls, type Rect, type Rects } from './engine/render'
import { transcribe } from './engine/transcribe'
import type { FolderStatus, MotionFiles } from './files'
import type { MdEntry, MdRepo } from './repo'
import { rescueAdopt, rescueClear, rescueClearIf, rescueEntries, rescueKey, rescuePut, sigOf } from '../cloud-projects/rescue'
import type { Phrase, Vars } from './texts'
import type { DirHandle } from '../../infrastructure/fs/project-folders'
import { newQr, qrPng, qrRows, updateQr, type QrSpec } from '../../shared/qr/qr'


export type Kind = 'clip' | 'text' | 'sub' | 'music' | 'ov'
export interface Sel { type: Kind; id: string }
export interface Msg { p: Phrase; v?: Vars }
/** Kategoriene i inspektøren i Avansert. */
export type Insp = 'clip' | 'fx' | 'anim' | 'speed' | 'audio'
const inspGroup = (k: Kind) => (k === 'clip' || k === 'ov' ? 'v' : k)
export type Tab = 'media' | 'text' | 'subs' | 'audio' | 'logo' | 'trans'
export type View = 'home' | 'format' | 'tpl' | 'edit'
export type FileMode = 'lib' | 'replace' | 'music' | 'music-replace' | 'vo' | 'logo' | 'drop'
export interface Loc { v?: string; f?: string; p?: string }
export interface MenuItem { l: Phrase; k: string; danger: boolean; click: () => void }
export interface Menu { x: number; y: number; items: (MenuItem | 'sep')[] }
export interface Xform { type: Kind; id: string; mode: 'move' | 'crop' }
/** Eksportinnstillinger i Avansert: oppløsning, bildefrekvens, kvalitet, lyd, undertekster i bildet og område (sekunder). */
export interface ExpAdv { res: '720' | '1080' | '4k'; fps: 24 | 25 | 30 | 60; quality: 'low' | 'mid' | 'high'; audio: boolean; subs: boolean; range: 'all' | 'custom'; from: number; to: number }
export interface ExpState { q: '1080-30' | '1080-60' | '4k-30' | '4k-60'; busy: boolean; pct: number; phase: Msg | null; msg: Msg | null; err: boolean; adv?: ExpAdv; kind: 'video' | 'audio'; af: AudioFormat }
export interface AiState { lang: 'norwegian' | 'english'; model: string; busy: boolean; msg: Msg | null; err: boolean }
export interface Hit { kind: 'music' | 'clip' | 'ov' | 'stage'; t: number; lane?: number; idx?: number }
export interface TransHit { kind: 'tin' | 'tout' | 'clip'; id: string; t: number }

export interface MState {
  ready: boolean
  view: View
  entries: MdEntry[]
  fmt: Format | null
  cw: string
  ch: string
  tplThumbs: Record<string, string>
  /** Fargetema for malene (felles fargevelger; null = Standard, malens egne farger). Huskes mellom øktene. */
  tplTheme: ThemeValue
  msg: Msg | null
  proj: Project | null
  projectId: string | null
  sel: Sel | null
  multi: Sel[]
  t: number
  playing: boolean
  zoom: number
  tab: Tab
  /** Markøren som skal få navn (feltet i Prosjekt får fokus). */
  markFocus?: string | null
  replaceFor: string | null
  exp: ExpState | null
  ai: AiState
  toast: Msg | null
  saved: Phrase
  autosave: boolean
  /** Avansert modus (huskes på enheten): ekstra verktøy i egenskapspanelet. */
  adv: boolean
  pv: { w: number; h: number; cw: number; ch: number }
  /** Fullskjermvisning av komposisjonen (se toggleFull). */
  full: boolean
  /**
   * «Fyll skjermen»: forhåndsvisningen over hele skjermflaten (100dvh, safe areas) der nettleseren ikke har ekte
   * fullskjerm for elementer (Safari på iPhone). Ikke ekte fullskjerm – nettleserens egne linjer kan synes.
   */
  immersive: boolean
  narrow: boolean
  /** Telefon på siden: lav skjerm med berøring (panelene står ved siden av videoen). */
  low: boolean
  vw: number
  dragOver: boolean
  clipDrag: { id: string; dx: number } | null
  packing: boolean
  secOpen: Record<string, boolean>
  /** Undertekst: tekstene, eller stil og plassering. */
  subView: 'text' | 'style'
  drawer: 'l' | 'r'
  /** Smal skjerm: «Legg til»-panelet er lukket (bare fanene vises), så forhåndsvisningen får plassen. */
  panelShut: boolean
  menu: Menu | null
  /** Music Sync analyserer musikken (lastetilstand) */
  syncBusy: boolean
  trDrag: { type: string; x: number; y: number; hit: TransHit | null } | null
  medDrag: { id: string; name: string; x: number; y: number; hit: Hit | null } | null
  xform: Xform | null
  /** Teksten som redigeres direkte på lerretet (dobbeltklikk), eller null. */
  inlineText: string | null
  /** Teksten er nettopp lagt til: den kan dras med en gang, til man begynner å skrive. */
  inlineFresh: boolean
  curveCh: 'm' | 'r' | 'g' | 'b'
  folder: FolderStatus | null
  folderDlg: boolean
  folderBusy: Msg | null
  waiting: { pid: string; name: string }[]
  picker: { kind: 'media' | 'cloud'; mode: FileMode } | null
  vo: { since: number; secs: number } | null
  hasClip: boolean
  hasLook: { aud: boolean } | null
  lastExp: boolean
  pause: PauseState | null
  /** Lett arbeidskopi som lages nå. */
  light: { id: string; pct: number } | null
  /** Tekst bak personen: hvor langt appen er kommet med å finne personen. null = klart. */
  person: PersonState | null
  /** Videoene som har en arbeidskopi i bruk. */
  lightHave: string[]
  /** En lydfil er eksportert i økten (kan lagres i Dine medier). */
  lastAud: boolean
  /** Avansert mediebibliotek: filene fra siste import som ikke kunne brukes, med årsak. */
  binErr: { name: string; why: Phrase }[]
  /** Avansert: valgt kategori i inspektøren (Klipp, Effekter, Animasjon, Hastighet, Lyd). */
  insp: Insp
  /** Synlig del av tidslinjen (sekunder): venstre kant og bredde. Endres av rulling og zoom, aldri av prosjektet. */
  tlView: { l: number; w: number }
  /** Tidslinjens høyde i piksler (dratt av brukeren; huskes i nettleseren). null = standard. */
  tlH: number | null
  /** Øker når noe utenfor tilstanden er endret (bølgeformer, filer, historikk). */
  rev: number
}

/** Dialogen «Fjern pauser». `list` = pausene som blir borte med valgte innstillinger (null = ingen tydelig forskjell på tale og stillhet). */
export interface PauseState { kind: 'clip' | 'music'; id: string; busy: boolean; pct: number; opts: PauseOpts; list: [number, number][] | null; /** Undertekster som ligger i pausene og blir borte. */ subs: number; msg: Phrase | null }

export interface MDeps {
  repo: MdRepo
  files: MotionFiles
  /** «Isoler motiv …»: hele Isolate Subject i en popup med bildet; `apply` får PNG-en ved «Ferdig – sett inn». */
  isolate?(blob: Blob, name: string, apply: (png: Blob, name: string) => void): void
  storage: { get(k: string): string | null; set(k: string, v: string): void }
  confirm(p: Phrase, v?: Vars): boolean
  /** Går ut med ulagrede endringer: lagre, ikke lagre eller bli. Uten den brukes `confirm`. */
  askLeave?(): Promise<'save' | 'discard' | 'stay'>
  /** Hvem de ulagrede endringene tilhører (innlogget bruker). */
  owner?: string
  /** Oversetter en tekst (også meldinger fra motoren). */
  t(p: Phrase, v?: Vars): string
  pickFile(mode: FileMode, accept: string): void
  pickSrt(): void
  pickProject(): void
  pickDirectory(opts: { id: string; startIn?: string }): Promise<DirHandle | null>
  foldersSupported(): boolean
  download(blob: Blob, name: string): void
  /** Lagrer et bilde eller en video i Dine medier. → ID i Dine medier. */
  toMedia(blob: Blob, name: string): Promise<string>
  /** «Bruk i …» (SHR-02): åpner et annet verktøy med filen fra Dine medier. */
  openIn?(tool: ToolId, assetId: string): void
  onLocation(loc: Loc, replace: boolean): void
  now?: () => number
}

export const KEYS = { clip: 'clips', text: 'texts', sub: 'subs', music: 'music', ov: 'ov' } as const
const TK: Record<Kind, TrackKey> = { clip: 'video', text: 'text', sub: 'subs', music: 'music', ov: 'ov' }
export const LANEH = { text: 26, ov: 40, music: 30 } as const
type LaneKind = keyof typeof LANEH
const isLane = (k: string): k is LaneKind => k in LANEH
/** Tidslinjezoom (piksler per sekund): fra flere timer på skjermen til enkeltbilder. */
export const ZMIN = 0.02
export const ZMAX = 1200
/** Tidslinjens lengde: det lengste av innholdet og prosjektvarigheten. */
export const tlEnd = (p: Project): number => Math.max(contentDur(p), totalDur(p))

/** Flere elementer enn dette lages bare rundt spillehodet. */
const MANY = 24
const LIM: Record<'video' | 'image' | 'audio', number> = { video: 4e9, image: 60e6, audio: 600e6 }
export const TRDUR: Record<string, number> = { whip: 0.4, match: 0.2, ramp: 0.5, xzoom: 0.6, chroma: 0.5, leak: 0.9, mask: 0.7 }
export const HX = [-1, 0, 1, 1, 1, 0, -1, -1]
export const HY = [-1, -1, -1, 0, 1, 1, 1, 0]
export const VIDEO_ACCEPT = 'video/mp4,video/webm,video/quicktime,video/x-m4v,.mov,.m4v'
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'
export const ALL_ACCEPT = `${VIDEO_ACCEPT},${IMAGE_ACCEPT},audio/*`

/** Ferdige tekster (fanen «Tekst»). */
export const PRESETS: { l: Phrase; d: Phrase; o: Partial<TextItem> }[] = [
  { l: 'Tittel', d: 'Stor overskrift', o: { text: 'Tittel', size: 130, weight: 800, upper: true, anim: 'rise' } },
  { l: 'Undertittel', d: 'Mindre linje under tittelen', o: { text: 'Undertittel', size: 56, weight: 500, y: 0.62, anim: 'fade' } },
  { l: 'Brødtekst', d: 'Lengre tekst', o: { text: 'Skriv teksten her', size: 42, weight: 400, maxW: 0.7, anim: 'fade' } },
  { l: 'Navneskilt', d: 'Navn nede til venstre', o: { text: 'Navn Navnesen', size: 54, weight: 800, color: '#111111', box: 'block', bg: '#ffffff', align: 'left', x: 0.07, y: 0.82, anim: 'slide' } },
  { l: 'Etikett', d: 'Liten merkelapp', o: { text: 'Nyhet', size: 34, weight: 800, upper: true, track: 0.16, color: '#111111', box: 'block', bg: '#f5b82c', y: 0.3, anim: 'pop' } },
  { l: 'Oppfordring', d: 'Tekst som ligner en knapp', o: { text: 'Meld deg på', size: 44, weight: 800, upper: true, track: 0.1, box: 'block', bg: '#ff5a36', y: 0.75, anim: 'pop' } },
  { l: 'Sitat', d: 'Skrives frem bokstav for bokstav', o: { text: '«Sitat her»', font: 'Playfair Display', italic: true, weight: 500, size: 80, maxW: 0.78, anim: 'type', dur: 6 } },
  { l: 'Nedtelling', d: 'Teller ned sekunder', o: { text: '10', countdown: true, cdFrom: 10, font: 'Bebas Neue', weight: 400, size: 300, anim: 'none', dur: 10 } },
]

const TRA = '#2a2a2a'
const TRB = '#c9c5bc'
/** Overgangsflisene (fanen «Overganger»): nøkkel, navn og forhåndsvisning. */
export const TRSTD: [string, Phrase, string][] = [
  ['none', 'Hard kutt', `linear-gradient(90deg, ${TRA} 49%, #f5b82c 49% 51%, ${TRB} 51%)`], ['fade', 'Kryssoverblending', `linear-gradient(90deg, ${TRA}, ${TRB})`], ['dip', 'Via svart', `linear-gradient(90deg, ${TRA}, #000000 50%, ${TRB})`],
  ['whip', 'Sveip', `repeating-linear-gradient(90deg, ${TRA} 0 7px, ${TRB} 7px 10px)`], ['xzoom', 'Kryss-zoom', `repeating-radial-gradient(circle, ${TRA} 0 6px, ${TRB} 6px 8px)`], ['ramp', 'Fartsrampe', `repeating-linear-gradient(110deg, ${TRA} 0 4px, ${TRB} 4px 12px)`],
  ['match', 'Match cut', `radial-gradient(circle at 30% 50%, ${TRB} 14%, transparent 15%), radial-gradient(circle at 70% 50%, ${TRA} 14%, transparent 15%), linear-gradient(90deg, ${TRA} 50%, ${TRB} 50%)`], ['mask', 'Maskering', `linear-gradient(90deg, ${TRB} 36%, #000000 44% 56%, ${TRA} 64%)`],
  ['chroma', 'Kromatisk glitch', 'linear-gradient(90deg, #b8383b 0 33%, #2f9a5c 33% 66%, #3b58c4 66%)'], ['leak', 'Lyslekkasje', `radial-gradient(circle at 40% 40%, #ffe7b0, #ff8a3c 35%, #7a1e12 70%, ${TRA})`],
  ['dipw', 'Via hvitt', `linear-gradient(90deg, ${TRA}, #ffffff 50%, ${TRB})`], ['push-l', 'Skyv mot venstre', `linear-gradient(90deg, ${TRA} 45%, #111111 45% 55%, ${TRB} 55%)`], ['cover-l', 'Dekk fra høyre', `linear-gradient(90deg, ${TRA} 55%, ${TRB} 55%)`], ['wipe-r', 'Visk mot høyre', `linear-gradient(90deg, ${TRB} 50%, ${TRA} 50%)`],
  ['zoom-in', 'Zoom inn', `radial-gradient(circle, ${TRB} 20%, ${TRA} 72%)`], ['blur', 'Uskarp', `linear-gradient(90deg, ${TRA} 15%, ${TRB} 85%)`], ['iris', 'Sirkel', `radial-gradient(circle, ${TRB} 34%, ${TRA} 35%)`],
]
export const LINKC = ['#f5b82c', '#3ccf7a', '#5b7cff', '#ff5a5f', '#c77dff', '#2ec4d6']
export const linkColor = (link: string): string => LINKC[[...link].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % LINKC.length] ?? '#f5b82c'

type Item = Clip | TextItem | Sub | Music | Overlay
type AnyRec = Record<string, unknown>
const itemsOf = (p: Project, k: Kind): Item[] => p[KEYS[k]] as Item[]
const startOf = (x: Item): number => ('start' in x ? x.start : 0)

export const fileBase = (p: Pick<Project, 'name'>): string =>
  String(p.name || 'motion-design').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-').slice(0, 60) || 'motion-design'

interface DragState {
  kind: Kind
  id: string
  edge: 'l' | 'r' | undefined
  x0: number
  y0: number
  p0: Project
  lanes0: Project['lanes']
  o: AnyRec
  l: { start: number; dur: number } | null
  moved: boolean
  snaps: number[]
  /** Tidslinjens rulleposisjon da draingen startet (automatisk panorering regnes med i flyttingen). */
  sl0: number
  /** Siste pekerposisjon (panoreringen flytter klippet videre selv om pekeren står stille). */
  ev: { clientX: number; clientY: number } | null
}

interface XfBox { cx: number; cy: number; w: number; h: number; rot: number; it: AnyRec; clip?: boolean; sw?: number; sh?: number; cr?: { l: number; t: number; r: number; b: number } }

/** Motion design: tilstand og handlinger (samme oppførsel som media-lab/src/pages/motion-design/logic.js). */
/** Laster fontene tekstene og undertekstene bruker (fonter fra biblioteket hentes ved bruk). */
function projFonts(p: Project): Promise<unknown> {
  // også fontene i et fontskifte (tekst som bytter font underveis), så forhåndsvisning og eksport tegner dem riktig
  return loadFonts([...p.texts.flatMap((x) => [{ font: x.font, weight: x.weight, italic: x.italic }, ...(x.fonts ?? []).map((f) => ({ font: f, weight: x.weight, italic: x.italic }))]), { font: p.subStyle.font, weight: p.subStyle.weight }])
}

/** Lagret fargetema for malene (ugyldig → Standard). */
function readTheme(v: string | null | undefined): ThemeValue {
  try {
    return cleanTheme(JSON.parse(v ?? 'null'))
  } catch {
    return null
  }
}

/** En video i et felt på D sekunder: lengre video kuttes (fra start), kortere spilles saktere så lengden blir D. */
function fitVideo(len: number, D: number): { in: number; out: number; speed: number } {
  if (!(len > 0)) return { in: 0, out: D, speed: 1 }
  if (len >= D) return { in: 0, out: D, speed: 1 }
  return { in: 0, out: len, speed: Math.max(0.1, len / D) }
}


/**
 * Music Sync og manuelle endringer: når synkroniseringen er i bruk og brukeren endrer lengden på et klipp (dra i kanten,
 * trim, tallfelt, deling …), merkes klippet som fast – lengden beholdes når Music Sync kjøres på nytt. Synkroniseringen
 * selv og globale endringer av tiden (lengdevalg, «tilpass lengden») merker ikke.
 */
function markFixed(a: Project, b: Project, key?: string): Project {
  if (!b.sync || key === 'sync' || key === 'retime' || key === 'len') return b
  let changed = false
  let clips = b.clips, texts = b.texts, ov = b.ov
  if (a.clips !== b.clips) {
    const old = new Map(a.clips.map((c) => [c.id, c]))
    clips = b.clips.map((c) => {
      const o = old.get(c.id)
      if (!o || c.fix) return c
      if (Math.abs(clipDur(c) - clipDur(o)) > 0.005) { changed = true; return { ...c, fix: true } }
      return c
    })
  }
  // tekster og rammer som flyttes eller får ny lengde for hånd
  const mv = <X extends { id: string; start: number; dur: number; fix?: boolean }>(nw: X[], od: X[]): X[] => {
    if (nw === od) return nw
    const old = new Map(od.map((x) => [x.id, x]))
    return nw.map((x) => {
      const o = old.get(x.id)
      if (!o || x.fix) return x
      if (Math.abs(x.start - o.start) > 0.005 || Math.abs(x.dur - o.dur) > 0.005) { changed = true; return { ...x, fix: true } }
      return x
    })
  }
  texts = mv(b.texts, a.texts)
  ov = mv(b.ov, a.ov)
  return changed ? { ...b, clips, texts, ov } : b
}

/** Det som ligger i nødlageret for et prosjekt. `rev` = revisjonen endringene bygde på. */
interface MdRescue { project: Project; projectId: string | null; rev: number | null }
/** Signatur av innholdet (uten miniatyrer og tid). */
const mdSig = (p: Project): string => sigOf({ ...p, thumb: '', updated: 0, media: p.media.map((m) => ({ ...m, thumb: '' })) })

export class MotionController {
  readonly state: Store<MState>
  private masks = new PersonMasks({ owner: () => this.d.owner || null, getBlob: (id) => this.getBlob(id), project: () => (this.alive ? this.s.proj : null), onState: (person) => this.alive && this.set({ person }) })
  M: MediaEls = { vids: {}, imgs: {}, person: this.masks.at }
  waves: Record<string, string | null> = {}
  urls: Record<string, string> = {}
  t = 0
  dirty = false
  private d: MDeps
  private now: () => number
  private alive = true
  private auds: Record<string, HTMLAudioElement> = {}
  private hid: HTMLDivElement | null = null
  private past: string[] = []
  private future: string[] = []
  private hk: string | null = null
  private ht = 0
  private svT: ReturnType<typeof setTimeout> | undefined
  private toastT: ReturnType<typeof setTimeout> | undefined
  private raf = 0
  private act = 0
  private idleDraw = 0
  private pt0 = 0
  private pn0 = 0
  private vp: Project | null = null
  private vr: [number, number][] = []
  private rects: Rects = {}
  private drag: DragState | null = null
  private clip: { items: { type: Kind; it: Item }[]; t0: number; st: number[]; stamp: string } | null = null
  private lookClip: { col: AnyRec; aud: AnyRec | null } | null = null
  private exporting = false
  private lastAudBlob: { blob: Blob; name: string } | null = null
  private lastExpBlob: { blob: Blob; name: string } | null = null
  private vo: { rec: MediaRecorder; st: MediaStream; t0: number } | null = null
  private voI: ReturnType<typeof setInterval> | undefined
  private voStart = 0
  private lastLoc = ''
  private quiet = false
  private ro: ResizeObserver | null = null
  /** Elementer i grensesnittet som kontrolleren tegner i eller treffer mot. */
  readonly els: {
    root: HTMLDivElement | null; canvas: HTMLCanvasElement | null; stage: HTMLDivElement | null; tl: HTMLDivElement | null; tlInner: HTMLDivElement | null
    clipRow: HTMLDivElement | null; ovRow: HTMLDivElement | null; musicRow: HTMLDivElement | null; ph: HTMLDivElement | null; time: HTMLSpanElement | null
  } = { root: null, canvas: null, stage: null, tl: null, tlInner: null, clipRow: null, ovRow: null, musicRow: null, ph: null, time: null }
  private refs: Partial<Record<keyof MotionController['els'], (el: never) => void>> = {}

  constructor(deps: MDeps) {
    this.d = deps
    // Bildefyll (fontpopupen): bildene er medier i prosjektet
    setMdResolve((r) => this.urls[r] ?? null)
    this.now = deps.now ?? Date.now
    const st = deps.storage
    // «Tell ned fra» er åpen som standard: nedtellingens lengde skal synes med en gang (TB-EB63E9)
    let secOpen: Record<string, boolean> = { Tid: true, 'Tell ned fra': true }
    try {
      const v = JSON.parse(st.get('motiondesign.sections') ?? 'null') as unknown
      if (v && typeof v === 'object') secOpen = { 'Tell ned fra': true, ...(v as Record<string, boolean>) }
    } catch {
      // standard
    }
    this.state = createStore<MState>({
      ready: false, view: 'home', entries: [], fmt: null, cw: '1080', ch: '1080', tplThumbs: {}, tplTheme: readTheme(st.get('motiondesign.tpltheme')), msg: null, proj: null, projectId: null, sel: null, multi: [], t: 0, playing: false,
      zoom: 60, tab: 'media', replaceFor: null, exp: null, ai: { lang: 'norwegian', model: 'onnx-community/whisper-base', busy: false, msg: null, err: false },
      toast: null, saved: '', autosave: st.get('motiondesign.autosave') === '1', adv: st.get('motiondesign.advanced') === '1', pv: { w: 640, h: 360, cw: 640, ch: 360 }, full: false, immersive: false, narrow: false, vw: 1440, dragOver: false,
      clipDrag: null, packing: false, syncBusy: false, pause: null, light: null, lightHave: [], person: null, secOpen, subView: 'text', drawer: 'l', panelShut: false, low: false, menu: null, trDrag: null, medDrag: null, xform: null, inlineText: null, inlineFresh: false, curveCh: 'm', folder: null, folderDlg: false,
      folderBusy: null, waiting: [], picker: null, vo: null, hasClip: false, hasLook: null, lastExp: false, lastAud: false, binErr: [], insp: 'clip', tlView: { l: 0, w: 30 }, tlH: Number(st.get('motiondesign.tlh')) || null, rev: 0,
    })
  }

  get s(): MState {
    return this.state.get()
  }

  private lastSel: Kind | null = null

  set(p: Partial<MState> | ((s: MState) => Partial<MState> | null)): void {
    this.state.set((s) => {
      const patch = typeof p === 'function' ? p(s) : p
      if (!patch) return s
      // en fane eller et panel som velges, åpner panelet igjen på smal skjerm
      if (s.panelShut && patch.panelShut === undefined && (patch.tab || patch.drawer)) patch.panelShut = false
      // inspektørens kategori beholdes mellom klipp og videospor, men starter på Klipp/Tekst for en annen type element
      // (sammenlignes med forrige valgte element, også når valget var fjernet imellom)
      if (patch.sel) {
        const prev = s.sel?.type ?? this.lastSel
        this.lastSel = patch.sel.type
        if (patch.insp === undefined && prev && inspGroup(patch.sel.type) !== inspGroup(prev)) return { ...s, ...patch, insp: 'clip' }
      }
      return { ...s, ...patch }
    })
  }

  /** Et ref-tilbakekall per element (samme funksjon hver gang). */
  bind<K extends keyof MotionController['els']>(k: K): (el: MotionController['els'][K]) => void {
    const hit = this.refs[k] as ((el: MotionController['els'][K]) => void) | undefined
    if (hit) return hit
    const fn = (el: MotionController['els'][K]) => {
      this.els[k] = el
      if (k === 'stage') this.observeStage()
      if (k === 'root') this.observeRoot()
      if (k === 'tl') this.watchWheel()
    }
    this.refs[k] = fn as (el: never) => void
    return fn
  }

  poke(): void {
    this.act = performance.now()
  }

  flash(p: Phrase, v?: Vars): void {
    clearTimeout(this.toastT)
    this.set({ toast: v ? { p, v } : { p } })
    this.toastT = setTimeout(() => this.alive && this.set({ toast: null }), 4200)
  }

  /** Starter tegnesløyfen og skjult beholder for videoene. */
  mount(): void {
    this.alive = true
    if (!this.hid) {
      const h = document.createElement('div')
      h.setAttribute('aria-hidden', 'true')
      h.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;'
      document.body.appendChild(h)
      this.hid = h
    }
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.loop)
    setTimeout(() => this.alive && void this.tidyLight(), 4000)
    setTimeout(() => this.alive && void this.masks.tidy(async (id) => (await this.d.files.name(id)) !== null), 6000)
  }

  dispose(): void {
    if (!this.alive) return // kalles både av visningen og av skallet
    if (this.s.immersive) {
      document.documentElement.removeAttribute('data-ml-immersive')
      window.removeEventListener('keydown', this.immKey)
    }
    // lukkes med ulagrede endringer (utlogging, feil i visningen): tas vare på og lagres så langt det går
    if (this.dirty) {
      this.rescueNow()
      void this.saveNow()
    }
    this.alive = false
    this.aiStop?.abort()
    cancelAnimationFrame(this.raf)
    clearInterval(this.voI)
    clearTimeout(this.toastT)
    if (this.vo) for (const t of this.vo.st.getTracks()) t.stop()
    this.ro?.disconnect()
    this.rootRo?.disconnect()
    this.closeMedia()
    this.dnLive.dispose()
    this.hid?.remove()
    this.hid = null
  }

  /* ---------- prosjekter ---------- */

  private askedNew = false

  /** Fanen er synlig igjen: er prosjektet lagret i en annen fane og ikke endret her, vises det nyeste. */
  async checkRemote(): Promise<void> {
    const id = this.s.projectId, at = this.s.proj
    // urørt siden vi begynte å lese? (begynner brukeren å redigere, vinner det, og lagringen tar konflikten)
    const still = () => this.alive && this.s.view === 'edit' && this.s.projectId === id && this.s.proj === at && !this.dirty && !this.svT && !this.saving && !this.isBusy && !this.playing
    if (!id || this.checking || !still()) return
    this.checking = true
    try {
      const n = await this.d.repo.newer(id)
      if (n && still() && (await this.openProject(n.project, id, () => still() && n.adopt()))) this.flash('Prosjektet er oppdatert med endringer fra en annen fane.')
    } finally {
      this.checking = false
    }
  }
  private checking = false

  async refresh(): Promise<void> {
    try {
      const entries = await this.d.repo.list()
      if (!this.alive) return
      this.set({ entries, ready: true })
      // et nytt prosjekt som aldri ble lagret (full nettleser): tilbys én gang per åpning
      if (this.s.view === 'home' && !this.askedNew) {
        this.askedNew = true
        const back = await this.offerRescue(null, null)
        if (back) await this.openRescued(back)
      }
    } catch {
      if (this.alive) this.set({ ready: true, msg: { p: 'Nettleseren tillater ikke lagring her. Prøv et vanlig vindu (ikke privat).' } })
    }
  }

  newProject(): void {
    this.set({ view: 'format', msg: null })
    this.location()
  }

  goBack(): void {
    this.set({ view: this.s.view === 'tpl' ? 'format' : 'home', msg: null })
    this.location()
  }

  pickFormat(f: Format): void {
    this.set({ view: 'tpl', fmt: f, tplThumbs: {} })
    this.location()
    void this.genThumbs()
  }

  /** Skisser per format og tema (blob-adresser): tilbake til et tema du har brukt er umiddelbart. */
  private thumbCache = new Map<string, Record<string, string>>()
  private thumbRun = 0

  /**
   * Skissene i malvalget i valgt tema. Et nytt tema avbryter køen straks (ingen opphopning ved raske bytter); mens nye
   * skisser lages, vises de forrige, og de nye legges inn samlet per bilde. JPEG-kodingen er asynkron (toBlob).
   */
  private async genThumbs(): Promise<void> {
    const f = this.s.fmt
    if (!f) return
    const run = ++this.thumbRun
    const th = this.s.tplTheme
    const ck = f.k + ':' + f.w + 'x' + f.h + '|' + JSON.stringify(th)
    const have = this.thumbCache.get(ck)
    if (have && Object.keys(have).length >= TEMPLATES.length) {
      this.set({ tplThumbs: have })
      return
    }
    try {
      if (document.fonts?.ready) await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))])
    } catch {
      // fortsett uten
    }
    const out: Record<string, string> = { ...(have ?? {}) }
    this.thumbCache.set(ck, out)
    // høyst 12 tema i minnet (egne farger under dragging lager mange); de eldste frigjøres
    while (this.thumbCache.size > 12) {
      const [k0, v0] = this.thumbCache.entries().next().value as [string, Record<string, string>]
      this.thumbCache.delete(k0)
      const inUse = new Set(Object.values(this.s.tplThumbs))
      for (const u of Object.values(v0)) if (u.startsWith('blob:') && !inUse.has(u)) URL.revokeObjectURL(u)
    }
    const pal = paletteOfTheme(th)
    let raf = 0
    const flush = () => {
      raf = 0
      if (this.alive && run === this.thumbRun && this.s.view === 'tpl' && this.s.fmt === f) this.set((st) => ({ tplThumbs: { ...st.tplThumbs, ...out } }))
    }
    for (const tp of TEMPLATES) {
      if (out[tp.k]) continue
      // klikk behandles først; valgt mal (editoren åpnet) eller nytt tema: ikke lag flere skisser
      await idle()
      if (!this.alive || run !== this.thumbRun || this.s.view !== 'tpl' || this.s.fmt !== f) return
      const p = create(f, tp.k, undefined, pal)
      const sc = 420 / Math.max(f.w, f.h)
      const c = document.createElement('canvas')
      c.width = Math.round(f.w * sc)
      c.height = Math.round(f.h * sc)
      try {
        const g = c.getContext('2d')
        if (g) {
          drawFrame(g, c.width, c.height, p, { vids: {}, imgs: {} }, tp.tt, null)
          const bl = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.82))
          out[tp.k] = bl ? URL.createObjectURL(bl) : c.toDataURL('image/jpeg', 0.82)
        }
      } catch {
        // malen vises uten bilde
      }
      if (!raf) raf = requestAnimationFrame(flush)
    }
    flush()
  }

  /** Felles fargevelger over malene: nye skisser i temaet; valget huskes. */
  setTplTheme(v: ThemeValue): void {
    this.set({ tplTheme: v })
    try {
      this.d.storage.set('motiondesign.tpltheme', JSON.stringify(v))
    } catch {
      // bare for denne økten
    }
    void this.genThumbs()
  }

  async pickTpl(k: string): Promise<void> {
    const f = this.s.fmt
    if (!f) return
    const p = create(f, k, undefined, paletteOfTheme(this.s.tplTheme))
    const id = await this.d.repo.save(null, p).catch(() => null)
    await this.openProject(p, id)
  }

  applyCustom(): void {
    const w = parseInt(this.s.cw, 10)
    const h = parseInt(this.s.ch, 10)
    if (!(w >= 240 && w <= 4096 && h >= 240 && h <= 4096)) {
      this.set({ msg: { p: 'Bredde og høyde må være mellom 240 og 4096.' } })
      this.flash('Bredde og høyde må være mellom 240 og 4096.')
      return
    }
    this.pickFormat({ k: 'custom', name: 'Egendefinert', ratio: `${w}×${h}`, w: Math.round(w / 2) * 2, h: Math.round(h / 2) * 2 })
  }

  async openEntry(e: MdEntry): Promise<void> {
    try {
      const p = await this.d.repo.open(e.id)
      const back = await this.offerRescue(e.id, p)
      if (back) await this.openRescued(back)
      else await this.openProject(p, e.id)
    } catch {
      this.set({ msg: { p: 'Prosjektet kunne ikke åpnes.' } })
    }
  }

  /** `still` = kontrolleres i samme øyeblikk som prosjektet byttes; sier den nei, skjer ingenting. → om det ble åpnet. */
  async openProject(raw: Project, projectId: string | null, still?: () => boolean): Promise<boolean> {
    let p: Project
    try {
      p = normalize(raw)
    } catch {
      this.set({ msg: { p: 'Prosjektet kunne ikke åpnes.' } })
      return false
    }
    if (!still) this.closeMedia()
    const urls: Record<string, string> = {}
    const sizes: Record<string, number> = {}
    let fst = await this.d.files.status(p).catch((): FolderStatus => ({ folder: null, access: false, inBrowser: 0, notCopied: 0 }))
    if (!still && fst.folder && !fst.access && (await this.d.files.requestAccess(p).catch(() => false))) fst = await this.d.files.status(p)
    let missing = 0
    for (const m of p.media) {
      const b = await this.d.files.open(m.id)
      if (!b) {
        missing++
        continue
      }
      urls[m.id] = URL.createObjectURL(b)
      sizes[m.id] = b.size
      if (m.kind === 'image' && /png|webp|gif/.test(b.type) && !/^data:image\/(webp|png)/.test(m.thumb)) {
        const bm = await blobBitmap(b)
        if (bm) {
          const th = thumbOf(bm, bm.width, bm.height, true)
          if (th) m.thumb = th
          bm.close()
        } else {
          const im = new Image()
          im.src = urls[m.id] ?? ''
          try {
            await im.decode()
            const th = thumbOf(im, im.naturalWidth, im.naturalHeight, true)
            if (th) m.thumb = th
          } catch {
            // beholder miniatyren
          }
        }
      }
    }
    const light = await this.loadLight(p)
    if (still && !still()) {
      for (const u of [...Object.values(urls), ...Object.values(light)]) URL.revokeObjectURL(u)
      return false
    }
    this.closeMedia()
    this.urls = urls
    this.sizes = sizes
    this.lights = light
    this.dirty = false
    this.past = []
    this.future = []
    this.t = 0
    this.playing = false
    clearAudioCache()
    // resultater fra et annet prosjekt skal ikke kunne sendes videre herfra
    this.lastExpBlob = null
    this.lastAudBlob = null
    this.expAdv = { ...this.expAdv, range: 'all', from: 0, to: 0 }
    this.set({ lastExp: false, lastAud: false, view: 'edit', proj: p, projectId, sel: null, multi: [], t: 0, playing: false, tab: 'media', drawer: 'l', panelShut: p.media.length + p.texts.length + p.ov.length + p.music.length + p.subs.length > 0, replaceFor: null, exp: null, saved: '', msg: null, folder: fst, lightHave: Object.keys(light), xform: null, menu: null, rev: this.s.rev + 1 })
    void projFonts(p) // fonter fra biblioteket lastes ved bruk; tegnesløyfen bruker dem når de er klare
    this.location()
    if (missing) this.flash(fst.folder && !fst.access ? '{n} filer ligger i prosjektmappen. Gi tilgang under «Prosjektmappe».' : '{n} filer mangler og vises tomme.', { n: missing })
    this.syncMediaEls()
    setTimeout(() => this.fitZoom(), 60)
    this.masks.changed(true)
    for (const m of p.media) if (m.kind !== 'image' && this.s.proj?.id === p.id) await this.makeWave(m.id)
    return true
  }

  closeMedia(): void {
    this.dropJob()
    for (const v of Object.values(this.M.vids)) {
      this.dnLive.drop(v)
      try {
        v.pause()
        v.removeAttribute('src')
        v.load()
        v.remove()
      } catch {
        // allerede fjernet
      }
    }
    for (const a of Object.values(this.auds)) {
      this.dnLive.drop(a)
      try {
        a.pause()
        a.removeAttribute('src')
        a.load()
      } catch {
        // allerede fjernet
      }
    }
    for (const u of [...Object.values(this.urls), ...Object.values(this.lights)]) URL.revokeObjectURL(u)
    this.lights = {}
    this.pauseEnv = null
    if (this.s.pause) this.set({ pause: null })
    this.M = { vids: {}, imgs: {}, person: this.masks.at }
    this.masks.close()
    this.auds = {}
    this.urls = {}
    this.waves = {}
  }

  async leave(): Promise<void> {
    this.stop()
    // autolagring på, eller en lagring som pågår: gjør den ferdig, så spørsmålet bare kommer når noe faktisk er ulagret
    if (this.svT || this.saving || (this.s.autosave && this.dirty)) await this.saveNow()
    if (this.dirty) {
      const a = this.d.askLeave ? await this.d.askLeave() : this.d.confirm('Du har endringer som ikke er lagret. Vil du lagre dem før du går tilbake?') ? 'save' : 'stay'
      if (a === 'stay' || !this.alive || this.s.view !== 'edit') return
      if (a === 'save') {
        await this.saveNow()
        // lagringen feilet: bli i editoren, så ingenting går tapt
        if (this.dirty) {
          return
        }
      } else rescueClear(rescueKey(this.rescueBase(this.s.projectId)))
      this.dirty = false
    }
    this.closeMedia()
    this.set({ view: 'home', proj: null, projectId: null, sel: null, multi: [], exp: null, xform: null, menu: null, folderDlg: false })
    this.location()
    void this.refresh()
  }

  async delProject(e: MdEntry): Promise<void> {
    const folder = await this.d.files.hasFolder({ id: e.docId }).catch(() => null)
    const ok = folder
      ? this.d.confirm('Fjerne «{name}» fra listen? Filene i prosjektmappen «{folder}» blir liggende på PC-en, og prosjektet kan åpnes igjen med «Åpne prosjektmappe».', { name: e.name, folder })
      : this.d.confirm('Slette «{name}»? Filene ligger fortsatt i Dine medier, der du kan slette dem.', { name: e.name })
    if (!ok) return
    try {
      if (folder) await this.d.files.forget({ id: e.docId })
      await this.d.repo.remove(e.id)
    } catch {
      // listen hentes på nytt under
    }
    void this.refresh()
  }

  async openProjectFile(f: File): Promise<void> {
    if (!/\.motion$/i.test(f.name) || f.size > 8e9) {
      this.set({ msg: { p: 'Velg en .motion-prosjektfil.' } })
      return
    }
    this.set({ msg: { p: 'Åpner prosjektfilen …' } })
    try {
      const p = await unpack(f, async (blob, name) => {
        const pid = 'unpack'
        return this.d.files.add({ id: pid }, blob, name).catch(() => null)
      })
      const id = await this.d.repo.save(null, p)
      this.set({ msg: null })
      await this.openProject(p, id)
    } catch (e) {
      this.set({ msg: { p: e instanceof Error && e.message ? e.message : 'Prosjektfilen kunne ikke åpnes.' } })
    }
  }

  async saveFile(): Promise<void> {
    const p = this.s.proj
    if (!p || this.s.packing) return
    this.set({ packing: true })
    try {
      const b = await pack(p, async (id) => {
        const blob = await this.d.files.open(id)
        if (!blob) return null
        const m = p.media.find((x) => x.id === id)
        return { blob, name: (await this.d.files.name(id)) ?? m?.name ?? 'fil' }
      })
      this.d.download(b, `${fileBase(p)}.motion`)
      this.flash('Prosjektfilen er lastet ned med alle filene.')
    } catch {
      this.flash('Prosjektfilen kunne ikke lages.')
    }
    this.set({ packing: false })
  }

  /* ---------- prosjektmappe ---------- */

  openFolderDlg(): void {
    if (!this.s.proj) return
    this.set({ folderDlg: true })
    void this.refreshFolder()
  }

  private async refreshFolder(): Promise<void> {
    const p = this.s.proj
    if (!p) return
    const st = await this.d.files.status(p).catch(() => null)
    if (this.alive && st) this.set({ folder: st })
  }

  async pickFolder(): Promise<void> {
    const p = this.s.proj
    if (!p || !this.d.foldersSupported()) return
    const dir = await this.d.pickDirectory({ id: 'motion-prosjekt', startIn: 'videos' })
    if (!dir) return
    this.set({ folderBusy: { p: 'Kopierer filene til mappen …' } })
    try {
      await this.saveNow()
      await this.d.files.copyToFolder(p, dir, (n, t) => this.alive && this.set({ folderBusy: { p: 'Kopierer {n} av {t} …', v: { n, t } } }))
      this.flash('Prosjektet ligger nå i mappen «{name}». Kopien i nettleseren er beholdt.', { name: dir.name })
    } catch (e) {
      this.flash(e instanceof Error && e.message ? e.message : 'Kunne ikke kopiere til mappen. Ingenting er slettet.')
    }
    this.set({ folderBusy: null })
    await this.refreshFolder()
  }

  async grantFolder(): Promise<void> {
    const p = this.s.proj
    if (!p) return
    if (await this.d.files.requestAccess(p)) {
      this.set({ folderDlg: false })
      await this.saveNow()
      await this.openProject(p, this.s.projectId)
    } else this.flash('Fikk ikke tilgang til prosjektmappen.')
  }

  async freeBrowser(): Promise<void> {
    const p = this.s.proj
    if (!p) return
    if (!this.d.confirm('Fjerne kopiene av filene fra nettleseren? Bare filer som er kontrollert i prosjektmappen fjernes. Prosjektet virker deretter bare når mappen er tilgjengelig på denne PC-en.')) return
    try {
      const n = await this.d.files.freeBrowserCopies(p)
      this.flash('{n} filer er fjernet fra nettleseren. Originalene ligger i prosjektmappen.', { n })
    } catch (e) {
      this.flash(e instanceof Error && e.message ? e.message : 'Kunne ikke frigjøre plass.')
    }
    await this.refreshFolder()
  }

  async openFolder(): Promise<void> {
    if (!this.d.foldersSupported()) return
    const dir = await this.d.pickDirectory({ id: 'motion-prosjekt' })
    if (!dir) return
    this.set({ msg: { p: 'Åpner prosjektmappen …' } })
    try {
      const p = await this.d.files.openFromFolder(dir)
      await this.d.repo.list()
      const existing = this.d.repo.findDoc(p.id)
      const id = await this.d.repo.save(existing, p)
      this.set({ msg: null })
      await this.refresh()
      await this.openProject(p, id)
    } catch (e) {
      this.set({ msg: { p: e instanceof Error && e.message ? e.message : 'Prosjektmappen kunne ikke åpnes.' } })
    }
  }

  /* ---------- historikk og lagring ---------- */

  pushHist(): void {
    const p = this.s.proj
    if (!p) return
    this.past.push(JSON.stringify(p))
    if (this.past.length > 80) this.past.shift()
    this.future = []
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }

  /** Endrer prosjektet. Endringer med samme `key` innen 0,9 s blir ett angresteg. */
  setProj(fn: (p: Project) => Project, hist = true, key?: string): void {
    if (hist) {
      const now = this.now()
      if (!key || key !== this.hk || now - this.ht > 900) this.pushHist()
      this.hk = key ?? null
      this.ht = now
    }
    const s0 = this.s.proj
    if (!s0) return
    const q = fn(s0)
    // «Fjern pauser» har alt flyttet alt som hører til (cutPauses)
    const n = markFixed(s0, key === 'pauses' ? q : this.linkFollow(s0, q), key)
    const had = new Set<string>()
    const pin = new Set<string>()
    for (const k of ['texts', 'ov', 'music'] as const) for (const x of s0[k]) had.add(x.id)
    for (const k of ['texts', 'ov', 'music'] as const) for (const x of n[k]) if (!had.has(x.id)) pin.add(x.id)
    this.set({ proj: fixLanes(n, pin) })
    this.afterProj()
  }

  private afterProj(): void {
    this.syncMediaEls()
    this.masks.changed()
    this.queueSave()
  }

  /** Setter prosjektet uten historikk og lagring (under dra; lagres når musen slippes). */
  private live(fn: (p: Project) => Project): void {
    const p = this.s.proj
    if (p) this.set({ proj: markFixed(p, fn(p)) })
  }

  undo(): void {
    const prev = this.past.pop()
    if (!prev || !this.s.proj) return
    this.future.push(JSON.stringify(this.s.proj))
    this.hk = null
    this.set({ proj: JSON.parse(prev) as Project })
    this.afterProj()
  }

  redo(): void {
    const next = this.future.pop()
    if (!next || !this.s.proj) return
    this.past.push(JSON.stringify(this.s.proj))
    this.hk = null
    this.set({ proj: JSON.parse(next) as Project })
    this.afterProj()
  }

  private queueSave(): void {
    // også med autolagring: til lagringen er ferdig, kan endringen gå tapt hvis siden lukkes
    this.dirty = true
    if (!this.s.autosave) {
      if (this.s.saved !== 'Ikke lagret') this.set({ saved: 'Ikke lagret' })
      return
    }
    clearTimeout(this.svT)
    if (this.s.saved !== 'Lagrer …') this.set({ saved: 'Lagrer …' })
    this.svT = setTimeout(() => void this.saveNow(), 900)
  }

  /**
   * Miniatyren til prosjektkortet: et bilde med innhold. Spillehodet først, så flere steder i videoen – mange maler
   * starter på svart, og på iPhone er videoene ikke dekodet før de spilles (de tegnes da som en mørk flate). Uten
   * innhold noe sted: miniatyren av første bilde/video i prosjektet. null = ingen (kortet viser da en reserve).
   */
  private makeThumb(p: Project): string | null {
    const s = 360 / Math.max(p.w, p.h)
    const c = document.createElement('canvas')
    c.width = Math.round(p.w * s)
    c.height = Math.round(p.h * s)
    const g = c.getContext('2d', { willReadFrequently: true })
    if (!g) return null
    const T = totalDur(p)
    const times = [this.t > 0.05 ? this.t : 1.5, 1.5, T * 0.35, T * 0.55, T * 0.75, T * 0.2, T * 0.9].map((t) => Math.max(0, Math.min(t, T - 0.02)))
    for (const t of times) {
      g.save()
      drawFrame(g, c.width, c.height, p, this.M, t, null)
      g.restore()
      if (hasContent(g, c.width, c.height)) return c.toDataURL('image/jpeg', 0.72)
    }
    // reserve: miniatyren av første bilde eller video i prosjektet (lagret ved import)
    const m = p.media.find((x) => (x.kind === 'image' || x.kind === 'video') && x.thumb)
    return m ? m.thumb : null
  }

  // ---------- nødlagring: lukking, omlasting og lagringsfeil ----------

  private rescueBase(id: string | null): string {
    return `md.${this.d.owner || 'lokal'}.${id ?? 'new'}`
  }

  /** Ulagrede endringer skrives synkront til nettleserens nødlager. → false = ingenting å ta vare på, eller ikke plass. */
  rescueNow(): boolean {
    const p = this.s.proj
    if (!p || this.s.view !== 'edit' || !this.dirty) return false
    const id = this.s.projectId
    const key = rescueKey(this.rescueBase(id))
    const put = (project: Project) => rescuePut(key, { project, projectId: id, rev: id ? this.d.repo.revOf(id) : null } satisfies MdRescue, mdSig(p))
    // miniatyrene er bare til pynt: uten dem når prosjektet ellers ikke får plass (de hentes fra det lagrede)
    return put(p) || put({ ...p, thumb: '', media: p.media.map((m) => ({ ...m, thumb: '' })) })
  }

  /**
   * Tilbyr ulagrede endringer fra forrige økt. → prosjektet som skal åpnes i stedet (og om det skal lagres), ellers null.
   * Har noen lagret prosjektet i mellomtiden, blir endringene et eget prosjekt.
   */
  private async offerRescue(id: string | null, saved: Project | null): Promise<{ project: Project; id: string | null; key: string } | null> {
    for (const { key, r } of rescueEntries<MdRescue>(this.rescueBase(id))) {
      let mine: Project
      try {
        mine = normalize(r.data.project)
      } catch {
        continue
      }
      if (saved && r.sig === mdSig(saved)) {
        rescueClear(key)
        continue
      }
      // autolagring på og ingen andre har lagret imens: det siste sekundet hentes uten spørsmål
      const last = this.s.autosave && !!id && this.d.repo.revOf(id) === r.data.rev
      if (!last && !this.d.confirm('Det finnes endringer som ikke ble lagret ({when}). Vil du hente dem tilbake?', { when: new Date(r.at).toLocaleString() })) {
        rescueClear(key)
        continue
      }
      const thumbs = new Map((saved?.media ?? []).map((m) => [m.id, m.thumb]))
      mine = { ...mine, media: mine.media.map((m) => (m.thumb ? m : { ...m, thumb: thumbs.get(m.id) ?? '' })) }
      if (!saved || !id || this.d.repo.revOf(id) === r.data.rev) return { project: mine, id, key }
      return { project: { ...mine, id: uid('p'), name: `${mine.name || this.d.t('Uten navn')} (${this.d.t('gjenopprettet')})` }, id: null, key }
    }
    return null
  }

  /** Åpner de gjenopprettede endringene og lagrer dem straks; nødlagringen ryddes først når de er lagret. */
  private async openRescued(o: { project: Project; id: string | null; key: string }): Promise<void> {
    await this.openProject(o.project, o.id)
    if (this.s.view !== 'edit') return
    rescueAdopt(o.key, this.rescueBase(o.id))
    this.dirty = true
    await this.saveNow()
    if (!this.dirty) this.flash('Endringene er hentet tilbake.')
  }

  private saving: Promise<void> | null = null

  /** Lagrer det som vises (én lagring om gangen, så et nytt prosjekt ikke blir opprettet to ganger). */
  async saveNow(): Promise<void> {
    while (this.saving) await this.saving
    const run = this.write()
    this.saving = run
    try {
      await run
    } finally {
      this.saving = null
    }
  }

  private async write(): Promise<void> {
    clearTimeout(this.svT)
    this.svT = undefined
    if (!this.alive && !this.dirty) return // lukket, og lagringen før denne tok med alt
    const p = this.s.proj
    if (!p) return
    let thumb = p.thumb || ''
    try {
      thumb = this.makeThumb(p) ?? thumb
    } catch {
      // beholder forrige miniatyr
    }
    try {
      const before = this.s.projectId
      const id = await this.d.repo.save(before, { ...p, thumb, updated: this.now() })
      const copy = this.d.repo.takeCopy()
      const inFolder = copy ? false : await this.d.files.writeProject(p).catch(() => false)
      // endret mens lagringen pågikk: fortsatt ulagret
      const cur = this.s.proj
      const all = cur === p
      if (cur?.id === p.id || !cur) this.dirty = !!cur && !all
      for (const k of [rescueKey(this.rescueBase(before)), rescueKey(this.rescueBase(id))]) {
        if (all) rescueClear(k)
        else rescueClearIf(k, mdSig(p))
      }
      if (cur && cur.id === p.id) {
        const saved = !all ? (this.s.autosave ? 'Lagrer …' : 'Ikke lagret') : inFolder ? 'Lagret i prosjektmappen' : 'Lagret i nettleseren'
        // også når editoren er lukket: en lagring som venter, skal bygge på riktig prosjekt
        this.set({ projectId: id, saved, ...(copy ? { proj: { ...cur, id: copy.docId, name: copy.name } } : {}) })
        if (copy) {
          // angre/gjør om skal ikke gå tilbake til originalens identitet (og prosjektmappe)
          const own = (h: string): string => {
            const x = JSON.parse(h) as Project
            return JSON.stringify({ ...x, id: copy.docId, ...(x.name === p.name ? { name: copy.name } : {}) })
          }
          this.past = this.past.map(own)
          this.future = this.future.map(own)
        }
        if (this.alive && before !== id) this.location(true)
        if (!all && this.s.autosave && !this.svT) this.queueSave()
      }
      if (copy) this.flash('Prosjektet ble endret i en annen fane. Endringene dine ligger nå i «{name}», og ingenting er overskrevet.', { name: copy.name })
    } catch {
      this.dirty = true
      const kept = this.rescueNow()
      if (!this.alive) return
      this.set({ saved: 'Kunne ikke lagre' })
      this.flash(kept ? 'Kunne ikke lagre. Endringene er tatt vare på i nettleseren og tilbys neste gang du åpner prosjektet. Prøv å lagre igjen, eller eksporter.' : 'Kunne ikke lagre. Nettleseren kan være full.')
    }
  }

  async saveBrowser(): Promise<void> {
    await this.saveNow()
    if (!this.dirty) this.flash('Prosjektet er lagret.')
  }

  toggleAdv(): void {
    const on = !this.s.adv
    this.d.storage.set('motiondesign.advanced', on ? '1' : '0')
    this.set({ adv: on })
  }

  toggleAutosave(): void {
    const on = !this.s.autosave
    this.d.storage.set('motiondesign.autosave', on ? '1' : '0')
    this.set({ autosave: on })
    if (on && this.dirty) void this.saveNow()
    this.flash(on ? 'Autolagring er på.' : 'Autolagring er av. Husk å lagre.')
  }

  /* ---------- adresse (nettleserens tilbake/fram) ---------- */

  private location(replace = false): void {
    if (this.quiet) return
    const s = this.s
    const loc: Loc = s.view === 'edit' && s.projectId ? { p: s.projectId } : s.view === 'tpl' && s.fmt ? { v: 'tpl', f: s.fmt.k === 'custom' ? `${s.fmt.w}x${s.fmt.h}` : s.fmt.k } : s.view === 'format' ? { v: 'format' } : {}
    const key = JSON.stringify(loc)
    if (key === this.lastLoc) return
    this.lastLoc = key
    this.d.onLocation(loc, replace)
  }

  /** Følger adressen (oppstart og nettleserens tilbake/fram). */
  async followLocation(loc: Loc): Promise<void> {
    const key = JSON.stringify(loc)
    if (!this.s.ready || key === this.lastLoc) return
    this.lastLoc = key
    this.quiet = true
    try {
      if (this.s.view === 'edit' && loc.p !== this.s.projectId) {
        this.stop()
        if (this.svT || this.dirty) await this.saveNow()
        // gikk det ikke, har brukeren alt svart ja til å gå ut (router-vakten), og endringene ligger i nødlageret
        this.dirty = false
        this.closeMedia()
        this.set({ proj: null, projectId: null, sel: null, multi: [], exp: null, xform: null, menu: null, folderDlg: false })
      }
      if (loc.p) {
        if (loc.p === this.s.projectId) return
        const e = this.s.entries.find((x) => x.id === loc.p)
        if (e) await this.openEntry(e)
        else this.set({ view: 'home' })
        return
      }
      if (loc.v === 'tpl' && loc.f) {
        const m = /^(\d+)x(\d+)$/.exec(loc.f)
        const f = m ? { k: 'custom', name: 'Egendefinert', ratio: `${m[1]}×${m[2]}`, w: Number(m[1]), h: Number(m[2]) } : FORMATS.find((x) => x.k === loc.f)
        if (f) {
          this.set({ view: 'tpl', fmt: f, tplThumbs: {} })
          void this.genThumbs()
          return
        }
      }
      this.set({ view: loc.v === 'format' || loc.v === 'tpl' ? 'format' : 'home', msg: null })
      if (this.s.view === 'home') void this.refresh()
    } finally {
      this.quiet = false
    }
  }

  /* ---------- medieelementer ---------- */

/**
   * Et opptak uten pauser kan bli hundrevis av klipp. Nettleseren klarer ikke så mange videoelementer samtidig, så da
   * finnes bare de som ligger rundt spillehodet. null = få nok til å ha alle, som før.
   */
  private nearEls(p: Project): Set<string> | null {
    const nv = [...p.clips, ...p.ov].reduce((n, c) => n + (c.kind === 'video' ? 1 : 0), 0)
    if (nv <= MANY && p.music.length <= MANY) {
      this.winT = null
      return null
    }
    const t = this.winT ?? this.t
    this.winT = t
    const out = new Set<string>()
    const add = (id: string, a: number, b: number) => { if (b > t - 2 && a < t + 10) out.add(id) }
    for (const l of layout(p)) add(l.c.id, l.start, l.end)
    for (const o of p.ov) add(o.id, o.start, o.start + ovDur(o))
    for (const m of p.music) add(m.id, m.start, m.loop ? Infinity : m.start + m.out - m.in)
    return out
  }
  /** Tidspunktet elementene er valgt rundt, når det er for mange til å ha alle. */
  private winT: number | null = null
  private follow(t: number): void {
    if (this.winT === null || Math.abs(t - this.winT) < 1) return
    this.winT = t
    this.syncMediaEls()
  }

  /** Venter til videoene ved tiden `t` er lastet (og med `seek`: står på riktig bilde). */
  private async ready(t: number, seek: boolean): Promise<void> {
    const p = this.s.proj
    if (!p) return
    this.follow(t)
    const on: { v: HTMLVideoElement; at: number }[] = []
    const add = (id: string, at: number) => {
      const v = this.M.vids[id]
      if (v) on.push({ v, at })
    }
    for (const l of layout(p)) if (l.c.kind === 'video' && t >= l.start - 0.1 && t < l.end) add(l.c.id, srcTime(l.c, Math.max(0, t - l.start)))
    for (const o of p.ov) if (o.kind === 'video' && t >= o.start - 0.1 && t < o.start + ovDur(o)) add(o.id, srcTime(o, Math.max(0, t - o.start)))
    if (!seek && on.every(({ v }) => v.readyState >= 2 || v.error || this.stuck.has(v))) return
    const wait = (v: HTMLVideoElement, ok: () => boolean) => (ok() || v.error || this.stuck.has(v) ? Promise.resolve() : new Promise<void>((r) => {
      const evs = ['loadedmetadata', 'loadeddata', 'seeked', 'canplay', 'error']
      const done = () => {
        clearTimeout(to)
        for (const e of evs) v.removeEventListener(e, look)
        r()
      }
      const look = () => { if (ok() || v.error) done() }
      const to = setTimeout(() => {
        // en video som aldri blir klar, skal ikke stoppe hvert eneste bilde i eksporten
        this.stuck.add(v)
        done()
      }, 8000)
      for (const e of evs) v.addEventListener(e, look)
    }))
    await Promise.all(on.map(async ({ v, at }) => {
      await wait(v, () => v.readyState >= 1)
      if (seek ? Math.abs(v.currentTime - at) > 0.02 : v.readyState < 2 && !v.seeking) v.currentTime = at
      await wait(v, () => !v.seeking && v.readyState >= 2)
    }))
  }
  private stuck = new WeakSet<HTMLVideoElement>()

  /* ---------- lett arbeidskopi ---------- */

  /** Arbeidskopiene (media-ID → adresse). Brukes bare i forhåndsvisningen. */
  private lights: Record<string, string> = {}
  private sizes: Record<string, number> = {}
  /** Originalene er i bruk (eksport, stillbilde). `hold`: tegnesløyfen venter så lenge. */
  private orig = 0
  private hold = 0
  private lightStop = false

  /** Kjører `fn` med originalene i stedet for arbeidskopiene. */
  private async withOriginals<T>(fn: () => Promise<T>): Promise<T> {
    if (!Object.keys(this.lights).length) return fn()
    this.orig++
    this.hold++
    this.syncMediaEls()
    try {
      return await fn()
    } finally {
      this.orig--
      this.syncMediaEls()
      if (this.alive && !this.orig) await this.ready(this.t, true).catch(() => undefined)
      this.hold--
    }
  }

  hasLight = (id: string): boolean => id in this.lights
  isHeavy = (m: Media): boolean => heavy(m, this.sizes[m.id] ?? 0)

  private async loadLight(p: Project): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    const me = this.d.owner || null
    if (typeof indexedDB === 'undefined') return out
    try {
      const have = new Set(await proxyIds(me))
      for (const m of p.media) {
        const r = have.has(m.id) ? await proxyGet(me, m.id) : undefined
        if (r) out[m.id] = URL.createObjectURL(r.blob)
      }
    } catch {
      // uten arbeidskopier brukes originalene
    }
    return out
  }

  /** Kopier av videoer som ikke finnes lenger, og kopier som er over 60 dager gamle, slettes. */
  private async tidyLight(): Promise<void> {
    const me = this.d.owner || null
    if (typeof indexedDB === 'undefined') return
    try {
      if (!(await indexedDB.databases()).some((d) => d.name === proxyDbName(me))) return
      for (const id of await proxyIds(me)) {
        const r = await proxyGet(me, id)
        const gone = (await this.d.files.name(id)) === null
        if (r && !this.hasLight(id) && (gone || Date.now() - r.at > 60 * 864e5)) await proxyDel(me, id)
      }
    } catch {
      // prøves igjen neste gang
    }
  }

  private dropLight(id: string): void {
    const u = this.lights[id]
    if (!u) return
    delete this.lights[id]
    this.syncMediaEls()
    URL.revokeObjectURL(u)
    this.set({ lightHave: Object.keys(this.lights) })
  }

  async makeLight(m: Media): Promise<void> {
    if (this.s.light || this.hasLight(m.id)) return
    const me = this.d.owner || null
    const blob = await this.getBlob(m.id)
    if (!blob) {
      this.flash('Filen mangler. Legg den inn på nytt og prøv igjen.')
      return
    }
    this.lightStop = false
    const stop = () => this.lightStop || !this.alive
    this.set({ light: { id: m.id, pct: 0 } })
    let url = ''
    try {
      const out = await makeProxy(blob, m, { aborted: stop, onPct: (pct) => this.set({ light: { id: m.id, pct } }) })
      url = URL.createObjectURL(out)
      const got = await probe('video', url)
      if (!got || Math.abs(got.dur - m.dur) > 0.5) throw new ProxyNote('Denne videoen kan ikke gjøres om til arbeidskopi i nettleseren. Den kan brukes som før.')
      if (stop() || localDataWiped()) throw new Error('abort')
      await proxyPut(me, m.id, { blob: out, at: Date.now() })
      if (!this.alive || !this.s.proj?.media.some((x) => x.id === m.id)) return
      this.lights[m.id] = url
      this.set({ lightHave: Object.keys(this.lights) })
      url = ''
      if (!this.orig) this.syncMediaEls()
      this.flash('Arbeidskopien er klar. Eksporten bruker fortsatt originalen.')
    } catch (e) {
      if (!this.alive) return
      if (e instanceof ProxyNote) this.flash(e.message as Phrase)
      else if (!(e instanceof Error && e.message === 'abort')) this.flash('Nettleseren har ikke plass til arbeidskopien.')
    } finally {
      if (url) URL.revokeObjectURL(url)
      if (this.alive) this.set({ light: null })
    }
  }

  stopLight(): void {
    this.lightStop = true
  }

  async deleteLight(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      await proxyDel(this.d.owner || null, id).catch(() => undefined)
      this.dropLight(id)
    }
    this.flash('Arbeidskopien er slettet. Originalen brukes i forhåndsvisningen.')
  }

  /* ---------- tekst bak personen ---------- */

  startPerson(): void {
    void this.masks.run().catch(() => undefined)
  }

  stopPerson(): void {
    this.masks.stop()
  }

  /** Teksten ligger ikke over noe på videosporet, så det er ingen person å legge den bak. */
  personNowhere(): boolean {
    const p = this.s.proj
    return !!p && usesPerson(p) && !Object.keys(needed(p)).length
  }

  /* ---------- fjern pauser ---------- */

  private pauseEnv: { media: string; env: Envelope } | null = null

  async openPauses(kind: 'clip' | 'music', id: string): Promise<void> {
    const x = this.pauseItem(kind, id)
    if (!x) return
    if (kind === 'clip' && (x as MediaClip).rev) {
      this.flash('Slå av baklengs avspilling før du fjerner pauser.')
      return
    }
    if (kind === 'music' && (x as Music).loop) {
      this.flash('Slå av «Gjenta til videoen er slutt» før du fjerner pauser.')
      return
    }
    this.stop()
    const st: PauseState = { kind, id, busy: true, pct: 0, opts: this.s.pause?.opts ?? PAUSE_STD, list: null, subs: 0, msg: null }
    this.set({ pause: st })
    const mine = () => this.alive && this.s.pause?.id === id && this.s.pause.busy
    try {
      if (this.pauseEnv?.media !== x.media) {
        const blob = await this.getBlob(x.media)
        const env = blob ? await envelope(blob, { aborted: () => !mine(), onPct: (pct) => mine() && this.set((s) => (s.pause ? { pause: { ...s.pause, pct } } : null)) }) : null
        if (!mine()) return
        if (!env) {
          this.set({ pause: { ...st, busy: false, msg: 'Lyden i filen kunne ikke leses, så pausene kan ikke finnes.' } })
          return
        }
        this.pauseEnv = { media: x.media, env }
      }
      this.set({ pause: { ...st, busy: false } })
      this.setPause({})
    } catch {
      if (mine()) this.set({ pause: { ...st, busy: false, msg: 'Lyden i filen kunne ikke leses, så pausene kan ikke finnes.' } })
    }
  }

  private pauseItem(kind: 'clip' | 'music', id: string): MediaClip | Music | null {
    const p = this.s.proj
    if (kind === 'music') return p?.music.find((m) => m.id === id) ?? null
    const c = p?.clips.find((k) => k.id === id)
    return c?.kind === 'video' ? c : null
  }

  setPause(o: Partial<PauseOpts>): void {
    const S = this.s.pause
    const x = S && this.pauseItem(S.kind, S.id)
    if (!S || !x || !this.pauseEnv) return
    const opts = { ...S.opts, ...o }
    const p = this.s.proj
    const list = findPauses(this.pauseEnv.env, x.in, x.out, opts)
    this.set({ pause: { ...S, opts, list, subs: p?.subs.length && list?.length ? lostSubs(p, cutPauses(p, S.kind, S.id, list)) : 0 } })
  }

  applyPauses(): void {
    const S = this.s.pause
    const p = this.s.proj
    if (!S?.list?.length || !p) return
    const n = cutPauses(p, S.kind, S.id, S.list)
    this.set({ pause: null })
    if (!n) {
      this.flash('Klippet er bare stillhet, så ingenting er endret.')
      return
    }
    if (n.clips.length > 2000 || n.music.length > 2000) {
      this.flash('Det blir for mange klipp. Øk lengden på pausene som skal fjernes.')
      return
    }
    this.hk = null // alltid et eget steg i «Angre»
    this.setProj(() => n, true, 'pauses')
    this.seek(Math.min(this.t, totalDur(n)))
    this.flash(S.list.length === 1 ? '1 pause er fjernet. Angre med Ctrl+Z.' : '{n} pauser er fjernet. Angre med Ctrl+Z.', { n: S.list.length })
  }

  syncMediaEls(): void {
    const p = this.s.proj
    if (!p) return
    const vids = new Set<string>()
    const mus = new Set<string>()
    const near = this.nearEls(p)
    for (const c of [...p.clips, ...p.ov]) {
      if (c.kind !== 'video' || (near && !near.has(c.id))) continue
      vids.add(c.id)
      const light = this.orig ? undefined : this.lights[c.media]
      const url = light ?? this.urls[c.media]
      if (!url) continue
      let v = this.M.vids[c.id]
      if (!v) {
        v = document.createElement('video')
        v.preload = 'auto'
        v.playsInline = true
        v.setAttribute('playsinline', '')
        this.hid?.appendChild(v)
        this.M.vids[c.id] = v
      }
      if (v.dataset.m !== c.media || (v.dataset.l === '1') !== !!light) {
        v.dataset.m = c.media
        v.dataset.l = light ? '1' : ''
        // arbeidskopien kan ikke spilles likevel: bruk originalen
        this.stuck.delete(v)
        v.onerror = light ? () => this.dropLight(c.media) : null
        v.src = url
      }
    }
    for (const k of Object.keys(this.M.vids)) {
      if (vids.has(k)) continue
      const v = this.M.vids[k]
      if (v) this.dnLive.drop(v)
      try {
        v?.pause()
        v?.removeAttribute('src')
        v?.load()
        v?.remove()
      } catch {
        // allerede fjernet
      }
      delete this.M.vids[k]
    }
    for (const m of p.music) {
      if (near && !near.has(m.id)) continue
      mus.add(m.id)
      const url = this.urls[m.media]
      if (!url) continue
      let a = this.auds[m.id]
      if (!a) {
        a = new Audio()
        a.preload = 'auto'
        this.auds[m.id] = a
      }
      if (a.dataset.m !== m.media) {
        a.dataset.m = m.media
        a.src = url
      }
    }
    for (const k of Object.keys(this.auds)) {
      if (mus.has(k)) continue
      const a = this.auds[k]
      if (a) this.dnLive.drop(a)
      try {
        this.auds[k]?.pause()
        this.auds[k]?.removeAttribute('src')
      } catch {
        // allerede fjernet
      }
      delete this.auds[k]
    }
    for (const m of p.media) {
      const url = this.urls[m.id]
      if (m.kind === 'image' && !this.M.imgs[m.id] && !this.imgPend[m.id] && url) this.setImg(m.id, url)
    }
    const ls = p.logo.src
    if (ls && /^images\//.test(ls) && !this.M.imgs[ls]) {
      const im = new Image()
      im.src = `/${ls}`
      this.M.imgs[ls] = im
    }
  }

  /** Bilder som dekodes som ImageBitmap (Chromium), per medie-id – eksporten venter på dem. */
  private imgPend: Record<string, Promise<void>> = {}

  /**
   * Bildet til et medium. Chromium: ImageBitmap via blobben (et <img> fra blob:-adresse ble liggende i nettleserens minne,
   * ≈ filstørrelsen per bilde – se shared/lib/blob-image.ts); ellers, eller hvis dekodingen feiler: vanlig <img> som før.
   */
  private setImg(id: string, url: string): void {
    const el = () => {
      const im = new Image()
      im.src = url
      return im
    }
    if (!bitmapImages()) {
      this.M.imgs[id] = el()
      return
    }
    const M = this.M
    this.imgPend[id] = fetch(url)
      .then((r) => r.blob())
      .then(blobBitmap, () => null)
      .then((bm) => {
        // byttet ut eller lukket mens bildet ble dekodet
        if (this.M !== M || this.urls[id] !== url) return closePic(bm)
        closePic(M.imgs[id] as never)
        M.imgs[id] = bm ?? el()
      })
      .finally(() => {
        delete this.imgPend[id]
      })
  }

  private pauseAll(): void {
    for (const v of Object.values(this.M.vids)) if (!v.paused) v.pause()
    for (const a of Object.values(this.auds)) if (!a.paused) a.pause()
  }

  /* ---------- avspilling og tegning ---------- */

  playing = false

  private loop = (now: number): void => {
    if (!this.alive) return
    this.raf = requestAnimationFrame(this.loop)
    const p = this.s.proj
    if (this.s.view !== 'edit' || !p || this.exporting || this.hold) return
    const T = totalDur(p)
    if (this.playing) {
      const t = this.pt0 + (now - this.pn0) / 1000
      if (t >= T) {
        this.t = T
        this.stop()
      } else this.t = t
    }
    // Står videoen stille og ingen bruker editoren (siste 1,5 s), tegnes forhåndsvisningen 4 ganger i sekundet.
    if (!this.playing && now - this.act > 1500 && now - this.idleDraw < 250) return
    this.idleDraw = now
    this.syncPlayback(p, T)
    this.draw(p)
    this.updPH(T)
  }

  private syncPlayback(p: Project, T: number): void {
    this.follow(this.t)
    const L = layout(p)
    const t = this.t
    const pl = this.playing
    const tr = p.tracks
    const MX = mixOf(p)
    if (this.vp !== p) {
      this.vp = p
      this.vr = voiced(p)
    }
    const sync = (v: HTMLVideoElement, c: { speed: number; rev: boolean; in: number; out: number; muted: boolean; dn?: number | undefined }, start: number, end: number, vol: number) => {
      const sp = c.speed || 1
      const target = srcTime(c, t - start)
      if (t >= start && t < end) {
        v.muted = !!c.muted || vol <= 0
        this.dnLive.set(v, c.dn ?? 0, clamp(vol, 0, 1))
        if (pl && !c.rev) {
          // tonehøyden følger farten, som i eksporten (AudioBufferSourceNode.playbackRate); før bevarte nettleseren den
          if (v.preservesPitch !== false) v.preservesPitch = false
          if (Math.abs(v.playbackRate - sp) > 0.001) v.playbackRate = sp
          if (v.paused) {
            v.currentTime = target
            v.play().catch(() => undefined)
          } else if (Math.abs(v.currentTime - target) > 0.3) v.currentTime = target
        } else {
          if (!v.paused) v.pause()
          if (!v.seeking && Math.abs(v.currentTime - target) > (pl ? 0.06 : 0.03)) v.currentTime = target
        }
      } else {
        if (!v.paused) v.pause()
        const s0 = c.rev ? c.out - 0.02 : c.in
        if (t < start && start - t < 1.5 && !v.seeking && Math.abs(v.currentTime - s0) > 0.05) v.currentTime = s0
      }
    }
    L.forEach((l, i) => {
      if (l.c.kind !== 'video') return
      const v = this.M.vids[l.c.id]
      if (!v?.src) return
      const nx = L[i + 1]
      const tiD = i === 0 && p.tin.type !== 'none' ? Math.min(p.tin.dur, l.dur / 2) : 0
      const toD = !nx && p.tout.type !== 'none' ? Math.min(p.tout.dur, l.dur / 2) : 0
      const gi = (l.tr ? clamp((t - l.start) / l.tr, 0, 1) : 1) * (tiD ? clamp((t - l.start) / tiD, 0, 1) : 1)
      const go = (nx?.tr ? clamp((l.end - t) / nx.tr, 0, 1) : 1) * (toD ? clamp((l.end - t) / toD, 0, 1) : 1)
      const fi = l.c.afi > 0 ? clamp((t - l.start) / l.c.afi, 0, 1) : 1
      const fo = l.c.afo > 0 ? clamp((l.end - t) / l.c.afo, 0, 1) : 1
      sync(v, l.c, l.start, l.end, tr.video.hide ? 0 : l.c.vol * MX.video * gi * go * fi * fo)
    })
    for (const o of p.ov) {
      if (o.kind !== 'video') continue
      const v = this.M.vids[o.id]
      if (!v?.src) continue
      const e = o.start + ovDur(o)
      const fi = o.fadeIn > 0 ? clamp((t - o.start) / o.fadeIn, 0, 1) : 1
      const fo = o.fadeOut > 0 ? clamp((e - t) / o.fadeOut, 0, 1) : 1
      sync(v, o, o.start, e, tr.ov.hide ? 0 : o.vol * MX.ov * fi * fo)
    }
    const mh = tr.music.hide ? 0 : MX.music * duckAt(p, t, this.vr)
    for (const m of p.music) {
      const a = this.auds[m.id]
      if (!a?.src) continue
      const seg = m.out - m.in
      const len = m.loop ? Math.max(0, T - m.start) : seg
      const rel = t - m.start
      // dempet lydspor (Avansert): spilles ikke
      if (pl && rel >= 0 && rel < len && !p.muteA?.includes(m.lane || 0)) {
        const target = m.in + (m.loop ? rel % seg : rel)
        const fi = m.fadeIn > 0 ? clamp(rel / m.fadeIn, 0, 1) : 1
        const fo = m.fadeOut > 0 ? clamp((len - rel) / m.fadeOut, 0, 1) : 1
        this.dnLive.set(a, m.dn ?? 0, clamp(m.vol * fi * fo * mh, 0, 1))
        if (a.paused) {
          a.currentTime = target
          a.play().catch(() => undefined)
        } else if (Math.abs(a.currentTime - target) > 0.3) a.currentTime = target
      } else if (!a.paused) a.pause()
    }
  }

  private draw(p: Project): void {
    const c = this.els.canvas
    if (!c?.width) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    this.rects = {}
    const t0 = performance.now()
    // i ro vises underteksten ferdig inne, ellers er den usynlig når spillehodet står der den begynner
    let q = p.subStyle.anim && !this.playing ? { ...p, subStyle: { ...p.subStyle, anim: undefined } } : p
    // det samme for valgt tekst når spillehodet står der den begynner (f.eks. rett etter «Legg til»): ellers er rammen tom
    const at = !this.playing && this.s.sel?.type === 'text' ? p.texts.find((x) => x.id === this.s.sel?.id) : undefined
    if (at && at.anim !== 'none' && Math.abs(this.t - at.start) < 0.02) q = { ...q, texts: q.texts.map((x) => (x === at ? { ...x, anim: 'none' } : x)) }
    try {
      drawFrame(ctx, c.width, c.height, q, this.M, this.t, this.rects)
    } catch {
      // et bilde som ikke kan tegnes, hoppes over
    }
    if (this.s.full) {
      // fullskjerm viser bare komposisjonen (ingen markering); for treg 4K-tegning under avspilling: ned til 1080p
      if (this.playing && !this.fullDown && c.width > 2600) {
        this.fullMs = this.fullMs * 0.9 + (performance.now() - t0) * 0.1
        if (++this.fullN > 30 && this.fullMs > 45) {
          this.fullDown = true
          this.measure()
        }
      }
      return
    }
    const s = this.s.sel
    const rk = s && (s.type === 'text' ? s.id : s.type === 'ov' ? `ov:${s.id}` : s.type === 'sub' && this.subNow(p)?.id === s.id ? 'subs' : null)
    const r = rk ? this.rects[rk] : undefined
    if (r && !this.xfOn()) {
      const d = Math.max(1, c.width / 800)
      ctx.save()
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'
      ctx.lineWidth = 1.5 * d
      ctx.setLineDash([6 * d, 4 * d])
      ctx.strokeRect(r.x, r.y, r.w, r.h)
      ctx.restore()
    }
    this.drawXf(ctx, c)
  }

  private updPH(T: number): void {
    const z = this.s.zoom
    const x = this.t * z
    const ph = this.els.ph
    const tm = this.els.time
    if (ph) ph.style.left = `${x}px`
    if (tm) {
      const s = `${fmtT(this.t)} / ${fmtT(T)}`
      if (tm.textContent !== s) tm.textContent = s
    }
    const el = this.els.tl
    if (el && this.playing && (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40)) el.scrollLeft = Math.max(0, x - 60)
  }

  play(): void {
    const p = this.s.proj
    if (!p) return
    const T = totalDur(p)
    if (this.t >= T - 0.05) this.t = 0
    this.pt0 = this.t
    this.pn0 = performance.now()
    this.playing = true
    // støyfjerningen trenger lydmotoren, og den får bare startes av et trykk
    if (this.dnLive.used || [...p.clips, ...p.ov, ...p.music].some((x) => 'dn' in x && x.dn)) this.dnLive.start()
    this.set({ playing: true })
  }

  /** Støyfjerning i forhåndsvisningen. */
  readonly dnLive = new LiveDenoise()

  stop(): void {
    if (!this.playing) {
      this.pauseAll()
      return
    }
    this.playing = false
    this.pauseAll()
    this.set({ playing: false, t: this.t })
  }

  togglePlay(): void {
    if (this.playing) this.stop()
    else this.play()
  }

  seek(t: number, quiet = false): void {
    const p = this.s.proj
    if (!p) return
    // Avansert: hele den synlige tidslinjen kan brukes (f.eks. for å legge tekst etter innholdet); Standard: innholdet
    const v = this.s.tlView
    this.t = clamp(t, 0, this.s.adv ? Math.max(tlEnd(p), v.l + v.w) : tlEnd(p))
    if (this.playing) {
      this.pt0 = this.t
      this.pn0 = performance.now()
    }
    this.poke()
    if (!quiet) this.set({ t: this.t })
  }

  private rootRo: ResizeObserver | null = null
  /** Smal (under 760 px) og bred (minst 1280 px) visning følger editorens bredde. */
  private observeRoot(): void {
    this.rootRo?.disconnect()
    const el = this.els.root
    if (!el) return
    const on = () => {
      const w = el.clientWidth
      // telefon på siden er lav: der står panelene ved siden av videoen også når editoren er litt smalere
      const low = matchMedia('(max-height: 480px) and (hover: none) and (pointer: coarse)').matches
      const n = w < (low ? 600 : 760)
      if (n !== this.s.narrow || low !== this.s.low || (w >= 1280) !== (this.s.vw >= 1280)) this.set({ narrow: n, low, vw: w })
    }
    this.rootRo = new ResizeObserver(on)
    this.rootRo.observe(el)
    on()
  }

  private observeStage(): void {
    this.ro?.disconnect()
    const el = this.els.stage
    if (!el) return
    this.ro = new ResizeObserver(() => this.measure())
    this.ro.observe(el)
    this.measure()
  }

  private fullDown = false
  private fullMs = 0
  private fullN = 0

  /** Fullskjerm for forhåndsvisningen: bare komposisjonen, Escape avslutter (nettleseren), mellomrom spiller av / pauser. */
  toggleFull(): void {
    if (this.s.immersive) return this.setImmersive(false)
    const el = this.els.stage
    if (!el) return
    const d = document as Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void }
    if (document.fullscreenElement) return void document.exitFullscreen().catch(() => undefined)
    if (d.webkitFullscreenElement) return void d.webkitExitFullscreen?.()
    // ekte fullskjerm der nettleseren har den (PC, Android, iPad); ellers «Fyll skjermen» (Safari på iPhone har ikke
    // fullskjerm for andre elementer enn video – requestFullscreen finnes ikke der)
    if (realFullscreen(el)) {
      if (typeof el.requestFullscreen === 'function') void el.requestFullscreen().catch(() => this.setImmersive(true))
      else (el as unknown as { webkitRequestFullscreen: () => void }).webkitRequestFullscreen()
      return
    }
    this.setImmersive(true)
  }

  private immKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.s.immersive) {
      e.preventDefault()
      this.setImmersive(false)
    }
  }

  /** «Fyll skjermen» av/på (se MState.immersive). */
  setImmersive(on: boolean): void {
    if (on === this.s.immersive) return
    this.set({ immersive: on, full: on })
    document.documentElement.toggleAttribute('data-ml-immersive', on)
    if (on) window.addEventListener('keydown', this.immKey)
    else window.removeEventListener('keydown', this.immKey)
    this.fullDown = false
    this.fullMs = 0
    this.fullN = 0
    requestAnimationFrame(() => this.measure())
  }

  /** Kalles ved fullscreenchange: ny tegnestørrelse for den nye flaten. */
  fullChanged(): void {
    if (this.s.immersive) return
    const wk = (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
    const on = !!this.els.stage && (document.fullscreenElement === this.els.stage || wk === this.els.stage)
    this.fullDown = false
    this.fullMs = 0
    this.fullN = 0
    this.set({ full: on })
    requestAnimationFrame(() => this.measure())
  }

  measure(): void {
    const el = this.els.stage
    const p = this.s.proj
    if (!el || !p) return
    // luften rundt bildet er flatens egen padding (ulik på PC og mobil), så bildet alltid får plass helt og holdent
    const cs = getComputedStyle(el)
    const px = (v: string): number => (this.s.full ? 0 : parseFloat(v) || 0)
    const aw = Math.max(40, el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight))
    const ah = Math.max(40, el.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom))
    const r = p.w / p.h
    let w = aw
    let h = aw / r
    if (h > ah) {
      h = ah
      w = ah * r
    }
    // Fullskjerm: tegnes i prosjektets oppløsning (1080p / 4K), men ikke i flere piksler enn skjermen har (da brukes
    // skjermens høyeste oppløsning), og en maskin som ikke rekker å tegne 4K i sanntid går ned til 1080p (fullDown).
    // Vanlig visning: vindusstørrelse × pikseltetthet (høyst 2×), høyst prosjektets egen størrelse, som før.
    const full = this.s.full
    const dpr = full ? window.devicePixelRatio || 1 : Math.min(2, window.devicePixelRatio || 1)
    const target = full ? exportSize(p, this.fullDown && p.res === '4k' ? '1080' : p.res ?? '1080') : { w: p.w, h: p.h }
    const cw = Math.max(2, Math.round(Math.min(target.w, w * dpr)))
    const ch = Math.max(2, Math.round(cw / r))
    const pv = this.s.pv
    if (Math.abs(pv.w - w) > 0.5 || Math.abs(pv.h - h) > 0.5 || pv.cw !== cw) {
      this.set({ pv: { w, h, cw, ch } })
      this.poke()
    }
  }

  /* ---------- lerretet ---------- */

  private canvasPoint(e: { clientX: number; clientY: number }): { px: number; py: number; r: DOMRect; c: HTMLCanvasElement } | null {
    const c = this.els.canvas
    if (!c) return null
    const r = c.getBoundingClientRect()
    return { px: ((e.clientX - r.left) * c.width) / r.width, py: ((e.clientY - r.top) * c.height) / r.height, r, c }
  }

  private dragWith(e: { clientX: number; clientY: number }, tol: number, onMove: (dx: number, dy: number) => void): void {
    const x0 = e.clientX
    const y0 = e.clientY
    let moved = false
    const mv = (ev: PointerEvent) => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      if (!moved && Math.hypot(dx, dy) < tol) return
      if (!moved) {
        moved = true
        this.pushHist()
      }
      onMove(dx, dy)
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      if (moved) this.afterProj()
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up, { once: true })
  }

  canvasDown(e: React.PointerEvent<HTMLCanvasElement>): void {
    const p = this.s.proj
    const q = this.canvasPoint(e)
    if (!p || !q) return
    const { px, py, r, c } = q
    const t = this.t
    this.poke()
    if (e.button === 0 && this.xfOn() && this.s.xform) {
      const B = this.xfBox(this.s.xform)
      if (B) {
        const hi = this.xfHit(B, px, py, c.width / r.width, this.s.xform.mode)
        if (hi !== null) {
          this.xfDrag(e, this.s.xform, B, hi, r, c)
          return
        }
      }
    }
    const inR = (k: string) => {
      const b = this.rects[k]
      return !!b && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h
    }
    const lq = this.rects.logo
    if (e.button === 0 && lq && p.logo.on && inR('logo')) {
      e.preventDefault()
      const ox = (lq.x + lq.w / 2) / c.width
      const oy = (lq.y + lq.h / 2) / c.height
      let moved = false
      const x0 = e.clientX
      const y0 = e.clientY
      const mv = (ev: PointerEvent) => {
        const dx = ev.clientX - x0
        const dy = ev.clientY - y0
        if (!moved && Math.hypot(dx, dy) < 3) return
        if (!moved) {
          moved = true
          this.pushHist()
        }
        const nx = clamp(ox + dx / r.width, 0, 1)
        const ny = clamp(oy + dy / r.height, 0, 1)
        this.live((pp) => ({ ...pp, logo: { ...pp.logo, x: nx, y: ny } }))
      }
      const up = () => {
        window.removeEventListener('pointermove', mv)
        if (moved) this.afterProj()
        else this.set({ tab: 'logo' })
      }
      window.addEventListener('pointermove', mv)
      window.addEventListener('pointerup', up, { once: true })
      return
    }
    // underteksten ligger øverst: trykk velger den, og draing flytter alle (eller bare denne når den har egen plass)
    const sn = this.subNow(p)
    if (e.button === 0 && sn && !p.tracks.subs.lock && inR('subs')) {
      e.preventDefault()
      const a = subAt(p.subStyle, sn)
      this.set({ sel: { type: 'sub', id: sn.id }, multi: [], replaceFor: null, xform: null })
      this.dragWith(e, 4, (dx, dy) => {
        let nx = clamp(a.x + dx / r.width, 0, 1)
        const ny = clamp(a.y + dy / r.height, 0, 1)
        if (a.align === 'center' && Math.abs(nx - 0.5) < 0.015) nx = 0.5
        const at: SubAt = { ...a, x: nx, y: a.pos === 'center' && Math.abs(ny - 0.5) < 0.015 ? 0.5 : ny }
        this.live((pp) => (sn.at ? { ...pp, subs: pp.subs.map((x) => (x.id === sn.id ? { ...x, at } : x)) } : { ...pp, subStyle: { ...pp.subStyle, ...at } }))
      })
      return
    }
    const byLane = <T extends { lane: number }>(a: readonly T[]) => [...a].sort((x, y) => (y.lane || 0) - (x.lane || 0)).reverse()
    const hit = byLane(p.texts).find((x) => t >= x.start && t < x.start + x.dur && inR(x.id))
    const lk = (k: TrackKey) => p.tracks[k].lock || p.tracks[k].hide
    // dekorative flater over hele bildet (f.eks. mørk side) tar ikke klikket fra feltene under
    const ovHit = (!hit || lk('text')) && !lk('ov') ? byLane(p.ov).find((o) => t >= o.start && t < o.start + ovDur(o) && inR(`ov:${o.id}`) && !(o.fill && o.shape && !o.ph)) : undefined
    if (ovHit) {
      e.preventDefault()
      this.set((s) => ({ sel: { type: 'ov', id: ovHit.id }, multi: [], replaceFor: null, xform: s.xform?.id === ovHit.id ? s.xform : null }))
      if (ovHit.ph && e.button === 0) {
        this.phMenu(ovHit.id, ovHit.ph, e.clientX, e.clientY)
        return
      }
      this.dragWith(e, 3, (dx, dy) => {
        let nx = ovHit.x + dx / r.width
        let ny = ovHit.y + dy / r.height
        if (Math.abs(nx - 0.5) < 0.012) nx = 0.5
        if (Math.abs(ny - 0.5) < 0.012) ny = 0.5
        this.live((pp) => ({ ...pp, ov: pp.ov.map((x) => (x.id === ovHit.id ? { ...x, x: nx, y: ny } : x)) }))
      })
      return
    }
    if (!hit || lk('text')) {
      const l = lk('video') ? undefined : layout(p).filter((y) => t >= y.start && t < y.end).pop()
      this.set((s) => ({ sel: l ? { type: 'clip', id: l.c.id } : null, multi: [], replaceFor: null, xform: s.xform && l && s.xform.id === l.c.id ? s.xform : null }))
      if (l && l.c.kind === 'color' && l.c.ph && e.button === 0) {
        this.phMenu(l.c.id, l.c.ph, e.clientX, e.clientY)
        return
      }
      if (l && l.c.kind !== 'color' && e.button === 0 && !lk('video')) {
        e.preventDefault()
        const c0 = l.c
        this.dragWith(e, 4, (dx, dy) => {
          let nx = (c0.x || 0) + dx / r.width
          let ny = (c0.y || 0) + dy / r.height
          if (Math.abs(nx) < 0.012) nx = 0
          if (Math.abs(ny) < 0.012) ny = 0
          this.live((pp) => ({ ...pp, clips: pp.clips.map((x) => (x.id === c0.id && x.kind !== 'color' ? { ...x, x: nx, y: ny } : x)) }))
        })
      }
      return
    }
    e.preventDefault()
    this.set((s) => ({ sel: { type: 'text', id: hit.id }, replaceFor: null, xform: s.xform?.id === hit.id ? s.xform : null }))
    this.dragWith(e, 3, (dx, dy) => {
      let nx = hit.x + dx / r.width
      let ny = hit.y + dy / r.height
      if (Math.abs(nx - 0.5) < 0.012) nx = 0.5
      if (Math.abs(ny - 0.5) < 0.012) ny = 0.5
      this.live((pp) => ({ ...pp, texts: pp.texts.map((x) => (x.id === hit.id ? { ...x, x: nx, y: ny } : x)) }))
    })
  }

  /** Underteksten som vises nå. */
  private subNow(p: Project): Sub | undefined {
    return p.tracks.subs.hide ? undefined : p.subs.find((x) => this.t >= x.start && this.t < x.end)
  }

  xfOn(): boolean {
    const x = this.s.xform
    const s = this.s.sel
    return !!(x && s && x.id === s.id && x.type === s.type)
  }

  private xfBox(xf: Xform): XfBox | null {
    const p = this.s.proj
    if (!p) return null
    if (xf.type === 'clip') {
      const cv = this.els.canvas
      const c = p.clips.find((q) => q.id === xf.id)
      if (!cv || !c || c.kind === 'color') return null
      const m = p.media.find((v) => v.id === c.media)
      const W = cv.width
      const H = cv.height
      const cr = c.crop
      const cw = (m?.w || W) * (1 - cr.l - cr.r)
      const ch = (m?.h || H) * (1 - cr.t - cr.b)
      const base = c.fit === 'contain' ? Math.min(W / cw, H / ch) : Math.max(W / cw, H / ch)
      const z = (c.zoom || 1) * (c.scale ?? 1)
      const dw = cw * base * z
      const dh = ch * base * z
      const fx = c.fx ?? 0.5
      const fy = c.fy ?? 0.5
      return { cx: W / 2 + (c.x || 0) * W + (W - dw) * (fx - 0.5), cy: H / 2 + (c.y || 0) * H + (H - dh) * (fy - 0.5), w: dw, h: dh, rot: ((c.rot || 0) * Math.PI) / 180, it: c as unknown as AnyRec, clip: true }
    }
    if (xf.type === 'text') {
      const r = this.rects[xf.id]
      const x = p.texts.find((q) => q.id === xf.id)
      if (!r || !x) return null
      return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h, rot: 0, it: x as unknown as AnyRec }
    }
    const q = this.rects[`ov:${xf.id}`]
    const o = p.ov.find((v) => v.id === xf.id)
    if (!q || !o) return null
    const m = p.media.find((v) => v.id === o.media)
    const cr = o.crop
    return { cx: q.x + q.w / 2, cy: q.y + q.h / 2, w: q.w, h: q.h, rot: ((o.rot || 0) * Math.PI) / 180, it: o as unknown as AnyRec, sw: m?.w || 1000, sh: m?.h || Math.round(((1000 * (1 - cr.t - cr.b)) / (1 - cr.l - cr.r)) * (q.h / q.w)) || 1000, cr }
  }

  private toLocal(B: XfBox, px: number, py: number): [number, number] {
    const dx = px - B.cx
    const dy = py - B.cy
    const c = Math.cos(B.rot)
    const s = Math.sin(B.rot)
    return [dx * c + dy * s, -dx * s + dy * c]
  }

  private toCanvas(B: XfBox, lx: number, ly: number): [number, number] {
    const c = Math.cos(B.rot)
    const s = Math.sin(B.rot)
    return [B.cx + lx * c - ly * s, B.cy + lx * s + ly * c]
  }

  private xfHit(B: XfBox, px: number, py: number, k: number, mode: Xform['mode']): number | null {
    const L = this.toLocal(B, px, py)
    const tol = 10 * k
    if (mode !== 'crop' && B.it.kind && Math.hypot(L[0], L[1] + B.h / 2 + 26 * k) < tol) return 8
    for (let i = 0; i < 8; i++) if (Math.abs(L[0] - ((HX[i] ?? 0) * B.w) / 2) < tol && Math.abs(L[1] - ((HY[i] ?? 0) * B.h) / 2) < tol) return i
    return null
  }

  private drawXf(ctx: CanvasRenderingContext2D, c: HTMLCanvasElement): void {
    const xf = this.s.xform
    if (!this.xfOn() || !xf) return
    const B = this.xfBox(xf)
    if (!B) return
    const k = c.width / Math.max(1, this.s.pv.w)
    const crop = xf.mode === 'crop'
    ctx.save()
    ctx.translate(B.cx, B.cy)
    ctx.rotate(B.rot)
    if (crop && B.cr && B.sw && B.sh) {
      const ps = B.w / ((1 - B.cr.l - B.cr.r) * B.sw)
      const ux = B.sw * ps
      const uy = B.sh * ps
      ctx.setLineDash([5 * k, 4 * k])
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'
      ctx.lineWidth = k
      ctx.strokeRect(-B.w / 2 - B.cr.l * ux, -B.h / 2 - B.cr.t * uy, ux, uy)
      ctx.setLineDash([])
    }
    ctx.strokeStyle = crop ? '#f5b82c' : '#ffffff'
    ctx.lineWidth = 1.5 * k
    ctx.strokeRect(-B.w / 2, -B.h / 2, B.w, B.h)
    if (!crop && xf.type === 'ov') {
      ctx.beginPath()
      ctx.moveTo(0, -B.h / 2)
      ctx.lineTo(0, -B.h / 2 - 26 * k)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(0, -B.h / 2 - 26 * k, 5.5 * k, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.strokeStyle = '#000000'
      ctx.lineWidth = k
      ctx.stroke()
    }
    for (let i = 0; i < 8; i++) {
      const hx = ((HX[i] ?? 0) * B.w) / 2
      const hy = ((HY[i] ?? 0) * B.h) / 2
      const s = (crop ? 10 : 9) * k
      ctx.fillStyle = crop ? '#f5b82c' : '#ffffff'
      ctx.strokeStyle = '#000000'
      ctx.lineWidth = k
      ctx.fillRect(hx - s / 2, hy - s / 2, s, s)
      ctx.strokeRect(hx - s / 2, hy - s / 2, s, s)
    }
    ctx.restore()
  }

  private xfDrag(e: React.PointerEvent, xf: Xform, B: XfBox, hi: number, r: DOMRect, c: HTMLCanvasElement): void {
    e.preventDefault()
    e.stopPropagation()
    const k = c.width / r.width
    const id = xf.id
    const o0 = { ...B.it }
    const sx = HX[hi] ?? 0
    const sy = HY[hi] ?? 0
    const P0 = this.toLocal(B, (e.clientX - r.left) * k, (e.clientY - r.top) * k)
    let moved = false
    const K = KEYS[xf.type]
    const mv = (ev: PointerEvent) => {
      const px = (ev.clientX - r.left) * k
      const py = (ev.clientY - r.top) * k
      const L = this.toLocal(B, px, py)
      if (!moved) {
        if (Math.hypot(L[0] - P0[0], L[1] - P0[1]) < 2) return
        moved = true
        this.pushHist()
      }
      let patch: AnyRec
      if (hi === 8) {
        let a = (Math.atan2(py - B.cy, px - B.cx) * 180) / Math.PI + 90
        if (a > 180) a -= 360
        if (ev.shiftKey) a = Math.round(a / 15) * 15
        else {
          const sn = Math.round(a / 90) * 90
          if (Math.abs(a - sn) < 3) a = sn
        }
        patch = { rot: Math.round(a * 10) / 10 }
      } else if (xf.type === 'text') {
        if (sy === 0) patch = { maxW: clamp((2 * Math.abs(L[0])) / c.width, 0.1, 1) }
        else {
          const f = sx ? Math.hypot(L[0], L[1]) / Math.max(1, Math.hypot(P0[0], P0[1])) : Math.abs(L[1]) / Math.max(1, Math.abs(P0[1]))
          patch = { size: clamp(Math.round(Number(o0.size) * f), 8, 600) }
        }
      } else if (xf.mode === 'crop' && B.cr && B.sw) {
        const cr = B.cr
        const ps = B.w / ((1 - cr.l - cr.r) * B.sw)
        const ux = B.sw * ps
        const uy = (B.sh ?? B.sw) * ps
        let l = cr.l
        let rr = cr.r
        let t = cr.t
        let b = cr.b
        if (sx < 0) l = clamp(cr.l + (L[0] + B.w / 2) / ux, 0, 1 - rr - 0.05)
        if (sx > 0) rr = clamp(cr.r - (L[0] - B.w / 2) / ux, 0, 1 - l - 0.05)
        if (sy < 0) t = clamp(cr.t + (L[1] + B.h / 2) / uy, 0, 1 - b - 0.05)
        if (sy > 0) b = clamp(cr.b - (L[1] - B.h / 2) / uy, 0, 1 - t - 0.05)
        const nl = -B.w / 2 + (l - cr.l) * ux
        const nr = B.w / 2 - (rr - cr.r) * ux
        const nt = -B.h / 2 + (t - cr.t) * uy
        const nb = B.h / 2 - (b - cr.b) * uy
        const C = this.toCanvas(B, (nl + nr) / 2, (nt + nb) / 2)
        patch = { crop: { l, t, r: rr, b }, scale: (nr - nl) / c.width, x: C[0] / c.width, y: C[1] / c.height }
      } else {
        const a = B.h / B.w
        const alt = ev.altKey
        const ax = alt ? 0 : (-sx * B.w) / 2
        const ay = alt ? 0 : (-sy * B.h) / 2
        const dx = Math.abs(L[0] - ax)
        const dy = Math.abs(L[1] - ay) / a
        const m = alt ? 2 : 1
        const nw = Math.max(12 * k, (sx && sy ? Math.max(dx, dy) : sx ? dx : dy) * m)
        const C = this.toCanvas(B, alt ? 0 : ax + (sx * nw) / 2, alt ? 0 : ay + (sy * nw * a) / 2)
        if (xf.type === 'clip') {
          const fx = typeof o0.fx === 'number' ? o0.fx : 0.5
          const fy = typeof o0.fy === 'number' ? o0.fy : 0.5
          const sc0 = typeof o0.scale === 'number' ? o0.scale : 1
          patch = { scale: clamp((sc0 * nw) / B.w, 0.1, 5), x: (C[0] - c.width / 2 - (c.width - nw) * (fx - 0.5)) / c.width, y: (C[1] - c.height / 2 - (c.height - nw * a) * (fy - 0.5)) / c.height }
        } else patch = { scale: clamp(nw / c.width, 0.02, 4), x: C[0] / c.width, y: C[1] / c.height }
      }
      this.live((p) => ({ ...p, [K]: (p[K] as Item[]).map((q) => (q.id === id ? { ...q, ...patch } : q)) }))
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (moved) this.afterProj()
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  startXf(type: Kind, id: string, mode: Xform['mode'] = 'move'): void {
    const p = this.s.proj
    if (!p) return
    const it = itemsOf(p, type).find((x) => x.id === id)
    if (!it) return
    if (type !== 'clip') {
      const end = type === 'ov' ? (it as Overlay).start + ovDur(it as Overlay) : (it as TextItem).start + (it as TextItem).dur
      const st = startOf(it)
      if (this.t < st || this.t >= end) this.seek(st + Math.min(0.5, (end - st) / 2))
    } else {
      const l = layout(p).find((x) => x.c.id === id)
      if (l && (this.t < l.start || this.t >= l.end)) this.seek(l.start + Math.min(0.5, l.dur / 2))
    }
    this.set({ sel: { type, id }, multi: [], xform: { type, id, mode } })
    this.flash(mode === 'crop' ? 'Beskjær: dra i kantene. Dobbeltklikk eller Enter for å gå tilbake.' : type === 'ov' ? 'Dra i punktene for å endre størrelse, eller i det runde håndtaket for å rotere. Dobbeltklikk igjen for å beskjære. Esc avslutter.' : type === 'clip' ? 'Dra i punktene for å endre størrelse, eller i det runde håndtaket for å rotere. Esc avslutter.' : 'Dra i punktene for å endre størrelse. Esc avslutter.')
  }

/** Tekstboksen til teksten `id` på skjermen (for redigering på lerretet), og skjermpiksler per tekstpiksel. */
  inlineBox(id: string): { cx: number; cy: number; w: number; h: number; k: number } | null {
    const r = this.rects[id]
    const cv = this.els.canvas
    const p = this.s.proj
    if (!r || !cv?.width || !p) return null
    const cr = cv.getBoundingClientRect()
    const k = cr.width / cv.width
    const U = (Math.min(p.w, p.h) / 1080) * (cv.width / p.w)
    return { cx: cr.left + (r.x + r.w / 2) * k, cy: cr.top + (r.y + r.h / 2) * k, w: r.w * k, h: r.h * k, k: U * k }
  }

  canvasDbl(e: React.MouseEvent<HTMLCanvasElement>): void {
    const s = this.s.sel
    const p = this.s.proj
    const q = this.canvasPoint(e)
    if (!s || !p || !q) return
    if (s.type === 'clip') {
      const it = p.clips.find((x) => x.id === s.id)
      if (it && it.kind !== 'color' && this.s.xform?.id !== s.id) this.startXf('clip', s.id, 'move')
      return
    }
    if (s.type !== 'text' && s.type !== 'ov') return
    const r = this.rects[s.type === 'ov' ? `ov:${s.id}` : s.id]
    if (!r || q.px < r.x || q.px > r.x + r.w || q.py < r.y || q.py > r.y + r.h) return
    const xf = this.s.xform
    if (xf && xf.id === s.id) {
      if (s.type === 'ov') this.startXf('ov', s.id, xf.mode === 'crop' ? 'move' : 'crop')
      return
    }
    // tekst: redigeres direkte der den står (flytt/skaler: «Transformer» i lagmenyen, som før)
    if (s.type === 'text') {
      this.set({ inlineText: s.id, inlineFresh: false })
      return
    }
    this.startXf(s.type, s.id, 'move')
  }

  canvasMove(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (e.buttons) return
    const q = this.canvasPoint(e)
    if (!q) return
    const { px, py, r, c } = q
    const k = c.width / r.width
    let cur = 'default'
    const xf = this.s.xform
    if (this.xfOn() && xf) {
      const B = this.xfBox(xf)
      if (B) {
        const hi = this.xfHit(B, px, py, k, xf.mode)
        if (hi === 8) cur = 'grab'
        else if (hi !== null) {
          const a = ([45, 90, 135, 0, 45, 90, 135, 0][hi] ?? 0) + (B.rot * 180) / Math.PI
          cur = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round((((a % 180) + 180) % 180) / 45) % 4] ?? 'default'
        }
      }
    }
    if (cur === 'default') {
      for (const key in this.rects) {
        const b = this.rects[key]
        if (b && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
          cur = 'move'
          break
        }
      }
    }
    if (c.style.cursor !== cur) c.style.cursor = cur
  }

  /**
   * Objektet i forhåndsvisningen under pekeren, i samme rekkefølge som et klikk velger (canvasDown): tekst, overlegg,
   * så klippet som vises. Låste og skjulte spor hoppes over.
   */
  private previewHit(e: { clientX: number; clientY: number }): { type: 'text' | 'ov' | 'clip'; id: string } | null {
    const p = this.s.proj
    const q = this.canvasPoint(e)
    if (!p || !q) return null
    const { px, py } = q
    const t = this.t
    const inR = (k: string) => {
      const b = this.rects[k]
      return !!b && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h
    }
    const lk = (k: TrackKey) => p.tracks[k].lock || p.tracks[k].hide
    const byLane = <T extends { lane: number }>(a: readonly T[]) => [...a].sort((x, y) => (y.lane || 0) - (x.lane || 0)).reverse()
    const tx = lk('text') ? undefined : byLane(p.texts).find((x) => t >= x.start && t < x.start + x.dur && inR(x.id))
    if (tx) return { type: 'text', id: tx.id }
    const ov = lk('ov') ? undefined : byLane(p.ov).find((o) => t >= o.start && t < o.start + ovDur(o) && inR(`ov:${o.id}`))
    if (ov) return { type: 'ov', id: ov.id }
    const l = lk('video') ? undefined : layout(p).filter((y) => t >= y.start && t < y.end).pop()
    return l ? { type: 'clip', id: l.c.id } : null
  }

  /**
   * Høyreklikk i forhåndsvisningen: handlinger for objektet under pekeren (velges først), eller for selve visningen.
   * Tidslinjens handlinger (del, trim, markører, overganger) hører hjemme i tidslinjens meny (ctxFor / rowMenu).
   */
  canvasCtx(e: React.MouseEvent): void {
    const p = this.s.proj
    if (!p) return
    const M = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl+'
    const h = this.previewHit(e)
    if (!h) {
      this.openMenu(e, [
        this.mi(this.s.playing ? 'Pause' : 'Spill av', 'Mellomrom', () => this.togglePlay()),
        'sep',
        this.clip ? this.mi('Lim inn ved spillehodet', `${M}V`, () => this.paste()) : null,
        this.mi('Legg til tekst', '', () => this.addText(PRESETS[0]?.o ?? {})),
      ])
      return
    }
    const p0 = itemsOf(p, h.type).find((x) => x.id === h.id) as (Item & { kind?: string; x?: number; y?: number }) | undefined
    if (!p0) return
    if (!this.selList().some((x) => x.id === h.id)) this.set({ sel: { type: h.type, id: h.id }, multi: [], replaceFor: null })
    const movable = h.type === 'text' || h.type === 'ov'
    this.openMenu(e, [
      h.type !== 'clip' || p0.kind !== 'color' ? this.mi('Transformer', '', () => this.startXf(h.type, h.id, 'move')) : null,
      h.type === 'ov' ? this.mi('Beskjær', '', () => this.startXf('ov', h.id, 'crop')) : null,
      movable && (p0.x !== 0.5 || p0.y !== 0.5) ? this.mi('Midtstill', '', () => this.patch(h.type, h.id, { x: 0.5, y: 0.5 })) : null,
      h.type === 'clip' && p0.kind !== 'color' ? this.mi('Bytt media', '', () => this.set({ tab: 'media', replaceFor: h.id })) : null,
      'sep',
      this.mi('Kopier', `${M}C`, () => this.copySel()),
      this.mi('Klipp ut', `${M}X`, () => this.cut()),
      this.mi('Dupliser', `${M}D`, () => this.dupSel()),
      'sep',
      this.mi('Slett', 'Delete', () => this.delSel(), true),
    ])
  }

  /* ---------- tidslinjen ---------- */

  private timeAt(e: { clientX: number }): number {
    const el = this.els.tlInner
    if (!el) return 0
    const r = el.getBoundingClientRect()
    return Math.max(0, (e.clientX - r.left) / this.s.zoom)
  }

  rulerDown(e: React.PointerEvent): void {
    this.seek(this.timeAt(e))
    const mv = (ev: PointerEvent) => this.seek(this.timeAt(ev), true)
    const up = () => {
      window.removeEventListener('pointermove', mv)
      this.set({ t: this.t })
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up, { once: true })
  }

  rowDown(e: React.PointerEvent): void {
    if (e.target !== e.currentTarget) return
    this.set({ sel: null, replaceFor: null })
    this.rulerDown(e)
  }

  startDrag(e: React.PointerEvent, kind: Kind, id: string, edge?: 'l' | 'r'): void {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const p = this.s.proj
    if (!p) return
    const it = itemsOf(p, kind).find((x) => x.id === id)
    if (!it) return
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      this.toggleMulti(kind, id)
      return
    }
    // berøring: første trykk velger klippet; bare et valgt klipp kan dras (ellers ruller fingeren tidslinjen)
    if (e.pointerType === 'touch' && !this.selList().some((x) => x.id === id)) {
      this.set({ sel: { type: kind, id }, multi: [], replaceFor: null })
      return
    }
    if (p.tracks[TK[kind]].lock) {
      this.set({ sel: { type: kind, id }, multi: [], replaceFor: null })
      return
    }
    const L = layout(p)
    const l = kind === 'clip' ? L.find((x) => x.c.id === id) : undefined
    const snaps = [0, this.t]
    for (const x of L) if (x.c.id !== id) snaps.push(x.start, x.end)
    for (const x of p.texts) if (x.id !== id) snaps.push(x.start, x.start + x.dur)
    for (const x of p.subs) if (x.id !== id) snaps.push(x.start, x.end)
    for (const x of p.ov) if (x.id !== id) snaps.push(x.start, x.start + ovDur(x))
    for (const m of p.markers) snaps.push(m.t)
    this.drag = { kind, id, edge, x0: e.clientX, y0: e.clientY, p0: p, lanes0: { ...p.lanes }, o: { ...(it as unknown as AnyRec) }, l: l ? { start: l.start, dur: l.dur } : null, moved: false, snaps, sl0: this.els.tl?.scrollLeft ?? 0, ev: null }
    if (this.s.sel?.id !== id) this.set((s) => ({ sel: { type: kind, id }, replaceFor: null, multi: s.multi.some((m) => m.id === id) ? s.multi : [] }))
    window.addEventListener('pointermove', this.onDrag)
    window.addEventListener('pointerup', this.endDrag, { once: true })
    window.addEventListener('pointercancel', this.cancelDrag, { once: true })
  }

  private snapT(v: number): number {
    const d = this.drag
    if (!d) return v
    const tol = 8 / this.s.zoom
    let best = v
    let bd = tol
    for (const s of d.snaps) {
      const q = Math.abs(s - v)
      if (q < bd) {
        bd = q
        best = s
      }
    }
    return best
  }

  private onDrag = (e: PointerEvent): void => {
    const d = this.drag
    const P = this.s.proj
    if (!d || !P) return
    d.ev = { clientX: e.clientX, clientY: e.clientY }
    this.autoPan(e.clientX)
    const dx = e.clientX - d.x0 + ((this.els.tl?.scrollLeft ?? 0) - d.sl0)
    const dy = e.clientY - d.y0
    if (!d.moved) {
      if (Math.abs(dx) < 3 && Math.abs(dy) < 6) return
      d.moved = true
      this.pushHist()
    }
    const ds = dx / this.s.zoom
    const num = (k: string) => (typeof d.o[k] === 'number' ? (d.o[k] as number) : 0)
    const o = { kind: d.o.kind, media: d.o.media, link: d.o.link, speed: num('speed'), in: num('in'), out: num('out'), dur: num('dur'), start: num('start'), end: num('end'), srcDur: num('srcDur'), lane: num('lane') }
    const K = d.kind
    const E = d.edge
    let patch: AnyRec | null = null
    const mediaDur = () => P.media.find((m) => m.id === o.media)?.dur || 1e9
    if (K === 'clip') {
      if (!E) {
        this.set({ clipDrag: { id: d.id, dx } })
        return
      }
      const md = mediaDur()
      const sp = o.speed || 1
      if (o.kind === 'video') patch = E === 'l' ? { in: clamp(o.in + ds * sp, 0, o.out - 0.2) } : { out: clamp(o.out + ds * sp, o.in + 0.2, md) }
      else patch = { dur: Math.max(0.3, E === 'l' ? o.dur - ds : o.dur + ds) }
    } else if (K === 'text') {
      const end = o.start + o.dur
      if (!E) patch = { start: Math.max(0, this.snapT(o.start + ds)) }
      else if (E === 'l') {
        const s = clamp(this.snapT(o.start + ds), 0, end - 0.2)
        patch = { start: s, dur: end - s }
      } else patch = { dur: Math.max(0.2, this.snapT(end + ds) - o.start) }
    } else if (K === 'sub') {
      if (!E) {
        const s = Math.max(0, this.snapT(o.start + ds))
        patch = { start: s, end: s + (o.end - o.start) }
      } else {
        const b = E === 'l' ? { start: clamp(this.snapT(o.start + ds), 0, o.end - 0.2) } : { end: Math.max(o.start + 0.2, this.snapT(o.end + ds)) }
        // ordene beholder tiden sin når en kant dras
        patch = (o as unknown as Sub).w ? { ...b, w: retime(o as unknown as Sub, b).w } : b
      }
    } else if (K === 'ov') {
      const md = mediaDur()
      const sp = o.speed || 1
      if (!E) patch = { start: Math.max(0, this.snapT(o.start + ds)) }
      else if (o.kind === 'video') {
        if (E === 'l') {
          const i = clamp(o.in + ds * sp, 0, o.out - 0.2)
          const st = o.start + (i - o.in) / sp
          patch = st < 0 ? { in: o.in - o.start * sp, start: 0 } : { in: i, start: st }
        } else patch = { out: clamp(o.out + ds * sp, o.in + 0.2, md) }
      } else {
        const end = o.start + o.dur
        if (E === 'l') {
          const s0 = clamp(this.snapT(o.start + ds), 0, end - 0.2)
          patch = { start: s0, dur: end - s0 }
        } else patch = { dur: Math.max(0.2, this.snapT(end + ds) - o.start) }
      }
    } else {
      if (!E) patch = { start: Math.max(0, this.snapT(o.start + ds)) }
      else if (E === 'l') {
        const i = clamp(o.in + ds, 0, o.out - 0.2)
        const st = o.start + (i - o.in)
        patch = st < 0 ? { in: o.in - o.start, start: 0 } : { in: i, start: st }
      } else patch = { out: clamp(o.out + ds, o.in + 0.2, o.srcDur) }
    }
    if (!E && isLane(K)) {
      const nl = Math.max(1, d.p0.lanes[K] || 1)
      const ln = clamp((o.lane || 0) + Math.round(dy / LANEH[K]), 0, Math.min(49, nl))
      patch = { ...(patch ?? {}), lane: ln }
    }
    const pt = patch
    const KK = KEYS[K]
    this.live((s) => {
      let q: Project = { ...s, [KK]: (s[KK] as Item[]).map((x) => (x.id === d.id ? { ...x, ...pt } : x)) }
      if (typeof pt.lane === 'number' && isLane(K)) q = { ...q, lanes: { ...q.lanes, [K]: Math.max(d.lanes0[K] || 1, pt.lane + 1) } }
      if (K !== 'clip' && !E && typeof o.link === 'string' && typeof pt.start === 'number') q = this.moveLinked(q, d.p0, o.link, d.id, pt.start - o.start)
      else if (K === 'clip') q = this.linkFollow(d.p0, q)
      return q
    })
  }

  private endDrag = (): void => {
    window.removeEventListener('pointermove', this.onDrag)
    window.removeEventListener('pointercancel', this.cancelDrag)
    this.stopPan()
    const d = this.drag
    this.drag = null
    const P = this.s.proj
    if (!d || !P) return
    const cd = this.s.clipDrag
    if (d.kind === 'clip' && !d.edge && d.moved && cd && d.l) {
      const ds = cd.dx / this.s.zoom
      const L = layout(P)
      const ctr = d.l.start + d.l.dur / 2 + ds
      const idx = L.filter((x) => x.c.id !== d.id && x.start + x.dur / 2 < ctr).length
      const me = P.clips.find((c) => c.id === d.id)
      if (me) {
        const arr = P.clips.filter((c) => c.id !== d.id)
        arr.splice(idx, 0, me)
        this.set({ proj: this.linkFollow(P, { ...P, clips: arr }), clipDrag: null })
      } else this.set({ clipDrag: null })
      this.afterProj()
      return
    }
    if (cd) this.set({ clipDrag: null })
    if (!d.moved) return
    let q = P
    if (d.kind === 'sub') q = { ...q, subs: [...q.subs].sort((a, b) => a.start - b.start) }
    if (isLane(d.kind)) {
      const K = d.kind
      const used = Math.max(1, ...(q[KEYS[K]] as { lane: number }[]).map((x) => (x.lane || 0) + 1))
      q = { ...q, lanes: { ...q.lanes, [K]: Math.max(d.lanes0[K] || 1, used) } }
    }
    this.set({ proj: fixLanes(q, new Set([d.id])) })
    this.afterProj()
  }

  /** Avbrutt draing (pekeren mistet, Escape): klippet går tilbake dit det var, uten angresteg. */
  private cancelDrag = (): void => {
    window.removeEventListener('pointermove', this.onDrag)
    window.removeEventListener('pointerup', this.endDrag)
    window.removeEventListener('pointercancel', this.cancelDrag)
    this.stopPan()
    const d = this.drag
    this.drag = null
    if (!d) return
    if (d.moved) this.past.pop()
    this.set({ proj: d.p0, clipDrag: null })
  }

  /** Escape under draing. */
  cancelDragKey(): boolean {
    if (!this.drag) return false
    this.cancelDrag()
    return true
  }

  // ---------- automatisk panorering under draing ----------
  private panV = 0
  private panRaf = 0

  /** Nær venstre eller høyre kant av tidslinjen ruller den av seg selv; jo nærmere kanten, jo raskere (maks ~24 px per bilde). */
  private autoPan(x: number): void {
    const tl = this.els.tl
    if (!tl) return
    const r = tl.getBoundingClientRect()
    const edge = Math.min(64, r.width / 5)
    let v = 0
    if (x > r.right - edge) v = Math.min(1.5, (x - (r.right - edge)) / edge)
    else if (x < r.left + edge) v = -Math.min(1.5, (r.left + edge - x) / edge)
    this.panV = v
    if (v && !this.panRaf) this.panRaf = requestAnimationFrame(this.panStep)
  }

  private panStep = (): void => {
    this.panRaf = 0
    const tl = this.els.tl
    const d = this.drag
    if (!tl || !d || !this.panV) return
    const before = tl.scrollLeft
    tl.scrollLeft = before + Math.sign(this.panV) * Math.max(2, 16 * this.panV * this.panV)
    // kan tidslinjen ikke rulle lenger (venstre kant), stopper panoreringen
    // onDrag kaller autoPan, som kan ha bestilt neste steg allerede (aldri to samtidig)
    if (tl.scrollLeft !== before && d.ev) this.onDrag(d.ev as PointerEvent)
    if (!this.panRaf && this.panV && (tl.scrollLeft !== before || this.panV > 0)) this.panRaf = requestAnimationFrame(this.panStep)
  }

  private stopPan(): void {
    this.panV = 0
    cancelAnimationFrame(this.panRaf)
    this.panRaf = 0
  }

  // ---------- zoom, visning og prosjektvarighet ----------

  private viewRaf = 0
  private onTlScroll = (): void => {
    if (this.viewRaf) return
    this.viewRaf = requestAnimationFrame(() => {
      this.viewRaf = 0
      const tl = this.els.tl
      if (!tl) return
      const Z = this.s.zoom
      const l = tl.scrollLeft / Z
      const w = tl.clientWidth / Z
      const v = this.s.tlView
      if (Math.abs(v.l - l) > 1e-6 || Math.abs(v.w - w) > 1e-6) this.set({ tlView: { l, w } })
    })
  }

  /**
   * Ny zoom (piksler per sekund). Tidspunktet som står stille på skjermen: spillehodet når det er synlig, ellers midten av
   * visningen. Zoom endrer bare tidsskalaen, aldri klippene (og gir ingen angresteg).
   */
  setZoom(z: number): void {
    const nz = clamp(z, ZMIN, ZMAX)
    const Z = this.s.zoom
    if (Math.abs(nz - Z) < 1e-9) return
    const tl = this.els.tl
    if (!tl) {
      this.set({ zoom: nz })
      return
    }
    const ph = this.t * Z - tl.scrollLeft
    const vis = ph >= 0 && ph <= tl.clientWidth
    const ax = vis ? ph : tl.clientWidth / 2
    const at = (tl.scrollLeft + ax) / Z
    this.set({ zoom: nz })
    requestAnimationFrame(() => {
      tl.scrollLeft = Math.max(0, at * nz - ax)
      this.onTlScroll()
    })
  }

  zoomBy(f: number): void {
    this.setZoom(this.s.zoom * f)
  }

  /** «Tilpass hele tidslinjen»: fra 0 til det lengste av innholdet og prosjektvarigheten (tomt prosjekt: 30 s). */
  fitZoom(): void {
    const el = this.els.tl
    const p = this.s.proj
    if (!p) return
    const has = p.clips.length || p.ov.length || p.texts.length || p.subs.length || p.music.length
    const end = has || p.dur ? Math.max(tlEnd(p), ...p.music.map((m) => (m.loop ? 0 : m.start + m.out - m.in))) : 30
    const w = el ? Math.max(100, el.clientWidth - 24) : 900
    this.set({ zoom: clamp(w / (end * 1.02), ZMIN, ZMAX) })
    requestAnimationFrame(() => {
      if (el) el.scrollLeft = 0
      this.onTlScroll()
    })
  }

  /** Visningsstart: tidspunktet ved venstre kant av tidslinjen. Flytter bare visningen (ikke spillehodet eller klipp). */
  setViewStart(t: number): void {
    const el = this.els.tl
    if (!el) return
    el.scrollLeft = Math.max(0, t) * this.s.zoom
    this.onTlScroll()
  }

  /** Demp eller slå på lydsporet (A1 = lag 0). Klippene beholdes. */
  toggleMuteA(lane: number): void {
    this.setProj((q) => {
      const s = new Set(q.muteA ?? [])
      if (s.has(lane)) s.delete(lane)
      else s.add(lane)
      const n = { ...q }
      if (s.size) n.muteA = [...s].sort((a, b) => a - b)
      else delete n.muteA
      return n
    })
  }

  /** Tidslinjens høyde (dratt eller med piltastene på skillet); begrenses så forhåndsvisningen alltid får plass. */
  setTlH(px: number | null): void {
    const root = this.els.root
    const max = root ? Math.max(160, root.clientHeight - 260) : 600
    const v = px == null ? null : Math.round(clamp(px, 120, max))
    this.d.storage.set('motiondesign.tlh', v == null ? '' : String(v))
    this.set({ tlH: v })
  }

  /** Prosjektvarighet (null = følger innholdet). Klipp flyttes, trimmes eller slettes aldri av dette. */
  setProjDur(v: number | null): void {
    const d = v && v > 0 ? clamp(v, 0.5, 86400) : null
    this.setProj((q) => {
      const n = { ...q }
      if (d) n.dur = d
      else delete n.dur
      return n
    }, true, 'dur')
  }

  private wheelEl: HTMLElement | null = null
  private watchWheel(): void {
    const tl = this.els.tl
    if (tl === this.wheelEl) return
    this.wheelEl?.removeEventListener('wheel', this.onTlWheel)
    for (const ev of ['touchstart', 'touchmove', 'touchend'] as const) this.wheelEl?.removeEventListener(ev, this.onTlTouch)
    this.wheelEl?.removeEventListener('scroll', this.onTlScroll)
    this.wheelEl = tl
    tl?.addEventListener('wheel', this.onTlWheel, { passive: false })
    for (const ev of ['touchstart', 'touchmove', 'touchend'] as const) tl?.addEventListener(ev, this.onTlTouch, { passive: false })
    tl?.addEventListener('scroll', this.onTlScroll, { passive: true })
    this.onTlScroll()
  }

  /**
   * Tidslinjen: rulling flytter mellom spor (loddrett) og i tid (Shift / sidelengs), som i Premiere og Resolve.
   * Zoom i tid: Ctrl/⌘ + hjul, Alt + hjul (Resolve, Premiere) eller knip – forankret ved pekeren. Musehjul i trinn
   * (1,25× per hakk), styreflate og knip jevnt. + / − zoomer rundt spillehodet, Shift+Z tilpasser (Final Cut, CapCut).
   */
  /** Knip med to fingre på tidslinjen: zoom i tid rundt midtpunktet mellom fingrene (flytter aldri klipp). */
  private pinch: { d0: number; z0: number; t: number } | null = null
  private onTlTouch = (e: TouchEvent): void => {
    const tl = this.els.tl
    const inner = this.els.tlInner
    if (!tl) return
    if (e.touches.length !== 2) {
      this.pinch = null
      return
    }
    const a = e.touches[0] as Touch
    const b = e.touches[1] as Touch
    const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    const mx = (a.clientX + b.clientX) / 2
    const r = (inner ?? tl).getBoundingClientRect()
    if (e.type === 'touchstart' || !this.pinch) {
      // en påbegynt draing med første finger avbrytes (klippet går tilbake)
      if (this.drag) this.cancelDragKey()
      this.pinch = { d0: Math.max(10, d), z0: this.s.zoom, t: (mx - r.left) / this.s.zoom }
      return
    }
    e.preventDefault()
    const nz = clamp(this.pinch.z0 * (d / this.pinch.d0), ZMIN, ZMAX)
    if (Math.abs(nz - this.s.zoom) < 0.01) return
    const t = this.pinch.t
    this.set({ zoom: nz })
    requestAnimationFrame(() => {
      tl.scrollLeft = t * nz - (mx - tl.getBoundingClientRect().left)
    })
  }

  private onTlWheel = (e: WheelEvent): void => {
    // zoom ved pekeren: Shift + hjul (som de andre arbeidsflatene), Ctrl/⌘/Alt + hjul og knip som før
    if (!(e.shiftKey || e.ctrlKey || e.metaKey || e.altKey)) return
    e.preventDefault()
    const tl = this.els.tl
    const inner = this.els.tlInner
    if (!tl) return
    const Z = this.s.zoom
    const dy = e.deltaY || e.deltaX
    const notched = e.deltaMode === 1 || (Number.isInteger(dy) && Math.abs(dy) >= 50 && !e.ctrlKey)
    const nz = clamp(Z * (notched ? Math.pow(1.25, -Math.sign(dy) * Math.min(3, Math.max(1, Math.round(Math.abs(e.deltaMode === 1 ? dy * 33 : dy) / 100)))) : Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.01)), ZMIN, ZMAX)
    if (Math.abs(nz - Z) < 0.01) return
    const r = (inner ?? tl).getBoundingClientRect()
    const t = (e.clientX - r.left) / Z
    this.set({ zoom: nz })
    requestAnimationFrame(() => {
      tl.scrollLeft += t * (nz - Z)
    })
  }

  /* ---------- filer ---------- */

  private okType(f: File): 'video' | 'image' | 'audio' | null {
    const n = (f.name || '').toLowerCase()
    const t = f.type || ''
    if (/^video\/(mp4|webm|quicktime|x-m4v)$/.test(t) || (!t && /\.(mp4|mov|m4v|webm)$/.test(n))) return 'video'
    if (/^image\/(png|jpeg|webp|gif)$/.test(t)) return 'image'
    if (/^audio\/(mpeg|mp3|wav|x-wav|wave|mp4|x-m4a|aac|ogg|webm|flac|x-flac)$/.test(t) || (!t && /\.(mp3|wav|m4a|aac|ogg|flac)$/.test(n))) return 'audio'
    return null
  }

  /** Åpner filvelgeren. `replace` = bytt media i valgt klipp. */
  pickMedia(): void {
    const rep = this.s.replaceFor
    this.d.pickFile(rep ? 'replace' : 'lib', rep ? `${VIDEO_ACCEPT},${IMAGE_ACCEPT}` : ALL_ACCEPT)
  }

  pickFiles(mode: FileMode, accept: string): void {
    this.d.pickFile(mode, accept)
  }

  /** Nye filer fra filvelgeren, dra og slipp, Dine medier eller utklippstavlen. */
  async addFiles(files: readonly File[], mode: FileMode): Promise<void> {
    const p0 = this.s.proj
    if (!p0) return
    const added: Media[] = []
    let bad = 0
    let big = 0
    const errs: { name: string; why: Phrase }[] = []
    for (const f of files.slice(0, 50)) {
      const k = this.okType(f)
      if (!k) {
        bad++
        errs.push({ name: f.name, why: 'Formatet støttes ikke' })
        continue
      }
      if (f.size > LIM[k]) {
        big++
        errs.push({ name: f.name, why: 'Filen er for stor' })
        continue
      }
      this.flash('Leser {name} …', { name: f.name })
      let id: string
      try {
        id = await this.d.files.add(p0, f, f.name)
      } catch (e) {
        this.flash(e instanceof Error && /prosjektmappen/.test(e.message) ? 'Filen kunne ikke lagres i prosjektmappen.' : 'Nettleseren har ikke plass til filen.')
        errs.push({ name: f.name, why: 'Filen kunne ikke lagres' })
        continue
      }
      const m = await this.mediaFor(id, f, k, f.name)
      if (!m) {
        bad++
        errs.push({ name: f.name, why: 'Filen kunne ikke leses' })
        continue
      }
      added.push(m)
    }
    this.set({ binErr: errs })
    const notes: string[] = []
    const say = this.d
    void say
    if (bad) notes.push(bad === 1 ? '1 fil kunne ikke brukes (bruk MP4, MOV, WebM, PNG, JPG, WebP, MP3, WAV eller M4A)' : `${bad} filer kunne ikke brukes (bruk MP4, MOV, WebM, PNG, JPG, WebP, MP3, WAV eller M4A)`)
    if (big) notes.push(big === 1 ? '1 fil er for stor' : `${big} filer er for store`)
    if (bad || big) this.flash(bad && big ? '{a}. {b}.' : '{a}.', { a: notes[0] ?? '', b: notes[1] ?? '' })
    else if (added.length && mode === 'lib' && this.s.narrow) this.flash(added.length === 1 ? 'Filen ligger i Media. Trykk «Legg til» for å få den på tidslinjen.' : '{n} filer ligger i Media. Trykk «Legg til» for å få dem på tidslinjen.', { n: added.length })
    else if (added.length) this.flash(added.length === 1 ? 'Filen er lagt til.' : '{n} filer er lagt til.', { n: added.length })
    else this.set({ toast: null })
    if (added.length) this.applyMedia(added, mode)
    if (mode === 'lib') this.showMedia(added[0])
  }

  /** En fil som allerede ligger i Dine medier (ingen ny opplasting). */
  async addAsset(mediaId: string, blob: Blob, name: string, mode: FileMode): Promise<void> {
    const f = blob instanceof File ? blob : new File([blob], name, { type: blob.type })
    const k = this.okType(f)
    if (!k || !this.s.proj) return
    const m = await this.mediaFor(mediaId, f, k, name)
    if (!m) return this.flash('Filen kunne ikke brukes.')
    this.applyMedia([m], mode)
    if (mode === 'lib') this.showMedia(m)
  }

/** Stilen fontpopupen viser for teksten (eldre tekst: tekstens egne verdier). */
  textStyleOf(x: TextItem): TextStyle {
    if (x.textStyle) return x.textStyle
    let effect: Partial<TextStyle['effect']> | null = null
    if (x.grad) effect = { type: 'gradient', color: x.color, color2: x.color2 || '#f5b82c', p: { angle: 180 } }
    else if (x.stroke > 0) effect = { type: 'outline', color: x.strokeColor || '#000000', p: { width: Math.max(1, Math.min(100, Math.round(80 * x.stroke))) } }
    return legacyTextStyle({ align: x.align, valign: x.valign ?? 'middle', lh: x.lh, ls: x.track, weight: x.weight, italic: x.italic, effect })
  }

  /** Fontpopupen: ny stil (lagres uendret). Eldre tekst: kontur og fargeovergang ligger nå i stilen. */
  setTextStyle(id: string, ts: TextStyle): void {
    const x = this.s.proj?.texts.find((q) => q.id === id)
    if (!x) return
    this.patch('text', id, { textStyle: ts, ...(x.textStyle ? {} : { stroke: 0, grad: false }) }, 'ts:' + id)
  }

  /** Stilen fontpopupen viser for undertekstene (eldre prosjekter: midtstilt, linjeavstand og tykkelse som før). */
  subTextStyle(): TextStyle | null {
    const st = this.s.proj?.subStyle
    if (!st) return null
    return st.textStyle ?? legacyTextStyle({ align: subAt(st).align, valign: 'middle', lh: st.lh ?? 1.22, ls: 0, weight: st.weight, italic: !!st.italic })
  }

  /** Font valgt i fontpopupen. */
  setTextFont(id: string, p: { font: string; stretch?: number }): void {
    this.patch('text', id, { font: p.font })
  }

  /** Forhåndsvisning i fontpopupen: fonten vises midlertidig på lerretet (null = valgt font igjen). Lagres aldri. */
  previewFont(id: string, font: FontEntry | null): void {
    setMdPreview(font ? { id, font } : null)
    this.act = performance.now()
  }

  /** Adressen til et medie i prosjektet (Bildefyll). */
  get canIsolate(): boolean {
    return !!this.d.isolate
  }

  /** «Isoler motiv …» på et bildeklipp eller bildeoverlegg: resultatet erstatter bildet (som «Bytt media»). */
  async isolateItem(id: string, media: string): Promise<void> {
    if (!this.d.isolate) return
    const blob = await this.d.files.open(media)
    if (!blob) return
    const name = (this.s.proj?.media.find((m) => m.id === media)?.name ?? 'bilde').replace(/\.[^.]+$/, '')
    this.d.isolate(blob, name, (png, nm) => {
      this.set({ replaceFor: id })
      void this.addFiles([new File([png], nm, { type: 'image/png' })], 'replace')
    })
  }

  mediaUrl(id: string): string | null {
    return this.urls[id] ?? null
  }

  /** Første bilde i prosjektet til «Bruk bildet i designet» (Bildefyll). */
  designImage(): string | null {
    return this.s.proj?.media.find((m) => m.kind === 'image')?.id ?? null
  }

  /** Bilde til Bildefyll (lastet opp i popupen): lagres i prosjektets medier som andre bilder, gir medie-id-en. */
  async storeFillImage(b: Blob): Promise<string | null> {
    const p0 = this.s.proj
    if (!p0) return null
    try {
      const f = b instanceof File ? b : new File([b], 'bildefyll.png', { type: b.type || 'image/png' })
      const id = await this.d.files.add(p0, f, f.name)
      const m = await this.mediaFor(id, f, 'image', f.name)
      if (!m) return null
      this.applyMedia([m], 'lib')
      return m.id
    } catch {
      this.flash('Filen kunne ikke lagres i prosjektmappen.')
      return null
    }
  }

  private async mediaFor(id: string, f: Blob, k: Media['kind'], name: string): Promise<Media | null> {
    const exists = this.s.proj?.media.find((x) => x.id === id)
    if (exists) {
      // filen manglet i nettleseren og er lagt inn på nytt: klippene som bruker den, virker igjen
      if (!this.urls[id]) {
        this.urls[id] = URL.createObjectURL(f)
        this.sizes[id] = f.size
        delete this.waves[id]
        if (exists.kind !== 'image') setTimeout(() => void this.makeWave(id, f), 50)
        this.syncMediaEls()
      }
      return exists
    }
    const url = this.urls[id] ?? URL.createObjectURL(f)
    this.urls[id] = url
    this.sizes[id] = f.size
    const meta = await probe(k, url)
    if (!meta) {
      URL.revokeObjectURL(url)
      delete this.urls[id]
      return null
    }
    if (k !== 'image') setTimeout(() => void this.makeWave(id, f), 50)
    return { id, name: name.slice(0, 200), kind: k, ...meta }
  }

  private applyMedia(added: Media[], mode: FileMode): void {
    const fresh = added.filter((m) => !this.s.proj?.media.some((x) => x.id === m.id))
    if (fresh.length) this.setProj((p) => ({ ...p, media: [...p.media, ...fresh] }), true, 'add')
    const rep = this.s.replaceFor
    if (mode === 'replace' && rep) {
      const m = added.find((x) => x.kind !== 'audio')
      if (m) this.replaceAny(rep, m)
    } else if (mode === 'music-replace') {
      const m = added.find((x) => x.kind === 'audio')
      if (m) this.replaceMusic(m)
    } else if (mode === 'music') {
      for (const m of added) if (m.kind === 'audio') this.addMusic(m)
    } else if (mode === 'vo') {
      for (const m of added) {
        if (m.kind !== 'audio') continue
        const a = { ...music(m, { start: this.voStart }), name: m.name, vol: 1, fadeIn: 0, fadeOut: 0 }
        this.setProj((p) => ({ ...p, music: [...p.music, a] }), true, 'add')
        this.set({ sel: { type: 'music', id: a.id } })
      }
    } else if (mode === 'logo') {
      const m = added.find((x) => x.kind === 'image')
      if (m) this.patchLogo({ src: m.id, on: true })
    } else if (mode === 'drop') {
      for (const m of added) {
        if (m.kind === 'audio') this.addMusic(m)
        else this.insertClip(m)
      }
    }
  }

  /** Mobil: panelet er lavt, så en ny fil havnet under kanten. Rull den (og «Legg til») fram. PC er uendret. */
  private showMedia(m: Media | undefined): void {
    if (!m || !this.s.narrow) return
    this.set({ drawer: 'l', tab: m.kind === 'audio' ? 'audio' : 'media' })
    setTimeout(() => this.alive && document.querySelector(`[data-md-media="${CSS.escape(m.id)}"]`)?.scrollIntoView({ block: 'end' }), 80)
  }

  pickSrtFile(): void {
    this.d.pickSrt()
  }

  async importSrt(f: File): Promise<void> {
    if (f.size > 5e6) {
      this.flash('Filen er for stor.')
      return
    }
    const subs = fromSrt(await f.text())
    if (!subs.length) {
      this.flash('Fant ingen undertekster i filen.')
      return
    }
    this.setProj((p) => ({ ...p, subs }))
    this.flash('{n} undertekster er importert.', { n: subs.length })
  }

  downloadSrt(): void {
    const p = this.s.proj
    if (p) this.d.download(new Blob([toSrt(p.subs)], { type: 'text/plain;charset=utf-8' }), `${fileBase(p)}.srt`)
  }

  getBlob = async (id: string): Promise<Blob | null> => this.d.files.open(id)

  async makeWave(id: string, blob?: Blob): Promise<void> {
    if (id in this.waves) return
    this.waves[id] = null
    const w = await wave(blob ?? (await this.getBlob(id)))
    if (w && this.alive) {
      this.waves[id] = w.url
      this.set((s) => ({ rev: s.rev + 1 }))
    }
  }

  /* ---------- QR-kode (samme løsning som i Loop Studio, shared/qr) ---------- */

  private qrTimer: Record<string, ReturnType<typeof setTimeout>> = {}

  /** Bildet av koden (skarpe moduler, 1200 px) lagres i prosjektmappen som andre bilder. Tom kode: «Skann meg», som i Loop. */
  private async qrMedia(q: QrSpec): Promise<Media | null> {
    const p0 = this.s.proj
    if (!p0) return null
    const shown = q.rows?.length ? q : { ...q, rows: await qrRows('Skann meg') }
    const png = await qrPng(shown, 1200)
    if (!png) return null
    const f = new File([png], 'qr-kode.png', { type: 'image/png' })
    let id: string
    try {
      id = await this.d.files.add(p0, f, f.name)
    } catch {
      this.flash('Nettleseren har ikke plass til filen.')
      return null
    }
    const m = await this.mediaFor(id, f, 'image', this.d.t('QR-kode'))
    if (m) this.setProj((p) => (p.media.some((x) => x.id === m.id) ? p : { ...p, media: [...p.media, m] }), false)
    return m
  }

  /** Ny QR-kode som overlegg ved spillehodet (innholdet skrives i panelet). */
  async addQr(): Promise<void> {
    const q = newQr()
    const m = await this.qrMedia(q)
    const fr = this.s.proj
    if (!m || !fr) return
    const o = overlay(m, { start: this.t, scale: fr.w >= fr.h ? 0.2 : 0.36, x: 0.84, y: 0.74, radius: 0, shadow: false, anim: 'none', name: this.d.t('QR-kode'), qr: q })
    this.setProj((p) => ({ ...p, ov: [...p.ov, o] }), true, 'add')
    this.set({ sel: { type: 'ov', id: o.id }, multi: [] })
  }

  /** Endrer QR-koden; bildet lages på nytt når du slutter å skrive (det gamle fjernes når ingen bruker det). */
  setQr(id: string, patch: Partial<QrSpec>): void {
    const o = this.s.proj?.ov.find((x) => x.id === id)
    if (!o?.qr) return
    const next = { ...o.qr, ...patch }
    this.setProj((p) => ({ ...p, ov: p.ov.map((x) => (x.id === id ? { ...x, qr: next } : x)) }), true, 'qr:' + id)
    clearTimeout(this.qrTimer[id])
    this.qrTimer[id] = setTimeout(() => void this.regenQr(id), 450)
  }

  private async regenQr(id: string): Promise<void> {
    const o = this.s.proj?.ov.find((x) => x.id === id)
    if (!o?.qr) return
    const q = await updateQr({ ...o.qr, url: '', rows: null }, {})
    const m = await this.qrMedia(q)
    if (!m || !this.alive) return
    const old = o.media
    this.setProj((p) => {
      const ov = p.ov.map((x) => (x.id === id ? { ...x, media: m.id, qr: { ...(x.qr ?? q), url: q.url, rows: q.rows } } : x))
      const n = { ...p, ov }
      return usedMedia(n).has(old) ? n : { ...n, media: n.media.filter((x) => x.id !== old) }
    }, true, 'qr:' + id)
  }

  removeMedia(m: Media): void {
    const p = this.s.proj
    if (!p) return
    if (usedMedia(p).has(m.id)) {
      this.flash('Filen er i bruk. Fjern klippene som bruker den først.')
      return
    }
    this.setProj((q) => ({ ...q, media: q.media.filter((x) => x.id !== m.id) }))
  }

  /* ---------- utvalg ---------- */

  selList(): Sel[] {
    const s = this.s.sel
    const out = [...this.s.multi]
    if (s && !out.some((x) => x.id === s.id)) out.push(s)
    return out
  }

  toggleMulti(kind: Kind, id: string): void {
    let m = this.selList()
    m = m.some((x) => x.id === id) ? m.filter((x) => x.id !== id) : [...m, { type: kind, id }]
    this.set({ multi: m, sel: m[m.length - 1] ?? null, replaceFor: null })
  }

  selItem(): { type: Kind; it: Item } | null {
    const s = this.s.sel
    const p = this.s.proj
    if (!s || !p) return null
    const it = itemsOf(p, s.type).find((x) => x.id === s.id)
    return it ? { type: s.type, it } : null
  }

  /** Sletter alt som er valgt (ett eller flere elementer). */
  delSel(): void {
    const L = this.selList()
    if (!L.length) return
    const ids = new Set(L.map((x) => x.id))
    const hadClip = this.s.proj?.clips.some((c) => ids.has(c.id))
    this.setProj((p) => ({ ...p, clips: p.clips.filter((x) => !ids.has(x.id)), texts: p.texts.filter((x) => !ids.has(x.id)), subs: p.subs.filter((x) => !ids.has(x.id)), music: p.music.filter((x) => !ids.has(x.id)), ov: p.ov.filter((x) => !ids.has(x.id)) }))
    this.set({ sel: null, multi: [], replaceFor: null, xform: null })
    if (hadClip) this.autoSync()
  }

  copySel(): void {
    const p = this.s.proj
    const L = this.selList()
    if (!p || !L.length) return
    const lay = layout(p)
    const items = L.map((x) => {
      const it = itemsOf(p, x.type).find((y) => y.id === x.id)
      return it ? { type: x.type, it: structuredClone(it) } : null
    }).filter((x): x is { type: Kind; it: Item } => !!x)
    const st = (x: { type: Kind; it: Item }) => (x.type === 'clip' ? (lay.find((l) => l.c.id === x.it.id)?.start ?? 0) : startOf(x.it))
    const sts = items.map(st)
    const stamp = newStamp('motion')
    this.clip = { items, t0: Math.min(...sts), st: sts, stamp }
    claimClipboard(stamp, items.flatMap((x) => (x.type === 'text' || x.type === 'sub' ? [(x.it as TextItem | Sub).text] : [])).join('\n'))
    this.set({ hasClip: true })
    this.flash(items.length === 1 ? 'Kopiert. Lim inn med Ctrl+V.' : '{n} elementer kopiert. Lim inn med Ctrl+V.', { n: items.length })
  }

  /** Merket på utklippstavlen for det som kan limes inn (null = ingenting). */
  clipStamp(): string | null {
    return this.clip?.stamp ?? null
  }

  /** Velger alt på tidslinjen (låste spor hoppes over). */
  selectAll(): void {
    const p = this.s.proj
    if (!p) return
    const out: Sel[] = []
    for (const type of ['clip', 'text', 'sub', 'music', 'ov'] as const) if (!this.locked(type)) for (const x of itemsOf(p, type)) out.push({ type, id: x.id })
    this.set({ multi: out.length > 1 ? out : [], sel: out[out.length - 1] ?? null, replaceFor: null, xform: null })
  }

  cut(): void {
    this.copySel()
    this.delSel()
  }

  /** Limer inn ved spillehodet, eller ved `at` (høyreklikk i tidslinjen: «Lim inn her»). */
  paste(at?: number): void {
    const c = this.clip
    if (!c || !this.s.proj) return
    const t = at ?? this.t
    const sel: Sel[] = []
    const s0 = this.s.sel
    this.setProj((p) => {
      const q: Project = { ...p, clips: [...p.clips], texts: [...p.texts], subs: [...p.subs], music: [...p.music], ov: [...p.ov] }
      let ci = s0?.type === 'clip' ? q.clips.findIndex((x) => x.id === s0.id) + 1 : 0
      if (ci <= 0) ci = q.clips.length
      c.items.forEach((x, i) => {
        const n = { ...structuredClone(x.it), id: uid(x.type[0]) } as Item & AnyRec
        delete n.link
        const off = t + ((c.st[i] ?? 0) - c.t0)
        if (x.type === 'clip') q.clips.splice(ci++, 0, n as Clip)
        else if (x.type === 'sub') {
          const sb = n as Sub
          const d = sb.end - sb.start
          sb.start = off
          sb.end = off + d
          q.subs.push(sb)
        } else {
          ;(n as TextItem).start = off
          ;(q[KEYS[x.type]] as Item[]).push(n)
        }
        sel.push({ type: x.type, id: n.id })
      })
      q.subs.sort((a, b) => a.start - b.start)
      return q
    })
    this.set({ multi: sel.length > 1 ? sel : [], sel: sel[sel.length - 1] ?? null })
  }

  dupSel(): void {
    const x = this.selItem()
    if (!x) return
    const K = KEYS[x.type]
    const n = { ...x.it, id: uid(x.type[0]) } as Item & AnyRec
    delete n.link
    if (x.type === 'text') (n as TextItem).start = (x.it as TextItem).start + (x.it as TextItem).dur
    if (x.type === 'ov') (n as Overlay).start = (x.it as Overlay).start + ovDur(x.it as Overlay)
    if (x.type === 'sub') {
      const s = x.it as Sub
      ;(n as Sub).start = s.end
      ;(n as Sub).end = s.end + (s.end - s.start)
    }
    if (x.type === 'music') {
      const m = x.it as Music
      ;(n as Music).start = m.start + (m.out - m.in)
    }
    this.setProj((p) => {
      const arr = [...(p[K] as Item[])]
      const i = arr.findIndex((y) => y.id === x.it.id)
      arr.splice(i + 1, 0, n)
      return { ...p, [K]: x.type === 'sub' ? (arr as Sub[]).sort((a, b) => a.start - b.start) : arr }
    })
    this.set({ sel: { type: x.type, id: n.id } })
  }

  moveClip(dir: number): void {
    const s = this.s.sel
    if (s?.type !== 'clip') return
    this.setProj((p) => {
      const arr = [...p.clips]
      const i = arr.findIndex((c) => c.id === s.id)
      const j = i + dir
      const a = arr[i]
      const b = arr[j]
      if (i < 0 || !a || !b) return p
      arr[i] = b
      arr[j] = a
      return { ...p, clips: arr }
    })
  }

  split(): void {
    const p = this.s.proj
    if (!p) return
    const x = this.selItem()
    const t = this.t
    if (x?.type === 'text') {
      const o = x.it as TextItem
      if (!(t > o.start + 0.1 && t < o.start + o.dur - 0.1)) {
        this.flash('Flytt spillehodet inn i teksten for å dele den.')
        return
      }
      // nedtelling: andre del fortsetter der første del slapp (den starter ikke på nytt)
      const b: TextItem = withKf({ ...o, ...cdAfter(o, t - o.start), id: uid('t'), start: t, dur: o.start + o.dur - t }, -(t - o.start))
      this.setProj((q) => {
        const arr = q.texts.map((y) => (y.id === o.id ? { ...y, ...cdBefore(y), dur: t - o.start } : y))
        arr.splice(arr.findIndex((y) => y.id === o.id) + 1, 0, b)
        return { ...q, texts: arr }
      })
      this.set({ sel: { type: 'text', id: b.id } })
      return
    }
    if (x?.type === 'music') {
      const o = x.it as Music
      const rel = t - o.start
      if (!(rel > 0.1 && rel < o.out - o.in - 0.1)) {
        this.flash('Flytt spillehodet inn i lydsporet for å dele det.')
        return
      }
      const b: Music = { ...o, id: uid('a'), start: t, in: o.in + rel, loop: false }
      this.setProj((q) => ({ ...q, music: [...q.music.map((y) => (y.id === o.id ? { ...y, out: o.in + rel, loop: false } : y)), b] }))
      this.set({ sel: { type: 'music', id: b.id } })
      return
    }
    if (x?.type === 'ov' || x?.type === 'sub') {
      const r = x.type === 'ov' ? splitOv(p, x.it.id, t) : splitSub(p, x.it.id, t)
      if ('err' in r) {
        this.flash('Flytt spillehodet inn i klippet for å dele det.')
        return
      }
      this.setProj(() => r.p)
      if (r.id) this.set({ sel: { type: x.type, id: r.id } })
      return
    }
    const L = layout(p)
    const inside = (l: { start: number; end: number }) => t > l.start + 0.1 && t < l.end - 0.1
    const l = (x?.type === 'clip' ? L.find((y) => y.c.id === x.it.id && inside(y)) : undefined) ?? [...L].reverse().find(inside)
    if (!l) {
      this.flash('Flytt spillehodet inn i et klipp for å dele det.')
      return
    }
    const c = l.c
    const off = t - l.start
    let a: Clip
    let b: Clip
    if (c.kind === 'video') {
      const so = off * (c.speed || 1)
      a = c.rev ? { ...c, in: c.out - so } : { ...c, out: c.in + so }
      b = withKf(c.rev ? { ...c, id: uid('c'), out: c.out - so, trans: { type: 'none', dur: 0.5 } } : { ...c, id: uid('c'), in: c.in + so, trans: { type: 'none', dur: 0.5 } }, -off)
    } else {
      a = { ...c, dur: off }
      b = withKf({ ...c, id: uid('c'), dur: l.dur - off, trans: { type: 'none', dur: 0.5 } }, -off)
    }
    this.setProj((q) => {
      const arr = [...q.clips]
      arr.splice(arr.findIndex((y) => y.id === c.id), 1, a, b)
      return { ...q, clips: arr }
    })
    this.set({ sel: { type: 'clip', id: b.id } })
  }

  /* ---------- keyframes (Avansert) ---------- */

  /** Elementet keyframes gjelder (klipp, videospor eller tekst), tiden i elementet ved spillehodet og varigheten. */
  kfTarget(): { kind: KfKind; id: string; lt: number; dur: number; it: { kf?: Keys; effects?: Effect[] } & Record<string, unknown> } | null {
    const p = this.s.proj
    const sel = this.s.sel
    if (!p || !sel || (sel.type !== 'clip' && sel.type !== 'ov' && sel.type !== 'text')) return null
    const sp = spanOf(p, sel.type, sel.id)
    const it = (sel.type === 'clip' ? p.clips : sel.type === 'ov' ? p.ov : p.texts).find((x) => x.id === sel.id)
    if (!sp || !it) return null
    return { kind: sel.type, id: sel.id, lt: this.t - sp.start, dur: sp.dur, it: it as unknown as { kf?: Keys; effects?: Effect[] } & Record<string, unknown> }
  }

  private mapKf(fn: (it: { kf?: Keys } & Record<string, unknown>) => Record<string, unknown>, key?: string): void {
    const tg = this.kfTarget()
    if (!tg || this.locked(tg.kind)) return
    const K = KEYS[tg.kind]
    this.setProj((q) => ({ ...q, [K]: (q[K] as { id: string }[]).map((x) => (x.id === tg.id ? fn(x as { kf?: Keys } & Record<string, unknown>) : x)) }), true, key)
  }

  private static setKf(x: { kf?: Keys } & Record<string, unknown>, prop: string, list: Key[]): Record<string, unknown> {
    const kf = { ...(x.kf ?? {}) }
    if (list.length) kf[prop] = list
    else delete kf[prop]
    const n: Record<string, unknown> = { ...x }
    if (Object.keys(kf).length) n.kf = kf
    else delete n.kf
    return n
  }

  /** Verdien av en egenskap ved spillehodet (animert når den har keyframes). */
  propVal(prop: string): number {
    const tg = this.kfTarget()
    if (!tg) return 0
    const keys = tg.it.kf?.[prop]
    if (keys?.length) return valAt(keys, tg.lt)
    if (prop.startsWith('fx:')) return tg.it.effects?.find((e) => e.id === prop.slice(3))?.v ?? 0
    if (prop === 'op') return 1
    const v = tg.it[prop]
    return typeof v === 'number' ? v : prop === 'scale' ? 1 : 0
  }

  /** Ny verdi ved spillehodet: med keyframes lagres den som keyframe her; ellers endres grunnverdien. */
  setProp(prop: string, v: number): void {
    const tg = this.kfTarget()
    if (!tg) return
    const keys = tg.it.kf?.[prop]
    if (keys?.length || prop === 'op') {
      this.mapKf((x) => MotionController.setKf(x, prop, upsertKey(x.kf?.[prop], tg.lt, v)), `kfv-${tg.id}-${prop}`)
    } else if (prop.startsWith('fx:')) this.patchEffect(prop.slice(3), { v }, `fx-${prop.slice(3)}`)
    else if ((prop === 'ax' || prop === 'ay') && (tg.kind === 'clip' || tg.kind === 'ov')) {
      // x/y er ankerets plass: flytt dem like mye som ankeret, så klippet/overlegget blir stående der det er
      const it = tg.it as unknown as Record<string, number | string>
      const f = this.boxOf(tg.kind, it)
      const d = v - (Number(it[prop]) || 0)
      const pos = prop === 'ax' ? { x: (Number(it.x) || 0) + d * f[0] } : { y: (Number(it.y) || 0) + d * f[1] }
      const kfPos = (it as unknown as { kf?: Record<string, unknown[]> }).kf?.[prop === 'ax' ? 'x' : 'y']
      this.patch(tg.kind, tg.id, { [prop]: v, ...(kfPos && (kfPos as unknown[]).length ? {} : pos) }, `pv-${tg.id}-${prop}`)
    } else this.patch(tg.kind, tg.id, { [prop]: v }, `pv-${tg.id}-${prop}`)
  }

  /** Størrelsen på klippet/overlegget som andel av bildet (bredde, høyde). */
  private boxOf(kind: 'clip' | 'ov', it: Record<string, unknown>): [number, number] {
    const p = this.s.proj
    if (!p) return [1, 1]
    const el = it.kind === 'video' ? this.M.vids[String(it.id)] : this.M.imgs[String(it.media)]
    const sz: [number, number] | null = el ? (el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [(el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight]) : null
    return boxFrac(it as never, p.w, p.h, sz, kind === 'ov')
  }

  /** ◆: keyframe ved spillehodet av/på (ny keyframe får verdien egenskapen har her). */
  toggleKey(prop: string): void {
    const tg = this.kfTarget()
    if (!tg) return
    const list = tg.it.kf?.[prop]
    const i = keyAt(list, tg.lt)
    const v = this.propVal(prop)
    this.mapKf((x) => MotionController.setKf(x, prop, i >= 0 ? (list ?? []).filter((_, j) => j !== i) : upsertKey(x.kf?.[prop], tg.lt, v)))
  }

  /** Flytter keyframe nr. i til tiden t (sekunder fra elementets start). */
  moveKey(prop: string, i: number, t: number): void {
    if (!Number.isFinite(t)) return
    this.mapKf((x) => {
      const l = (x.kf?.[prop] ?? []).slice()
      const k = l[i]
      if (!k) return x
      l[i] = { ...k, t }
      return MotionController.setKf(x, prop, l.sort((a, b) => a.t - b.t))
    }, `kft-${prop}-${i}`)
  }

  setKeyVal(prop: string, i: number, v: number): void {
    this.mapKf((x) => MotionController.setKf(x, prop, (x.kf?.[prop] ?? []).map((k, j) => (j === i ? { ...k, v } : k))), `kfk-${prop}-${i}`)
  }

  setKeyEase(prop: string, i: number, e: Ease): void {
    this.mapKf((x) => MotionController.setKf(x, prop, (x.kf?.[prop] ?? []).map((k, j) => (j === i ? (e === 'lin' ? { t: k.t, v: k.v } : { ...k, e }) : k))))
  }

  delKey(prop: string, i: number): void {
    this.mapKf((x) => MotionController.setKf(x, prop, (x.kf?.[prop] ?? []).filter((_, j) => j !== i)))
  }

  /** Spillehodet til forrige (−1) eller neste (+1) keyframe på det valgte elementet. */
  /** Keyframe-prikk i tidslinjen: velger elementet, flytter spillehodet dit og åpner Animasjon i inspektøren. */
  pickKey(type: 'clip' | 'ov' | 'text', id: string, t: number): void {
    this.set({ sel: { type, id }, multi: [], insp: 'anim' })
    this.seek(t)
  }

  jumpKey(dir: -1 | 1): void {
    const tg = this.kfTarget()
    if (!tg?.it.kf) return
    const ts = [...new Set(Object.values(tg.it.kf).flat().map((k) => k.t))].sort((a, b) => a - b)
    const t = dir > 0 ? ts.find((x) => x > tg.lt + 1e-3) : [...ts].reverse().find((x) => x < tg.lt - 1e-3)
    if (t != null) this.seek(this.t + (t - tg.lt))
  }

  /* ---------- effekter (Avansert) ---------- */

  /** Klippet effektene gjelder: valgt klipp i hovedsporet eller på et videospor. */
  fxTarget(): { kind: 'clip' | 'ov'; id: string; effects: Effect[] } | null {
    const p = this.s.proj
    const sel = this.s.sel
    if (!p || !sel || (sel.type !== 'clip' && sel.type !== 'ov')) return null
    const it = (sel.type === 'clip' ? p.clips : p.ov).find((x) => x.id === sel.id)
    return it ? { kind: sel.type, id: it.id, effects: it.effects ?? [] } : null
  }

  private mapFx(fn: (list: Effect[]) => Effect[], key?: string): void {
    const tg = this.fxTarget()
    if (!tg || this.locked(tg.kind)) return
    const put = <T extends { id: string; effects?: Effect[] }>(x: T): T => {
      if (x.id !== tg.id) return x
      const list = fn(x.effects ?? [])
      const n = { ...x }
      if (list.length) n.effects = list
      else delete n.effects
      return n
    }
    this.setProj((q) => (tg.kind === 'clip' ? { ...q, clips: q.clips.map(put) } : { ...q, ov: q.ov.map(put) }), true, key)
  }

  addEffect(kind: FxKind): void {
    const e = newEffect(kind, uid('e'))
    this.mapFx((l) => [...l, e])
  }

  patchEffect(id: string, o: Partial<Pick<Effect, 'on' | 'v' | 'v2'>>, key?: string): void {
    this.mapFx((l) => l.map((e) => (e.id === id ? { ...e, ...o } : e)), key)
  }

  /** Flytter en effekt opp (−1) eller ned (+1) i rekkefølgen (rekkefølgen påvirker resultatet). */
  moveEffect(id: string, dir: -1 | 1): void {
    this.mapFx((l) => {
      const i = l.findIndex((e) => e.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= l.length) return l
      const a = l.slice()
      const x = a[i] as Effect
      a[i] = a[j] as Effect
      a[j] = x
      return a
    })
  }

  delEffect(id: string): void {
    this.mapFx((l) => l.filter((e) => e.id !== id))
  }

  /* ---------- Avansert tidslinje ---------- */

  private editErr(r: EditResult): boolean {
    if (!('err' in r)) return false
    this.flash(r.err === 'outside' ? 'Flytt spillehodet inn i klippet først.' : r.err === 'busy' ? 'Sporet er opptatt der. Flytt klippet i tid først.' : r.err === 'locked' ? 'Sporet er låst.' : 'Velg et klipp på tidslinjen først.')
    return true
  }

  private locked(kind: Kind): boolean {
    const k = ({ clip: 'video', text: 'text', sub: 'subs', music: 'music', ov: 'ov' } as const)[kind]
    return !!this.s.proj?.tracks[k].lock
  }

  /** Trimmer starten (Q) eller slutten (W) av det valgte klippet til spillehodet. */
  trimSel(edge: 'l' | 'r'): void {
    const p = this.s.proj
    const sel = this.s.sel
    if (!p || !sel) {
      this.flash('Velg et klipp på tidslinjen først.')
      return
    }
    const r: EditResult = this.locked(sel.type) ? { err: 'locked' } : trimAt(p, sel.type, sel.id, this.t, edge)
    if (this.editErr(r) || 'err' in r) return
    this.setProj(() => r.p)
    // hovedsporet flytter seg når starten trimmes: spillehodet står på klippets nye start
    if (edge === 'l') {
      const sp = spanOf(this.s.proj as Project, sel.type, sel.id)
      if (sp && sel.type === 'clip') this.seek(sp.start)
    }
  }

  /** Flytter det valgte klippet ett spor opp (−1) eller ned (+1): videospor, lydspor eller tekstspor. */
  moveLaneSel(dl: -1 | 1): void {
    const p = this.s.proj
    const sel = this.s.sel
    if (!p || !sel) return
    if (sel.type === 'clip' || sel.type === 'sub') {
      this.flash(sel.type === 'clip' ? 'V1 er hovedsporet. Bruk Alt+← / → for å endre rekkefølgen.' : 'Undertekst har ett spor.')
      return
    }
    const r: EditResult = this.locked(sel.type) ? { err: 'locked' } : moveLane(p, sel.type === 'text' ? 'text' : sel.type, sel.id, dl)
    if (this.editErr(r) || 'err' in r) return
    this.setProj(() => r.p)
  }

  /** Nøyaktig start eller varighet (sekunder) fra feltene i Avansert. */
  /**
   * Nedtellingens lengde (TB-EB63E9). Viste teksten hele nedtellingen, følger varigheten med, og det som sluttet samtidig
   * med nedtellingen – bakgrunnen sist i V1 (farge/bilde), andre tekster, bildeoverlegg og prosjektvarigheten – flyttes
   * til den nye slutten. Slik får en 20 minutters nedtelling og bakgrunnen riktig lengde i ett steg.
   */
  setCountdown(id: string, from: number): void {
    const p = this.s.proj
    const x = p?.texts.find((t) => t.id === id)
    if (!p || !x || this.locked('text')) return
    const nf = Math.max(0, Math.min(8639999, Math.round(from)))
    const old = cdStart(x) ?? x.dur
    if (!(Math.abs(x.dur - old) < 0.05 && nf >= 1 && nf <= 86400)) {
      this.patch('text', id, { cdFrom: nf }, `cd-${id}`)
      return
    }
    const end0 = x.start + x.dur
    const end1 = x.start + nf
    const near = (a: number, b: number) => Math.abs(a - b) < 0.05
    this.setProj((q) => {
      const L = layout(q)
      const last = L.length - 1
      const clips = q.clips.map((c, i) => (i === last && c.kind !== 'video' && L[i] && near(L[i].end, end0) ? { ...c, dur: Math.max(0.3, c.dur + end1 - end0) } : c))
      const texts = q.texts.map((t) => (t.id === id ? { ...t, cdFrom: nf, dur: nf } : near(t.start + t.dur, end0) && end1 - t.start >= 0.2 ? { ...t, dur: end1 - t.start } : t))
      const ov = q.ov.map((o) => (o.kind !== 'video' && near(o.start + o.dur, end0) && end1 - o.start >= 0.2 ? { ...o, dur: end1 - o.start } : o))
      return { ...q, clips, texts, ov, ...(q.dur && near(q.dur, end0) ? { dur: end1 } : {}) }
    }, true, `cd-${id}`)
  }

  /** Avansert: det valgte elementet varer til prosjektslutt (siste klipp i V1, tekst, overlegg, lyd eller undertekst). */
  toEnd(): void {
    const p = this.s.proj
    const sel = this.s.sel
    if (!p || !sel) return
    const sp = spanOf(p, sel.type, sel.id)
    const T = totalDur(p)
    if (!sp) return
    if (sel.type === 'clip' && p.clips[p.clips.length - 1]?.id !== sel.id) {
      this.flash('V1 er sammenhengende: bare det siste klippet kan forlenges til prosjektslutt.')
      return
    }
    if (T - sp.start < 0.1) return
    this.setSpan(sel.type, sel.id, 'dur', T - sp.start)
    const after = spanOf(this.s.proj as Project, sel.type, sel.id)
    if (after && after.end < T - 0.05) this.flash('Klippet er ikke langt nok til å vare til prosjektslutt ({t}).', { t: fmtT(T) })
  }

  setSpan(kind: Kind, id: string, f: 'start' | 'dur', v: number): void {
    const p = this.s.proj
    if (!p || !Number.isFinite(v) || this.locked(kind)) return
    const md = (mid: string) => p.media.find((m) => m.id === mid)?.dur || 1e9
    const key = `span-${id}-${f}`
    if (f === 'start') {
      const s = Math.max(0, v)
      if (kind === 'sub') this.setProj((q) => ({ ...q, subs: q.subs.map((x) => (x.id === id ? { ...x, start: s, end: s + (x.end - x.start) } : x)) }), true, key)
      else if (kind !== 'clip') this.setProj((q) => ({ ...q, [KEYS[kind]]: (q[KEYS[kind]] as { id: string }[]).map((x) => (x.id === id ? { ...x, start: s } : x)) }), true, key)
      return
    }
    const d = Math.max(0.1, v)
    this.setProj((q) => {
      if (kind === 'clip') return { ...q, clips: q.clips.map((c) => (c.id !== id ? c : c.kind === 'video' ? (c.rev ? { ...c, in: Math.max(0, c.out - d * (c.speed || 1)) } : { ...c, out: Math.min(md(c.media), c.in + d * (c.speed || 1)) }) : { ...c, dur: d })) }
      if (kind === 'ov') return { ...q, ov: q.ov.map((o) => (o.id !== id ? o : o.kind === 'video' ? { ...o, out: Math.min(md(o.media), o.in + d * (o.speed || 1)) } : { ...o, dur: d })) }
      if (kind === 'music') return { ...q, music: q.music.map((m) => (m.id === id ? { ...m, out: Math.min(m.srcDur || 1e9, m.in + d), loop: false } : m)) }
      if (kind === 'text') return { ...q, texts: q.texts.map((x) => (x.id === id ? { ...x, dur: d } : x)) }
      return { ...q, subs: q.subs.map((x) => (x.id === id ? retime(x, { end: x.start + d }) : x)) }
    }, true, key)
  }

  /**
   * Legger et medium på et spor: `v1` = hovedsporet (etter valgt klipp, ellers sist), `v` = nytt videospor øverst ved
   * spillehodet (fyller bildet, dekker sporene under), `a` = lydspor ved spillehodet.
   */
  addToTrack(m: Media, to: 'v1' | 'v' | 'a'): void {
    const p = this.s.proj
    if (!p) return
    if (to === 'a') {
      if (m.kind !== 'audio' && m.kind !== 'video') return
      const a = music(m, { start: this.t, fadeIn: 0, fadeOut: 0, vol: 1 })
      this.setProj((q) => ({ ...q, music: [...q.music, a] }), true, 'add')
      this.set({ sel: { type: 'music', id: a.id }, multi: [] })
      return
    }
    if (m.kind === 'audio') return
    if (to === 'v1') {
      this.insertClip(m)
      return
    }
    const r = m.w && m.h ? m.h / m.w : p.h / p.w
    const o = overlay(m, { start: this.t, x: 0.5, y: 0.5, scale: Math.min(1, (p.h / p.w) / r), radius: 0, shadow: false, anim: 'none', lane: 0 })
    // nytt spor øverst: de andre videosporene flyttes ett ned, så det nye klippet ligger over alt annet
    this.setProj((q) => {
      const n = Math.max(q.lanes.ov || 1, ...q.ov.map((x) => (x.lane || 0) + 1))
      const free = !q.ov.some((x) => (x.lane || 0) === 0 && o.start < x.start + ovDur(x) && o.start + ovDur(o) > x.start)
      return free ? { ...q, ov: [...q.ov, o] } : { ...q, ov: [...q.ov.map((x) => ({ ...x, lane: (x.lane || 0) + 1 })), o], lanes: { ...q.lanes, ov: n + 1 } }
    }, true, 'add')
    this.set({ sel: { type: 'ov', id: o.id }, multi: [] })
  }

  /* ---------- redigering ---------- */

  patch(kind: Kind, id: string, obj: AnyRec, key?: string): void {
    const K = KEYS[kind]
    this.setProj((p) => ({ ...p, [K]: (p[K] as Item[]).map((x) => {
      if (x.id !== id) return x
      if (kind === 'sub') {
        // ordtidene følger med når tekst eller tid rettes
        let b = x as Sub
        if (typeof obj.text === 'string') b = retext(b, obj.text)
        if (typeof obj.start === 'number' || typeof obj.end === 'number') b = retime(b, { ...(typeof obj.start === 'number' ? { start: obj.start } : {}), ...(typeof obj.end === 'number' ? { end: obj.end } : {}) })
        return { ...b, ...obj, ...(b.w ? { w: b.w } : {}) }
      }
      const n: AnyRec = { ...x, ...obj }
      // tekst med fontpopupens stil: ankeret (plassering i bildet) og plasseringen i tekstboksen følges at
      const ts = kind === 'text' ? (x as unknown as TextItem).textStyle : null
      if (ts && (obj.align || obj.valign) && !obj.textStyle) n.textStyle = { ...ts, ...(obj.align ? { alignH: obj.align } : {}), ...(obj.valign ? { alignV: obj.valign } : {}) }
      // ny fart: keyframes skaleres, så de treffer det samme innholdet (klippet blir kortere eller lengre)
      const os = (x as unknown as AnyRec).speed
      const kf = (x as { kf?: Keys }).kf
      if (kf && typeof obj.speed === 'number' && typeof os === 'number' && obj.speed > 0 && os > 0 && obj.speed !== os) n.kf = scaleKeys(kf, os / obj.speed)
      return n as unknown as Item
    }) }), true, key ?? kind + id)
  }

  patchLogo(obj: Partial<Project['logo']>): void {
    this.setProj((p) => ({ ...p, logo: { ...p.logo, ...obj } }), true, 'logo')
  }

  patchSubStyle(obj: Partial<Project['subStyle']>): void {
    this.setProj((p) => ({ ...p, subStyle: { ...p.subStyle, ...obj } }), true, 'substyle')
  }

  /** En ferdig stil på alle undertekstene. Ett angresteg; tekst, tider og egne plasseringer står urørt. */
  setSubLook(k: string): void {
    const st = withLook(SUBSTYLE, k)
    const now = this.s.proj?.subStyle
    // «Bak personen» slått på for seg selv følger med; var det en del av den forrige stilen, gjør det ikke det
    if (now?.behind && now.look !== 'bak') st.behind = true
    // en merkefarge brukeren selv har valgt, følger med til den nye stilen
    if (now && k !== 'vanlig') {
      const was = withLook(SUBSTYLE, now.look ?? 'vanlig')
      if (now.hl !== was.hl) st.hl = now.hl
      if (now.hlText && now.hlText !== was.hlText) st.hlText = now.hlText
    }
    this.setProj((p) => ({ ...p, subStyle: st }), true, 'sublook')
    void loadFonts([{ font: st.font, weight: st.weight }]).then(() => this.poke())
  }

  /** Plasserer undertekstene: alle, eller bare underteksten `id` (null = følger de andre igjen). */
  placeSub(at: SubAt | null, id?: string): void {
    if (!id) {
      if (at) this.patchSubStyle({ pos: at.pos, align: at.align, x: at.x, y: at.y })
      return
    }
    this.setProj((p) => ({ ...p, subs: p.subs.map((x) => {
      if (x.id !== id) return x
      const { at: _, ...rest } = x
      return at ? { ...rest, at } : rest
    }) }), true, `subat-${id}`)
  }

  /** Viser valgene for stil og plassering i venstre panel. */
  openSubStyle(): void {
    this.set({ tab: 'subs', subView: 'style', drawer: 'l' })
  }

  insertClip(m: Media | null, extra?: Clip): void {
    const c = extra ?? (m ? mediaClip(m) : null)
    if (!c) return
    const s = this.s.sel
    this.setProj((p) => {
      const arr = [...p.clips]
      let i = s?.type === 'clip' ? arr.findIndex((x) => x.id === s.id) + 1 : 0
      if (i <= 0) i = arr.length
      const cc = arr.length ? c : { ...c, trans: { type: 'none', dur: 0.5 } }
      arr.splice(i, 0, cc)
      return { ...p, clips: arr }
    }, true, 'add')
    this.set({ sel: { type: 'clip', id: c.id } })
    this.autoSync()
  }

  replaceClip(id: string, m: Media): void {
    this.setProj((p) => ({
      ...p,
      clips: p.clips.map((c) => {
        if (c.id !== id) return c
        // malens oppsett beholdes: overgang, effekter, keyframes, fargejustering, plassering/skala/rotasjon og anker
        const keep: Partial<MediaClip> = { id: c.id, trans: c.trans, dim: c.dim, temp: c.temp, tint: c.tint, vig: c.vig, grain: c.grain, ...(c.effects ? { effects: c.effects } : {}), ...(c.kf ? { kf: c.kf } : {}) }
        for (const k of ['x', 'y', 'scale', 'rot', 'flipH', 'flipV', 'ax', 'ay', 'look', 'bri', 'con', 'sat', 'blur', 'op'] as const) {
          const v = (c as unknown as Record<string, unknown>)[k]
          if (v !== undefined) (keep as Record<string, unknown>)[k] = v
        }
        const n = mediaClip(m, keep)
        // feltets lengde beholdes (malens timing): et bilde får lengden; en lengre video kuttes til den, en kortere spilles
        // litt saktere så den fyller feltet
        const D = c.kind === 'video' ? Math.max(0.1, (c.out - c.in) / (c.speed || 1)) : c.kind === 'image' ? c.dur : c.dur
        if (n.kind === 'image') n.dur = D
        else if (c.kind === 'color' && c.ph) Object.assign(n, fitVideo(m.dur || 0, D))
        return n
      }),
    }))
    this.set({ replaceFor: null, sel: { type: 'clip', id } })
    this.autoSync()
  }

  /**
   * Bytter innholdet i et overlegg eller en ramme: bildet/videoen fyller rammen (utsnittet tilpasses rammens
   * sideforhold), og plassering, størrelse, hjørner, kant, skygge, animasjon, keyframes, effekter og tid beholdes.
   */
  replaceOv(id: string, m: Media): void {
    this.setProj((p) => ({
      ...p,
      ov: p.ov.map((o) => {
        if (o.id !== id) return o
        const v = m.kind === 'video'
        const ar = o.fill && this.s.proj ? this.s.proj.h / this.s.proj.w : o.ar
        const crop = coverCrop(ar, m.w || 16, m.h || 9)
        const { shape: _sh, qr: _qr, ph: _ph, ...rest } = o
        void _sh
        void _qr
        void _ph
        const D = Math.max(0.2, ovDur(o))
        // rammer og plassholdere beholder lengden (malens timing); vanlige overlegg får hele videoen som før
        const slot = !!(o.shape || o.ph)
        return { ...rest, kind: v ? 'video' : 'image', media: m.id, name: m.name, dur: v ? 0 : D, ...(v ? (slot ? fitVideo(m.dur || 0, D) : { in: 0, out: m.dur || 5, speed: 1 }) : { in: 0, out: 0, speed: 1 }), crop, ar }
      }),
    }))
    this.set({ replaceFor: null, sel: { type: 'ov', id } })
  }

  /** «Bruk her»: bytter media i det valgte klippet, overlegget eller rammen. */
  replaceAny(id: string, m: Media): void {
    const p = this.s.proj
    // samme plassholdernummer flere steder i en mal (f.eks. video i bokstavene og samme video i fullskjerm) er samme
    // innhold: alle byttes samtidig
    const ph = p ? (p.clips.find((c) => c.id === id && c.kind === 'color') as { ph?: string } | undefined)?.ph ?? p.ov.find((o) => o.id === id)?.ph : undefined
    const same = ph && p ? [...p.clips.filter((c) => c.kind === 'color' && c.ph === ph).map((c) => c.id), ...p.ov.filter((o) => o.ph === ph).map((o) => o.id)] : [id]
    for (const x of same) {
      if (this.s.proj?.ov.some((o) => o.id === x)) this.replaceOv(x, m)
      else this.replaceClip(x, m)
    }
    this.set({ sel: p?.ov.some((o) => o.id === id) ? { type: 'ov', id } : { type: 'clip', id } })
  }

  /** Meny ved klikk på en plassholder i forhåndsvisningen: last opp eller velg eget bilde/video. */
  phMenu(id: string, _ph: string, x: number, y: number): void {
    this.set({ menu: { x, y, items: [
      this.mi('Last opp bilde eller video …', '', () => this.uploadInto(id)),
      this.mi('Velg fra prosjektets medier', '', () => this.set({ tab: 'media', replaceFor: id, drawer: 'l' })),
      'sep',
      this.mi('Fyll alle plassholderne med mine filer', '', () => this.fillPlaceholders()),
    ] } })
  }

  /** Last opp et bilde eller en video rett inn i feltet (plassholder, ramme eller klipp). */
  uploadInto(id: string): void {
    this.set({ replaceFor: id })
    this.pickFiles('replace', 'image/*,video/*')
  }

  /** Plassholdernes status: nummer, om det er fylt (byttet) og et element å bytte. */
  phList(): { ph: string; id: string }[] {
    const p = this.s.proj
    if (!p) return []
    const out: { ph: string; id: string }[] = []
    for (const c of p.clips) if (c.kind === 'color' && c.ph && !out.some((x) => x.ph === c.ph)) out.push({ ph: c.ph, id: c.id })
    for (const o of p.ov) if (o.ph && !out.some((x) => x.ph === o.ph)) out.push({ ph: o.ph, id: o.id })
    return out
  }

  /* ---------- musikk: tempo, tilpasning, bytte og forhåndslytting ---------- */

  /**
   * Skalerer hele prosjektets tid med faktoren f: klipp (bilde/farge får lengden, video tar mer av kilden eller spilles
   * raskere/saktere), overganger, tekster, overlegg/rammer, keyframes, tidsbaserte effekter, undertekster og markører.
   * Musikken røres ikke. Brukes av «Tilpass til musikken».
   */
  retime(f: number): void {
    if (!(f > 0) || Math.abs(f - 1) < 0.002) return
    const mdur = (id: string) => this.s.proj?.media.find((m) => m.id === id)?.dur ?? 0
    const kfx = <T extends { kf?: Keys }>(it: T): T => (it.kf ? { ...it, kf: Object.fromEntries(Object.entries(it.kf).map(([k, l]) => [k, l.map((q) => ({ ...q, t: q.t * f }))])) } : it)
    const efx = <T extends { effects?: Effect[] }>(it: T): T => (it.effects ? { ...it, effects: it.effects.map((e) => {
      const d = FX_DEFS[e.kind]
      return { ...e, ...(d?.unit === 's' ? { v: e.v * f } : {}), ...(d?.l2 && /\(s\)/.test(d.l2) && e.v2 !== undefined ? { v2: e.v2 * f } : {}) }
    }) } : it)
    const vid = <T extends { media: string; in: number; out: number; speed: number }>(c: T): T => {
      const len = (c.out - c.in) * f
      return c.in + len <= mdur(c.media) + 0.01 ? { ...c, out: c.in + len } : { ...c, speed: clamp(c.speed / f, 0.1, 8) }
    }
    this.setProj((p) => ({
      ...p,
      ...(p.tempo ? { tempo: Math.round((p.tempo / f) * 10) / 10 } : {}),
      clips: p.clips.map((c) => efx(kfx({ ...(c.kind === 'video' ? vid(c) : { ...c, dur: c.dur * f }), trans: { ...c.trans, dur: c.trans.dur * f } } as Clip))),
      ov: p.ov.map((o) => efx(kfx({ ...(o.kind === 'video' && !o.shape ? vid(o) : { ...o, dur: o.dur * f }), start: o.start * f, fadeIn: o.fadeIn * f, fadeOut: o.fadeOut * f, ...(o.matte?.brush ? { matte: { ...o.matte, brush: { ...o.matte.brush, t0: o.matte.brush.t0 * f, dur: o.matte.brush.dur * f } } } : {}) }))),
      texts: p.texts.map((x) => kfx({ ...x, start: x.start * f, dur: x.dur * f, ...(x.cdDur !== undefined ? { cdDur: x.cdDur * f } : {}) })),
      subs: p.subs.map((x) => ({ ...x, start: x.start * f, end: x.end * f })),
      markers: p.markers.map((k) => ({ ...k, t: k.t * f })),
    }))
  }

  /** Musikken som brukes (valgt lydspor, ellers det første). */
  private song(): Music | null {
    const p = this.s.proj
    if (!p?.music.length) return null
    const sel = this.s.sel?.type === 'music' ? p.music.find((m) => m.id === this.s.sel?.id) : undefined
    return sel ?? p.music[0] ?? null
  }

  /**
   * Music Sync: analyserer musikken (takt, lokalt tempo, intensitet, pauser, drops, skifter) og tilpasser malens
   * timing, bevegelse og overganger til den – med malens egen bevegelsesprofil, uten å endre designet. Prosjektets tid
   * før synkroniseringen lagres, så Music Sync kan slås av (alt tilbake) eller brukes på nytt (f.eks. med ny musikk
   * eller en annen profil). Etterpå er alt vanlige verdier som kan justeres for hånd.
   */
  async musicSync(style?: MotionStyle, over?: { base?: Project; target?: number | null }): Promise<void> {
    const p0 = this.s.proj
    const m = this.song()
    if (!p0 || !m) {
      this.flash('Legg til musikk først.')
      return
    }
    if (this.s.syncBusy) return
    this.set({ syncBusy: true })
    try {
      const base = over?.base ?? this.syncSource(p0)
      const bm = base.music.find((x) => x.id === m.id) ?? m
      const a = await pcm(this.getBlob, m.media, 0, null).catch(() => null)
      freeLong()
      const cur = this.s.proj
      if (!a || !cur || !a.x.length) {
        this.flash('Fant ikke takten i sporet.')
        return
      }
      const map = analyse(a.x, a.sr)
      if (map.beats.length < 4) {
        this.flash('Fant ikke takten i sporet.')
        return
      }
      const st: MotionStyle = style ?? cur.sync?.style ?? cur.motion ?? 'dynamic'
      const fxSec = (k: string) => { const d = FX_DEFS[k as FxKind]; return { v: d?.unit === 's', v2: !!d?.l2 && /\(s\)/.test(d.l2) } }
      // musikken som brukes nå (kan være byttet siden første synkronisering)
      const src = { ...base, music: base.music.map((x) => (x.id === bm.id ? { ...x, media: m.media, name: m.name, in: bm.media === m.media ? bm.in : 0, out: m.out, srcDur: m.srcDur } : x)) }
      const song0 = src.music.find((x) => x.id === m.id)?.in ?? 0
      // klipp, tekster og rammer brukeren har justert for hånd, beholder tiden sin
      const keep: Record<string, number> = {}
      for (const c of cur.clips) if (c.fix) keep[c.id] = clipDur(c)
      const target = over && 'target' in over ? over.target : (cur.dur && cur.dur > 0 ? cur.dur : null)
      const r = syncProject(src, map, st, { songStart: song0, fxSec, keep, target: target ?? null })
      const ft = new Map(cur.texts.filter((x) => x.fix).map((x) => [x.id, x]))
      const fo = new Map(cur.ov.filter((x) => x.fix).map((x) => [x.id, x]))
      const out = { ...r.proj, texts: r.proj.texts.map((x) => ft.get(x.id) ?? x), ov: r.proj.ov.map((x) => fo.get(x.id) ?? x) }
      const snap = JSON.stringify({ clips: src.clips, texts: src.texts, ov: src.ov, subs: src.subs, markers: src.markers, music: src.music, tempo: src.tempo })
      const auto = cur.sync ? cur.sync.auto !== false : true
      this.setProj(() => ({ ...out, sync: { style: st, bpm: Math.round(map.bpm * 10) / 10, media: m.media, ...(auto ? {} : { auto: false }) }, syncBase: snap }), true, 'sync')
      const n = map.events.filter((e) => e.kind === 'drop').length
      this.flash(n ? 'Music Sync: malen følger musikken ({bpm} BPM, {n} drop).' : 'Music Sync: malen følger musikken ({bpm} BPM).', { bpm: Math.round(map.bpm), n })
    } finally {
      this.set({ syncBusy: false })
    }
  }

  /**
   * Grunnlaget for Music Sync: prosjektet slik det er nå (byttet innhold, nye og slettede klipp, tekstendringer, ny musikk
   * og lengde), med malens tid fra før synkroniseringen for alt som finnes der og ikke er justert for hånd. Nye elementer
   * beholder sin tid. Slik går ingenting av brukerens arbeid tapt når Music Sync kjøres på nytt.
   */
  syncSource(p0: Project): Project {
    if (!p0.syncBase) return p0
    let sb: Partial<Project>
    try { sb = JSON.parse(p0.syncBase) as Partial<Project> } catch { return p0 }
    const bc = new Map((sb.clips ?? []).map((c) => [c.id, c]))
    const bt = new Map((sb.texts ?? []).map((x) => [x.id, x]))
    const bo = new Map((sb.ov ?? []).map((x) => [x.id, x]))
    const kfs = <K extends Record<string, { t: number }[]> | undefined>(k: K, f: number): K => (k ? Object.fromEntries(Object.entries(k).map(([n, l]) => [n, l.map((q) => ({ ...q, t: q.t * f }))])) as K : k)
    const clips = p0.clips.map((c) => {
      const o = bc.get(c.id)
      if (!o || c.fix) return c
      const d = clipDur(o), now = clipDur(c)
      const tr = { ...c.trans, dur: o.trans.dur }
      const kf = c.kf ? { kf: kfs(c.kf, d / Math.max(0.05, now)) } : {}
      if (c.kind === 'video') return { ...c, ...kf, trans: tr, speed: Math.max(0.1, Math.min(8, (c.out - c.in) / d)) }
      return { ...c, ...kf, trans: tr, dur: d }
    }) as Clip[]
    const texts = p0.texts.map((x) => { const o = bt.get(x.id); return o && !x.fix ? { ...x, start: o.start, dur: o.dur, ...(x.kf ? { kf: kfs(x.kf, o.dur / Math.max(0.05, x.dur)) } : {}), ...(o.cdDur !== undefined ? { cdDur: o.cdDur } : {}) } : x })
    const ov = p0.ov.map((x) => {
      const o = bo.get(x.id)
      if (!o || x.fix) return x
      return { ...x, start: o.start, dur: o.dur, fadeIn: o.fadeIn, fadeOut: o.fadeOut, ...(x.kind === 'video' && !x.shape ? { speed: Math.max(0.1, Math.min(8, (x.out - x.in) / Math.max(0.1, o.dur))) } : {}), ...(x.kf ? { kf: kfs(x.kf, o.dur / Math.max(0.05, x.dur)) } : {}), ...(o.matte?.brush && x.matte ? { matte: { ...x.matte, brush: o.matte.brush } } : {}) }
    })
    const subs = sb.subs && sb.subs.length === p0.subs.length ? sb.subs : p0.subs
    const markers = p0.markers.filter((k) => k.label !== 'Takt' && !k.id.startsWith('sync-'))
    return { ...p0, clips, texts, ov, subs, markers, ...(sb.tempo ? { tempo: sb.tempo } : {}) }
  }

  /** Automatisk / manuell Music Sync: automatisk kjøres den på nytt etter bytte av musikk eller klipp, og ny lengde. */
  setSyncAuto(on: boolean): void {
    this.setProj((p) => (p.sync ? { ...p, sync: { ...p.sync, ...(on ? {} : { auto: false }) } } : p), true, 'sync-auto')
    if (on) {
      const q = this.s.proj
      if (q?.sync) { const { auto: _a, ...rest } = q.sync; void _a; this.setProj((p) => ({ ...p, sync: rest }), false) }
    }
  }

  private asT: ReturnType<typeof setTimeout> | undefined
  /** Etter en endring som påvirker timingen: Music Sync på nytt når den er på og står på automatisk. */
  private autoSync(): void {
    const p = this.s.proj
    if (!p?.sync || p.sync.auto === false || !p.music.length) return
    clearTimeout(this.asT)
    // (sjekkes på nytt når tiden er ute: brukeren kan ha slått av Music Sync eller valgt manuelt i mellomtiden)
    this.asT = setTimeout(() => { const q = this.s.proj; if (q?.sync && q.sync.auto !== false && q.music.length) void this.musicSync() }, 400)
  }

  /**
   * Lengden på videoen (s), eller «som musikken». Malen forlenges eller forkortes uten å miste designet (engine/length.ts);
   * er Music Sync på, planlegges timingen på nytt for den nye lengden.
   */
  setLength(v: number | 'music'): void {
    const p = this.s.proj
    if (!p) return
    const m = this.song()
    const T = v === 'music' ? (m ? m.out - m.in : 0) : v
    if (!(T > 1) || T > 3600) {
      if (v === 'music') this.flash('Legg til musikk først.')
      return
    }
    if (p.sync && m) {
      // malens tid (uten synkroniseringen) får ny lengde, så planlegges timingen etter musikken på nytt
      const own = p.clips.slice(1).map((c) => clipDur(c)).sort((a, b) => a - b)
      const mc = minClip(p.sync.style, own[Math.floor(own.length / 2)] ?? 1) * 1.6
      const base = resizeProject(this.syncSource(p), T, { minClip: mc })
      void this.musicSync(undefined, { base, target: T })
      return
    }
    this.setProj((q) => resizeProject(q, T), true, 'len')
    this.flash('Videoen er nå {s} s.', { s: Math.round(T * 10) / 10 })
  }

  /** Slår av Music Sync: malens tid før synkroniseringen kommer tilbake (musikken blir værende). */
  musicSyncOff(): void {
    clearTimeout(this.asT)
    const p = this.s.proj
    if (!p?.syncBase) return
    const base = JSON.parse(p.syncBase) as Partial<Project>
    this.setProj((q) => {
      const { sync: _s, syncBase: _b, ...rest } = q
      void _s
      void _b
      const music = q.music.map((x) => { const o = base.music?.find((y) => y.id === x.id); return o && o.media === x.media ? { ...x, in: o.in, start: o.start } : x })
      return { ...rest, ...(base.clips ? { clips: base.clips } : {}), ...(base.texts ? { texts: base.texts } : {}), ...(base.ov ? { ov: base.ov } : {}), ...(base.subs ? { subs: base.subs } : {}), ...(base.markers ? { markers: base.markers } : {}), ...(base.tempo ? { tempo: base.tempo } : {}), music }
    }, true, 'sync')
    this.flash('Music Sync er slått av. Malens egen timing er tilbake.')
  }

  /** Videoen blir like lang som musikken (hele malen skaleres jevnt). */
  fitLength(): void {
    const p = this.s.proj
    const m = this.song()
    if (!p || !m) {
      this.flash('Legg til musikk først.')
      return
    }
    const T = totalDur(p)
    const L = m.out - m.in
    if (!(T > 0.5 && L > 0.5)) return
    this.retime(L / T)
    this.flash('Videoen er like lang som musikken.')
  }

  /** Ny musikk i samme spor: start, volum og fade beholdes. */
  replaceMusic(a: Media): void {
    const m = this.song()
    if (!m) {
      this.addMusic(a)
      return
    }
    this.setProj((p) => ({ ...p, music: p.music.map((x) => (x.id === m.id ? { ...x, media: a.id, name: a.name, in: 0, out: a.dur || 30, srcDur: a.dur || 30 } : x)) }))
    const q = this.s.proj
    if (q?.sync && q.sync.auto !== false) this.autoSync()
    else this.flash('Musikken er byttet. Trykk «Music Sync» for å følge den nye sangen.')
  }

  /** Spiller av fra start med musikken (forhåndslytting). */
  listen(): void {
    this.seek(0)
    if (!this.playing) this.togglePlay()
  }

  /** Plassholdernumrene i prosjektet i rekkefølge (klipp først, så rammer). */
  placeholders(): string[] {
    const p = this.s.proj
    if (!p) return []
    const out: string[] = []
    for (const c of p.clips) if (c.kind === 'color' && c.ph && !out.includes(c.ph)) out.push(c.ph)
    for (const o of p.ov) if (o.ph && !out.includes(o.ph)) out.push(o.ph)
    return out
  }

  /**
   * Fyller malens plassholdere med de importerte bildene og videoene i rekkefølge (går rundt hvis det er færre filer
   * enn plassholdere). Hver plassholder beholder overgang, effekter, keyframes, plassering og tid.
   */
  fillPlaceholders(): void {
    const p = this.s.proj
    if (!p) return
    const media = p.media.filter((m) => m.kind !== 'audio')
    const labels = this.placeholders()
    if (!labels.length) return
    if (!media.length) {
      this.flash('Importer bilder eller videoer først, så fylles plassholderne med dem.')
      return
    }
    // samme video i flere felt: hvert felt viser et annet øyeblikk (startpunktene spres over videoen) – ikke samme
    // åpning (og samme første bilde) i alle feltene
    const uses = new Map<string, number>()
    const total = new Map<string, number>()
    labels.forEach((_, i) => { const m = media[i % media.length] as Media; total.set(m.id, (total.get(m.id) ?? 0) + 1) })
    labels.forEach((ph, i) => {
      const m = media[i % media.length] as Media
      const cur = this.s.proj
      if (!cur) return
      const k = uses.get(m.id) ?? 0
      uses.set(m.id, k + 1)
      for (const c of cur.clips) {
        if (c.kind !== 'color' || c.ph !== ph) continue
        this.replaceClip(c.id, m)
        const n = total.get(m.id) ?? 1
        if (m.kind === 'video' && n > 1 && (m.dur || 0) > 0) {
          this.setProj((p) => ({ ...p, clips: p.clips.map((q) => {
            if (q.id !== c.id || q.kind !== 'video') return q
            const len = q.out - q.in
            const room = Math.max(0, (m.dur || 0) - len - 0.05)
            // jevnt fordelt, men aldri helt i starten (åpningsbildet) når det er plass
            const at = room > 0 ? Math.min(room, 0.1 + (room - 0.1) * ((k % n) / Math.max(1, n - 1))) : 0
            return { ...q, in: at, out: at + len }
          }) }), false)
        }
      }
      for (const o of cur.ov) if (o.ph === ph) this.replaceOv(o.id, m)
    })
    this.set({ sel: null })
    this.flash('{n} plassholdere er fylt med dine filer.', { n: labels.length })
  }

  /** Ny ramme (bilde-i-bilde som redigerbar form) ved spillehodet. */
  addFrame(): void {
    const fr = this.s.proj
    if (!fr) return
    const o = frameOverlay({ start: this.t, ar: fr.w >= fr.h ? 0.5625 : 1.25, scale: fr.w >= fr.h ? 0.42 : 0.7, name: this.d.t('Ramme') })
    this.setProj((p) => ({ ...p, ov: [...p.ov, o] }), true, 'add')
    this.set({ sel: { type: 'ov', id: o.id }, multi: [] })
  }

  addMusic(m: Media): void {
    const p = this.s.proj
    if (!p) return
    const a = music(m, { start: p.music.length ? this.t : 0 })
    this.setProj((q) => ({ ...q, music: [...q.music, a] }), true, 'add')
    this.set({ sel: { type: 'music', id: a.id } })
  }

  addOverlay(m: Media): void {
    const fr = this.s.proj
    if (!fr) return
    const o = overlay(m, { start: this.t, scale: fr.w >= fr.h ? 0.36 : 0.6, y: fr.w >= fr.h ? 0.7 : 0.3 })
    this.setProj((p) => ({ ...p, ov: [...p.ov, o] }), true, 'add')
    this.set({ sel: { type: 'ov', id: o.id }, multi: [] })
  }

  addText(o: Partial<TextItem>): void {
    const x0 = text({ ...o, start: this.t, dur: o.dur ?? 4 })
    // nye tekster bruker fontpopupens stil (tegnes med <StyledText>) med samme oppsett som forvalget
    const x: TextItem = { ...x0, textStyle: this.textStyleOf(x0), stroke: 0, grad: false }
    this.setProj((p) => ({ ...p, texts: [...p.texts, x] }))
    // mobil: «Egenskaper» åpnes, så teksten kan skrives med en gang
    this.set({ sel: { type: 'text', id: x.id }, ...(this.s.narrow ? { drawer: 'r' as const } : {}) })
    if (!this.s.narrow && !this.s.playing) this.writeNew(x.id)
  }

  /** Klar til å skrive i den nye teksten med en gang (bare PC; på mobil ligger feltet i panelet). Venter til den er tegnet. */
  private writeNew(id: string, left = 20): void {
    requestAnimationFrame(() => {
      if (!this.alive || this.s.sel?.id !== id || this.s.playing) return
      if (this.rects[id]) this.set({ inlineText: id, inlineFresh: true })
      else if (left) this.writeNew(id, left - 1)
    })
  }

  addSub(): void {
    const s: Sub = { id: uid('s'), start: this.t, end: this.t + 2.5, text: 'Ny undertekst' }
    this.setProj((p) => ({ ...p, subs: [...p.subs, s].sort((a, b) => a.start - b.start) }))
    this.set({ sel: { type: 'sub', id: s.id } })
  }

  addColor(): void {
    this.insertClip(null, colorClip({ dur: 4, c1: '#111111', c2: '#343434' }))
  }

  setTrans(k: 'tin' | 'tout', o: Partial<Project['tin']>): void {
    this.setProj((q) => ({ ...q, [k]: { ...q[k], ...o } }), true, `tr-${k}`)
  }

  setMix(k: keyof Project['mix'], v: number | boolean): void {
    this.setProj((q) => ({ ...q, mix: { ...mixOf(q), [k]: v } }), true, `mix-${k}`)
  }

  addMarker(at?: number): void {
    const t = at ?? this.t
    const m = { id: uid('k'), t, label: '', color: '#ff5a36' }
    this.setProj((p) => ({ ...p, markers: [...p.markers, m].sort((a, b) => a.t - b.t) }))
    this.flash('Markør lagt til ved {t}.', { t: fmtT(t) })
  }

  markerAt(t: number): Project['markers'][number] | undefined {
    const p = this.s.proj
    return p?.markers.find((k) => Math.abs(k.t - t) * this.s.zoom < 7 || Math.abs(k.t - t) < 0.04)
  }

  delMarker(id: string): void {
    this.setProj((q) => ({ ...q, markers: q.markers.filter((k) => k.id !== id) }))
    this.flash('Markør fjernet.')
  }

  toggleMarker(): void {
    const k = this.markerAt(this.t)
    if (k) this.delMarker(k.id)
    else this.addMarker()
  }

  /** Navn på markøren (tomt = uten navn). Navnet vises på tidslinjen og blir kapittelnavnet. */
  renameMarker(id: string, label: string): void {
    const l = label.slice(0, 80)
    this.setProj((q) => ({ ...q, markers: q.markers.map((k) => (k.id === id ? { ...k, label: l } : k)) }), true, `mk-${id}`)
  }

  /** Dra en markør i linjalen. Et vanlig klikk (uten bevegelse) går bare til markøren. */
  markerDown(e: React.PointerEvent, id: string): void {
    e.stopPropagation()
    const k = this.s.proj?.markers.find((m) => m.id === id)
    if (!k || e.button !== 0) return
    this.seek(k.t)
    const x0 = e.clientX
    let moved = false
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return
      if (!moved) {
        moved = true
        this.pushHist()
      }
      const t = Math.max(0, Math.round(this.timeAt(ev) * 30) / 30)
      this.setProj((q) => ({ ...q, markers: q.markers.map((m) => (m.id === id ? { ...m, t } : m)).sort((a, b) => a.t - b.t) }), false)
      this.seek(t, true)
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  /** Hopp til neste (1) eller forrige (-1) markør. */
  jumpMarker(dir: 1 | -1): void {
    const ts = (this.s.proj?.markers ?? []).map((m) => m.t)
    const t = dir > 0 ? ts.find((x) => x > this.t + 0.02) : ts.findLast((x) => x < this.t - 0.02)
    if (t !== undefined) this.seek(t)
    else this.flash(dir > 0 ? 'Ingen markører etter spillehodet.' : 'Ingen markører før spillehodet.')
  }

  /** Markørene som kapitler, klare til å limes inn i beskrivelsen på YouTube. */
  async copyChapters(): Promise<void> {
    const r = chapterList(this.s.proj?.markers ?? [], this.d.t('Start'), (n) => this.d.t('Kapittel {n}', { n }))
    if (!r.count) {
      this.flash('Sett minst én markør først.')
      return
    }
    try {
      await navigator.clipboard.writeText(r.text)
    } catch {
      this.flash('Nettleseren slapp ikke til utklippstavlen. Prøv igjen.')
      return
    }
    this.flash(r.ok ? '{n} kapitler er kopiert. Lim dem inn i beskrivelsen på YouTube.' : '{n} kapitler er kopiert, men YouTube krever minst tre, med minst ti sekunder mellom.', { n: r.count })
  }

  clearMarkers(): void {
    this.setProj((q) => ({ ...q, markers: [] }))
  }

  toggleTrack(k: TrackKey, f: 'lock' | 'hide'): void {
    this.setProj((p) => ({ ...p, tracks: { ...p.tracks, [k]: { ...p.tracks[k], [f]: !p.tracks[k][f] } } }))
  }

  /** Smal skjerm: sporets knapper (vis, lås, tøm) samlet i én meny, så navnet på sporet får plass. */
  trackMenu(k: TrackKey, nl: number, x: number, y: number): void {
    const q = this.s.proj?.tracks[k]
    if (!q) return
    this.openMenu({ clientX: x, clientY: y, preventDefault: () => undefined, stopPropagation: () => undefined }, [
      this.mi(q.hide ? 'Vis sporet' : 'Skjul sporet', '', () => this.toggleTrack(k, 'hide')),
      this.mi(q.lock ? 'Lås opp sporet' : 'Lås sporet', '', () => this.toggleTrack(k, 'lock')),
      'sep',
      this.mi(nl > 1 ? 'Fjern lag' : 'Tøm sporet', '', () => this.clearLane0(k, nl), true),
    ])
  }

  addLane(k: LaneKind): void {
    this.setProj((q) => ({ ...q, lanes: { ...q.lanes, [k]: Math.min(50, (q.lanes[k] || 1) + 1) } }))
  }

  /**
   * Eget lag (TB-66E8B2): navn og type. Tekst, Bilde, Video og Lyd får et nytt lag nederst i sitt spor; Undertekst har
   * ett spor, som får navnet. Tomt navn = standardnavnet.
   */
  addLayer(name: string, type: LayerType, fresh = false): void {
    const p = this.s.proj
    if (!p) return
    const nm = name.trim().slice(0, 40) || this.d.t(LAYER_LABEL[type])
    const row = LAYER_ROW[type]
    if (row === 'subs' || row === 'video') {
      this.setProj((q) => ({ ...q, layers: { ...(q.layers ?? {}), [layerKey(row, 0)]: { name: nm, type } } }))
      this.flash('Sporet har fått navnet «{name}».', { name: nm })
      return
    }
    const K = KEYS[row]
    const n = Math.max(p.lanes[row] || 1, ...(p[K] as { lane: number }[]).map((x) => (x.lane || 0) + 1))
    if (n >= 50) {
      this.flash('Sporet har allerede 50 lag.')
      return
    }
    // finnes det et tomt lag uten eget navn nederst, brukes det; ellers (og alltid med `fresh`) kommer et nytt lag nederst
    const empty = !fresh && n - 1 >= 0 && !(p[K] as { lane: number }[]).some((x) => (x.lane || 0) === n - 1) && !p.layers?.[layerKey(row, n - 1)]
    const lane = empty ? n - 1 : n
    this.setProj((q) => ({ ...q, lanes: { ...q.lanes, [row]: Math.max(q.lanes[row] || 1, lane + 1) }, layers: { ...(q.layers ?? {}), [layerKey(row, lane)]: { name: nm, type } } }))
    this.flash('Laget «{name}» er lagt til.', { name: nm })
  }

  /** Gi et lag nytt navn (tomt = standardnavnet). Typen beholdes. */
  renameLayer(k: TrackKey, lane: number, name: string, type: LayerType): void {
    const key = layerKey(k, lane)
    this.setProj((q) => {
      const ls = { ...(q.layers ?? {}) }
      const nm = name.trim().slice(0, 40)
      if (nm) ls[key] = { name: nm, type: ls[key]?.type ?? type }
      else delete ls[key]
      const { layers: _l, ...rest } = q
      return Object.keys(ls).length ? { ...rest, layers: ls } : rest
    })
  }

  clearLane0(tk: TrackKey, nl: number): void {
    if (nl > 1 && isLane(tk)) {
      this.delLane(tk, 0)
      return
    }
    const K = ({ text: 'texts', ov: 'ov', video: 'clips', subs: 'subs', music: 'music' } as const)[tk]
    const p = this.s.proj
    if (!p) return
    const n = (p[K] as (Item & { lane?: number })[]).filter((x) => (x.lane || 0) === 0).length
    if (!n) return
    this.setProj((q) => ({ ...q, [K]: (q[K] as (Item & { lane?: number })[]).filter((x) => (x.lane || 0) !== 0) }))
    this.set({ sel: null, multi: [] })
    this.flash(n === 1 ? 'Ett element er fjernet. Angre med Ctrl+Z.' : '{n} elementer er fjernet. Angre med Ctrl+Z.', { n })
  }

  delLane(k: LaneKind, i: number): void {
    const p = this.s.proj
    if (!p) return
    const K = KEYS[k]
    const n = (p[K] as { lane: number }[]).filter((x) => (x.lane || 0) === i).length
    this.setProj((q) => ({
      ...shiftLayers(q, k, i, -1),
      [K]: (q[K] as (Item & { lane: number })[]).filter((x) => (x.lane || 0) !== i).map((x) => ((x.lane || 0) > i ? { ...x, lane: x.lane - 1 } : x)),
      lanes: { ...q.lanes, [k]: Math.max(1, (q.lanes[k] || 1) - 1) },
    }))
    this.set({ sel: null, multi: [] })
    if (n) this.flash(n === 1 ? 'Laget og ett element er fjernet. Angre med Ctrl+Z.' : 'Laget og {n} elementer er fjernet. Angre med Ctrl+Z.', { n })
  }

  /* ---------- koblede elementer ---------- */

  private moveLinked(q: Project, base: Project, link: string, selfId: string, dt0: number): Project {
    const K = ['texts', 'subs', 'music', 'ov'] as const
    let mn = Infinity
    for (const k of K) for (const x of base[k]) if (x.link === link) mn = Math.min(mn, x.start)
    const dt = Math.max(dt0, -mn)
    const r: Record<string, unknown> = { ...q }
    for (const k of K) {
      const bm = new Map<string, { start: number; end?: number }>(base[k].map((x) => [x.id, x]))
      r[k] = (q[k] as (Item & { link?: string; start: number })[]).map((x) => {
        if (x.link !== link || x.id === selfId) return x
        const b = bm.get(x.id)
        if (!b) return x
        return k === 'subs' ? { ...x, start: b.start + dt, end: (b.end ?? 0) + dt } : { ...x, start: b.start + dt }
      })
    }
    return r as unknown as Project
  }

  /** Når et klipp i en gruppe flyttes på videosporet, følger resten av gruppen med. */
  linkFollow(base: Project, next: Project): Project {
    const g: Record<string, string> = {}
    for (const c of next.clips) if (c.link) g[c.link] = c.id
    const ks = Object.keys(g)
    if (!ks.length) return next
    const Lb = layout(base)
    const Ln = layout(next)
    const st = (L: typeof Lb, id: string | undefined) => L.find((x) => x.c.id === id)?.start ?? null
    const dl: Record<string, number> = {}
    let any = false
    for (const k of ks) {
      const a = st(Lb, g[k])
      const b = st(Ln, g[k])
      if (a !== null && b !== null && Math.abs(a - b) > 1e-4) {
        dl[k] = b - a
        any = true
      }
    }
    if (!any) return next
    const r: Record<string, unknown> = { ...next }
    for (const k of ['texts', 'subs', 'music', 'ov'] as const) {
      const bm = new Map<string, { start: number; end?: number }>(base[k].map((x) => [x.id, x]))
      r[k] = (next[k] as (Item & { link?: string; start: number })[]).map((x) => {
        const dd = x.link ? dl[x.link] : undefined
        if (!dd) return x
        const b = bm.get(x.id) ?? x
        return k === 'subs' ? { ...x, start: Math.max(0, b.start + dd), end: Math.max(0.2, ((b as { end?: number }).end ?? 0) + dd) } : { ...x, start: Math.max(0, b.start + dd) }
      })
    }
    return r as unknown as Project
  }

  linkSel(): void {
    const L = this.selList()
    const p = this.s.proj
    if (!p) return
    if (L.length < 2) {
      this.flash('Velg minst to elementer med Shift-klikk først.')
      return
    }
    const ids = new Set(L.map((x) => x.id))
    const ex = new Set<string>()
    for (const x of L) {
      const it = itemsOf(p, x.type).find((y) => y.id === x.id) as (Item & { link?: string }) | undefined
      if (it?.link) ex.add(it.link)
    }
    const inG = (x: { id: string; link?: string }) => ids.has(x.id) || (!!x.link && ex.has(x.link))
    if (p.clips.filter(inG).length > 1) {
      this.flash('En gruppe kan bare ha ett klipp fra videosporet.')
      return
    }
    const g = uid('g')
    const up = <T extends { id: string; link?: string }>(x: T): T => (inG(x) ? { ...x, link: g } : x)
    this.setProj((q) => ({ ...q, clips: q.clips.map(up), texts: q.texts.map(up), subs: q.subs.map(up), music: q.music.map(up), ov: q.ov.map(up) }))
    this.flash('Koblet sammen. Flytt ett av dem for å flytte alle.')
  }

  unlinkSel(): void {
    const ids = new Set(this.selList().map((x) => x.id))
    if (!ids.size) return
    const strip = <T extends { link?: string }>(x: T): T => {
      const y = { ...x }
      delete y.link
      return y
    }
    this.setProj((q) => {
      const K = ['clips', 'texts', 'subs', 'music', 'ov'] as const
      const r: Record<string, unknown> = { ...q }
      const cnt: Record<string, number> = {}
      for (const k of K) r[k] = (q[k] as { id: string; link?: string }[]).map((x) => (ids.has(x.id) && x.link ? strip(x) : x))
      for (const k of K) for (const x of r[k] as { link?: string }[]) if (x.link) cnt[x.link] = (cnt[x.link] ?? 0) + 1
      for (const k of K) r[k] = (r[k] as { link?: string }[]).map((x) => (x.link && (cnt[x.link] ?? 0) < 2 ? strip(x) : x))
      return r as unknown as Project
    })
    this.flash('Koblingen er fjernet.')
  }

  selectLinked(link: string): void {
    const p = this.s.proj
    if (!p) return
    const out: Sel[] = []
    for (const [t, k] of [['clip', 'clips'], ['text', 'texts'], ['sub', 'subs'], ['music', 'music'], ['ov', 'ov']] as const) {
      for (const x of p[k] as { id: string; link?: string }[]) if (x.link === link) out.push({ type: t, id: x.id })
    }
    this.set({ multi: out.length > 1 ? out : [], sel: out[out.length - 1] ?? null })
  }

  /* ---------- farge og lyd mellom klipp ---------- */

  copyLook(): void {
    const s = this.selItem()
    if (!s || (s.type !== 'clip' && s.type !== 'ov')) return
    const it = s.it as unknown as AnyRec
    const col: AnyRec = {}
    const aud: AnyRec = {}
    for (const k of ['look', 'bri', 'con', 'sat', 'dim', 'temp', 'tint', 'blur', 'vig', 'grain', 'cS', 'cM', 'cH', 'curves']) if (it[k] !== undefined) col[k] = it[k]
    if (it.kind === 'video') for (const k of ['vol', 'muted', 'afi', 'afo', 'dn']) if (it[k] !== undefined) aud[k] = it[k]
    this.lookClip = { col, aud: Object.keys(aud).length ? aud : null }
    this.set({ hasLook: { aud: !!this.lookClip.aud } })
    this.flash('Farge og lyd kopiert.')
  }

  pasteLook(what: 'col' | 'aud'): void {
    const c = this.lookClip
    if (!c) return
    const src = what === 'aud' ? c.aud : c.col
    if (!src) {
      this.flash('Ingen lyd å lime inn.')
      return
    }
    const ids = new Set(this.selList().filter((x) => x.type === 'clip' || x.type === 'ov').map((x) => x.id))
    if (!ids.size) return
    const ap = <T extends Clip | Overlay>(x: T): T => {
      if (!ids.has(x.id)) return x
      if (what === 'aud') {
        if (x.kind !== 'video') return x
        const o = { ...x, vol: src.vol, muted: src.muted, dn: src.dn } as T & AnyRec
        if ('afi' in x || 'afi' in src) {
          o.afi = src.afi || 0
          o.afo = src.afo || 0
        }
        return o
      }
      return { ...x, ...src }
    }
    this.setProj((q) => ({ ...q, clips: q.clips.map(ap), ov: q.ov.map(ap) }))
    this.flash(what === 'aud' ? 'Lyd limt inn.' : 'Farge limt inn.')
  }

  /* ---------- lyd ---------- */

  async toggleVo(): Promise<void> {
    if (this.vo) {
      if (this.vo.rec.state !== 'inactive') this.vo.rec.stop()
      return
    }
    let st: MediaStream
    try {
      st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch {
      this.flash('Fikk ikke tilgang til mikrofonen.')
      return
    }
    let rec: MediaRecorder
    try {
      rec = new MediaRecorder(st)
    } catch {
      for (const t of st.getTracks()) t.stop()
      this.flash('Fikk ikke tilgang til mikrofonen.')
      return
    }
    const chunks: Blob[] = []
    const t0 = this.t
    this.vo = { rec, st, t0 }
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    rec.onstop = async () => {
      for (const t of st.getTracks()) t.stop()
      clearInterval(this.voI)
      this.vo = null
      if (this.playing) this.togglePlay()
      this.set({ vo: null })
      if (!chunks.length) return
      this.flash('Behandler opptaket …')
      try {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        const ac = new AC()
        const buf = await ac.decodeAudioData(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer())
        void ac.close()
        const d = new Date()
        const f = new File([toWav(buf)], `Voiceover ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}.wav`, { type: 'audio/wav' })
        this.voStart = t0
        await this.addFiles([f], 'vo')
      } catch {
        this.flash('Kunne ikke lagre opptaket.')
      }
    }
    rec.start(250)
    const since = this.now()
    this.set({ vo: { since, secs: 0 } })
    this.voI = setInterval(() => this.set({ vo: { since, secs: (this.now() - since) / 1000 } }), 500)
    if (!this.playing) this.togglePlay()
  }

  /** Støyfjerning for alle klipp og overlegg med lyd på én gang (av igjen når alle har det). Musikken røres ikke. */
  cleanClips(): void {
    const p = this.s.proj
    if (!p) return
    const has = [...p.clips, ...p.ov].filter((x): x is MediaClip | Overlay => x.kind === 'video')
    if (!has.length) {
      this.flash('Fant ingen videoklipp å fjerne støy fra.')
      return
    }
    const off = has.every((x) => x.dn)
    const ap = <T extends Clip | Overlay>(x: T): T => (x.kind === 'video' ? { ...x, dn: off ? undefined : (x as MediaClip).dn ?? DN_STD } : x)
    this.setProj((q) => ({ ...q, clips: q.clips.map(ap), ov: q.ov.map(ap) }))
    this.flash(off ? 'Støyfjerning er slått av.' : 'Støyfjerning er slått på for alle klipp.')
  }

  async levelClips(): Promise<void> {
    const p = this.s.proj
    if (!p) return
    const items: { k: 'clips' | 'ov'; id: string; media: string; a: number; b: number; s?: { peak: number; rms: number } | null }[] = []
    for (const l of layout(p)) if (l.c.kind === 'video' && !l.c.muted) items.push({ k: 'clips', id: l.c.id, media: l.c.media, a: l.c.in, b: l.c.out })
    for (const o of p.ov) if (o.kind === 'video' && !o.muted) items.push({ k: 'ov', id: o.id, media: o.media, a: o.in, b: o.out })
    if (!items.length) {
      this.flash('Fant ingen lyd å utjevne.')
      return
    }
    this.flash('Analyserer lyd …')
    for (const it of items) it.s = await audioStats(this.getBlob, it.media, it.a, it.b).catch(() => null)
    freeLong()
    const ok = items.filter((it) => it.s && it.s.rms > 0.002)
    if (!ok.length) {
      this.flash('Fant ingen lyd å utjevne.')
      return
    }
    const target = Math.min(...ok.map((it) => (it.s?.rms ?? 0) * Math.min(1, 0.95 / Math.max(it.s?.peak ?? 0, 1e-4))))
    const vol: Record<string, number> = {}
    for (const it of ok) vol[it.id] = Math.round(clamp(target / (it.s?.rms ?? 1), 0.05, 1) * 100) / 100
    this.setProj((q) => ({ ...q, clips: q.clips.map((c) => (vol[c.id] !== undefined && c.kind !== 'color' ? { ...c, vol: vol[c.id] ?? c.vol } : c)), ov: q.ov.map((o) => (vol[o.id] !== undefined ? { ...o, vol: vol[o.id] ?? o.vol } : o)) }))
    this.flash('Lyden er utjevnet.')
  }

  async beatMarkers(m: Music): Promise<void> {
    this.flash('Analyserer lyd …')
    const r = await beats(this.getBlob, m.media, m.in, m.out).catch(() => null)
    freeLong()
    const p = this.s.proj
    if (!r || !p) {
      this.flash('Fant ikke takten i sporet.')
      return
    }
    const T = totalDur(p)
    const per = r.period < 0.4 ? r.period * 2 : r.period
    const list: Project['markers'] = []
    for (let s = m.in + r.t0; s < m.out && list.length < 400; s += per) {
      const t = m.start + s - m.in
      if (t > T) break
      list.push({ id: uid('k'), t, label: 'Takt', color: '#f5b82c' })
    }
    this.setProj((q) => ({ ...q, markers: [...q.markers.filter((k) => k.label !== 'Takt'), ...list].sort((a, b) => a.t - b.t) }))
    this.flash('Markører satt på takten.')
  }

  /** Bildet i videoelementet ved tiden `st` i filen. */
  private async grab(id: string, st: number): Promise<HTMLCanvasElement | null> {
    const v = this.M.vids[id]
    if (!v?.videoWidth) return null
    if (Math.abs(v.currentTime - st) > 0.02) {
      await new Promise<void>((r) => {
        const f = () => {
          v.removeEventListener('seeked', f)
          r()
        }
        v.addEventListener('seeked', f)
        setTimeout(f, 2000)
        v.currentTime = st
      })
    }
    const cv = document.createElement('canvas')
    cv.width = v.videoWidth
    cv.height = v.videoHeight
    cv.getContext('2d')?.drawImage(v, 0, 0)
    return cv
  }

  async freeze(): Promise<void> {
    const p = this.s.proj
    if (!p) return
    const t = this.t
    const L = layout(p)
    const x = this.selItem()
    const l = (x?.type === 'clip' ? L.find((y) => y.c.id === x.it.id && t >= y.start && t < y.end) : undefined) ?? [...L].reverse().find((y) => t >= y.start && t < y.end && y.c.kind === 'video')
    if (!l || l.c.kind !== 'video') {
      this.flash('Flytt spillehodet inn i et videoklipp.')
      return
    }
    const c = l.c
    this.stop()
    const cv = await this.withOriginals(async () => {
      if (this.orig) await this.ready(t, true)
      return this.grab(c.id, srcTime(c, t - l.start))
    })
    if (!cv) {
      this.flash('Videoen er ikke klar ennå.')
      return
    }
    if (this.s.proj?.id !== p.id) return
    const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/jpeg', 0.92))
    if (!blob) return
    let id: string
    try {
      id = await this.d.files.add(p, blob, 'Frosset bilde.jpg')
    } catch {
      this.flash('Nettleseren har ikke plass til bildet.')
      return
    }
    const url = URL.createObjectURL(blob)
    this.urls[id] = url
    this.setImg(id, url)
    const m: Media = { id, name: 'Frosset bilde', kind: 'image', dur: 0, w: cv.width, h: cv.height, thumb: thumbOf(cv, cv.width, cv.height, false) }
    const off = (t - l.start) * (c.speed || 1)
    const fr = mediaClip(m, { trans: { type: 'none', dur: 0.5 }, kb: false, dur: 2 }) as MediaClip & AnyRec
    const keep = ['fit', 'zoom', 'fx', 'fy', 'x', 'y', 'scale', 'rot', 'flipH', 'flipV', 'crop', 'bri', 'con', 'sat', 'look', 'curves', 'cS', 'cM', 'cH', 'temp', 'tint', 'vig', 'grain', 'blur', 'dim'] as const
    for (const k of keep) (fr as AnyRec)[k] = c[k]
    this.setProj((q) => {
      const arr = [...q.clips]
      const i = arr.findIndex((y) => y.id === c.id)
      const parts: Clip[] = []
      const rest = c.out - c.in - off
      if (off > 0.05) parts.push(c.rev ? { ...c, in: c.out - off } : { ...c, out: c.in + off })
      parts.push(fr)
      if (rest > 0.05) parts.push(c.rev ? { ...c, id: uid('c'), out: c.out - off, trans: { type: 'none', dur: 0.5 } } : { ...c, id: uid('c'), in: c.in + off, trans: { type: 'none', dur: 0.5 } })
      arr.splice(i, 1, ...parts)
      return { ...q, media: [...q.media, m], clips: arr }
    })
    this.set({ sel: { type: 'clip', id: fr.id }, multi: [] })
  }

  /* ---------- dra fra biblioteket og overganger ---------- */

  medDown(e: React.PointerEvent, m: Media): void {
    if (e.button > 0 || e.pointerType === 'touch' || (e.target as HTMLElement).closest('button')) return
    const x0 = e.clientX
    const y0 = e.clientY
    let moved = false
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return
      moved = true
      ev.preventDefault()
      this.set({ medDrag: { id: m.id, name: m.name, x: ev.clientX, y: ev.clientY, hit: this.mediaHit(ev.clientX, ev.clientY, m) } })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (!moved) return
      const hit = ev.type === 'pointerup' ? this.mediaHit(ev.clientX, ev.clientY, m) : null
      this.set({ medDrag: null })
      if (hit) this.mediaDrop(m, hit)
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  private mediaHit(x: number, y: number, m: Media): Hit | null {
    const p = this.s.proj
    if (!p) return null
    const Z = this.s.zoom
    const inR = (el: HTMLElement | null, pad: number) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return x >= r.left - 4 && x <= r.right + 4 && y >= r.top - pad && y <= r.bottom + pad ? r : null
    }
    const snap = (t: number) => {
      const cand = [0, this.t, ...p.markers.map((k) => k.t)]
      for (const l of layout(p)) cand.push(l.start, l.end)
      let b = t
      for (const c of cand) if (Math.abs(c - t) * Z < 8 && Math.abs(c - t) < Math.abs(b - t) + 1e-9) b = c
      return Math.max(0, b)
    }
    if (m.kind === 'audio') {
      const r = inR(this.els.musicRow, 14)
      return r ? { kind: 'music', t: snap((x - r.left) / Z), lane: clamp(Math.floor((y - r.top - 4) / LANEH.music), 0, 49) } : null
    }
    let r = inR(this.els.clipRow, 10)
    if (r) {
      const t = (x - r.left) / Z
      const L = layout(p)
      const idx = L.filter((l) => l.start + l.dur / 2 < t).length
      const at = L[idx]
      return { kind: 'clip', idx, t: at ? at.start : L.length ? (L[L.length - 1]?.end ?? 0) : 0 }
    }
    r = inR(this.els.ovRow, 0)
    if (r) return { kind: 'ov', t: snap((x - r.left) / Z), lane: clamp(Math.floor((y - r.top - 4) / LANEH.ov), 0, 49) }
    const cv = this.els.canvas
    if (cv) {
      const q = cv.getBoundingClientRect()
      if (x >= q.left && x <= q.right && y >= q.top && y <= q.bottom) return { kind: 'stage', t: this.t }
    }
    return null
  }

  private mediaDrop(m: Media, hit: Hit): void {
    if (hit.kind === 'music') {
      const a = music(m, { start: hit.t, lane: hit.lane ?? 0 })
      this.setProj((p) => ({ ...p, music: [...p.music, a] }), true, 'add')
      this.set({ sel: { type: 'music', id: a.id }, multi: [] })
      return
    }
    if (hit.kind === 'clip') {
      const c = mediaClip(m)
      this.setProj((p) => {
        const arr = [...p.clips]
        arr.splice(Math.min(hit.idx ?? arr.length, arr.length), 0, arr.length ? c : { ...c, trans: { type: 'none', dur: 0.5 } })
        return { ...p, clips: arr }
      }, true, 'add')
      this.set({ sel: { type: 'clip', id: c.id }, multi: [] })
      return
    }
    const fr = this.s.proj
    if (!fr) return
    const o = overlay(m, { start: hit.t, lane: hit.lane ?? 0, scale: fr.w >= fr.h ? 0.36 : 0.6, y: fr.w >= fr.h ? 0.7 : 0.3 })
    this.setProj((p) => ({ ...p, ov: [...p.ov, o] }), true, 'add')
    this.set({ sel: { type: 'ov', id: o.id }, multi: [] })
  }

  transDown(e: React.PointerEvent, type: string): void {
    if (e.button > 0) return
    e.preventDefault()
    const x0 = e.clientX
    const y0 = e.clientY
    let moved = false
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return
      moved = true
      this.set({ trDrag: { type, x: ev.clientX, y: ev.clientY, hit: this.transHit(ev.clientX, ev.clientY) } })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      this.set({ trDrag: null })
      if (!moved) {
        this.applyTransSel(type)
        return
      }
      const hit = ev.type === 'pointerup' ? this.transHit(ev.clientX, ev.clientY) : null
      if (hit) this.applyTrans(hit, type)
      else if (ev.type === 'pointerup') this.flash('Slipp overgangen på videosporet.')
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  private transHit(x: number, y: number): TransHit | null {
    const el = this.els.clipRow
    const p = this.s.proj
    if (!el || !p?.clips.length) return null
    const r = el.getBoundingClientRect()
    if (y < r.top - 50 || y > r.bottom + 50 || x < r.left - 30 || x > r.right + 30) return null
    const Z = this.s.zoom
    const t = (x - r.left) / Z
    const L = layout(p)
    const first = L[0]
    const last = L[L.length - 1]
    if (!first || !last) return null
    const c: TransHit[] = [{ kind: 'tin', id: first.c.id, t: first.start }]
    for (let i = 1; i < L.length; i++) {
      const l = L[i]
      if (l) c.push({ kind: 'clip', id: l.c.id, t: l.start + l.tr / 2 })
    }
    c.push({ kind: 'tout', id: last.c.id, t: last.end })
    let best: TransHit | null = null
    let bd = Infinity
    for (const b of c) {
      const d = Math.abs(b.t - t)
      if (d < bd) {
        bd = d
        best = b
      }
    }
    return best
  }

  private applyTrans(hit: TransHit, type: string): void {
    const nm = TRSTD.find((x) => x[0] === type)?.[1] ?? TRANS.find((x) => x[0] === type)?.[1] ?? ''
    const dd = TRDUR[type] ?? 0.8
    if (hit.kind === 'clip') this.setProj((q) => ({ ...q, clips: q.clips.map((c) => (c.id === hit.id ? { ...c, trans: { type, dur: dd } } : c)) }))
    else this.setProj((q) => ({ ...q, [hit.kind]: { type, dur: dd } }))
    this.set({ sel: { type: 'clip', id: hit.id }, multi: [] })
    this.flash(hit.kind === 'tin' ? '{name} lagt til i starten.' : hit.kind === 'tout' ? '{name} lagt til på slutten.' : '{name} lagt til mellom klippene.', { name: this.d.t(nm) })
  }

  private applyTransSel(type: string): void {
    const s = this.s.sel
    const p = this.s.proj
    if (s?.type !== 'clip' || !p) {
      this.flash('Velg et klipp først, eller dra overgangen ned på videosporet.')
      return
    }
    const i = p.clips.findIndex((c) => c.id === s.id)
    if (i < 0) return
    this.applyTrans(i === 0 ? { kind: 'tin', id: s.id, t: 0 } : { kind: 'clip', id: s.id, t: 0 }, type)
  }

  /* ---------- høyreklikkmeny ---------- */

  private openMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, list: (MenuItem | 'sep' | null)[]): void {
    e.preventDefault()
    e.stopPropagation()
    const items: (MenuItem | 'sep')[] = []
    for (const x of list) {
      if (!x) continue
      if (x === 'sep') {
        if (items.length && items[items.length - 1] !== 'sep') items.push('sep')
        continue
      }
      items.push(x)
    }
    while (items.length && items[items.length - 1] === 'sep') items.pop()
    if (!items.length) return
    const h = items.reduce((a, it) => a + (it === 'sep' ? 9 : 32), 12)
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - 246))
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - h - 8))
    this.set({ menu: { x, y, items } })
  }

  private mi(l: Phrase, k: string, click: () => void, danger = false): MenuItem {
    return { l, k, danger, click: () => {
      this.set({ menu: null })
      click()
    } }
  }

  ctxFor(kind: Kind, id: string, e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }): void {
    const p = this.s.proj
    const it = p ? (itemsOf(p, kind).find((x) => x.id === id) as (Item & { link?: string; kind?: string; trans?: { type: string } }) | undefined) : undefined
    if (!p || !it) return
    const M = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl+'
    const inSel = this.selList().some((x) => x.id === id)
    const multi = inSel && this.selList().length > 1
    if (!inSel) this.set({ sel: { type: kind, id }, multi: [], replaceFor: null })
    const vis = kind === 'clip' || kind === 'ov'
    const lc = this.lookClip
    const idx = kind === 'clip' ? p.clips.findIndex((c) => c.id === id) : -1
    // låst spor: bare kopiering og opplåsing (endringer er sperret også ved draing og taster)
    if (this.locked(kind)) {
      this.openMenu(e, [
        this.mi('Kopier', `${M}C`, () => this.copySel()),
        'sep',
        this.mi('Lås opp sporet', '', () => this.toggleTrack(TK[kind], 'lock')),
      ])
      return
    }
    this.openMenu(e, [
      !multi && (kind === 'clip' || kind === 'text' || kind === 'music') ? this.mi('Del ved spillehodet', 'S', () => this.split()) : null,
      !multi && (kind === 'clip' || kind === 'music') && this.pauseItem(kind, id) ? this.mi('Fjern pauser …', '', () => void this.openPauses(kind, id)) : null,
      !multi && kind === 'clip' && it.kind === 'video' ? this.mi('Frys bilde', '', () => void this.freeze()) : null,
      !multi && kind === 'music' ? this.mi('Markører på takten', '', () => void this.beatMarkers(it as Music)) : null,
      !multi && (kind === 'text' || kind === 'ov' || (kind === 'clip' && it.kind !== 'color')) ? this.mi('Transformer', '', () => this.startXf(kind, id, 'move')) : null,
      !multi && kind === 'ov' ? this.mi('Beskjær', '', () => this.startXf('ov', id, 'crop')) : null,
      'sep',
      this.mi('Kopier', `${M}C`, () => this.copySel()),
      this.mi('Klipp ut', `${M}X`, () => this.cut()),
      this.clip ? this.mi('Lim inn', `${M}V`, () => this.paste()) : null,
      !multi ? this.mi('Dupliser', `${M}D`, () => this.dupSel()) : null,
      'sep',
      vis && !multi ? this.mi('Kopier farge og lyd', `${M}⌥C`, () => this.copyLook()) : null,
      vis && lc ? this.mi('Lim inn farge', `${M}⌥V`, () => this.pasteLook('col')) : null,
      vis && lc?.aud ? this.mi('Lim inn lyd', '', () => this.pasteLook('aud')) : null,
      'sep',
      !multi && kind === 'clip' && idx > 0 && it.trans?.type !== 'none' ? this.mi('Fjern overgang', '', () => this.patch('clip', id, { trans: { ...(it as Clip).trans, type: 'none' } })) : null,
      !multi && kind === 'clip' && it.kind !== 'color' ? this.mi('Bytt media', '', () => this.set({ tab: 'media', replaceFor: id })) : null,
      !multi && kind === 'clip' ? this.mi('Overganger …', '', () => this.set({ tab: 'trans' })) : null,
      'sep',
      multi ? this.mi('Koble sammen', `${M}L`, () => this.linkSel()) : null,
      it.link ? this.mi('Koble fra', `${M}⇧L`, () => this.unlinkSel()) : null,
      it.link ? this.mi('Velg koblede', '', () => this.selectLinked(it.link ?? '')) : null,
      'sep',
      this.mi(multi ? 'Slett alle' : 'Slett', 'Delete', () => this.delSel(), true),
    ])
  }

  /** Tomt område i et spor: handlinger ved tiden under pekeren (ikke spillehodet) og for sporet. */
  rowMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, track?: TrackKey): void {
    const p = this.s.proj
    if (!p) return
    const M = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl+'
    const at = this.els.tlInner ? this.timeAt(e) : this.t
    const mk = this.markerAt(at)
    const locked = !!track && p.tracks[track].lock
    this.openMenu(e, [
      this.mi('Flytt spillehodet hit', '', () => this.seek(at)),
      this.clip && !locked ? this.mi('Lim inn her', `${M}V`, () => this.paste(at)) : null,
      mk ? this.mi('Fjern markør', 'M', () => this.delMarker(mk.id)) : this.mi('Legg til markør her', 'M', () => this.addMarker(at)),
      p.markers.length ? this.mi('Fjern alle markører', '', () => this.clearMarkers()) : null,
      'sep',
      track ? this.mi(locked ? 'Lås opp sporet' : 'Lås sporet', '', () => this.toggleTrack(track, 'lock')) : null,
      track ? this.mi(p.tracks[track].hide ? 'Vis sporet' : 'Skjul sporet', '', () => this.toggleTrack(track, 'hide')) : null,
      'sep',
      this.mi('Vis hele tidslinjen', 'Shift+Z', () => this.fitZoom()),
    ])
  }

  /**
   * Shift+F10 / menytasten i forhåndsvisningen eller tidslinjen: samme meny som høyreklikk, for det valgte (eller for
   * området når ingenting er valgt), plassert ved det valgte objektet / spillehodet.
   */
  menuKey(e: React.KeyboardEvent<HTMLElement>, area: 'preview' | 'timeline'): void {
    if (!((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu')) return
    e.preventDefault()
    this.areaMenu(area, e.currentTarget)
  }

  /** «⋯» på berøringsskjerm: samme meny som Shift+F10 for forhåndsvisningen eller tidslinjen. */
  touchMenu(area: 'preview' | 'timeline'): void {
    const el = area === 'preview' ? this.els.stage : this.els.tl
    if (el) this.areaMenu(area, el)
  }

  private areaMenu(area: 'preview' | 'timeline', host: HTMLElement): void {
    const r = host.getBoundingClientRect()
    const sel = this.s.sel
    if (area === 'preview') {
      const c = this.els.canvas?.getBoundingClientRect()
      const b = sel ? this.rects[sel.type === 'ov' ? `ov:${sel.id}` : sel.id] : undefined
      const cv = this.els.canvas
      const x = c && b && cv ? c.left + ((b.x + b.w / 2) / cv.width) * c.width : (c ? c.left + c.width / 2 : r.left + r.width / 2)
      const y = c && b && cv ? c.top + ((b.y + b.h / 2) / cv.height) * c.height : (c ? c.top + c.height / 2 : r.top + r.height / 2)
      this.canvasCtx({ clientX: x, clientY: y, preventDefault: () => undefined, stopPropagation: () => undefined } as unknown as React.MouseEvent)
      return
    }
    const ev = { clientX: r.left + Math.min(r.width - 20, Math.max(20, this.t * this.s.zoom - (this.els.tl?.scrollLeft ?? 0))), clientY: r.top + 40, preventDefault: () => undefined, stopPropagation: () => undefined }
    if (sel) this.ctxFor(sel.type, sel.id, ev)
    else this.rowMenu(ev)
  }

  /**
   * Høyreklikk på en animert egenskap (`i` = null) eller på én keyframe i listen: handlingene After Effects har i
   * keyframemenyen – gå til, interpolering (lineær / myk / hold), slett – og for egenskapen: keyframe her, forrige /
   * neste, fjern alle. Bare for det valgte klippet (kfTarget).
   */
  kfMenu(e: React.MouseEvent, prop: string, i: number | null): void {
    const tg = this.kfTarget()
    if (!tg) return
    const keys = tg.it.kf?.[prop] ?? []
    const k = i == null ? null : keys[i]
    const inside = tg.lt >= 0 && tg.lt <= tg.dur
    if (k && i != null) {
      const cur = k.e ?? 'lin'
      this.openMenu(e, [
        this.mi('Gå til keyframen', '', () => this.seek(this.t + (k.t - tg.lt))),
        'sep',
        this.mi('Lineær', cur === 'lin' ? '✓' : '', () => this.setKeyEase(prop, i, 'lin')),
        this.mi('Myk', cur === 'ease' ? '✓' : '', () => this.setKeyEase(prop, i, 'ease')),
        this.mi('Hold', cur === 'hold' ? '✓' : '', () => this.setKeyEase(prop, i, 'hold')),
        'sep',
        this.mi('Slett keyframen', 'Delete', () => this.delKey(prop, i), true),
      ])
      return
    }
    const here = keyAt(keys, tg.lt) >= 0
    this.openMenu(e, [
      inside ? this.mi(here ? 'Fjern keyframen her' : 'Keyframe her', '', () => this.toggleKey(prop)) : null,
      keys.length ? this.mi('Forrige keyframe', '', () => this.jumpKey(-1)) : null,
      keys.length ? this.mi('Neste keyframe', '', () => this.jumpKey(1)) : null,
      'sep',
      keys.length ? this.mi('Fjern alle keyframes', '', () => { for (let j = keys.length - 1; j >= 0; j--) this.delKey(prop, j) }, true) : null,
    ])
  }

  /**
   * Høyreklikk på en keyframe-prikk i tidslinjen: velger elementet og går dit (som venstreklikk), og gir
   * interpolering og sletting for alle keyframes på dette tidspunktet (After Effects: keyframe-menyen i tidslinjen).
   */
  kfDotMenu(e: React.MouseEvent, type: 'clip' | 'ov' | 'text', id: string, at: number, lt: number): void {
    e.stopPropagation()
    this.pickKey(type, id, at)
    const kf = this.kfTarget()?.it.kf ?? {}
    const hits = Object.entries(kf).flatMap(([prop, ks]) => ks.map((k, i) => ({ prop, i, k })).filter((x) => Math.abs(x.k.t - lt) < 1e-3))
    if (!hits.length) return
    const cur = hits.every((h) => (h.k.e ?? 'lin') === (hits[0]?.k.e ?? 'lin')) ? (hits[0]?.k.e ?? 'lin') : null
    const ease = (v: Ease) => () => { for (const h of hits) this.setKeyEase(h.prop, h.i, v) }
    this.openMenu(e, [
      this.mi('Lineær', cur === 'lin' ? '✓' : '', ease('lin')),
      this.mi('Myk', cur === 'ease' ? '✓' : '', ease('ease')),
      this.mi('Hold', cur === 'hold' ? '✓' : '', ease('hold')),
      'sep',
      this.mi(hits.length > 1 ? 'Slett keyframene her' : 'Slett keyframen', 'Delete', () => {
        // fra siste indeks i hver egenskap, så indeksene som gjenstår stemmer
        for (const h of [...hits].sort((a, b) => b.i - a.i)) this.delKey(h.prop, h.i)
      }, true),
    ])
  }

  /** Høyreklikk på en fil i mediebiblioteket: legg den på et spor, bruk den i valgt klipp, eller fjern den. */
  binMenu(e: React.MouseEvent, m: Media): void {
    const s = this.selItem()
    const rep = this.s.replaceFor ?? (s?.type === 'clip' && (s.it as Clip).kind !== 'color' ? s.it.id : null)
    const vis = m.kind !== 'audio'
    this.openMenu(e, [
      vis ? this.mi('Legg på hovedsporet (V1)', '', () => this.addToTrack(m, 'v1')) : null,
      vis ? this.mi('Legg på nytt videospor', '', () => this.addToTrack(m, 'v')) : null,
      !vis ? this.mi('Legg på lydspor', '', () => this.addToTrack(m, 'a')) : null,
      vis && rep ? this.mi('Bytt media i valgt klipp', '', () => this.replaceClip(rep, m)) : null,
      'sep',
      m.kind === 'video' && !this.hasLight(m.id) && !this.s.light ? this.mi('Lag lett arbeidskopi', '', () => void this.makeLight(m)) : null,
      this.hasLight(m.id) ? this.mi('Slett arbeidskopien', '', () => void this.deleteLight([m.id])) : null,
      this.mi('Fjern fra biblioteket', '', () => this.removeMedia(m), true),
    ])
  }

  /** Høyreklikk på en markør i linjalen: gå dit eller fjern (høyreklikk alene sletter ikke lenger). */
  markerMenu(e: React.MouseEvent, id: string): void {
    const k = this.s.proj?.markers.find((m) => m.id === id)
    if (!k) return
    this.openMenu(e, [
      this.mi('Gå til markøren', '', () => this.seek(k.t)),
      this.mi('Neste markør', 'Shift+M', () => this.jumpMarker(1)),
      this.mi('Forrige markør', 'Shift+N', () => this.jumpMarker(-1)),
      'sep',
      this.mi('Gi markøren navn', '', () => this.set((q) => ({ sel: null, multi: [], markFocus: id, drawer: 'r', secOpen: { ...q.secOpen, Markører: true } }))),
      this.mi('Kopier som kapitler til YouTube', '', () => void this.copyChapters()),
      'sep',
      this.mi('Fjern markør', '', () => this.delMarker(id), true),
    ])
  }

  rowCtx(e: React.MouseEvent<HTMLElement>): void {
    if (e.target !== e.currentTarget) return
    const r = e.currentTarget.dataset.row
    const track = ({ text: 'text', ov: 'ov', video: 'video', subs: 'subs', music: 'music' } as Record<string, TrackKey>)[r ?? '']
    this.rowMenu(e, track)
  }

  /* ---------- tastatur ---------- */

  /** Tar editoren imot en innliming nå (ikke mens eksporten, en velger eller en meny er åpen)? */
  get canPaste(): boolean {
    const S = this.s
    return S.view === 'edit' && !!S.proj && !S.exp && !S.picker && !S.folderDlg && !S.pause && !S.menu
  }

  onKey(e: KeyboardEvent): void {
    if (this.s.view !== 'edit' || this.s.exp || this.s.picker || this.s.folderDlg || this.s.pause) return
    // fullskjerm: Escape avslutter (også der nettleseren selv ikke gjør det)
    if (e.key === 'Escape' && this.s.full) {
      e.preventDefault()
      this.toggleFull()
      return
    }
    const tg = e.target as HTMLElement | null
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    // i et skrivefelt er tastene feltets egne; bare Ctrl+S lagrer prosjektet derfra også
    if (!(mod && k === 's') && tg && (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) || tg.isContentEditable)) return
    this.poke()
    if (mod && k === 'z') {
      e.preventDefault()
      if (e.shiftKey) this.redo()
      else this.undo()
      return
    }
    if (mod && k === 'y') {
      e.preventDefault()
      this.redo()
      return
    }
    if (mod && k === 's') {
      e.preventDefault()
      // et tallfelt tar verdien i bruk når det forlates: det siste som er skrevet, skal med
      if (tg && /^(INPUT|TEXTAREA)$/.test(tg.tagName)) tg.blur()
      if (e.shiftKey) void this.saveFile()
      else void this.saveBrowser()
      return
    }
    if (mod && k === 'd') {
      e.preventDefault()
      this.dupSel()
      return
    }
    if (mod && k === 'l') {
      e.preventDefault()
      if (e.shiftKey) this.unlinkSel()
      else this.linkSel()
      return
    }
    if (mod && e.altKey && k === 'c') {
      e.preventDefault()
      this.copyLook()
      return
    }
    if (mod && e.altKey && k === 'v') {
      e.preventDefault()
      this.pasteLook('col')
      return
    }
    if (mod && k === 'c') {
      e.preventDefault()
      this.copySel()
      return
    }
    if (mod && k === 'x') {
      e.preventDefault()
      this.cut()
      return
    }
    // Ctrl/⌘+V avgjøres i innlimingen (MotionDesign.tsx): det som ble kopiert sist, her eller et bilde et annet sted
    if (mod && k === 'a') {
      e.preventDefault()
      this.selectAll()
      return
    }
    if (mod) return
    if (e.code === 'Space') {
      e.preventDefault()
      this.togglePlay()
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.s.sel) {
        e.preventDefault()
        this.delSel()
      }
    } else if (k === 'f' && !e.shiftKey && !e.altKey) {
      // F: fullskjerm for forhåndsvisningen (Escape avslutter)
      e.preventDefault()
      this.toggleFull()
    } else if (k === 's') {
      e.preventDefault()
      this.split()
    } else if (e.shiftKey && !e.altKey && (k === 'm' || k === 'n')) {
      e.preventDefault()
      this.jumpMarker(k === 'm' ? 1 : -1)
    } else if (k === 'm') {
      e.preventDefault()
      this.toggleMarker()
    } else if (this.s.adv && (k === 'q' || k === 'w')) {
      e.preventDefault()
      this.trimSel(k === 'q' ? 'l' : 'r')
    } else if (this.s.adv && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      this.moveLaneSel(e.key === 'ArrowUp' ? -1 : 1)
    } else if (this.s.adv && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.s.sel?.type === 'clip') {
      e.preventDefault()
      this.moveClip(e.key === 'ArrowLeft' ? -1 : 1)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      this.seek(this.t + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30))
    } else if (e.key === 'Home') {
      e.preventDefault()
      this.seek(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      this.seek(1e9)
    } else if (e.key === 'Enter' && this.s.xform) {
      e.preventDefault()
      const x = this.s.xform
      this.set({ xform: x.mode === 'crop' ? { ...x, mode: 'move' } : null })
    } else if (e.key === 'Escape' && this.cancelDragKey()) {
      e.preventDefault()
    } else if (this.s.adv && (e.key === '+' || e.key === '=' || e.key === '-')) {
      e.preventDefault()
      this.zoomBy(e.key === '-' ? 1 / 1.5 : 1.5)
    } else if (this.s.adv && e.shiftKey && k === 'z') {
      e.preventDefault()
      this.fitZoom()
    } else if (e.key === 'Escape') {
      if (this.s.menu) this.set({ menu: null })
      else if (this.s.xform) {
        const x = this.s.xform
        this.set({ xform: x.mode === 'crop' ? { ...x, mode: 'move' } : null })
      } else this.set({ sel: null, multi: [], replaceFor: null })
    }
  }

  /* ---------- AI og eksport ---------- */

  private aiStop: AbortController | null = null

  /** «Avbryt» mens undertekstene lages. */
  cancelAI(): void {
    this.aiStop?.abort()
  }

  async runAI(): Promise<void> {
    const p = this.s.proj
    if (!p || this.s.ai.busy) return
    if (!p.clips.some((c) => c.kind === 'video')) {
      this.set((s) => ({ ai: { ...s.ai, msg: { p: 'Legg til et videoklipp med tale først.' }, err: true } }))
      return
    }
    if (p.subs.length && !this.d.confirm('Erstatte undertekstene som finnes?')) return
    this.set((s) => ({ ai: { ...s.ai, busy: true, msg: { p: 'Starter …' }, err: false } }))
    const stop = (this.aiStop = new AbortController())
    try {
      const subs = await transcribe(p, this.getBlob, { lang: this.s.ai.lang, model: this.s.ai.model, signal: stop.signal, onProgress: (m, v) => this.alive && this.set((s) => ({ ai: { ...s.ai, msg: v ? { p: m, v } : { p: m } } })) })
      // et annet prosjekt er åpnet i mellomtiden: tekstene hører ikke til der
      if (this.s.proj?.id !== p.id) {
        this.set((s) => ({ ai: { ...s.ai, busy: false, err: false, msg: null } }))
        return
      }
      if (subs.length) this.setProj((q) => ({ ...q, subs }))
      this.set((s) => ({ ai: { ...s.ai, busy: false, err: false, msg: subs.length ? { p: '{n} undertekster er laget. Les over og rett feil.', v: { n: subs.length } } : { p: 'Fant ingen tale i klippene.' } } }))
    } catch (e) {
      if (e instanceof CancelledError) {
        this.set((s) => ({ ai: { ...s.ai, busy: false, err: false, msg: { p: 'Avbrutt.' } } }))
        return
      }
      this.set((s) => ({ ai: { ...s.ai, busy: false, err: true, msg: { p: 'Klarte ikke å lage undertekster. {err}', v: { err: e instanceof Error ? this.d.t(e.message) : '' } } } }))
    }
  }

  private expAdv: ExpAdv = { res: '1080', fps: 30, quality: 'mid', audio: true, subs: true, range: 'all', from: 0, to: 0 }

  openExport(): void {
    this.stop()
    const pr = this.s.proj?.res
    this.set((s) => ({ exp: { kind: 'video', af: this.expAf, q: s.exp?.q ?? (pr === '4k' ? '4k-30' : '1080-30'), busy: false, pct: 0, phase: null, msg: null, err: false, adv: { ...this.expAdv, ...(pr ? { res: pr } : {}), ...this.rangeFor('video') } } }))
  }

  /** Det valgte området, tilpasset videoen eller lyden (lyden kan være lengre enn bildene). Passer det ikke, gjelder hele prosjektet. */
  private rangeFor(kind: ExpState['kind']): Pick<ExpAdv, 'range' | 'from' | 'to'> {
    const p = this.s.proj
    const T = !p ? 0 : kind === 'audio' ? audioDur(p) : totalDur(p)
    const a = this.expAdv
    const to = Math.min(a.to, T)
    return a.range === 'custom' && a.from < to ? { range: 'custom', from: a.from, to } : { range: 'all', from: 0, to: T }
  }

  /** Avanserte eksportinnstillinger (huskes til neste eksport i økten). */
  setExpAdv(o: Partial<ExpAdv>): void {
    this.set((s) => {
      if (!s.exp?.adv || s.exp.busy) return null
      const adv = { ...s.exp.adv, ...o }
      // områdets egne verdier huskes bare når de endres, ikke når de er tilpasset videoens lengde
      const { range, from, to } = 'range' in o || 'from' in o || 'to' in o ? adv : this.expAdv
      this.expAdv = { ...adv, range, from, to }
      if (o.res) queueMicrotask(() => this.rememberRes(adv.res))
      return { exp: { ...s.exp, adv, msg: null } }
    })
  }

  private expAf: AudioFormat = 'speech'
  /** Eksporter videoen eller bare lyden, og formatet på lydfilen (huskes i økten). */
  pickExport(o: { kind?: 'video' | 'audio'; af?: AudioFormat }): void {
    if (o.af) this.expAf = o.af
    this.set((s) => {
      if (!s.exp || s.exp.busy) return null
      const n = { ...s.exp, ...o, msg: null, err: false }
      return { exp: n.adv ? { ...n, adv: { ...n.adv, ...this.rangeFor(n.kind) } } : n }
    })
  }

  closeExport(): void {
    this.set({ exp: null })
  }

  pickQuality(q: ExpState['q']): void {
    this.set((s) => (s.exp && !s.exp.busy ? { exp: { ...s.exp, q, msg: null } } : null))
    this.rememberRes(q.split('-')[0] as '1080' | '4k')
  }

  /** Oppløsningen som er valgt i eksporten, lagres i prosjektet (brukes neste gang og av fullskjermvisningen). */
  private rememberRes(r: '720' | '1080' | '4k'): void {
    const p = this.s.proj
    if (!p || (p.res ?? '1080') === r) return
    this.setProj((q) => ({ ...q, res: r }), false)
  }

  abortExport(): void {
    if (this.job) this.job.stop = true
  }

  /** Eksporten som pågår. Hver eksport har sin egen, så en avbrutt jobb aldri våkner igjen når den neste starter. */
  private job: { stop: boolean } | null = null
  private startJob(): { stop: boolean } {
    if (this.job) this.job.stop = true
    const job = { stop: false }
    this.job = job
    this.exporting = true
    return job
  }
  /** Prosjektet lukkes eller byttes: eksporten stopper, og resultatet havner ikke i det neste prosjektet. */
  private dropJob(): void {
    if (!this.job) return
    this.job.stop = true
    this.job = null
    this.exporting = false
  }

  /** Bare lyden som egen fil, f.eks. talen som podkast. */
  async doExportAudio(): Promise<void> {
    const e = this.s.exp
    const p = this.s.proj
    if (!e || e.busy || !p) return
    this.stop()
    const job = this.startJob()
    this.set({ exp: { ...e, busy: true, pct: 0, phase: { p: 'Forbereder …' }, msg: null, err: false } })
    const nameOf = (id: string) => p.media.find((m) => m.id === id)?.name ?? ''
    try {
      const A = e.adv
      const res = await exportAudio(p, {
        format: e.af, getBlob: this.getBlob, aborted: () => job.stop,
        ...(A?.range === 'custom' ? { from: A.from, to: A.to } : {}),
        onProgress: (pct, phase, vars) => this.alive && this.job === job && !job.stop && this.set((s) => (s.exp ? { exp: { ...s.exp, pct, phase: vars ? { p: phase, v: vars } : { p: phase } } } : null)),
      })
      if (job.stop) throw new Error('abort')
      const name = `${fileBase(p)}.${res.ext}`
      this.lastAudBlob = { blob: res.blob, name }
      this.d.download(res.blob, name)
      const v = { len: fmtT(res.dur), mb: (res.blob.size / 1048576).toFixed(1), files: res.silent.map(nameOf).filter(Boolean).join(', ') }
      const base: Phrase = res.fell ? 'Lydfilen er klar: {len} · {mb} MB. Denne nettleseren kan ikke lage M4A, så filen ble WAV.' : 'Lydfilen er klar: {len} · {mb} MB.'
      const msg: Msg = v.files ? { p: '{rest} Uten lyd: {files}.', v: { rest: this.d.t(base, v), files: v.files } } : { p: base, v }
      this.set((s) => (s.exp ? { exp: { ...s.exp, busy: false, pct: 100, phase: null, msg, err: false }, lastAud: true } : { lastAud: true }))
    } catch (err) {
      if (this.job !== job) return
      const ab = err instanceof Error && err.message === 'abort'
      const msg: Msg = ab ? { p: 'Eksporten ble avbrutt.' }
        : err instanceof AudioGapError ? { p: err.why === 'unreadable' ? 'Lyden i «{file}» kunne ikke leses. Den kan være for lang for minnet på denne enheten, eller i et format nettleseren ikke støtter.' : err.why === 'size' ? 'Filen «{file}» er for stor til at nettleseren kan lese lyden i den. Del opp filen, eller bruk en mindre utgave.' : 'Filen «{file}» mangler, så lyden i den kan ikke tas med. Legg den inn på nytt og prøv igjen.', v: { file: nameOf(err.media) } }
          : err instanceof AudioNote ? { p: err.message as Phrase }
            : { p: 'Noe gikk galt: {err}', v: { err: err instanceof Error ? this.d.t(err.message) : String(err) } }
      this.set((s) => (s.exp ? { exp: { ...s.exp, busy: false, pct: 0, phase: null, msg, err: !ab } } : null))
    } finally {
      if (this.job === job) {
        this.job = null
        this.exporting = false
      }
    }
  }

  async doExport(): Promise<void> {
    const e = this.s.exp
    const p = this.s.proj
    if (!e || e.busy || !p) return
    await projFonts(p) // eksporten tegner med fontene, ikke reservefonten
    const [q0, f00] = e.q.split('-') as ['1080' | '4k', string]
    // 4K · 60 fps bare når nettleseren kan kode det (WebCodecs); ellers 4K · 30 fps i stedet for et tungt sanntidsopptak
    const fell = !this.s.adv && q0 === '4k' && f00 === '60' && !(await canEncode(exportSize(p, '4k').w, exportSize(p, '4k').h, 60))
    const f0 = fell ? '30' : f00
    // Avansert: egne innstillinger (oppløsning, fps, kvalitet, lyd, undertekster, område); Standard: forhåndsvalget
    const A = this.s.adv ? e.adv : undefined
    const q = A ? A.res : q0
    const f = A ? String(A.fps) : f0
    const sz = exportSize(p, q)
    const pe = A && !A.subs ? { ...p, tracks: { ...p.tracks, subs: { ...p.tracks.subs, hide: true } } } : p
    this.stop()
    const job = this.startJob()
    this.set({ exp: { ...e, busy: true, pct: 0, phase: { p: 'Forbereder …' }, msg: null, err: false } })
    this.orig++
    this.stuck = new WeakSet()
    if (Object.keys(this.lights).length) this.syncMediaEls()
    try {
      await Promise.all(Object.values(this.M.vids).map((v) => (v.readyState >= 1 ? 0 : new Promise((r) => {
        v.addEventListener('loadedmetadata', r, { once: true })
        setTimeout(r, 8000)
      }))))
      this.pauseAll()
      await Promise.all(Object.values(this.imgPend))
      await Promise.all(Object.values(this.M.imgs).map((im) => (!(im instanceof HTMLImageElement) || im.complete ? 0 : new Promise((r) => {
        im.addEventListener('load', r, { once: true })
        im.addEventListener('error', r, { once: true })
        setTimeout(r, 5000)
      }))))
      await this.masks.ready(pe, { aborted: () => job.stop, onPct: (pct) => this.alive && this.job === job && this.set((s) => (s.exp ? { exp: { ...s.exp, phase: { p: 'Finner personen i videoen … {pct} %', v: { pct } } } } : null)) })
      const t0 = performance.now()
      const res = await exportMp4(pe, {
        w: sz.w, h: sz.h, fps: Number(f), M: this.M, getBlob: this.getBlob, aborted: () => job.stop, need: (t) => this.ready(t, false), near: (t) => this.follow(t),
        ...(A ? { quality: A.quality, audio: A.audio, ...(A.range === 'custom' ? { from: A.from, to: A.to } : {}) } : {}),
        onProgress: (pct, phase, vars) => this.alive && this.job === job && !job.stop && this.set((s) => (s.exp ? { exp: { ...s.exp, pct, phase: vars ? { p: phase, v: vars } : { p: phase } } } : null)),
      })
      if (job.stop) throw new Error('abort')
      const name = `${fileBase(p)}-${q === '4k' ? '4k' : `${q}p`}${f}.${res.ext ?? 'mp4'}`
      this.lastExpBlob = { blob: res.blob, name }
      this.d.download(res.blob, name)
      const v = { eta: fmtEta((performance.now() - t0) / 1000), mb: (res.blob.size / 1048576).toFixed(1) }
      if (A) Object.assign(v, { codec: `${res.video ?? ''}${res.audio ? ` + ${res.audio === 'aac' ? 'AAC' : 'Opus'}` : ''}`, len: fmtT(res.dur ?? 0), w: sz.w, h: sz.h, fps: f })
      const msg0: Msg = A ? { p: res.audio ? 'Ferdig på {eta} · {mb} MB · {codec} · {w}×{h} · {fps} fps · {len}' : 'Ferdig på {eta} · {mb} MB · {codec} · {w}×{h} · {fps} fps · {len} · uten lyd', v } : res.audio === 'opus' ? { p: 'Ferdig på {eta} · {mb} MB · Opus-lyd (bruk VLC hvis lyden mangler)', v } : res.audio ? { p: 'Ferdig på {eta} · {mb} MB', v } : { p: 'Ferdig på {eta} · {mb} MB · uten lyd', v }
      const msg: Msg = fell ? { p: '4K · 60 fps støttes ikke i denne nettleseren, så videoen er eksportert i 4K · 30 fps. {rest}', v: { rest: this.d.t(msg0.p, msg0.v) } } : msg0
      this.set((s) => (s.exp ? { exp: { ...s.exp, busy: false, pct: 100, phase: null, msg, err: false }, lastExp: true } : { lastExp: true }))
    } catch (err) {
      if (this.job !== job) return
      const ab = err instanceof Error && err.message === 'abort'
      const m = err instanceof Error ? this.d.t(err.message) : String(err)
      this.set((s) => (s.exp ? { exp: { ...s.exp, busy: false, pct: 0, phase: null, msg: ab ? { p: 'Eksporten ble avbrutt.' } : { p: 'Noe gikk galt: {err}', v: { err: m } }, err: !ab } } : null))
    } finally {
      this.orig--
      if (Object.keys(this.lights).length) this.syncMediaEls()
      if (this.job === job) {
        this.job = null
        this.exporting = false
      }
    }
  }

  get isBusy(): boolean {
    return this.exporting || !!this.s.light || this.masks.busy || !!this.s.exp?.busy || this.s.ai.busy
  }

  /** Stillbilde av spillehodet til Dine medier. */
  async sendFrame(to?: ToolId): Promise<void> {
    const p = this.s.proj
    if (!p) return
    const z = exportSize(p, '1080')
    const c = document.createElement('canvas')
    c.width = z.w
    c.height = z.h
    const at = this.t
    await this.withOriginals(async () => {
      if (this.orig) await this.ready(at, true)
      try {
        const g = c.getContext('2d')
        if (g) drawFrame(g, z.w, z.h, p, this.M, at, null)
      } catch {
        // tomt bilde
      }
    })
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
    if (!b) return
    await this.d.toMedia(b, `${fileBase(p)}-stillbilde.png`).then((id) => this.sent(id, to, 'Stillbildet er lagret i Dine medier.'), () => this.flash('Kunne ikke lagre i Dine medier.'))
  }

  /** Den siste eksporterte videoen til Dine medier (blir i nettleseren; lastes aldri opp). */
  async sendVideo(to?: ToolId): Promise<void> {
    const v = this.lastExpBlob
    if (!v) return
    await this.d.toMedia(v.blob, v.name).then((id) => this.sent(id, to, 'Videoen er lagret i Dine medier.'), () => this.flash('Kunne ikke lagre i Dine medier.'))
  }

  /** Den siste lydfilen til Dine medier. */
  async sendAudio(to?: ToolId): Promise<void> {
    const v = this.lastAudBlob
    if (!v) return
    await this.d.toMedia(v.blob, v.name).then((id) => this.sent(id, to, 'Lydfilen er lagret i Dine medier.'), () => this.flash('Kunne ikke lagre i Dine medier.'))
  }

  /** Lagret i Dine medier: åpne mottakeren («Bruk i …») eller si fra. */
  private sent(id: string, to: ToolId | undefined, saved: Phrase): void {
    if (to && this.d.openIn) this.d.openIn(to, id)
    else this.flash(saved)
  }

  /* ---------- seksjoner i egenskapspanelet ---------- */

  toggleSection(label: string): void {
    const n = { ...this.s.secOpen, [label]: !this.s.secOpen[label] }
    this.d.storage.set('motiondesign.sections', JSON.stringify(n))
    this.set({ secOpen: n })
  }

  /** Område for et element i forhåndsvisningen (for tester og tilgjengelighet). */
  rectOf(key: string): Rect | undefined {
    return this.rects[key]
  }
}

/* ---------- hjelpere ---------- */

/** Liten miniatyr (data-URL). Med `alpha` beholdes gjennomsiktighet når den er liten nok. */
/** Har bildet innhold (ikke en nesten ensfarget mørk flate)? Prøver 24 × 24 punkter. */
export function hasContent(g: CanvasRenderingContext2D, w: number, h: number): boolean {
  let sum = 0, sum2 = 0, n = 0
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 24; x++) {
      const d = g.getImageData(Math.floor(((x + 0.5) * w) / 24), Math.floor(((y + 0.5) * h) / 24), 1, 1).data
      const l = 0.2126 * (d[0] ?? 0) + 0.7152 * (d[1] ?? 0) + 0.0722 * (d[2] ?? 0)
      sum += l
      sum2 += l * l
      n++
    }
  }
  const mean = sum / n
  const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean))
  return mean > 28 || sd > 10
}

/** Har nettleseren ekte fullskjerm for elementet (ikke Safari på iPhone)? */
export function realFullscreen(el?: Element | null): boolean {
  if (typeof document === 'undefined') return false
  const d = document as Document & { webkitFullscreenEnabled?: boolean }
  const e = (el ?? document.documentElement) as Element & { webkitRequestFullscreen?: unknown }
  return (!!document.fullscreenEnabled && typeof e.requestFullscreen === 'function') || (!!d.webkitFullscreenEnabled && typeof e.webkitRequestFullscreen === 'function')
}

export function thumbOf(src: CanvasImageSource, w: number, h: number, alpha: boolean): string {
  try {
    if (!w || !h) return ''
    const s = 220 / Math.max(w, h)
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(w * s))
    c.height = Math.max(1, Math.round(h * s))
    const g = c.getContext('2d')
    if (!g) return ''
    g.drawImage(src, 0, 0, c.width, c.height)
    if (alpha) {
      let u = c.toDataURL('image/webp', 0.8)
      if (!/^data:image\/webp/.test(u)) u = c.toDataURL('image/png')
      if (u.length < 110000) return u
      g.globalCompositeOperation = 'destination-over'
      g.fillStyle = '#2a2a2a'
      g.fillRect(0, 0, c.width, c.height)
    }
    return c.toDataURL('image/jpeg', 0.72)
  } catch {
    return ''
  }
}

/** Varighet, størrelse og miniatyr for en ny fil. null = filen kan ikke leses. */
export function probe(k: Media['kind'], url: string): Promise<Pick<Media, 'w' | 'h' | 'dur' | 'thumb'> | null> {
  return new Promise((res) => {
    let done = false
    const fin = (v: Pick<Media, 'w' | 'h' | 'dur' | 'thumb'> | null) => {
      if (!done) {
        done = true
        res(v)
      }
    }
    setTimeout(() => fin(null), 20000)
    if (k === 'image') {
      const viaImg = () => {
        const im = new Image()
        im.onload = () => fin({ w: im.naturalWidth, h: im.naturalHeight, dur: 0, thumb: thumbOf(im, im.naturalWidth, im.naturalHeight, true) })
        im.onerror = () => fin(null)
        im.src = url
      }
      // Chromium: ImageBitmap (et <img> fra blob:-adressen ble liggende i minnet, se shared/lib/blob-image.ts)
      if (!bitmapImages()) viaImg()
      else void fetch(url).then((r) => r.blob()).then(blobBitmap, () => null).then((bm) => {
        if (!bm) return viaImg()
        fin({ w: bm.width, h: bm.height, dur: 0, thumb: thumbOf(bm, bm.width, bm.height, true) })
        bm.close()
      })
    } else if (k === 'audio') {
      const a = new Audio()
      a.preload = 'metadata'
      a.onloadedmetadata = () => fin(Number.isFinite(a.duration) && a.duration > 0 ? { dur: a.duration, w: 0, h: 0, thumb: '' } : null)
      a.onerror = () => fin(null)
      a.src = url
    } else {
      const v = document.createElement('video')
      v.preload = 'auto'
      v.muted = true
      v.playsInline = true
      const shot = (d: number) => {
        v.onseeked = () => {
          fin({ dur: d, w: v.videoWidth, h: v.videoHeight, thumb: thumbOf(v, v.videoWidth, v.videoHeight, false) })
          v.removeAttribute('src')
          v.load()
        }
        v.currentTime = Math.min(1, d / 3)
      }
      v.onloadedmetadata = () => {
        const d = v.duration
        if (Number.isFinite(d) && d > 0) {
          shot(d)
          return
        }
        // Opptak fra nettleseren (MediaRecorder) oppgir ikke varigheten før filen er spolt gjennom.
        if (d !== Infinity) {
          fin(null)
          return
        }
        v.ondurationchange = () => {
          if (!Number.isFinite(v.duration) || !v.duration) return
          v.ondurationchange = null
          shot(v.duration)
        }
        v.currentTime = 1e101
      }
      v.onerror = () => fin(null)
      v.src = url
    }
  })
}

export { FONTS }
