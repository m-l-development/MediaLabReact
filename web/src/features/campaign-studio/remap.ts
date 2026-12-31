import { bounds } from '../photo-design/engine/layout'
import { reid } from '../photo-design/engine/front'
import { applyScheme } from '../photo-design/engine/palette'
import { shapeLayer, textBox, uid, type Format, type ImageLayer, type PdDoc, type PdLayer, type TextLayer } from '../photo-design/engine/model'
import { carryCrop, type Dims } from '../../shared/image/focus'
import { mark, occupancy, placeImage, placeTexts, type Where } from './place'
import { adaptFormat } from './adapt'
import { baseOf, buildPageFull, CONTENT_ROLES, decoChanged, decoFmt, decoPart, decorChanged, DOC_BASE, docBase, fitText, layoutById, marginOf, ownBackground, paintPanels, roleOf, slimRoles, textFmt, themeDeco, type BuildOpts, type Built, type LayoutVariant, type Role } from './layouts'
import { contrast, worstContrast } from './free-area'
import { identityOpts, ownUnder, pageIdentity, underlayEnabled, withKept } from './identity'
import type { Campaign, EventKey, PageLayout, SlotBase } from './model'
import { BRAND_MARK, schemeOf, themeBg2, themeById, type Theme } from './themes'

/**
 * Innholdet flyttes mellom layouter (remapLayout) og temaer (applyTheme) uten at noe går tapt:
 * - tekster går til plasser med samme rolle (overskrift → overskrift, brødtekst → brødtekst i rekkefølge), ellers til
 *   en beslektet rolle; tekster uten plass parkeres (`park:`), legges på ledig flate (place.ts) og meldes;
 * - bilder går til bildeplassene i rekkefølge (bildet, justeringene, zoom og motivpunkt beholdes); bilder uten plass
 *   parkeres, legges på ledig flate i samme form (samme utsnitt) og meldes;
 * - parkert innhold kommer tilbake i et felt med sin rolle når en senere layout har et (F-09, Q-01);
 * - lag brukeren har lagt til selv (ikke fra layouten), beholdes og trekkes inn på flaten;
 * - egne endringer (font, farge, størrelse, plassering) sammenlignes med temaets verdier (`base`) og beholdes.
 * Lag-ID-ene til innholdet beholdes, så koblingene til arrangementsinformasjonen og maskene følger med.
 */

export interface Unplaced {
  layerId: string; kind: 'text' | 'image' | 'decor' | 'user'; label: string; reason: 'extra' | 'shrunk' | 'clamped' | 'kept-decor'
  /** F-09, bare for `extra`: lagt på ledig flate, bak teksten (ingen ledig flate) eller nederst (tekst uten ledig flate). */
  where?: Where
}
export interface Kept { layerId: string; label: string; what: 'farge' | 'font' | 'størrelse' | 'plassering' | 'dekor' }

export interface RemapResult {
  doc: PdDoc
  info: PageLayout
  /** Innhold som fikk ny plass. */
  moved: string[]
  /** Det brukeren bør se på: ekstra tekst/bilder, sterkt krympet tekst, egne lag som ble flyttet inn, endret pynt. */
  unplaced: Unplaced[]
  /** Plasser i den nye layouten som står med plassholder. */
  empty: number
  /** Layoutens egen pynt, etiketter og tomme bildefelt som erstattes av den nye layouten. */
  replaced: { layerId: string; label: string }[]
  /** Koblinger for nye plassholdertekster (fylles fra arrangementsinformasjonen). */
  newBinds: Record<string, EventKey>
}

function luma(h: string): number {
  const n = parseInt(h.slice(1), 16)
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
}

const label = (L: PdLayer): string => (L.type === 'text' ? (L.text.replace(/\s+/g, ' ').trim().slice(0, 40) || L.name) : L.name || L.type)

const HEADINGISH = new Set<Role>(['heading', 'quote', 'glyph'])

/**
 * Plasser utledet fra innholdet for sider uten layoutinformasjon (eldre sider, maler): største tekst = overskrift,
 * nest største (hvis den er stor) = undertittel, resten brødtekst eller detaljer etter størrelse; bilder etter areal.
 * Former og lys er malens pynt, unntatt på blanke sider (der har brukeren laget dem selv).
 */
export function deriveLayout(doc: PdDoc, source: PageLayout['source'] = 'template', themeId: string | null = null, layoutId: string | null = null): PageLayout {
  const mn = Math.min(doc.w, doc.h)
  const slots: Record<string, string> = {}
  const texts = doc.layers.filter((L): L is TextLayer => L.type === 'text' && !L.hidden)
  const bySize = [...texts].sort((a, b) => b.size - a.size)
  const first = bySize[0]
  if (first) slots[first.id] = 'heading:0'
  const second = bySize[1]
  let sub = 0
  if (first && second && second.size >= first.size * 0.5) slots[second.id] = `sub:${sub++}`
  let body = 0
  let meta = 0
  for (const L of [...texts].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (slots[L.id]) continue
    slots[L.id] = L.size < mn * 0.03 ? `meta:${meta++}` : `body:${body++}`
  }
  const imgs = doc.layers.filter((L): L is ImageLayer => L.type === 'image').sort((a, b) => b.w * b.h - a.w * a.h)
  imgs.forEach((L, i) => {
    slots[L.id] = `image:${i}`
  })
  if (source !== 'blank') {
    let d = 0
    for (const L of doc.layers) if (!slots[L.id] && L.type !== 'text' && L.type !== 'image') slots[L.id] = `tdeco:${d++}`
  }
  const base: Record<string, SlotBase> = {}
  for (const L of doc.layers) if (slots[L.id]) base[L.id] = baseOf(L)
  return { themeId, layoutId, source, slots, base }
}

/** Sidens layoutinformasjon, eller utledet fra innholdet. */
export function layoutOf(doc: PdDoc, layout: PageLayout | null | undefined): PageLayout {
  if (layout && Object.keys(layout.slots).some((id) => doc.layers.some((L) => L.id === id))) return layout
  const source = layout?.source ?? (doc.layers.some((L) => L.type === 'shape') ? 'template' : 'blank')
  // en side laget her uten lag fra layouten («Egen side»): alt på den er brukerens, også formene
  if (source === 'theme') return { ...deriveLayout(doc, 'blank', layout?.themeId ?? null, layout?.layoutId ?? null), source }
  return deriveLayout(doc, source, layout?.themeId ?? null, layout?.layoutId ?? null)
}

/** «Fra en annen mal»: malen som den er (tilpasset formatet), med nye lag-ID-er og utledede plasser. */
export function templateBuilt(src: PdDoc, f: Pick<Format, 'w' | 'h'>, key: string, name?: string): Built {
  const same = src.w === f.w && src.h === f.h
  const d0 = same ? structuredClone(src) : adaptFormat(structuredClone(src), f)
  const doc: PdDoc = { ...d0, id: uid('p'), name: name ?? d0.name, layers: reid(d0.layers), back: d0.back ? { ...d0.back, layers: reid(d0.back.layers) } : (d0.back ?? null) }
  const info = { ...deriveLayout(doc, 'template'), layoutId: key }
  const m = marginOf(f, null)
  const boxes: Built['boxes'] = {}
  for (const L of doc.layers) {
    if (L.type !== 'text' || !info.slots[L.id]) continue
    const tb = textBox(L)
    const half = Math.max(tb.w / 2, Math.min(L.x - m, f.w - m - L.x))
    const bw = Math.min(f.w - 2 * m, Math.max(tb.w, half * 2))
    const x0 = L.align === 'left' ? L.x - tb.w / 2 : L.align === 'right' ? L.x + tb.w / 2 - bw : L.x - bw / 2
    boxes[L.id] = { x0: Math.max(m, x0), y0: L.y - tb.h * 0.65, x1: Math.min(f.w - m, x0 + bw), y1: L.y + tb.h * 0.65, align: L.align, valign: 0.5, size0: L.size }
  }
  return { doc, info, boxes, binds: {}, theme: null }
}

const FALLBACK: Record<string, Role[]> = {
  heading: ['heading', 'quote', 'sub'],
  quote: ['quote', 'body', 'heading'],
  sub: ['sub', 'meta', 'body', 'heading'],
  body: ['body', 'quote', 'sub', 'meta'],
  meta: ['meta', 'sub', 'body'],
}
const PRIORITY: Role[] = ['heading', 'quote', 'sub', 'body', 'meta']
const keyNo = (k: string): number => Number(k.split(':')[1]) || 0

/** Er teksten layoutens egen eksempeltekst, uten endringer i tekst, skrift, farge, størrelse eller plassering? */
function untouched(L: TextLayer, b: SlotBase | undefined): boolean {
  return b?.text != null && b.text === L.text && L.font === b.font && L.weight === b.weight && L.color === b.color
    && Math.abs(L.size - b.size) <= 0.5 && !decorChanged(L, b) && (b.fmt == null || b.fmt === textFmt(L))
}

/**
 * Grunnlaget etter et formatbytte (adaptFormat flytter og skalerer lagene): det brukeren ikke hadde endret, regnes fortsatt
 * som uendret, og egne endringer beholdes i forhold til det nye. Ellers ble pynt og eksempeltekster tatt for brukerens.
 */
export function rebaseFormat(old: PdDoc, next: PdDoc, layout: PageLayout): PageLayout {
  const was = new Map(old.layers.map((L) => [L.id, L]))
  const base: Record<string, SlotBase> = { ...layout.base }
  for (const N of next.layers) {
    const O = was.get(N.id)
    const b = base[N.id]
    if (!O || !b) continue
    const o = baseOf(O)
    const n = baseOf(N)
    const same = b.x != null && b.y != null && Math.abs((o.x ?? 0) - b.x) <= 1 && Math.abs((o.y ?? 0) - b.y) <= 1
    base[N.id] = {
      ...b, size: o.size > 0 ? b.size * (n.size / o.size) : b.size,
      ...(b.x == null || b.y == null ? {} : same ? { x: n.x as number, y: n.y as number } : { x: b.x * (next.w / old.w), y: b.y * (next.h / old.h) }),
      ...(b.fmt != null && O.type === 'text' && N.type === 'text' && b.fmt === textFmt(O) ? { fmt: textFmt(N) } : {}),
      ...(b.fmt != null && layout.slots[N.id]?.startsWith('deco:') && b.fmt === decoFmt(O) ? { fmt: decoFmt(N) } : {}),
    }
  }
  if (layout.base[DOC_BASE] && !ownBackground(old, layout)) base[DOC_BASE] = docBase(next)
  return { ...layout, base }
}

/** Lesbar farge fra temaet for en tekst rett på bakgrunnen, eller null når den er lesbar som den er (eller står på et bilde). */
function readable(L: TextLayer, bg: string | null | undefined, theme: Theme, doc: PdDoc): string | null {
  const hex = /^#[0-9a-f]{6}$/i
  if (!bg || !hex.test(bg) || !hex.test(L.color) || Math.abs(luma(L.color) - luma(bg)) >= 90) return null
  if (doc.layers.some((I) => I.type === 'image' && !!I.src && (I.op ?? 1) > 0.5 && Math.abs(L.x - I.x) < I.w / 2 && Math.abs(L.y - I.y) < I.h / 2)) return null
  return theme.colors.find((c) => hex.test(c) && Math.abs(luma(c) - luma(bg)) >= 120) ?? (luma(bg) > 128 ? '#111111' : '#ffffff')
}

/** Minste forskjell i lyshet mellom en tekst og boksen bak den. */
const PLATE_DIFF = 70

/**
 * Bakgrunnsboks for en tekst som er lagt på et bildefelt: et bilde kan ha hvilke som helst farger, så teksten får sidens
 * bakgrunnsfarge bak seg (svart eller hvitt når den ikke gir kontrast til en farge brukeren har valgt). Boksen er i
 * samme farge som siden, så den synes ikke før feltet har et bilde.
 */
function withPlate(T: TextLayer, bg: string | null | undefined): TextLayer {
  const hex = /^#[0-9a-f]{6}$/i
  if (!hex.test(T.color)) return T
  const c = bg && hex.test(bg) && Math.abs(luma(T.color) - luma(bg)) >= PLATE_DIFF ? bg : luma(T.color) > 128 ? '#111111' : '#ffffff'
  return { ...T, hl: { c, px: T.size * 0.35, py: T.size * 0.22, r: T.size * 0.15 } }
}

/** Fjerner bakgrunnsboksen fra withPlate. En boks brukeren har laget eller endret fargen på, beholdes. */
function dropPlate(L: TextLayer, b: SlotBase | undefined): TextLayer {
  return b?.plate != null && L.hl?.c === b.plate ? { ...L, hl: null } : L
}

/** Berører teksten et bildefelt (også et tomt: brukeren kan legge inn bildet etterpå)? */
function onImageField(T: TextLayer, layers: readonly PdLayer[]): boolean {
  const t = bounds([T])
  return layers.some((I) => {
    if (I.type !== 'image' || I.hidden) return false
    const b = bounds([I])
    return b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0
  })
}

/** Det nøyaktige feltet innholdet hører til: `rolle:nummer`. En omskrevet etikett (body:100 + n) hører til etikettfeltet. */
const exactKey = (role: Role, n: number): string => (role === 'body' && n >= 100 && n < 200 ? `label:${n - 100}` : `${role}:${n}`)

/** Malens grafikk eller kortet under innholdet (malunderlaget, F-04). */
const isMal = (key: string | undefined): boolean => !!key && (key === 'deco:kort' || key.startsWith('deco:mal:'))
/** Er pynten endret av brukeren? For malens grafikk og kortet teller alle egenskaper, for annen pynt farge og plassering. */
const changedDeco = (L: PdLayer, b: SlotBase | undefined, key: string | undefined): boolean => (isMal(key) ? decoChanged(L, b) : decorChanged(L, b))

const HEXC = /^#[0-9a-f]{6}$/i
/** Dekker laget hele flaten? */
function covers(L: PdLayer, w: number, h: number): boolean {
  const b = bounds([L])
  return b.x0 <= w * 0.02 && b.y0 <= h * 0.02 && b.x1 >= w * 0.98 && b.y1 >= h * 0.98
}

/** Indeksen til det øverste bildet eller den øverste tette flaten i `over` som dekker minst halve laget (-1 = ingen). */
function hiddenBy(L: PdLayer, over: readonly PdLayer[]): number {
  const a = bounds([L])
  const area = Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0))
  return over.findLastIndex((P) => {
    if (P.hidden || (P.op ?? 1) <= 0.5 || (P.blend && P.blend !== 'source-over') || !(P.type === 'image' || (P.type === 'shape' && fillRange(P)))) return false
    const b = bounds([P])
    return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)) >= area * 0.5
  })
}

/** Det nye kortet med det brukeren har endret på det gamle (fyll og utseende); plass og størrelse følger layouten. */
function carryCard(N: PdLayer, O: PdLayer, b: SlotBase | undefined, placed: boolean): PdLayer {
  if (N.type !== 'shape' || O.type !== 'shape') return N
  const fill = (b?.color != null && O.fill !== b.color) || decoPart(O, b, 'fill')
  const { fill: f, fill2, gAng, paint, pat, op, blend, hidden, strokeW, strokeC, radius, radii, dash, shadows, blur, poly, kind, path } = O
  return {
    ...N,
    ...(placed && b ? { x: N.x + O.x - (b.x ?? O.x), y: N.y + O.y - (b.y ?? O.y), rot: O.rot, ...(decoPart(O, b, 'form') ? { w: b.size > 0 ? N.w * (O.w / b.size) : O.w, h: O.h } : {}) } : {}),
    ...(fill ? { fill: f, fill2, gAng, paint: paint ?? null, pat: pat ?? null } : {}),
    ...(decoPart(O, b, 'look') ? { op, blend, hidden, strokeW, strokeC, radius, radii: radii ?? null, dash: dash ?? null, shadows: shadows ?? null, ...(blur ? { blur } : {}), poly: poly ?? null, kind, path: path ?? null } : {}),
  }
}

/** Fargene i en flate (mørkeste og lyseste stopp), eller null når den er gjennomsiktig eller ikke kan leses av. */
function fillRange(L: PdLayer): [string, string] | null {
  if (L.type !== 'shape') return null
  const all = [L.fill, L.fill2, ...(L.paint ?? []).flatMap((p) => ('st' in p ? p.st.map((s) => s[1]) : []))].filter((c): c is string => typeof c === 'string' && HEXC.test(c))
  if (!all.length) return null
  const by = [...all].sort((a, b) => luma(a) - luma(b))
  return [by[0] as string, by[by.length - 1] as string]
}

/**
 * Lesbar tekst på flater brukeren har farget selv (`own`) eller sin egen bakgrunn (`bg`): layoutens tekstfarge er valgt mot
 * malens. Det samme gjelder parkert tekst på en av layoutens flater. En farge brukeren har satt på teksten, røres ikke.
 */
function readableOnOwn(d: PdDoc, own: ReadonlySet<string>, bg: boolean | 'parkert', slots: Record<string, string>, base: Record<string, SlotBase>, theme: Theme | null): void {
  d.layers = d.layers.map((L, i) => {
    // en tekst med egen boks bak seg (`hl`) leses mot boksen
    if (L.type !== 'text' || L.hl || !slots[L.id] || slots[L.id]?.startsWith('deco:') || !HEXC.test(L.color)) return L
    const b = base[L.id]
    if (b?.color != null && b.color !== L.color) return L
    let on: [string, string] | null = null
    for (let k = i - 1; k >= 0; k--) {
      const P = d.layers[k] as PdLayer
      if (P.hidden || P.type === 'text' || P.type === 'glow' || P.type === 'fx' || (P.op ?? 1) <= 0.5 || Math.abs(L.x - P.x) > P.w / 2 || Math.abs(L.y - P.y) > P.h / 2) continue
      if (P.type === 'image') {
        if (P.src) return L
        continue
      }
      const r = fillRange(P)
      if (!r) continue
      // en parkert tekst kan ha havnet på en av layoutens flater, som fargen ikke er valgt mot
      if (!own.has(P.id) && !(isParked(slots[L.id]) && P.kind === 'rect' && !P.poly)) return L
      on = r
      break
    }
    if (!on) {
      if (!bg || (bg === 'parkert' && !isParked(slots[L.id])) || !d.bg || !HEXC.test(d.bg)) return L
      on = [d.bg, d.bg2 && HEXC.test(d.bg2) ? d.bg2 : d.bg]
    }
    const range = on
    if (worstContrast(L.color, range) >= 3) return L
    const pool = [...(theme?.colors ?? []), '#ffffff', '#111111'].filter((c) => HEXC.test(c))
    const color = pool.find((c) => worstContrast(c, range) >= 4.5) ?? (worstContrast('#ffffff', range) > worstContrast('#111111', range) ? '#ffffff' : '#111111')
    if (contrast(color, L.color) < 1.05) return L
    if (b) base[L.id] = { ...b, color }
    return { ...L, color }
  })
}

/** Trekker et lag inn på flaten (hvis det får plass); null = ikke flyttet. */
function clampIn(L: PdLayer, w: number, h: number): PdLayer | null {
  const b = bounds([L])
  let dx = 0
  let dy = 0
  if (b.x1 - b.x0 <= w) dx = b.x0 < 0 ? -b.x0 : b.x1 > w ? w - b.x1 : 0
  if (b.y1 - b.y0 <= h) dy = b.y0 < 0 ? -b.y0 : b.y1 > h ? h - b.y1 : 0
  return dx || dy ? { ...L, x: L.x + dx, y: L.y + dy } : null
}

/**
 * Parkert innhold (Q-01, grensesnitt for F-09): lag fra layouten som ikke fikk plass i den nye layouten, beholder
 * plassnøkkelen som `park:<rolle>:<n>` (opprinnelig rolle og nummer) og sin `base`. remapInto setter dem inn igjen når
 * en senere layout har plass; applyTheme behandler dem som brukerlag (restyles og flyttes ikke). Både tekst og bilder
 * parkeres (F-09). En tekst parkeres med rollen den ble sortert etter (`park:body:100` for en omskrevet etikett).
 */
export const isParked = (key: string | undefined): boolean => !!key && key.startsWith('park:')
const unpark = (key: string): string => key.slice(5)
/** Tekstroller som kan parkeres og settes inn igjen (nøklene i FALLBACK). */
const PARK_TEXT = new Set<string>(['heading', 'quote', 'sub', 'body', 'meta'])

/** Valg for layoutbytte. `dims`: størrelsen på et lastet bilde (eldre lag uten srcW/srcH), se shared/image/focus.ts. */
export interface RemapOpts {
  dims?: ((src: string) => Dims | null | undefined) | null
  /** Tekster fra arrangementsinformasjonen (eventContent): alltid innhold, også når de er like eksempelteksten. */
  content?: ReadonlySet<string> | null
  /** F-04: malens underlag og rollestiler for den nye siden (identityOpts/pageIdentity). */
  ident?: BuildOpts | null
  /** (internt) samme layout i en ny identitet: ingenting ryddes bort, og endrede flater blir stående på plassen sin. */
  same?: boolean
}

/** Identiteten et tema hører til (uten den røde tråden), og malen (også uten menighetens farger, se brand-pick.ts). */
const identId = (id: string | null | undefined): string | null => id?.split('~')[0] ?? null
const tplId = (id: string | null | undefined): string | null => identId(id)?.split(BRAND_MARK)[0] ?? null

/** Dekkevnen til et bilde som ligger bak layoutens tekst (andel av bildets egen). */
const DIM = 0.35

/**
 * Flytter innholdet til en ferdig bygget side (`built`): tema + layout, eller en annen mal. Rent.
 * Bildene beholder zoom og motivpunkt (F-03): utsnittet regnes om til det nye feltets form (carryCrop).
 */
export function remapInto(old: PdDoc, oldLayout: PageLayout | null | undefined, built: Built, opt: RemapOpts = {}): RemapResult {
  const info = layoutOf(old, oldLayout)
  const { w, h } = built.doc
  const m = marginOf(built.doc, built.theme)
  const unplaced: Unplaced[] = []
  const moved: string[] = []
  const replaced: RemapResult['replaced'] = []
  // gammelt innhold
  const texts: { L: TextLayer; role: Role; n: number; parked: boolean; sample?: boolean }[] = []
  const images: { L: ImageLayer; n: number; parked: boolean }[] = []
  const user: PdLayer[] = []
  const keptDecor: PdLayer[] = []
  // F-04: grafikk fra samme mal som brukeren har endret, blir stående på sin egen plass i lagrekkefølgen
  const inPlace = new Map<string, PdLayer>()
  const sameTpl = info.under === 'own' && built.info.under === 'own' && !!info.themeId && tplId(info.themeId) === tplId(built.info.themeId)
  // samme mal i andre farger (F-12): bare grafikk brukeren har endret, blir stående; resten får de nye fargene
  const sameIdent = identId(info.themeId) === identId(built.info.themeId)
  const newKeys = new Set(Object.values(built.info.slots))
  let card: { L: PdLayer; b: SlotBase | undefined; placed: boolean } | null = null
  // Eksempeltekster som kom med forrige layoutbytte, ryddes bort hvis brukeren ikke har tatt noen av dem i bruk. Har
  // brukeren skrevet i ett av feltene, kan de andre være bevisste (et klokkeslett ved en egen rad), og alle beholdes.
  // (Sammenlignes slik teksten var lagret, med en eventuell bakgrunnsboks.)
  const stored = new Map(old.layers.map((L) => [L.id, L]))
  const sampleOf = (L: TextLayer): boolean => !opt.content?.has(L.id) && untouched((stored.get(L.id) as TextLayer | undefined) ?? L, info.base[L.id])
  const engaged = old.layers.some((L) => L.type === 'text' && info.base[L.id]?.fresh && !opt.content?.has(L.id) && !sampleOf(L))
  for (const L0 of old.layers) {
    // et bilde som var dempet bak teksten, får sin egen dekkevne tilbake (en dekkevne brukeren har satt, beholdes)
    const own = info.base[L0.id]?.op
    const L: PdLayer = L0.type === 'image' && own != null && Math.abs((L0.op ?? 1) - own * DIM) < 0.005 ? { ...L0, op: own } : L0.type === 'text' ? dropPlate(L0, info.base[L0.id]) : L0
    const key = info.slots[L.id]
    if (L.type === 'text' && key && !isParked(key) && !opt.same && !engaged && info.base[L.id]?.fresh && sampleOf(L)) {
      replaced.push({ layerId: L.id, label: label(L) })
      continue
    }
    // Q-01: parkert bilde (`park:image:n`) er fortsatt sidens bilde og får plass igjen når layouten har en
    if (key && isParked(key) && L.type === 'image' && roleOf(unpark(key)) === 'image') {
      images.push({ L, n: keyNo(unpark(key)), parked: true })
      continue
    }
    // F-09: parkert tekst får plass igjen etter sin rolle (aldri erstattet: det er innhold)
    if (key && isParked(key) && L.type === 'text') {
      const pr = roleOf(unpark(key)) as string
      texts.push({ L, role: (PARK_TEXT.has(pr) ? pr : 'body') as Role, n: keyNo(unpark(key)), parked: true, sample: sampleOf(L) })
      continue
    }
    const role = isParked(key) ? null : roleOf(key)
    if (!key || !role) {
      user.push(L)
      continue
    }
    if (role === 'image' && L.type === 'image') {
      const home = info.base[L.id]?.home
      images.push({ L, n: keyNo(home && roleOf(home) === 'image' ? home : key), parked: false })
    } else if (L.type === 'text' && (CONTENT_ROLES as readonly string[]).includes(role)) {
      const b = info.base[L.id]
      if (role === 'label') {
        // layoutens egen etikett (uendret) erstattes; en etikett brukeren har skrevet om, er innhold
        if (b?.text != null && b.text === L.text && !opt.content?.has(L.id)) replaced.push({ layerId: L.id, label: label(L) })
        else texts.push({ L, role: 'body', n: 100 + keyNo(key), parked: false })
      } else {
        // F-09: en tekst som står i et felt med en annen rolle (en overskrift i et sitatfelt), går hjem til sin egen
        const home = b?.home && PARK_TEXT.has(roleOf(b.home) as string) ? b.home : key
        texts.push({ L, role: roleOf(home) as Role, n: keyNo(home), parked: false, sample: sampleOf(L) })
      }
    } else if (key.startsWith('deco:mal:') && sameTpl && newKeys.has(key) && (sameIdent || decoChanged(L, info.base[L.id]))) {
      // samme mal: grafikken blir stående slik den er på siden, med alt brukeren har endret
      inPlace.set(key, L)
    } else if (key === 'deco:kort' && newKeys.has(key) && decoChanged(L, info.base[L.id])) {
      // kortet følger layoutens plass med brukerens fyll og utseende. Har brukeren flyttet eller skalert det, står det stille
      // med rød tråd, og flyttes like mye fra den nye plassen ved malbytte, så det fortsatt ligger bak teksten.
      const b = info.base[L.id]
      const placed = !!opt.same && (decoPart(L, b, 'form') || (b?.x != null && Math.abs(L.x - b.x) > 1) || (b?.y != null && Math.abs(L.y - b.y) > 1))
      if (placed && sameTpl) inPlace.set(key, L)
      else card = { L, b, placed }
    } else if (key.startsWith('deco:mal:') && L.type === 'text' && L.text.trim() && decoPart(L, info.base[L.id], 'text')) {
      // tekst i malens grafikk som brukeren har skrevet om, er innhold når malen (eller grafikken) forsvinner
      // (svært gjennomsiktig pynttekst blir synlig, så teksten ikke forsvinner i bakgrunnen)
      texts.push({ L: (L.op ?? 1) < 0.5 ? { ...L, op: 1 } : L, role: 'body', n: 200 + keyNo(key.slice(5)), parked: false })
    } else if (L.type === 'text' && info.base[L.id]?.text != null && info.base[L.id]?.text !== L.text) {
      // layoutens egen tekst (f.eks. sitattegnet) som brukeren har skrevet om: innhold
      texts.push({ L, role: 'body', n: 200 + keyNo(key), parked: false })
    } else if (!isMal(key) && decorChanged(L, info.base[L.id]) && newKeys.has(key) && opt.same) {
      inPlace.set(key, L)
    } else if (key.startsWith('deco:mal:') && !decoChanged(L, info.base[L.id])) {
      // malens grafikk følger malen; den listes ikke opp som pynt som erstattes
      continue
    } else if (key === 'deco:kort' && built.info.source === 'template') {
      // malens egen komposisjon har ikke layoutens kort
      replaced.push({ layerId: L.id, label: label(L) })
    } else if (changedDeco(L, info.base[L.id], key)) {
      keptDecor.push(L)
      unplaced.push({ layerId: L.id, kind: 'decor', label: label(L), reason: 'kept-decor' })
    } else replaced.push({ layerId: L.id, label: label(L) })
  }
  // nye plasser
  const newText = built.doc.layers.filter((L): L is TextLayer => L.type === 'text' && (CONTENT_ROLES as readonly string[]).includes(roleOf(built.info.slots[L.id]) ?? '') && roleOf(built.info.slots[L.id]) !== 'label')
  const newImg = built.doc.layers.filter((L): L is ImageLayer => L.type === 'image' && roleOf(built.info.slots[L.id]) === 'image')
  const take = new Map<string, PdLayer>()
  const builtBase = built.info.base
  const slots: Record<string, string> = { ...built.info.slots }
  const base: Record<string, SlotBase> = { ...built.info.base }
  const used = new Set<string>()
  const own = new Set<string>()
  const scaled = w !== old.w || h !== old.h
  for (const N of built.doc.layers) {
    if (card && built.info.slots[N.id] === 'deco:kort') {
      take.set(N.id, carryCard(N, card.L, card.b, card.placed))
      own.add(N.id)
    }
    const O = inPlace.get(built.info.slots[N.id] ?? '')
    if (!O) continue
    // i et annet format er underlaget alt bygd av sidens grafikk, tilpasset formatet (ownUnder)
    take.set(N.id, scaled ? ({ ...N, id: O.id } as PdLayer) : O)
    slots[O.id] = built.info.slots[N.id] as string
    base[O.id] = (scaled ? base[N.id] : info.base[O.id]) ?? baseOf(O)
    if (built.info.slots[N.id] === 'deco:kort') own.add(O.id)
    if (O.id !== N.id) {
      delete slots[N.id]
      delete base[N.id]
    }
  }
  // samme rolle og nummer: det parkerte laget først (det hadde plassen før en annen tekst kom dit som reserve)
  // layoutens urørte eksempeltekster sist, så de aldri tar plassen til brukerens innhold
  const order = [...texts].sort((a, b) => Number(!!a.sample) - Number(!!b.sample) || PRIORITY.indexOf(a.role) - PRIORITY.indexOf(b.role) || a.n - b.n || Number(b.parked) - Number(a.parked))
  const extraTexts: { L: TextLayer; role: Role; n: number; sample?: boolean }[] = []
  // etikettfeltene er bare for etiketter brukeren har skrevet om
  const allText = built.doc.layers.filter((L): L is TextLayer => L.type === 'text' && !!built.info.slots[L.id] && !isMal(built.info.slots[L.id]))
  // først hvert sitt eget felt (rad 3 blir i rad 3 selv om rad 1 og 2 er urørt), så første ledige med passende rolle.
  // Brukerens innhold går foran eksempeltekstene i begge rundene.
  const target = new Map<(typeof order)[number], TextLayer>()
  if (opt.same) {
    // samme layout: hver tekst blir i feltet den står i, og det som er parkert, forblir parkert
    for (const t of order) {
      const slot = t.parked ? undefined : allText.find((N) => !used.has(N.id) && built.info.slots[N.id] === info.slots[t.L.id])
      if (!slot) continue
      used.add(slot.id)
      target.set(t, slot)
    }
  } else for (const sample of [false, true]) {
    const part = order.filter((t) => !!t.sample === sample)
    for (const t of part) {
      const slot = allText.find((N) => !used.has(N.id) && built.info.slots[N.id] === exactKey(t.role, t.n))
      if (!slot) continue
      used.add(slot.id)
      target.set(t, slot)
    }
    for (const t of part) {
      if (target.has(t)) continue
      let slot: TextLayer | undefined
      for (const r of FALLBACK[t.role] ?? ['body']) {
        slot = newText.find((N) => !used.has(N.id) && roleOf(built.info.slots[N.id]) === r)
        if (slot) break
      }
      if (!slot) continue
      used.add(slot.id)
      target.set(t, slot)
    }
  }
  for (const t of order) {
    const slot = target.get(t)
    if (!slot) {
      extraTexts.push(t)
      continue
    }
    const O = t.L
    const ob = info.base[O.id]
    const box = built.boxes[slot.id]
    const role = roleOf(built.info.slots[slot.id]) as Role
    const size0 = box?.size0 ?? slot.size
    // temaets utgave med innholdet (uten egne endringer) = nytt grunnlag
    const theme: TextLayer = { ...slot, id: O.id, name: O.name, text: O.text, size: size0 }
    // samme layout bygges med de samme tekstene: feltet er alt tilpasset
    const themed = opt.same && slot.text === O.text ? { ...slot, id: O.id, name: O.name } : box ? fitText(theme, box) : theme
    let T: TextLayer = { ...themed }
    // stil som kom fra malen (og ikke er endret) følger malen; brukerens egen stil beholdes
    const tplStyle = info.under === 'own' && ob?.fmt != null && ob.fmt === textFmt(O)
    if (!tplStyle) for (const k of ['textStyle', 'paint', 'fillSrc', 'hl', 'italic', 'grunge', 'arc', 'stretch'] as const) if (O[k] != null) (T as unknown as Record<string, unknown>)[k] = O[k]
    if (ob) {
      if (ob.font != null && O.font !== ob.font) T.font = O.font
      if (O.weight !== ob.weight) T.weight = O.weight
      if (ob.color != null && O.color !== ob.color) T.color = O.color
      if (ob.size > 0 && Math.abs(O.size - ob.size) > 0.5) T.size = size0 * (O.size / ob.size)
      if (T.font !== themed.font || T.weight !== themed.weight || T.size !== size0) T = box ? fitText(T, box) : T
    }
    if (T.size < size0 * (HEADINGISH.has(role) ? 0.35 : 0.42)) unplaced.push({ layerId: O.id, kind: 'text', label: label(O), reason: 'shrunk' })
    take.set(slot.id, T)
    moved.push(O.id)
    delete slots[slot.id]
    delete base[slot.id]
    const slotKey = built.info.slots[slot.id] as string
    const homeKey = `${t.role}:${t.n}`
    slots[O.id] = slotKey
    // i et etikettfelt huskes layoutens egen etikett, så brukerens fortsatt regnes som skrevet om
    const headFmt = role === 'heading' && built.info.under === 'own' && builtBase[slot.id]?.fmt != null ? { fmt: textFmt(themed) } : {}
    base[O.id] = { ...headFmt, ...baseOf(themed, t.sample), ...(slotKey.startsWith('label:') && !t.sample ? { text: slot.text } : homeKey !== slotKey ? { home: homeKey } : {}) }
  }
  const imgOrder = [...images].sort((a, b) => Number(!a.L.src) - Number(!b.L.src) || Number(a.parked) - Number(b.parked) || a.n - b.n)
  const extraImgs: { L: ImageLayer; n: number }[] = []
  // bilder først i sitt eget felt, så i første ledige; tomme plasser til slutt
  const imgAt = new Map<(typeof imgOrder)[number], ImageLayer>()
  const freeImg = new Set(newImg)
  if (opt.same) for (const im of imgOrder) {
    const N = im.parked ? undefined : newImg.find((q) => freeImg.has(q) && built.info.slots[q.id] === info.slots[im.L.id])
    if (N && freeImg.delete(N)) imgAt.set(im, N)
  }
  else for (const im of imgOrder) {
    const N = im.L.src ? newImg.find((q) => freeImg.has(q) && built.info.slots[q.id] === `image:${im.n}`) : undefined
    if (N && freeImg.delete(N)) imgAt.set(im, N)
  }
  for (const im of imgOrder) {
    if (opt.same || imgAt.has(im)) continue
    const N = newImg.find((q) => freeImg.has(q))
    if (N && freeImg.delete(N)) imgAt.set(im, N)
  }
  for (const im of imgOrder) {
    const N = imgAt.get(im)
    if (!N) {
      if (im.L.src) extraImgs.push({ L: im.L, n: im.n })
      else replaced.push({ layerId: im.L.id, label: label(im.L) })
      continue
    }
    const O = im.L
    // tom plass: midtstilt som før; med bilde: samme zoom og motivpunkt i det nye feltet
    const crop = O.src ? carryCrop(O, { w: N.w, h: N.h }, opt.dims) : { cz: 1, cx: 0, cy: 0 }
    const I: ImageLayer = { ...O, x: N.x, y: N.y, w: N.w, h: N.h, rot: 0, ...crop, cshape: N.cshape ?? 'rect', radii: N.radii ?? null, poly: null }
    take.set(N.id, I)
    moved.push(O.id)
    slots[O.id] = built.info.slots[N.id] as string
    base[O.id] = { ...baseOf(I), ...(O.src && slots[O.id] !== `image:${im.n}` ? { home: `image:${im.n}` } : {}) }
    delete slots[N.id]
    delete base[N.id]
  }
  const layers: PdLayer[] = built.doc.layers.map((L) => take.get(L.id) ?? L)
  // pynt brukeren har endret, og egne lag: beholdes (skalert til nytt format) og trekkes inn på flaten
  const kx = w / old.w
  const ky = h / old.h
  const fitted = (L0: PdLayer) => (kx === 1 && ky === 1 ? L0 : ({ ...L0, x: L0.x * kx, y: L0.y * ky } as PdLayer))
  const at = new Map(old.layers.map((L, i) => [L.id, i]))
  const isField = (L: PdLayer) => !!slots[L.id] && !/^t?deco:/.test(slots[L.id] as string)
  const isContent = (L: PdLayer) => isField(L) || slots[L.id] === 'deco:kort'
  const firstContent = old.layers.findIndex((L) => { const k = info.slots[L.id]; return !!k && (k === 'deco:kort' || !/^t?deco:/.test(k)) })
  const lastContent = old.layers.reduce((n, L, i) => (!isMal(info.slots[L.id]) && !!info.slots[L.id] && !/^t?deco:/.test(info.slots[L.id] as string) ? i : n), -1)
  // endret pynt som lå under noe av innholdet (og all grafikk fra malens underlag), blir liggende under det. En flate over
  // hele siden legges rett på den nye malens bakgrunn, så den nye malens grafikk fortsatt synes.
  const inBuilt = new Set(built.doc.layers.map((L) => L.id))
  for (const L0 of keptDecor) {
    // alt på plass i underlaget (withKept), der tekstfargene er målt mot det
    if (inBuilt.has(L0.id)) continue
    own.add(L0.id)
    let L = isMal(info.slots[L0.id]) && !scaled ? fitted(L0) : (clampIn(fitted(L0), w, h) ?? fitted(L0))
    if (info.slots[L0.id] === 'deco:kort' && L.type === 'shape') {
      // temaet har ikke kort: brukerens kort legges bak hele innholdsområdet, så all teksten står på det
      L = { ...L, x: w / 2, y: h / 2, w: w - m, h: h - m, rot: 0 }
      slots[L.id] = 'deco:kort'
      base[L.id] = info.base[L0.id] ?? baseOf(L0)
    }
    if (!isMal(info.slots[L0.id]) && (at.get(L0.id) as number) > lastContent) {
      layers.push(L)
      continue
    }
    const first = layers.findIndex(isContent)
    const end = first < 0 ? layers.length : first
    let i = end
    if (covers(L, w, h)) for (i = 0; i < end && covers(layers[i] as PdLayer, w, h);) i++
    layers.splice(i, 0, L)
  }
  // egne lag: samme plass i lagrekkefølgen som før, altså under alt som lå over dem
  const above = (L0: PdLayer): number => {
    const from = at.get(L0.id) as number
    const ids = new Set<string>()
    const keys = new Set<string>()
    for (const q of old.layers.slice(from + 1)) {
      ids.add(q.id)
      const k = info.slots[q.id]
      if (k && !isParked(k) && (opt.same ? !k.startsWith('deco:mal:') : k === 'deco:kort')) keys.add(k)
    }
    // lå laget under alt innholdet, blir det liggende der (en hel flate også under kortet)
    const under = firstContent >= 0 && from < firstContent ? layers.findIndex(covers(L0, old.w, old.h) ? isContent : isField) : -1
    const next = layers.findIndex((q) => ids.has(q.id) || keys.has(slots[q.id] ?? ''))
    return under < 0 || next < 0 ? Math.max(under, next) : Math.min(under, next)
  }
  const userIds = new Set(user.map((L) => L.id))
  for (const L0 of [...user].reverse()) {
    if (inBuilt.has(L0.id)) continue
    const L = fitted(L0)
    // samme layout i en ny mal: egne lag står nøyaktig der brukeren har satt dem, også delvis utenfor siden
    const c = opt.same && !scaled ? null : clampIn(L, w, h)
    if (c) unplaced.push({ layerId: L0.id, kind: 'user', label: label(L0), reason: 'clamped' })
    let i = above(L0)
    if (L.type === 'shape') own.add(L.id)
    // malens egen komposisjon: en hel flate under innholdet legges rett på malens bakgrunn, så malens grafikk fortsatt synes
    if (built.info.source === 'template' && firstContent >= 0 && (at.get(L0.id) as number) < firstContent && covers(L, w, h)) {
      const end = i < 0 ? layers.length : i
      for (i = 0; i < end && covers(layers[i] as PdLayer, w, h);) i++
    }
    // et bildefelt eller en flate i den nye layouten skal ikke skjule et eget lag som var synlig
    if (i >= 0 && !opt.same && !covers(L, w, h) && hiddenBy(L0, old.layers.slice((at.get(L0.id) as number) + 1)) < 0) {
      const up = hiddenBy(c ?? L, layers.slice(i)) + 1
      // egne lag som lå over dette (en tekst på en boks), løftes sammen med det, så rekkefølgen mellom dem er den samme
      const part = layers.splice(i, up)
      const mine = part.filter((q) => userIds.has(q.id))
      const rest = part.filter((q) => !userIds.has(q.id))
      layers.splice(i, 0, ...rest, ...mine)
      i += rest.length
    }
    layers.splice(i < 0 ? layers.length : i, 0, c ?? L)
  }
  // F-09: tekst og bilder uten plass parkeres (`park:<rolle>:<n>`) og legges på ledig flate (place.ts); uten ledig
  // flate legges bilder bak teksten og tekst nederst. Ingenting slettes, og alt meldes.
  const grid = occupancy(built, m, layers)
  const grids = [grid, occupancy(built, m, layers, undefined, 'texts'), occupancy(built, m, layers, undefined, 'full'), occupancy(built, m, layers, undefined, 'empty')] as const
  const ks = Math.min(w / old.w, h / old.h)
  const bottomTexts: TextLayer[] = []
  const parkedTexts = extraTexts.map(({ L: O, role, n, sample }) => {
    let T: TextLayer = { ...O, rot: 0, ...(ks !== 1 ? { size: Math.max(8, O.size * ks), ls: (O.ls ?? 0) * ks, ...(O.bw ? { bw: O.bw * ks } : {}) } : {}) }
    // lesbar på den nye bakgrunnen (teksten kan ha stått på et bilde før): samme farge som layoutens overskrift.
    // En farge brukeren har valgt selv, beholdes.
    const ob = info.base[O.id]
    const ownColor = !!ob && ob.color != null && O.color !== ob.color
    const bg = built.doc.bg
    let recolor: string | null = null
    if (!ownColor && bg && /^#[0-9a-f]{6}$/i.test(bg) && /^#[0-9a-f]{6}$/i.test(T.color) && Math.abs(luma(T.color) - luma(bg)) < 70) {
      recolor = newText.map((N) => N.color).find((c) => /^#[0-9a-f]{6}$/i.test(c) && Math.abs(luma(c) - luma(bg)) >= 90) ?? (luma(bg) > 128 ? '#111111' : '#ffffff')
      T = { ...T, color: recolor }
    }
    // opprinnelig størrelse: krympes bare til den sikre bredden (og høyden, så teksten ligger på lerretet)
    const tb0 = textBox(T)
    const kf = Math.min(1, (w - 2 * m) / tb0.w, (h - 2 * m) / tb0.h)
    if (kf < 1) T = { ...T, size: Math.max(8, Math.floor(T.size * kf * 0.98)), ls: (T.ls ?? 0) * kf, ...(T.bw ? { bw: T.bw * kf } : {}) }
    T = { ...T, align: 'center' }
    return { O, role, n, T, ob, recolor, ownColor, sample }
  })
  placeTexts(grids, parkedTexts.map((x) => x.T), m).forEach(({ layer: layer0, rect: spot, onImage }, i) => {
    let layer = layer0
    const { O, role, n, ob, recolor: recolor0, ownColor } = parkedTexts[i] as (typeof parkedTexts)[number]
    // på et helsides bilde: fargen layoutens egen tekst har der
    const recolor = onImage && spot && !ownColor ? (newText[0]?.color ?? '#ffffff') : recolor0
    if (recolor) layer = { ...layer, color: recolor }
    let T: TextLayer = spot ? { ...layer, x: (spot.x0 + spot.x1) / 2, y: (spot.y0 + spot.y1) / 2 } : layer
    // på et bildefelt (Galleri, Bildemosaikk) er fargen valgt mot sidens bakgrunn, ikke mot bildet: boks bak teksten
    const plate = spot && !onImage && !T.hl && onImageField(T, built.doc.layers) ? withPlate(T, built.doc.bg) : T
    const plated = plate !== T ? plate.hl?.c : undefined
    T = plate
    if (spot) layers.push(T)
    else bottomTexts.push(T)
    slots[O.id] = `park:${role}:${n}`
    // grunnlaget følger plasseringens skalering og farge, så det ikke tolkes som brukerens egen endring når teksten
    // kommer tilbake i et felt
    const { plate: _plate, ...ob0 } = ob ?? baseOf(O)
    if (ob || plated) base[O.id] = { ...ob0, ...(ob && ob.size > 0 && T.size !== O.size ? { size: ob.size * (T.size / O.size) } : {}), ...(recolor && ob0.color != null ? { color: recolor } : {}) }
    // en eksempeltekst forblir en eksempeltekst mens den er parkert
    if (parkedTexts[i]!.sample) base[O.id] = baseOf(T, true)
    if (plated) base[O.id] = { ...(base[O.id] as SlotBase), plate: plated }
    unplaced.push({ layerId: O.id, kind: 'text', label: label(O), reason: 'extra', where: spot ? 'free' : 'bottom' })
  })
  // bildene etter tekstene, i de største ledige flatene, med samme form som feltet før (samme utsnitt)
  const behind: ImageLayer[] = []
  for (const { L: O, n } of extraImgs) {
    const { rect, where } = placeImage(grid, { x: O.x * (w / old.w), y: O.y * (h / old.h), w: O.w * ks, h: O.h * ks }, m)
    const iw = rect.x1 - rect.x0
    const ih = rect.y1 - rect.y0
    // Q-01: parkert (`park:image:<n>`, base beholdes), så neste layout med bildeplass setter det tilbake med zoom og
    // motivpunkt (carryCrop lagrer punktet)
    const crop = carryCrop(O, { w: iw, h: ih }, opt.dims)
    const I: ImageLayer = { ...O, rot: 0, ...crop, w: iw, h: ih, x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 }
    if (where === 'free') {
      mark(grid, rect, m * 0.25)
      layers.push(I)
    } else behind.push({ ...I, op: (I.op ?? 1) * DIM })
    slots[O.id] = `park:image:${n}`
    const ob = info.base[O.id]
    // dempet bak teksten, så den er lesbar; bildets egen dekkevne huskes
    const { op: _op, ...b0 } = ob ?? baseOf(O)
    if (ob || where === 'behind') base[O.id] = { ...b0, ...(where === 'behind' ? { op: O.op ?? 1 } : {}) }
    unplaced.push({ layerId: O.id, kind: 'image', label: label(O), reason: 'extra', where })
  }
  // uten ledig flate: rett under layoutens første tekst (over bildeplasser og flater, under all tekst)
  if (behind.length) {
    const ti = layers.findIndex((L) => L.type === 'text' && isField(L))
    layers.splice(ti < 0 ? layers.length : ti, 0, ...behind)
  }
  // tekst uten ledig flate: nederst i det sikre området som før, øverst i lagrekkefølgen
  let y = h - m
  for (const T0 of bottomTexts) {
    const th = textBox(T0).h
    layers.push({ ...T0, x: w / 2, y: Math.max(m + th / 2, y - th / 2) })
    y -= th + m * 0.3
  }
  // layoutens egne eksempeltekster som står igjen: kom med dette byttet
  for (const N of allText) if (!used.has(N.id) && base[N.id]?.text != null) base[N.id] = { ...base[N.id]!, fresh: true }
  const empty = newText.filter((N) => !used.has(N.id)).length + freeImg.size
  const newBinds: Record<string, EventKey> = {}
  for (const [id, k] of Object.entries(built.binds)) if (!take.has(id)) newBinds[id] = k
  // samme mal: grafikk brukeren har slettet, huskes som slettet (plassen uten lag), så den ikke kommer tilbake
  if (sameTpl) {
    const live = new Set([...old.layers.map((L) => L.id), ...layers.map((L) => L.id)])
    for (const [id, k] of Object.entries(info.slots)) if (k.startsWith('deco:mal:') && !live.has(id) && !Object.values(slots).includes(k)) slots[id] = k
  }
  // egen bakgrunn på siden beholdes (også med en ny mal)
  const ownBg = ownBackground(old, info)
  // malens eller temaets egen bakgrunn huskes, så brukerens fortsatt regnes som brukerens ved neste bytte
  if (ownBg && !base[DOC_BASE]) base[DOC_BASE] = docBase(built.doc)
  const read: PdDoc = { ...built.doc, ...ownBg, layers }
  // et innebygd tema måles ikke mot bakgrunnen: er den beholdte bakgrunnen en fri form, eller har den forløp eller både lyse og mørke partier, som
  // ingen tekstfarge sikkert kan leses på, får innholdet et kort i temaets bakgrunnsfarge
  const back = built.info.under === 'own' || !built.theme || built.info.source === 'template' || Object.values(slots).includes('deco:kort') ? undefined : read.layers.slice(0, Math.max(0, read.layers.findIndex(isField))).find((L) => own.has(L.id) && covers(L, w, h))
  const range = back ? fillRange(back) : null
  if (back?.type === 'shape' && range && built.theme && (back.paint?.length || back.kind !== 'rect' || !!back.poly || Math.max(worstContrast('#ffffff', range), worstContrast('#111111', range)) < 4.5)) {
    const kort = shapeLayer({ id: uid('s'), name: 'Kort', x: w / 2, y: h / 2, w: w - m, h: h - m, fill: built.theme.colors[0] })
    slots[kort.id] = 'deco:kort'
    base[kort.id] = { ...baseOf(kort), fmt: decoFmt(kort) }
    read.layers = [...read.layers]
    read.layers.splice(Math.max(0, read.layers.findIndex(isField)), 0, kort)
    own.add(kort.id)
  }
  readableOnOwn(read, own, ownBg?.bg && built.info.under !== 'own' ? true : 'parkert', slots, base, built.theme)
  layers.splice(0, layers.length, ...read.layers)
  const doc: PdDoc = { ...built.doc, ...ownBg, id: old.id, name: old.name, layers, created: old.created, updated: Date.now(), ...(old.back ? { back: old.back, side: 'front' as const } : {}), ...(old.bleed ? { bleed: old.bleed } : {}) }
  return { doc, info: { ...built.info, slots, base }, moved, unplaced, empty, replaced, newBinds }
}

/**
 * Malens identitet med det brukeren har endret på siden: i samme mal bygges siden på grafikken slik den står (endret, skjult
 * eller slettet), flater over hele siden følger med til en ny mal, og et kort brukeren har endret, blir brukt også når
 * innholdet ellers ville stått rett på grafikken.
 */
function ownIdentity(old: PdDoc, info: PageLayout, theme: Theme | null, ident: BuildOpts | null | undefined): BuildOpts | null {
  const under = ident?.under
  if (!ident || !under) return ident ?? null
  const keyOf = (L: PdLayer) => info.slots[L.id]
  const card = old.layers.some((L) => keyOf(L) === 'deco:kort' && decoChanged(L, info.base[L.id]))
  const same = info.under === 'own' && !!theme && tplId(info.themeId) === tplId(theme.id)
  if (same) return { ...ident, under: ownUnder(under, old, info), card }
  const first = old.layers.findIndex((L) => { const k = keyOf(L); return !!k && (k === 'deco:kort' || !/^t?deco:/.test(k)) })
  const kept = old.w !== under.doc.w || old.h !== under.doc.h ? [] : old.layers.filter((L, i) => {
    const k = keyOf(L)
    if (L.type !== 'shape' || L.hidden || !covers(L, old.w, old.h)) return false
    return k ? k.startsWith('deco:mal:') && decoChanged(L, info.base[L.id]) : i < first
  })
  return { ...ident, under: withKept(under, kept, old, info), card }
}

/**
 * Ny layout for en side (samme eller nytt format): siden bygges på nytt fra tema + layout, og innholdet flyttes inn.
 * Tekstene er de samme (ikke skrevet om), bildene beholdes, og det som ikke får plass, beholdes og meldes.
 */
export function remapLayout(page: { stored: { doc: PdDoc }; layout?: PageLayout | null }, theme: Theme | null, layoutId: string, format: Pick<Format, 'w' | 'h'>, opt: RemapOpts = {}): RemapResult {
  const L = layoutById(layoutId)
  if (!L) throw new Error('layout')
  const old = page.stored.doc
  const info = layoutOf(old, page.layout)
  return remapInto(old, info, buildPageFull(theme, L, format, undefined, ownIdentity(old, info, theme, opt.ident) ?? undefined), opt)
}

/**
 * Nytt tema på en side: farger (Photos fargevalg, som aldri endrer farger brukeren har satt selv), fonter, bakgrunn og
 * temaets pynt. Bare lag fra layouten endres – og bare der brukeren ikke har endret dem selv (de meldes i `kept`).
 * Lag brukeren har lagt til, er urørt. Er siden laget fra en layout, får tekstene ny størrelse/plassering etter den nye
 * fonten (bare der brukeren ikke har flyttet eller skalert dem).
 */
export function applyTheme(doc: PdDoc, layout: PageLayout | null | undefined, theme: Theme, old?: Theme | null, o: ThemeOpts = {}): { doc: PdDoc; layout: PageLayout; kept: Kept[] } {
  const info = layoutOf(doc, layout)
  // F-04: siden har (eller får) malens eget underlag
  const lay0 = info.layoutId === CUSTOM_LAYOUT.id ? CUSTOM_LAYOUT : layoutById(info.layoutId)
  if (lay0 && info.source !== 'template') {
    const under = o.under && underlayEnabled() ? o.under : null
    if (under) return applyIdentity(doc, info, lay0, theme, identityOpts(under, doc), false)
    if (info.under === 'own') return applyIdentity(doc, info, lay0, theme, o.under === undefined ? pageIdentity(o.groups ? { groups: o.groups } : null, { stored: { doc, masks: {}, thumb: '' }, layout: info }) : null, o.under === undefined)
  }
  const oldTheme = old !== undefined ? old : themeById(info.themeId)
  const kept: Kept[] = []
  const lay = layoutById(info.layoutId)
  // den nye layouten bygget med samme tekster (riktig størrelse og plass for den nye fonten)
  const texts: Record<string, string> = {}
  for (const L of doc.layers) if (L.type === 'text' && info.slots[L.id]) texts[info.slots[L.id] as string] = L.text
  const fresh = lay && info.source !== 'template' ? buildPageFull(theme, lay, doc, { texts }) : null
  const freshBy = new Map<string, PdLayer>()
  if (fresh) for (const L of fresh.doc.layers) freshBy.set(fresh.info.slots[L.id] as string, L)
  const sch = applyScheme(doc, schemeOf(theme))
  const byId = new Map(doc.layers.map((L) => [L.id, L]))
  const base: Record<string, SlotBase> = { ...info.base }
  const slots: Record<string, string> = { ...info.slots }
  const out: PdLayer[] = []
  const painted = new Set<string>()
  for (const S of sch.layers) {
    const O = byId.get(S.id) as PdLayer
    const key = info.slots[S.id]
    const role = roleOf(key)
    // parkert innhold (Q-01) behandles som brukerlag: urørt
    if (!key || !role || isParked(key)) {
      // F-09: parkert tekst får lesbar farge mot temaets bakgrunn (ikke en farge brukeren har valgt, og ikke på et bilde)
      const pb = info.base[S.id]
      if (O.type === 'text' && isParked(key) && pb?.plate != null && O.hl?.c === pb.plate) {
        // på et bildefelt: boksen følger den nye bakgrunnen, og teksten er lesbar på boksen
        const own = pb.color !== O.color
        const N = own ? O : { ...O, color: readable(O, sch.bg, theme, { ...doc, layers: [] }) ?? O.color }
        const plate = withPlate(N, sch.bg).hl?.c ?? pb.plate
        out.push({ ...N, hl: { ...O.hl, c: plate } })
        base[S.id] = { ...pb, ...(own ? {} : { color: N.color }), plate }
        continue
      }
      const c = O.type === 'text' && isParked(key) && pb?.color === O.color ? readable(O, sch.bg, theme, doc) : null
      if (c && pb) base[S.id] = { ...pb, color: c }
      out.push(c ? ({ ...O, color: c } as PdLayer) : O)
      continue
    }
    const b = info.base[S.id]
    if (key.startsWith('deco:')) {
      if (decorChanged(O, b)) {
        out.push(O)
        kept.push({ layerId: O.id, label: label(O), what: 'dekor' })
      } else {
        delete slots[S.id]
        delete base[S.id]
      }
      continue
    }
    if (S.type === 'text' && O.type === 'text') {
      let T: TextLayer = { ...S }
      const head = HEADINGISH.has(role)
      const fontOver = !!b && b.font != null && O.font !== b.font
      const weightOver = !!b && O.weight !== b.weight
      const sizeOver = !!b && b.size > 0 && Math.abs(O.size - b.size) > 0.5
      const posOver = !!b && b.x != null && b.y != null && (Math.abs(O.x - b.x) > 1 || Math.abs(O.y - b.y) > 1)
      if (!fontOver) T.font = head ? theme.fonts.heading : theme.fonts.body
      else kept.push({ layerId: O.id, label: label(O), what: 'font' })
      if (!weightOver) T.weight = head ? theme.fonts.headW : role === 'sub' ? Math.max(600, theme.fonts.bodyW) : role === 'label' ? 700 : role === 'meta' ? 500 : theme.fonts.bodyW
      if (role === 'heading' && !fontOver) {
        T.upper = theme.fonts.upper
        T.ls = T.size * theme.fonts.ls
      }
      if (b?.color != null && O.color !== b.color) kept.push({ layerId: O.id, label: label(O), what: 'farge' })
      const F = freshBy.get(key)
      if (F && F.type === 'text') {
        if (!sizeOver && !posOver) T = { ...T, size: F.size, x: F.x, y: F.y, align: F.align, ls: role === 'heading' && !fontOver ? F.ls : T.ls }
        else if (!sizeOver) T = { ...T, size: F.size }
      }
      if (sizeOver) kept.push({ layerId: O.id, label: label(O), what: 'størrelse' })
      if (posOver) kept.push({ layerId: O.id, label: label(O), what: 'plassering' })
      out.push(T)
      const nb = baseOf(T, role === 'label' || role === 'glyph')
      base[S.id] = { ...nb, ...(fontOver && b ? { font: b.font } : {}), ...(weightOver && b ? { weight: b.weight } : {}), ...(sizeOver && b ? { size: b.size } : {}), ...(posOver && b ? { x: b.x as number, y: b.y as number } : {}), ...(b?.color != null && O.color !== b.color ? { color: b.color } : {}), ...(b?.text != null ? { text: b.text } : {}), ...(b?.home != null ? { home: b.home } : {}), ...(b?.fresh ? { fresh: true } : {}), ...(b?.fmt != null ? { fmt: b.fmt === textFmt(O) ? textFmt(T) : b.fmt } : {}) }
      continue
    }
    // flatene (paneler) får det nye temaets flatefarge, hvis brukeren ikke har farget dem selv
    const F = freshBy.get(key)
    const P = role === 'panel' && S.type === 'shape' && O.type === 'shape' && F?.type === 'shape' && (!b || b.color == null || O.fill === b.color)
      ? { ...S, fill: F.fill, op: F.op } : S
    if (P !== S) painted.add(P.id)
    out.push(P)
    if (b) base[S.id] = { ...baseOf(P), ...(b.color != null && baseOf(O).color !== b.color ? { color: b.color } : {}) }
  }
  // temaets pynt (fargelagt med temaet)
  const deco = themeDeco(theme, doc)
  const colored = applyScheme({ id: 'x', name: '', w: doc.w, h: doc.h, bg: '#ffffff', layers: deco.map((d) => d.layer), created: 0, updated: 0 }, schemeOf(theme)).layers
  const bottom: PdLayer[] = []
  const top: PdLayer[] = []
  deco.forEach((d, i) => {
    const L = colored[i] as PdLayer
    ;(d.top ? top : bottom).push(L)
    slots[L.id] = d.key
    base[L.id] = baseOf(L)
  })
  const firstUser = out.findIndex((L) => !slots[L.id] || isParked(slots[L.id]))
  const layers = [...bottom, ...(firstUser < 0 ? out : out.slice(0, firstUser)), ...top, ...(firstUser < 0 ? [] : out.slice(firstUser))]
  // lesbar tekst på flatene i temaets flatefarge (bare tekst brukeren ikke har farget selv)
  const userColor = (id: string): boolean => { const O = byId.get(id); const b = info.base[id]; return !O || O.type !== 'text' || (b?.color != null && O.color !== b.color) }
  const painted2 = paintPanels({ ...sch, layers }, painted, theme, userColor)
  for (const L of painted2.layers) if (L.type === 'text' && base[L.id] && base[L.id]!.color !== L.color && !userColor(L.id)) base[L.id] = { ...base[L.id]!, color: L.color }
  let next: PdDoc = { ...sch, layers: painted2.layers }
  // bakgrunnens stil: bare hvis den fortsatt er slik forrige tema laget den
  if ((doc.bg2 ?? null) === themeBg2(oldTheme)) {
    const g = themeBg2(theme)
    if (g) {
      next.bg2 = g
      next.bg20 = '#bfbfbf'
      next.bgAng = 160
    } else {
      next.bg2 = null
      next.bg20 = null
    }
  }
  const vigOld = oldTheme?.bg === 'vignette'
  if (!!doc.vig?.on === vigOld) next.vig = theme.bg === 'vignette' ? { on: true, amt: 0.55, size: 0.5, color: '#000000', top: false } : { ...(doc.vig ?? { amt: 0.55, size: 0.5, color: '#000000', top: false }), on: false }
  // en egen bakgrunn som fulgte med fra en side med malunderlag, beholdes også her
  const ownBg = ownBackground(doc, info)
  if (ownBg) {
    base[DOC_BASE] = docBase(fresh?.doc ?? { ...next, bg: theme.colors[0], bg2: themeBg2(theme), bgAng: 160, fill: null })
    next = { ...next, ...ownBg }
    readableOnOwn(next, new Set(), !!ownBg.bg, slots, base, theme)
    kept.push({ layerId: DOC_BASE, label: 'Bakgrunn', what: 'dekor' })
  } else if (info.base[DOC_BASE]) base[DOC_BASE] = docBase(next)
  const { theme: _drop, ...rest } = info
  return { doc: next, layout: { ...rest, themeId: theme.id, slots, base }, kept }
}

/** «Egen side»: ingen innholdsplasser – bare identitetens bakgrunn og pynt. Brukeren bygger siden fritt i editoren. */
export const CUSTOM_LAYOUT: LayoutVariant = { id: 'egen', name: 'Egen side', desc: 'Fri side i kampanjens identitet.', kind: 'tekstside', fn: [], slots: [] }

export interface ThemeOpts {
  /** Malens dokument: siden får malens underlag. Null = temaet har ingen mal. Mangler = siden beholder underlaget den har. */
  under?: PdDoc | null
  /** Gruppene i kampanjen, for å finne malens rollestiler når underlaget beholdes. */
  groups?: Campaign['groups']
}

/**
 * Samme layout i en ny identitet med malunderlag (F-04). `keep` = underlaget er sidens eget (rød tråd): bakgrunn, grafikk,
 * bilder og rekkefølge står som de er, og bare skrift, farger og flater følger temaet. Ellers bygges siden på den nye malen,
 * og innholdet flyttes inn. Lag-ID-er, tekster, bilder, egne lag og egne endringer beholdes i begge tilfeller.
 */
function applyIdentity(doc: PdDoc, info: PageLayout, lay: LayoutVariant, theme: Theme, ident: BuildOpts | null, keep: boolean): { doc: PdDoc; layout: PageLayout; kept: Kept[] } {
  const texts: Record<string, string> = {}
  const present = new Map<string, PdLayer>()
  for (const L of doc.layers) {
    const k = info.slots[L.id]
    if (!k) continue
    present.set(k, L)
    if (L.type === 'text') texts[k] = L.text
  }
  const b0 = buildPageFull(theme, lay, doc, { texts }, (keep ? ident : ownIdentity(doc, info, theme, ident)) ?? undefined)
  // felt brukeren har slettet på siden, kommer ikke tilbake
  const built: Built = { ...b0, doc: { ...b0.doc, layers: b0.doc.layers.filter((L) => { const k = b0.info.slots[L.id] ?? ''; return !k || (k.startsWith('deco:') && !(keep && k === 'deco:kort')) || present.has(k) }) } }
  const live = new Set(built.doc.layers.map((L) => L.id))
  built.info = { ...b0.info, slots: Object.fromEntries(Object.entries(b0.info.slots).filter(([id]) => live.has(id))), base: Object.fromEntries(Object.entries(b0.info.base).filter(([id]) => live.has(id) || id === DOC_BASE)) }
  const r = remapInto(doc, info, built, { same: true })
  const old = new Map(doc.layers.map((L) => [L.id, L]))
  const slots: Record<string, string> = {}
  const base: Record<string, SlotBase> = {}
  const kept: Kept[] = overridesOf(doc, info)
  const layers = r.doc.layers.map((N): PdLayer => {
    const key = r.info.slots[N.id]
    // lag uten eget innhold (flater, grafikk, etiketter) beholder ID-en laget på samme plass hadde
    const was = old.get(N.id) ?? (key ? present.get(key) : undefined)
    const id = was && !old.has(N.id) && was.type === N.type && !r.doc.layers.some((q) => q.id === was.id) ? was.id : N.id
    const O = old.get(id)
    const nb = r.info.base[N.id]
    const b = info.base[id]
    if (key) slots[id] = key
    if (nb) base[id] = nb
    if (!O || !key) return keep && O ? O : id === N.id ? N : ({ ...N, id } as PdLayer)
    const moved = !!b && b.x != null && b.y != null && ((x) => Math.abs((x.x ?? 0) - (b.x as number)) > 1 || Math.abs((x.y ?? 0) - (b.y as number)) > 1)(baseOf(O))
    if (isParked(key)) {
      if (!keep || O.type !== 'text' || N.type !== 'text') {
        if (keep && b) base[id] = b
        return keep ? O : N
      }
      // parkert tekst står der den stod (lesbar farge: se under)
      if (b) base[id] = b
      return O
    }
    if (O === N) {
      if (changedDeco(O, b, key)) kept.push({ layerId: id, label: label(O), what: 'dekor' })
      return O
    }
    if (keep && key.startsWith('deco:mal:')) {
      if (b) base[id] = b
      return O
    }
    if (key === 'deco:kort' && decoChanged(O, b)) kept.push({ layerId: id, label: label(O), what: 'dekor' })
    if (key.startsWith('deco:')) return { ...N, id } as PdLayer
    if (N.type === 'image' && O.type === 'image') {
      const sized = !!b && b.size > 0 && Math.abs(O.w - b.size) > 1
      if (!keep && !moved && !sized) {
        // rotasjon, beskjæringsform, hjørner og klippemaske brukeren har satt, følger bildet til feltet i den nye malen
        const k = Math.min(N.w / O.w, N.h / O.h) || 1
        return { ...N, rot: O.rot, ...(O.cshape != null ? { cshape: O.cshape } : {}), radii: O.radii?.map((v) => v * k) ?? null, poly: O.poly ?? null }
      }
      if (b) base[id] = b
      if (moved || sized) kept.push({ layerId: id, label: label(O), what: moved ? 'plassering' : 'størrelse' })
      return O
    }
    if (N.type === 'text' && O.type === 'text') {
      // teksten beholder alt layouten ikke bestemmer (gjennomsiktighet, klippemaske, gruppe, rotasjon …)
      const T: TextLayer = { ...O }
      const from = N as unknown as Record<string, unknown>
      const to = T as unknown as Record<string, unknown>
      const own = b?.fmt != null && b.fmt !== textFmt(O)
      // kontur, versaler og skygger kommer bare fra malen i overskriften; ellers er de brukerens
      const style = roleOf(key) === 'heading' ? !own : false
      for (const k of ['font', 'weight', 'size', 'color', 'ls', 'x', 'y', 'align', 'tc', 'italic', 'stretch', 'stretchSrc', 'grunge', 'textStyle', 'paint', 'fillSrc', ...(style ? ['upper', 'strokeW', 'strokeC', 'shadows'] : [])]) {
        if (k in from) to[k] = from[k]
        else delete to[k]
      }
      if (!style && !(O.strokeW > 0)) T.strokeC = N.strokeC
      if (moved && b && nb) {
        T.x = O.x
        T.y = O.y
        T.align = O.align
        base[id] = { ...nb, x: b.x as number, y: b.y as number }
        kept.push({ layerId: id, label: label(O), what: 'plassering' })
      }
      if (own && base[id]?.fmt != null && b?.fmt != null) base[id] = { ...(base[id] as SlotBase), fmt: b.fmt }
      if (b?.fresh) base[id] = { ...(base[id] as SlotBase), fresh: true }
      return T
    }
    return { ...N, id } as PdLayer
  })
  for (const u of r.unplaced) if (u.reason === 'kept-decor') kept.push({ layerId: u.layerId, label: u.label, what: 'dekor' })
  let next: PdDoc = { ...r.doc, layers }
  if (keep) {
    const at = new Map(doc.layers.map((L, i) => [L.id, i]))
    next = { ...doc, scheme: r.doc.scheme ?? null, layers: [...layers].sort((a, b) => (at.get(a.id) ?? doc.layers.length) - (at.get(b.id) ?? doc.layers.length)) }
  }
  // parkert tekst får en farge som er lesbar på det den faktisk står på
  if (keep) readableOnOwn(next, new Set(), 'parkert', slots, base, theme)
  // layoutens egen tekst i etiketter og tegn huskes, så en etikett brukeren har skrevet om, fortsatt regnes som brukerens
  for (const L of next.layers) {
    const role = roleOf(slots[L.id])
    const was = info.base[L.id]?.text
    if (was != null && base[L.id] && (role === 'label' || role === 'glyph')) base[L.id] = { ...(base[L.id] as SlotBase), text: was }
  }
  // sidens egen bakgrunn, og grafikk brukeren har slettet (plass uten lag)
  const doc0 = keep ? info.base[DOC_BASE] : r.info.base[DOC_BASE]
  if (doc0) base[DOC_BASE] = doc0
  if (ownBackground(doc, info)) kept.push({ layerId: DOC_BASE, label: 'Bakgrunn', what: 'dekor' })
  const stay = new Set(next.layers.map((L) => L.id))
  for (const [id, k] of Object.entries(r.info.slots)) if (k.startsWith('deco:mal:') && !stay.has(id) && !Object.values(slots).includes(k)) slots[id] = k
  const { theme: _drop, under: _under, roles: _roles, ...rest } = info
  const roles = ident ? (slimRoles(ident.roles) ?? null) : null
  return { doc: next, layout: { ...rest, themeId: theme.id, slots, base, ...(ident ? { under: 'own' as const, ...(roles ? { roles } : {}) } : {}) }, kept }
}

/** Egne endringer på lagene fra layouten (vises før temabytte). */
export function overridesOf(doc: PdDoc, layout: PageLayout | null | undefined): Kept[] {
  const info = layoutOf(doc, layout)
  const out: Kept[] = []
  for (const L of doc.layers) {
    const b = info.base[L.id]
    if (!b || L.type !== 'text') continue
    if (b.font != null && L.font !== b.font) out.push({ layerId: L.id, label: label(L), what: 'font' })
    if (b.color != null && L.color !== b.color) out.push({ layerId: L.id, label: label(L), what: 'farge' })
    if (b.size > 0 && Math.abs(L.size - b.size) > 0.5) out.push({ layerId: L.id, label: label(L), what: 'størrelse' })
  }
  return out
}
