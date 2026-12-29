import { carryCrop, type Dims } from '../../../shared/image/focus'
import { base, BASE_KEYS, layout } from './layouts'
import { clone, H, uid, W, type Doc, type ImageLayer, type Layer, type ParkKey } from './model'

/**
 * «Bytt oppsett» (S-T-01): det nye oppsettet `nd` tar over flaten, men ingenting brukeren har laget forsvinner.
 *
 * - Oppsettets lag (bakgrunnspynt, tomme felt, rollene) byttes. Et lag slettes bare når det er *bevist* at det kommer fra
 *   oppsettet: lag-ID-en står i `Doc.layoutSigs` (settes når malen lages og ved hvert bytte) og laget har fortsatt samme
 *   type, plassering og tekst. Eldre dokumenter uten `layoutSigs`: `opt.legacy` (bevist av kalleren: samme ID som i
 *   grunnoppsettet, eller én-til-én-treff mot dokumentets eget oppsett). En signatur alene sletter aldri noe. Et oppsettlag
 *   brukeren har flyttet, endret størrelse på eller skrevet om, regnes som brukerens og beholdes; en kopi (ny ID) likeså.
 * - Alle andre lag er brukerens (egne logoer, bilder, tekster, streker, former, lys, QR) og beholdes uendret – samme
 *   posisjon (også delvis utenfor lerretet) og omtrent samme plass i lagrekkefølgen mot oppsettets lag.
 * - Et bilde i et av oppsettets bildefelt (ID i `layoutSigs`) er et feltbilde også etter beskjæring, panorering og zoom.
 * - Bilder brukeren har lagt i oppsettets bildefelt, går til ledige felt i det nye oppsettet med beskjæring, justeringer,
 *   filtre og utsnitt (F-03: samme zoom og motivpunkt i kildebildet, `carryCrop`). Bilder uten ledig felt blir liggende
 *   der de var, markert `park: 'image'`, og settes inn igjen når et senere oppsett har et ledig felt.
 * - Personbilde, navn og tema går til rollene i det nye oppsettet. Mangler rollen, legges innholdet til side
 *   (`park`, samme prinsipp som Campaign Q-01): personbildet som en liten flis nederst til høyre (samme form, så utsnittet
 *   er uendret), navn/tema som tekst der de var. Neste oppsett med rollen setter dem inn igjen.
 *
 * Rent (endrer ikke `cur` eller `nd`).
 */

type Fit = Pick<ImageLayer, 'fit' | 'px' | 'py' | 'zoom'>

export interface SwapOpts {
  /** Naturlig størrelse på et lastet bilde (for motivpunktet); null = ukjent (utsnittet beholdes som andeler). */
  dims?: ((src: string) => Dims | null | undefined) | null
  /**
   * Lag i kjente oppsett, etter signatur (`sigOf`): gjenkjenner oppsettets lag i eldre dokumenter uten merking, og gir
   * bildefeltets standardutsnitt (null for andre lag), så et urørt utsnitt ikke regnes som brukerens.
   */
  known?: ReadonlyMap<string, Fit | null> | null
  /** Eldre dokument uten `layoutSigs`: lag som er bevist å komme fra dokumentets eget oppsett (lag-ID → signatur). */
  legacy?: Readonly<Record<string, string>> | null
  /** Kategorienes egne grunnoppsett (for `legacySigs` når `legacy` ikke er gitt). */
  bases?: readonly Doc[] | null
}

export interface SwapReport {
  /** Brukerlag som er beholdt (ikke del av oppsettet). */
  kept: number
  /** Bilder fra bildefelt som er satt inn i et felt i det nye oppsettet. */
  placed: number
  /** Bilder fra bildefelt som ikke fikk felt (lagt til side der de var). */
  parkedImages: number
  /** Personbilde/navn/tema som er lagt til side fordi det nye oppsettet mangler rollen. */
  parkedRoles: ('person' | 'name' | 'theme')[]
  /** Innhold som var lagt til side og nå er satt inn igjen. */
  restored: ParkKey[]
}

/** Signatur for å gjenkjenne et lag fra et oppsett: type, plassering, størrelse (og tekst). */
export function sigOf(l: Layer): string {
  const r = (v: number) => Math.round(+v || 0)
  return [l.type, r(l.x), r(l.y), r(l.w), r(l.h), l.type === 'text' ? String(l.text ?? '') : ''].join('|')
}

/** Den synlige delen av kildebildet etter beskjæring (cT/cB/cL/cR), samme regel som `drawFit` i render.ts. */
export function croppedDims(img: Dims, cr: Partial<Pick<ImageLayer, 'cT' | 'cB' | 'cL' | 'cR'>>): Dims {
  const c = (v: number | undefined) => Math.max(0, Math.min(0.95, +(v ?? 0) || 0))
  const cl = c(cr.cL)
  const ct = c(cr.cT)
  const crr = Math.min(c(cr.cR), 0.95 - cl)
  const cb = Math.min(c(cr.cB), 0.95 - ct)
  return { w: img.w * (1 - cl - crr), h: img.h * (1 - ct - cb) }
}

/** Bildets egne innstillinger som følger bildet til et nytt felt. */
const OWN = ['src', 'orig', 'cT', 'cB', 'cL', 'cR', 'bri', 'con', 'sat', 'adj', 'filters', 'tint', 'flip'] as const

const near = (a: number, b: number) => Math.abs((+a || 0) - (+b || 0)) < 0.005
const r6 = (v: number) => Math.round(v * 1e6) / 1e6

/**
 * Har brukeren endret utsnittet? Mot feltets standard `d` når den er kjent; ellers regnes «Vis hele» (forankring er
 * oppsettets design) og midtstilt zoom 1 som urørt.
 */
function touched(o: ImageLayer, d: Fit | null): boolean {
  if (!d && o.fit === 'contain') return false
  const ref = d ?? { fit: o.fit, px: 0.5, py: 0.5, zoom: 1 }
  return !(o.fit === ref.fit && near(o.px, ref.px) && near(o.py, ref.py) && near(o.zoom || 1, ref.zoom || 1))
}

/**
 * Bildet `o` inn i feltet `n` (samme lag-ID som feltet): bildet og dets egne innstillinger. Utsnittet følger med når
 * brukeren har endret det (`d` = det gamle feltets standard): samme zoom og motivpunkt i det nye feltet (F-03).
 */
function intoField(o: ImageLayer, n: ImageLayer, d: Fit | null, opt: SwapOpts): ImageLayer {
  const out = { ...n } as ImageLayer
  for (const k of OWN) if (o[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = clone(o[k])
  out.focus = null
  if (!touched(o, d)) return out
  out.fit = o.fit
  out.zoom = o.zoom
  out.px = o.px
  out.py = o.py
  out.focus = o.focus ?? null
  const nat = o.src && opt.dims ? opt.dims(o.src) : null
  if (o.fit !== 'cover' || !nat || !(nat.w > 0 && nat.h > 0)) return out
  const src = croppedDims(nat, o)
  const pc = (v: number) => Math.max(-1, Math.min(1, (+v || 0) * 2 - 1))
  const c = carryCrop({ src: o.src, w: o.w, h: o.h, cz: o.zoom || 1, cx: pc(o.px), cy: pc(o.py), srcW: src.w, srcH: src.h, focus: o.focus ?? null }, { w: n.w, h: n.h }, null)
  out.px = r6((c.cx + 1) / 2)
  out.py = r6((c.cy + 1) / 2)
  out.focus = c.focus ?? null
  return out
}

/**
 * Eldre dokument uten `layoutSigs`: lagene som bevislig kommer fra dokumentets EGET oppsett (lag-ID → signatur).
 * - Grunnoppsettets lag har faste ID-er (b0 …): samme ID og samme signatur som laget i et grunnoppsett (`bases` +
 *   de innebygde).
 * - Standardoppsett (`cur.lay`): én-til-én mot oppsettets lag, i lagrekkefølge (et innlimt duplikat ligger over
 *   originalen og blir derfor ikke tatt). «Kategori …» byttes med kategorinavnet når malen lages, så der kreves samme
 *   ramme og samme tekst etter «Kategori».
 * Ellers ingenting: da slettes ingen lag (de blir liggende som brukerens).
 */
export function legacySigs(cur: Pick<Doc, 'layers' | 'lay'>, bases: readonly Doc[] = []): Record<string, string> {
  const out: Record<string, string> = {}
  const docs = [...BASE_KEYS.map((k) => base(k)), ...bases]
  for (const l of cur.layers) {
    if (!/^b\d+$/.test(l.id)) continue
    const k = sigOf(l)
    if (docs.some((d) => d.layers.some((m) => m.id === l.id && sigOf(m) === k))) out[l.id] = k
  }
  if (cur.lay) {
    const geo = (l: Layer) => sigOf({ ...l, text: '' } as Layer)
    for (const m of layout(cur.lay).layers) {
      const cat = m.type === 'text' && String(m.text).startsWith('Kategori')
      const rest = cat ? String((m as { text: string }).text).slice(8) : ''
      const hit = cur.layers.find((l) => {
        if (l.id in out || l.type !== m.type) return false
        if (!cat) return sigOf(l) === sigOf(m)
        const t = String((l as { text?: string }).text ?? '')
        return geo(l) === geo(m) && t.endsWith(rest) && t.length > rest.length
      })
      if (hit) out[hit.id] = sigOf(hit)
    }
  }
  return out
}

/** `layoutSigs` for et dokument som akkurat er laget fra et oppsett: alle lagene hører til oppsettet. */
export function sigsOf(d: Pick<Doc, 'layers'>): Record<string, string> {
  return Object.fromEntries(d.layers.map((l) => [l.id, sigOf(l)]))
}

/** Personbildet som liten flis nederst til høyre (samme form som feltet, så utsnittet er det samme). */
function tile(o: ImageLayer): ImageLayer {
  const k = Math.min(1, 360 / Math.max(o.w, o.h, 1))
  const w = Math.round(o.w * k)
  const h = Math.round(o.h * k)
  return { ...o, role: null, park: 'person', rot: 0, w, h, x: W - 40 - w, y: H - 40 - h }
}

export function swapLayout(cur: Doc, ndIn: Doc, opt: SwapOpts = {}): { doc: Pick<Doc, 'bg' | 'vig' | 'layers' | 'lay' | 'slots'> & { layoutSigs: Record<string, string> }; report: SwapReport } {
  const nd = clone(ndIn)
  const report: SwapReport = { kept: 0, placed: 0, parkedImages: 0, parkedRoles: [], restored: [] }
  const ls: Readonly<Record<string, string>> = cur.layoutSigs ?? opt.legacy ?? legacySigs(cur, opt.bases ?? [])
  const inLayout = (l: Layer): boolean => Object.prototype.hasOwnProperty.call(ls, l.id)
  const isLayout = (l: Layer): boolean => inLayout(l) && ls[l.id] === sigOf(l)
  const own = (src: string | null | undefined) => !!src && !src.startsWith('asset:')
  // feltets standardutsnitt: fra feltets opprinnelige signatur (også når bildet er beskåret og rammen endret)
  const def = (l: Layer): Fit | null => opt.known?.get(inLayout(l) ? (ls[l.id] as string) : sigOf(l)) ?? null

  // det gamle dokumentet sortert
  let person: ImageLayer | null = null
  const parkedPersons: ImageLayer[] = []
  const roleText: Partial<Record<'name' | 'theme', Layer>> = {}
  const parkedTexts: Record<'name' | 'theme', Layer[]> = { name: [], theme: [] }
  const fieldImgs: { L: ImageLayer; parked: boolean }[] = []
  const user: Layer[] = []
  for (const l of cur.layers) {
    if (l.role === 'person') {
      if (l.type === 'image' && own(l.src)) person = l
    } else if (l.role === 'name' || l.role === 'theme') {
      roleText[l.role] = l
    } else if (l.park === 'person' && l.type === 'image') {
      parkedPersons.push(l)
    } else if ((l.park === 'name' || l.park === 'theme') && l.type === 'text') {
      parkedTexts[l.park].push(l)
    } else if (l.type === 'image' && own(l.src) && (l.park === 'image' || inLayout(l))) {
      fieldImgs.push({ L: l, parked: l.park === 'image' })
    } else if (!isLayout(l)) {
      user.push(l)
    }
  }

  // det nye oppsettet: alle lag merkes som oppsettets
  const layers: Layer[] = nd.layers.map((l) => ({ ...l, park: null }))
  const idx = (r: string) => layers.findIndex((l) => l.role === r)
  const extra: Layer[] = []

  // person
  // det sist lagt til side står først (flisen legges foran eldre)
  const parkedPerson = parkedPersons[0] ?? null
  const pSrc = person ?? parkedPerson
  const pi = idx('person')
  for (const q of parkedPersons) if (q !== parkedPerson) extra.push(q)
  if (pSrc) {
    const N = layers[pi]
    if (pi >= 0 && N?.type === 'image') {
      // en flis som var lagt til side har feltets utsnitt (samme form): standarden er da ukjent
      layers[pi] = { ...intoField(pSrc, N, person ? def(person) : null, opt), role: 'person', park: null }
      if (!person) report.restored.push('person')
    } else if (person) {
      extra.unshift(tile(person))
      report.parkedRoles.push('person')
    } else if (parkedPerson) extra.push(parkedPerson)
    // et nytt personbilde er lagt inn etter at det forrige ble lagt til side: det gamle blir liggende (ikke borte)
    if (person && parkedPerson) extra.push(parkedPerson)
  }
  // navn og tema
  for (const r of ['name', 'theme'] as const) {
    const a = roleText[r]
    const pts = parkedTexts[r]
    const src = a && a.type === 'text' && String(a.text || '').trim() ? a : pts[0]
    const i = idx(r)
    const b = layers[i]
    if (src && src.type === 'text' && i >= 0 && b?.type === 'text') {
      if (String(src.text || '').trim()) layers[i] = { ...b, text: src.text }
      if (src === pts[0]) report.restored.push(r)
    } else if (src && src.type === 'text' && String(src.text || '').trim()) {
      extra.push({ ...src, role: null, park: r })
      if (src === a) report.parkedRoles.push(r)
    }
    // tekst som var lagt til side og ikke er brukt nå (rollen har fått ny tekst): blir liggende
    for (const pt of pts) if (pt !== src) extra.push(pt)
  }
  // bilder fra bildefeltene til ledige felt (først de som stod i felt, så de som var lagt til side)
  const free = layers.map((l, i) => ({ l, i })).filter(({ l }) => l.type === 'image' && !l.role && !l.src)
  const queue = [...fieldImgs.filter((f) => !f.parked), ...fieldImgs.filter((f) => f.parked)]
  queue.forEach(({ L: o, parked }, k) => {
    const f = free[k]
    if (f && f.l.type === 'image') {
      layers[f.i] = { ...intoField(o, f.l, parked ? null : def(o), opt), park: null }
      report.placed++
      if (parked) report.restored.push('image')
    } else {
      extra.push({ ...o, role: null, park: 'image' })
      if (!parked) report.parkedImages++
    }
  })
  // brukerlag: uendret (samme posisjon), og omtrent samme plass i lagrekkefølgen: andelen av de øvrige lagene som lå
  // under laget før, gir plassen blant det nye oppsettets lag (nederst forblir nederst, øverst forblir øverst)
  report.kept = user.length
  const userIds = new Set(user.map((l) => l.id))
  const others = cur.layers.length - user.length
  const frac = new Map<string, number>()
  let below = 0
  for (const l of cur.layers) {
    if (userIds.has(l.id)) frac.set(l.id, others ? below / others : 1)
    else below++
  }
  // samme ID som et lag i det nye oppsettet (f.eks. grunnoppsettets b0 …): ny ID, og lenkene følger med
  const taken = new Set(layers.map((l) => l.id))
  const ren = new Map<string, string>()
  const fresh = (l: Layer): Layer => {
    if (!taken.has(l.id)) return l
    const id = uid()
    ren.set(l.id, id)
    return { ...l, id }
  }
  const at = new Map<number, Layer[]>()
  for (const l of user) {
    const pos = Math.round((frac.get(l.id) ?? 1) * layers.length)
    at.set(pos, [...(at.get(pos) ?? []), fresh(l)])
  }
  const merged: Layer[] = []
  for (let i = 0; i <= layers.length; i++) {
    merged.push(...(at.get(i) ?? []))
    if (i < layers.length) merged.push(layers[i] as Layer)
  }
  // det som er lagt til side, øverst (synlig)
  const all = [...merged, ...extra.map(fresh)].map((l) => (l.link && ren.has(l.link) ? { ...l, link: ren.get(l.link) as string } : l))
  const ids = new Set(all.map((l) => l.id))
  const out = all.map((l) => (l.link && !ids.has(l.link) ? { ...l, link: null } : l))
  const layoutSigs = Object.fromEntries(layers.map((l) => [l.id, sigOf(l)]))
  return { doc: { bg: nd.bg, vig: nd.vig, layers: out, layoutSigs, ...(nd.lay ? { lay: nd.lay } : {}), ...(nd.slots ? { slots: nd.slots } : {}) }, report }
}
