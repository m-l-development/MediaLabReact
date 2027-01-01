/**
 * Motion design – stiler, oppsett og ordtakt for undertekster. Rene funksjoner (tegningen ligger i render.ts).
 *
 * Alt her er tillegg: mangler feltene under i prosjektet, tegnes undertekstene nøyaktig som før (`plainSubs`).
 * Ord og linjer per skjermbilde regnes ut når bildet tegnes. Undertekstene i prosjektet (og i .srt) er hele setninger,
 * så valgene kan endres fram og tilbake uten at tekst eller tider går tapt.
 */
import type { Sub, SubAt, SubStyle } from './model'

/** Hvordan ordet som sies, merkes. `color` er «Ord for ord» fra før. */
export const MARKS = ['color', 'box', 'fill', 'under', 'grow', 'build', 'dim'] as const
export type Mark = (typeof MARKS)[number]
export const SUBANIMS = ['fade', 'pop', 'rise'] as const
export const SUBSHADOWS = ['none', 'hard', 'glow'] as const

type Extra = Partial<Omit<SubStyle, 'mode' | 'hl' | 'size' | 'color' | 'bgOn' | 'bg' | 'bgA' | 'pos' | 'font' | 'weight' | 'upper'>>

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const HEX = /^#[0-9a-f]{3,8}$/i
const within = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined)
const pick = <T extends string>(v: unknown, l: readonly T[]): T | undefined => ((l as readonly unknown[]).includes(v) ? (v as T) : undefined)
const ALIGN = ['left', 'center', 'right'] as const

/** De valgfrie feltene i undertekststilen fra lagrede data. Felt som mangler eller er ugyldige, tas ikke med. */
export function cleanSubExtra(v: unknown): Extra {
  if (!isRec(v)) return {}
  const int = (x: unknown, hi: number) => { const n = within(x, 0, hi); return n ? Math.round(n) : undefined }
  const o: Record<string, unknown> = {
    look: typeof v.look === 'string' && /^[a-z0-9]{1,20}$/.test(v.look) ? v.look : undefined,
    x: within(v.x, 0, 1), y: within(v.y, 0, 1), align: pick(v.align, ALIGN), maxW: within(v.maxW, 0.2, 0.96),
    words: int(v.words, 12), lines: int(v.lines, 4), mark: pick(v.mark, MARKS), hlText: typeof v.hlText === 'string' && HEX.test(v.hlText) ? v.hlText : undefined,
    stroke: within(v.stroke, 0, 30) || undefined, strokeColor: typeof v.strokeColor === 'string' && HEX.test(v.strokeColor) ? v.strokeColor : undefined,
    shadow: pick(v.shadow, SUBSHADOWS), box: v.box === 'block' ? 'block' : undefined, anim: pick(v.anim, SUBANIMS),
    lh: within(v.lh, 0.8, 2), fillW: v.fillW === true ? true : undefined, italic: v.italic === true ? true : undefined,
  }
  return Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined)) as Extra
}

/** Egen plassering og ordtider på én undertekst. */
export function cleanSubItem(v: Record<string, unknown>): { w?: number[]; at?: SubAt } {
  const a = v.at
  const at = isRec(a) && within(a.x, 0, 1) !== undefined && within(a.y, 0, 1) !== undefined
    ? { pos: pick(a.pos, ['top', 'center', 'bottom'] as const) ?? 'bottom', x: within(a.x, 0, 1) as number, y: within(a.y, 0, 1) as number, align: pick(a.align, ALIGN) ?? 'center' }
    : null
  const w = Array.isArray(v.w) && v.w.length > 0 && v.w.length <= 300 && v.w.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v.w as number[]).map((n) => Math.min(50, Math.max(-50, n))) : null
  return { ...(w ? { w } : {}), ...(at ? { at } : {}) }
}

const EXTRA = ['look', 'x', 'y', 'align', 'maxW', 'words', 'lines', 'mark', 'hlText', 'stroke', 'strokeColor', 'shadow', 'box', 'anim', 'lh', 'fillW', 'italic'] as const

/** Ingen av de nye valgene er brukt: underteksten tegnes som før. */
export function plainSubs(st: SubStyle, sub: Sub): boolean {
  return !sub.at && !(sub.w && st.mode === 'words') && EXTRA.every((k) => st[k] === undefined)
}

/* ---------- plassering ---------- */

/** Ankeret: `pos` sier om `y` er øvre kant, midten eller nedre kant av teksten, og `align` det samme for `x`. */
export function subAt(st: SubStyle, sub?: Sub | null): SubAt {
  if (sub?.at) return sub.at
  const align = st.align ?? pick(st.textStyle?.alignH, ALIGN) ?? 'center'
  return { pos: st.pos, align, x: st.x ?? (align === 'left' ? 0.07 : align === 'right' ? 0.93 : 0.5), y: st.y ?? (st.pos === 'top' ? 0.1 : st.pos === 'center' ? 0.5 : 0.9) }
}

/** De ni faste plassene. */
export const SUB_PLACES: readonly (readonly [string, SubAt])[] = (['top', 'center', 'bottom'] as const).flatMap((pos, r) =>
  ALIGN.map((align, k): readonly [string, SubAt] => [`${'tmb'[r]}${'lcr'[k]}`, { pos, align, x: [0.07, 0.5, 0.93][k] as number, y: [0.1, 0.5, 0.9][r] as number }]))

/* ---------- ord og tid ---------- */

export const wordsIn = (s: string): string[] => s.split(/\s+/).filter(Boolean)

/** Anslått start for hvert ord (0–1) når talen ikke er målt: lange ord og ord med tegn etter seg varer lengre. */
function guess(words: readonly string[]): number[] {
  const len = words.map((w) => 2 + w.length + (/[.!?…]$/.test(w) ? 4 : /[,;:–-]$/.test(w) ? 2 : 0))
  const sum = len.reduce((a, b) => a + b, 0) || 1
  let at = 0
  return len.map((l) => { const s = at / sum; at += l; return s })
}

/** Start for hvert ord som andel av undertekstens tid: målt av AI-en når det finnes, ellers anslått. */
export function wordStarts(sub: Sub, words: readonly string[]): number[] {
  return sub.w && sub.w.length === words.length ? sub.w : guess(words)
}

/** Ordet som sies ved `t`, og hvor langt ut i ordet talen er (0–1). */
export function wordAt(starts: readonly number[], sub: Sub, t: number): { i: number; k: number } {
  const f = (t - sub.start) / Math.max(0.01, sub.end - sub.start)
  let i = 0
  while (i + 1 < starts.length && (starts[i + 1] as number) <= f) i++
  const a = starts[i] ?? 0
  const b = Math.max(a + 1e-4, starts[i + 1] ?? 1)
  return { i, k: Math.min(1, Math.max(0, (f - a) / (b - a))) }
}

/** Ny start eller slutt: ordene beholder tiden sin i videoen (flyttes hele underteksten, følger ordene med). */
export function retime(s: Sub, p: { start?: number; end?: number }): Sub {
  const n = { ...s, ...p }
  const d0 = s.end - s.start
  const d1 = n.end - n.start
  if (!s.w || Math.abs(d1 - d0) < 1e-6 || d1 <= 0) return n
  return { ...n, w: s.w.map((f) => (s.start + f * d0 - n.start) / d1) }
}

/** Rettet tekst: ord som er uendret i begynnelsen og slutten, beholder tiden; resten fordeles imellom. */
export function retext(s: Sub, text: string): Sub {
  const n = { ...s, text }
  const a = wordsIn(s.text)
  const b = wordsIn(text)
  // er antallet ord et annet enn det som er målt (f.eks. mens hele teksten skrives på nytt), anslås tidene imens
  if (!s.w || s.w.length !== a.length || !b.length) return n
  if (a.length === b.length) return n
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let q = 0
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
  const w = s.w
  const mid = b.slice(p, b.length - q)
  const from = p < a.length ? (w[p] as number) : Math.min(1, ((w[a.length - 1] as number) + 1) / 2)
  const to = q ? (w[a.length - q] as number) : 1
  // ingen ord igjen å ta tid fra: de nye ordene får siste del av ordet foran
  const lo = mid.length && to - from < 1e-6 && p ? ((w[p - 1] as number) + to) / 2 : from
  return { ...n, w: [...w.slice(0, p), ...guess(mid).map((g) => lo + g * (to - lo)), ...w.slice(a.length - q)] }
}

/** Deler en undertekst ved `t`. Med målte ord går hvert ord til sin del; uten beholder begge delene hele teksten (som før). */
export function cutSub(s: Sub, t: number): [Partial<Sub>, Partial<Sub>] {
  const words = wordsIn(s.text)
  if (!s.w || s.w.length !== words.length) return [{}, {}]
  const f = (t - s.start) / (s.end - s.start)
  const n = s.w.filter((x) => x < f).length
  const a = retime(s, { end: t }).w as number[]
  const b = retime(s, { start: t }).w as number[]
  if (!n || n === words.length) return [{ w: a }, { w: b }]
  return [{ text: words.slice(0, n).join(' '), w: a.slice(0, n) }, { text: words.slice(n).join(' '), w: b.slice(n) }]
}

/* ---------- ord og linjer på skjermen ---------- */

export interface Page { /** Nummeret til det første ordet. */ from: number; lines: string[][] }

/** Deler ordene i nøyaktig `k` linjer som er så like lange som mulig. */
export function balance(words: readonly string[], k: number, width: (s: string) => number): string[][] {
  const n = words.length
  if (k <= 1 || n <= 1) return [[...words]]
  const K = Math.min(k, n)
  const W = (i: number, j: number) => width(words.slice(i, j).join(' '))
  // best[l][j] = minste mulige lengste linje når de j første ordene står på l linjer
  const best: number[][] = Array.from({ length: K + 1 }, () => new Array<number>(n + 1).fill(Infinity))
  const cut: number[][] = Array.from({ length: K + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let j = 1; j <= n; j++) (best[1] as number[])[j] = W(0, j)
  for (let l = 2; l <= K; l++) for (let j = l; j <= n; j++) for (let i = l - 1; i < j; i++) {
    const v = Math.max((best[l - 1] as number[])[i] as number, W(i, j))
    if (v < ((best[l] as number[])[j] as number)) { (best[l] as number[])[j] = v; (cut[l] as number[])[j] = i }
  }
  const out: string[][] = []
  for (let l = K, j = n; l >= 1; l--) {
    const i = l === 1 ? 0 : ((cut[l] as number[])[j] as number)
    out.unshift(words.slice(i, j))
    j = i
  }
  return out
}

/** Antall linjer ordene trenger når linjene fylles fra starten. */
function need(words: readonly string[], maxW: number, width: (s: string) => number): number {
  let n = 1
  let line = ''
  for (const w of words) {
    const t = line ? `${line} ${w}` : w
    if (line && width(t) > maxW) { n++; line = w } else line = t
  }
  return n
}

/**
 * Skjermbildene underteksten vises i. `words` = høyst så mange ord samtidig, `lines` = så mange linjer. Begge 0 =
 * hele underteksten med linjeskift der det trengs (som før). Et skjermbilde slutter helst der en setning slutter.
 */
export function pagesOf(text: string, o: { words: number; lines: number }, maxW: number, width: (s: string) => number): Page[] {
  if (!o.words && !o.lines) {
    const lines: string[][] = []
    for (const para of text.split('\n')) {
      let cur: string[] = []
      for (const w of wordsIn(para)) {
        if (cur.length && width([...cur, w].join(' ')) > maxW) { lines.push(cur); cur = [] }
        cur.push(w)
      }
      if (cur.length) lines.push(cur)
    }
    return lines.length ? [{ from: 0, lines }] : []
  }
  const all = wordsIn(text)
  const maxLines = o.lines || Infinity
  const pages: string[][] = []
  let cur: string[] = []
  let ends = false
  for (const w of all) {
    const full = cur.length > 0 && ((o.words > 0 && cur.length >= o.words) || need([...cur, w], maxW, width) > maxLines)
    if (full || (ends && o.words > 0)) {
      pages.push(cur)
      cur = []
    }
    cur.push(w)
    // et komma er også et godt sted å bytte, når skjermbildet allerede er halvfullt
    ends = /[.!?…]["»”)]*$/.test(w) || (/[,;:]$/.test(w) && cur.length >= 2 && cur.length * 2 >= o.words)
  }
  if (cur.length) pages.push(cur)
  // ett ord alene til slutt: del jevnere med skjermbildet foran (men ikke over et tegn)
  for (let i = pages.length - 1; i > 0; i--) {
    const a = pages[i - 1] as string[]
    const b = pages[i] as string[]
    if (b.length === 1 && a.length > 2 && !/[.!?…,;:]["»”)]*$/.test(a[a.length - 1] as string)) b.unshift(a.pop() as string)
  }
  let from = 0
  return pages.map((ws) => {
    const min = need(ws, maxW, width)
    const k = o.lines ? (o.words ? Math.max(min, Math.min(o.lines, ws.length)) : min) : min
    const p = { from, lines: balance(ws, k, width) }
    from += ws.length
    return p
  })
}

/** Skjermbildet som vises når ord nummer `i` sies. */
export const pageOf = (pages: readonly Page[], i: number): number => {
  let k = 0
  while (k + 1 < pages.length && (pages[k + 1] as Page).from <= i) k++
  return k
}

/* ---------- ferdige stiler ---------- */

export interface SubLook { k: string; name: string; group: 'classic' | 'modern'; st: Partial<SubStyle> }

/** `vanlig` er standard og som før. Resten er forslag som kan endres fritt etterpå. */
export const SUBLOOKS: readonly SubLook[] = [
  { k: 'vanlig', name: 'Vanlig', group: 'classic', st: {} },
  { k: 'film', name: 'Film', group: 'classic', st: { bgOn: false, size: 50, weight: 500, lines: 2, stroke: 5, strokeColor: '#000000', maxW: 0.76 } },
  { k: 'gul', name: 'Klassisk gul', group: 'classic', st: { bgOn: false, color: '#ffe04a', size: 52, weight: 700, lines: 2, stroke: 10, strokeColor: '#000000', maxW: 0.76 } },
  { k: 'boks', name: 'Hvit boks', group: 'classic', st: { bg: '#ffffff', bgA: 1, color: '#111111', box: 'block', size: 46, weight: 600, lines: 2, maxW: 0.7 } },
  { k: 'elegant', name: 'Elegant', group: 'classic', st: { bgOn: false, font: 'Playfair Display', weight: 500, size: 60, lines: 2, anim: 'fade', maxW: 0.74, lh: 1.28 } },
  { k: 'skrive', name: 'Skrivemaskin', group: 'classic', st: { font: 'Courier Prime', weight: 700, bgA: 0.85, size: 44, mode: 'words', mark: 'build', hl: '#ffffff', align: 'left', lines: 2, maxW: 0.7 } },
  { k: 'markert', name: 'Markert ord', group: 'modern', st: { bgOn: false, font: 'Montserrat', weight: 800, size: 78, mode: 'words', mark: 'box', hl: '#d7263d', hlText: '#ffffff', words: 5, lines: 2, stroke: 8, strokeColor: '#000000', maxW: 0.84 } },
  { k: 'karaoke', name: 'Karaoke', group: 'modern', st: { bgOn: false, font: 'Montserrat', weight: 800, size: 70, mode: 'words', mark: 'fill', hl: '#ffd23f', lines: 2, stroke: 10, strokeColor: '#000000', maxW: 0.8 } },
  { k: 'store', name: 'Store ord', group: 'modern', st: { bgOn: false, font: 'Montserrat', weight: 900, size: 130, upper: true, mode: 'words', mark: 'color', hl: '#ffd23f', words: 3, lines: 2, stroke: 10, strokeColor: '#000000', pos: 'center', anim: 'pop', maxW: 0.9, lh: 1.08 } },
  { k: 'ettord', name: 'Ett ord om gangen', group: 'modern', st: { bgOn: false, font: 'Anton', weight: 400, size: 240, upper: true, words: 1, lines: 1, pos: 'center', anim: 'pop', shadow: 'hard', maxW: 0.9 } },
  { k: 'plakat', name: 'Plakat', group: 'modern', st: { bgOn: false, font: 'Anton', weight: 400, size: 130, upper: true, mode: 'words', mark: 'color', hl: '#ffd23f', words: 6, lines: 3, fillW: true, pos: 'center', maxW: 0.5, lh: 1.12, anim: 'fade' } },
  { k: 'bak', name: 'Bak personen', group: 'modern', st: { behind: true, bgOn: false, font: 'Anton', weight: 400, size: 230, upper: true, words: 2, lines: 1, fillW: true, pos: 'center', x: 0.5, y: 0.39, maxW: 0.92, anim: 'pop' } },
  { k: 'bygges', name: 'Ordene kommer', group: 'modern', st: { bgOn: false, font: 'Archivo', weight: 800, size: 84, mode: 'words', mark: 'build', hl: '#ffffff', words: 8, lines: 3, align: 'left', maxW: 0.6, lh: 1.12 } },
]

/** Stilen brukt på undertekstene: alt utseende byttes, og `vanlig` er nøyaktig standarden. */
export function withLook(base: SubStyle, k: string): SubStyle {
  const l = SUBLOOKS.find((x) => x.k === k)
  return !l || l.k === 'vanlig' ? { ...base } : { ...base, ...l.st, look: l.k }
}

/* ---------- AI: ord til undertekster ---------- */

export interface SpokenWord { text: string; start: number; end: number }

/** Setter ordene fra talegjenkjenningen sammen til undertekster på høyst 84 tegn, delt ved setninger og pauser. */
export function subsFromWords(list: readonly SpokenWord[], id: () => string): Sub[] {
  const groups: SpokenWord[][] = []
  let cur: SpokenWord[] = []
  let chars = 0
  let last = 0
  for (const x of list) {
    // «ord» uten mellomrom (tegn for seg selv) hører til ordet foran
    const text = x.text.trim()
    if (!text) continue
    if (!/[\p{L}\p{N}]/u.test(text) && cur.length) {
      const p = cur[cur.length - 1] as SpokenWord
      cur[cur.length - 1] = { ...p, text: p.text + text }
      continue
    }
    const start = Math.max(last, x.start)
    const end = Math.max(start + 0.02, x.end)
    const p = cur[cur.length - 1]
    if (p && (chars + text.length + 1 > 84 || start - p.end > 0.9 || (/[.!?…]$/.test(p.text) && chars > 12))) {
      groups.push(cur)
      cur = []
      chars = 0
    }
    // et «ord» med mellomrom inni ville gitt feil antall tider
    for (const part of wordsIn(text)) cur.push({ text: part, start, end })
    chars += text.length + 1
    last = start
  }
  if (cur.length) groups.push(cur)
  return groups.map((g, i) => {
    const s = (g[0] as SpokenWord).start
    const next = (groups[i + 1]?.[0] as SpokenWord | undefined)?.start ?? Infinity
    const e = Math.max(s + 0.3, Math.min(next, (g[g.length - 1] as SpokenWord).end + 0.25))
    return { id: id(), start: s, end: e, text: g.map((x) => x.text).join(' '), w: g.map((x) => Math.round(((x.start - s) / (e - s)) * 1e4) / 1e4) }
  })
}
