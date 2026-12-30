import { bounds } from '../photo-design/engine/layout'
import { applyScheme } from '../photo-design/engine/palette'
import { textBox, uid, type Format, type ImageLayer, type PdDoc, type PdLayer, type TextLayer } from '../photo-design/engine/model'
import { carryCrop, type Dims } from '../../shared/image/focus'
import { mark, occupancy, placeImage, placeTexts, type Where } from './place'
import { adaptFormat } from './adapt'
import { baseOf, buildPageFull, CONTENT_ROLES, fitText, layoutById, marginOf, paintPanels, roleOf, textFmt, themeDeco, type BuildOpts, type Built, type LayoutVariant, type Role } from './layouts'
import { identityOpts, pageIdentity, underlayEnabled } from './identity'
import type { Campaign, EventKey, PageLayout, SlotBase } from './model'
import { schemeOf, themeBg2, themeById, type Theme } from './themes'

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
  return deriveLayout(doc, source, layout?.themeId ?? null, layout?.layoutId ?? null)
}

/** «Fra en annen mal»: malen som den er (tilpasset formatet), med nye lag-ID-er og utledede plasser. */
export function templateBuilt(src: PdDoc, f: Pick<Format, 'w' | 'h'>, key: string, name?: string): Built {
  const same = src.w === f.w && src.h === f.h
  const d0 = same ? structuredClone(src) : adaptFormat(structuredClone(src), f)
  const doc: PdDoc = { ...d0, id: uid('p'), name: name ?? d0.name, layers: d0.layers.map((L) => ({ ...L, id: uid(L.type[0]) })), back: d0.back ? { ...d0.back, layers: d0.back.layers.map((L) => ({ ...L, id: uid(L.type[0]) })) } : (d0.back ?? null) }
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
    }
  }
  return { ...layout, base }
}

/** Lesbar farge fra temaet for en tekst rett på bakgrunnen, eller null når den er lesbar som den er (eller står på et bilde). */
function readable(L: TextLayer, bg: string | null | undefined, theme: Theme, doc: PdDoc): string | null {
  const hex = /^#[0-9a-f]{6}$/i
  if (!bg || !hex.test(bg) || !hex.test(L.color) || Math.abs(luma(L.color) - luma(bg)) >= 90) return null
  if (doc.layers.some((I) => I.type === 'image' && !!I.src && (I.op ?? 1) > 0.5 && Math.abs(L.x - I.x) < I.w / 2 && Math.abs(L.y - I.y) < I.h / 2)) return null
  return theme.colors.find((c) => hex.test(c) && Math.abs(luma(c) - luma(bg)) >= 120) ?? (luma(bg) > 128 ? '#111111' : '#ffffff')
}

/** Det nøyaktige feltet innholdet hører til: `rolle:nummer`. En omskrevet etikett (body:100 + n) hører til etikettfeltet. */
const exactKey = (role: Role, n: number): string => (role === 'body' && n >= 100 && n < 200 ? `label:${n - 100}` : `${role}:${n}`)

/** Er pynten endret av brukeren (farge eller plassering)? */
function decorChanged(L: PdLayer, b: SlotBase | undefined): boolean {
  if (!b) return false
  const now = baseOf(L)
  return (b.color != null && now.color !== b.color) || (b.x != null && Math.abs((now.x ?? 0) - b.x) > 1) || (b.y != null && Math.abs((now.y ?? 0) - b.y) > 1)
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
  const sameTpl = info.under === 'own' && built.info.under === 'own' && !!info.themeId && info.themeId.split('~')[0] === built.info.themeId?.split('~')[0]
  const newKeys = new Set(Object.values(built.info.slots))
  // Eksempeltekster som kom med forrige layoutbytte, ryddes bort hvis brukeren ikke har tatt noen av dem i bruk. Har
  // brukeren skrevet i ett av feltene, kan de andre være bevisste (et klokkeslett ved en egen rad), og alle beholdes.
  const sampleOf = (L: TextLayer): boolean => !opt.content?.has(L.id) && untouched(L, info.base[L.id])
  const engaged = old.layers.some((L) => L.type === 'text' && info.base[L.id]?.fresh && !opt.content?.has(L.id) && !sampleOf(L))
  for (const L0 of old.layers) {
    // et bilde som var dempet bak teksten, får sin egen dekkevne tilbake (en dekkevne brukeren har satt, beholdes)
    const own = info.base[L0.id]?.op
    const L: PdLayer = L0.type === 'image' && own != null && Math.abs((L0.op ?? 1) - own * DIM) < 0.005 ? { ...L0, op: own } : L0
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
    } else if (L.type === 'text' && info.base[L.id]?.text != null && info.base[L.id]?.text !== L.text) {
      // layoutens egen tekst (f.eks. sitattegnet) som brukeren har skrevet om: innhold
      texts.push({ L, role: 'body', n: 200 + keyNo(key), parked: false })
    } else if (decorChanged(L, info.base[L.id]) && newKeys.has(key) && (key.startsWith('deco:mal:') ? sameTpl : opt.same)) {
      inPlace.set(key, L)
    } else if (key.startsWith('deco:mal:') && !decorChanged(L, info.base[L.id])) {
      // malens grafikk følger malen; den listes ikke opp som pynt som erstattes
      continue
    } else if (decorChanged(L, info.base[L.id])) {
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
  for (const N of built.doc.layers) {
    const O = inPlace.get(built.info.slots[N.id] ?? '')
    if (!O) continue
    take.set(N.id, O)
    slots[O.id] = built.info.slots[N.id] as string
    base[O.id] = info.base[O.id] ?? baseOf(O)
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
  const allText = built.doc.layers.filter((L): L is TextLayer => L.type === 'text' && !!built.info.slots[L.id])
  // først hvert sitt eget felt (rad 3 blir i rad 3 selv om rad 1 og 2 er urørt), så første ledige med passende rolle.
  // Brukerens innhold går foran eksempeltekstene i begge rundene.
  const target = new Map<(typeof order)[number], TextLayer>()
  for (const sample of [false, true]) {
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
  for (const im of imgOrder) {
    const N = im.L.src ? newImg.find((q) => freeImg.has(q) && built.info.slots[q.id] === `image:${im.n}`) : undefined
    if (N && freeImg.delete(N)) imgAt.set(im, N)
  }
  for (const im of imgOrder) {
    if (imgAt.has(im)) continue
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
  for (const L0 of [...keptDecor, ...user]) {
    const L = kx === 1 && ky === 1 ? L0 : ({ ...L0, x: L0.x * kx, y: L0.y * ky } as PdLayer)
    const c = clampIn(L, w, h)
    if (c && keptDecor.indexOf(L0) < 0) unplaced.push({ layerId: L0.id, kind: 'user', label: label(L0), reason: 'clamped' })
    layers.push(c ?? L)
  }
  // F-09: tekst og bilder uten plass parkeres (`park:<rolle>:<n>`) og legges på ledig flate (place.ts); uten ledig
  // flate legges bilder bak teksten og tekst nederst. Ingenting slettes, og alt meldes.
  const grid = occupancy(built, m, layers)
  const grids = [grid, occupancy(built, m, layers, undefined, 'texts'), occupancy(built, m, layers, undefined, 'full'), occupancy(built, m, layers, undefined, 'empty')] as const
  const ks = Math.min(w / old.w, h / old.h)
  const bottomTexts: TextLayer[] = []
  const parkedTexts = extraTexts.map(({ L: O, role, n, sample }) => {
    let T: TextLayer = { ...O, rot: 0, ...(ks !== 1 ? { size: Math.max(8, O.size * ks), ls: (O.ls ?? 0) * ks } : {}) }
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
    if (kf < 1) T = { ...T, size: Math.max(8, Math.floor(T.size * kf * 0.98)), ls: (T.ls ?? 0) * kf }
    T = { ...T, align: 'center' }
    return { O, role, n, T, ob, recolor, ownColor, sample }
  })
  placeTexts(grids, parkedTexts.map((x) => x.T), m).forEach(({ layer: layer0, rect: spot, onImage }, i) => {
    let layer = layer0
    const { O, role, n, ob, recolor: recolor0, ownColor } = parkedTexts[i] as (typeof parkedTexts)[number]
    // på et helsides bilde: fargen layoutens egen tekst har der
    const recolor = onImage && spot && !ownColor ? (newText[0]?.color ?? '#ffffff') : recolor0
    if (recolor) layer = { ...layer, color: recolor }
    const T: TextLayer = spot ? { ...layer, x: (spot.x0 + spot.x1) / 2, y: (spot.y0 + spot.y1) / 2 } : layer
    if (spot) layers.push(T)
    else bottomTexts.push(T)
    slots[O.id] = `park:${role}:${n}`
    // grunnlaget følger plasseringens skalering og farge, så det ikke tolkes som brukerens egen endring når teksten
    // kommer tilbake i et felt
    if (ob) base[O.id] = { ...ob, ...(ob.size > 0 && T.size !== O.size ? { size: ob.size * (T.size / O.size) } : {}), ...(recolor && ob.color != null ? { color: recolor } : {}) }
    // en eksempeltekst forblir en eksempeltekst mens den er parkert
    if (parkedTexts[i]!.sample) base[O.id] = baseOf(T, true)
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
    const ti = layers.findIndex((L) => L.type === 'text')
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
  const doc: PdDoc = { ...built.doc, id: old.id, name: old.name, layers, created: old.created, updated: Date.now(), ...(old.back ? { back: old.back, side: 'front' as const } : {}), ...(old.bleed ? { bleed: old.bleed } : {}) }
  return { doc, info: { ...built.info, slots, base }, moved, unplaced, empty, replaced, newBinds }
}

/**
 * Ny layout for en side (samme eller nytt format): siden bygges på nytt fra tema + layout, og innholdet flyttes inn.
 * Tekstene er de samme (ikke skrevet om), bildene beholdes, og det som ikke får plass, beholdes og meldes.
 */
export function remapLayout(page: { stored: { doc: PdDoc }; layout?: PageLayout | null }, theme: Theme | null, layoutId: string, format: Pick<Format, 'w' | 'h'>, opt: RemapOpts = {}): RemapResult {
  const L = layoutById(layoutId)
  if (!L) throw new Error('layout')
  const old = page.stored.doc
  return remapInto(old, layoutOf(old, page.layout), buildPageFull(theme, L, format, undefined, opt.ident ?? undefined), opt)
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
  const next: PdDoc = { ...sch, layers: painted2.layers }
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
  const b0 = buildPageFull(theme, lay, doc, { texts }, ident ?? undefined)
  // felt brukeren har slettet på siden, kommer ikke tilbake
  const built: Built = { ...b0, doc: { ...b0.doc, layers: b0.doc.layers.filter((L) => { const k = b0.info.slots[L.id] ?? ''; return (k.startsWith('deco:') && !(keep && k === 'deco:kort')) || present.has(k) }) } }
  const live = new Set(built.doc.layers.map((L) => L.id))
  built.info = { ...b0.info, slots: Object.fromEntries(Object.entries(b0.info.slots).filter(([id]) => live.has(id))), base: Object.fromEntries(Object.entries(b0.info.base).filter(([id]) => live.has(id))) }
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
      // parkert tekst står der den stod, men får en lesbar farge
      const c = b?.color === O.color ? readable(O, doc.bg, theme, doc) : null
      if (b) base[id] = c ? { ...b, color: c } : b
      return c ? { ...O, color: c } : O
    }
    if (O === N) {
      if (decorChanged(O, b)) kept.push({ layerId: id, label: label(O), what: 'dekor' })
      return O
    }
    if (keep && key.startsWith('deco:mal:')) {
      if (b) base[id] = b
      return O
    }
    if (key.startsWith('deco:')) return { ...N, id } as PdLayer
    if (N.type === 'image' && O.type === 'image') {
      const sized = !!b && b.size > 0 && Math.abs(O.w - b.size) > 1
      if (!keep && !moved && !sized) return N
      if (b) base[id] = b
      if (moved || sized) kept.push({ layerId: id, label: label(O), what: moved ? 'plassering' : 'størrelse' })
      return O
    }
    if (N.type === 'text' && O.type === 'text') {
      // det layouten ikke bestemmer, følger teksten
      const T: TextLayer = { ...N, id }
      const from = O as unknown as Record<string, unknown>
      const to = T as unknown as Record<string, unknown>
      const own = b?.fmt != null && b.fmt !== textFmt(O)
      for (const k of ['rot', 'locked', 'hidden', 'lh', 'blend', 'blur', 'shadow', 'bar', 'barColor', 'barH', 'barW', 'barGap', 'arc', 'justify', 'jw', 'hl', ...(keep ? ['op'] : []), ...(own ? ['upper', 'strokeW', 'strokeC', 'shadows'] : [])]) {
        if (k in from) to[k] = from[k]
        else if (k !== 'op') delete to[k]
      }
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
  const { theme: _drop, under: _under, ...rest } = info
  return { doc: next, layout: { ...rest, themeId: theme.id, slots, base, ...(ident ? { under: 'own' as const } : {}) }, kept }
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
