/** Finner pauser i tale og fjerner dem fra klippet. Bare tidslinjen endres; filen er urørt, og «Angre» gir alt tilbake. */
import { cdBefore, withKf } from './edit'
import { scaleKeys, type Keys } from './kf'
import { ENV_HZ, type Envelope } from './long'
import { layout, ovDur, uid, type MediaClip, type Music, type Placed, type Project } from './model'

export interface PauseOpts {
  /** Korteste pause som fjernes (sekunder). */
  min: number
  /** 0 = bare helt stille partier, 1 = også partier med svak lyd. */
  sens: number
}
export const PAUSE_STD: PauseOpts = { min: 1, sens: 0.4 }
/** Så mye stillhet står igjen på hver side av talen, så ordene ikke kuttes. */
const PAD = 0.2

/** Pausene i [a, b) av filen, som [start, slutt] i sekunder. null = ingen tydelig forskjell på tale og stillhet. */
export function findPauses(e: Envelope, a: number, b: number, o: PauseOpts): [number, number][] | null {
  const i0 = Math.max(0, Math.floor(a * ENV_HZ))
  const i1 = Math.min(e.rms.length, Math.ceil(b * ENV_HZ))
  const n = i1 - i0
  if (n < ENV_HZ) return null
  const db = new Float32Array(n)
  for (let i = 0; i < n; i++) db[i] = 20 * Math.log10(Math.max(1e-5, e.rms[i0 + i] as number))
  const sorted = db.slice().sort()
  const at = (q: number) => sorted[Math.min(n - 1, Math.floor(q * n))] as number
  const speech = at(0.95)
  // støygulvet: det stilleste i opptaket, men ikke lavere enn 60 dB under talen (digital stillhet mellom klipp)
  const floor = Math.max(at(0.02), speech - 60)
  if (speech - floor < 10) return null
  const lim = floor + (speech - floor) * (0.15 + 0.4 * Math.max(0, Math.min(1, o.sens)))
  const out: [number, number][] = []
  const push = (s: number, t: number) => {
    // helt i starten og slutten trengs luften bare på den siden talen er
    const x = s === 0 ? a : (i0 + s) / ENV_HZ + PAD
    const y = t === n ? b : (i0 + t) / ENV_HZ - PAD
    if ((t - s) / ENV_HZ >= o.min && y - x > 0.1) out.push([Math.max(a, x), Math.min(b, y)])
  }
  let s = -1
  let loud = 0
  for (let i = 0; i <= n; i++) {
    const quiet = i < n && (db[i] as number) < lim
    if (quiet) {
      if (s < 0) s = i
      loud = 0
    } else if (s >= 0) {
      // et kort smell (host, klikk under 0,06 s) avslutter ikke pausen
      if (i < n && ++loud <= 3) continue
      push(s, i < n ? i - loud + 1 : n - loud)
      s = -1
      loud = 0
    }
  }
  return out
}

export const pauseSum = (list: readonly (readonly [number, number])[]): number => list.reduce((x, [a, b]) => x + b - a, 0)

/** Delene av [a, b) som står igjen (biter under 0,1 s forsvinner). */
function keep(a: number, b: number, cuts: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = []
  let x = a
  for (const [s, t] of cuts) {
    if (t <= x || s >= b) continue
    if (s - x > 0.1) out.push([x, s])
    x = Math.max(x, t)
  }
  if (b - x > 0.1) out.push([x, b])
  return out
}

/** Myk kant i skjøtene, så de ikke klikker. */
const SOFT = 0.02

/**
 * Fjerner pausene fra et videoklipp på hovedsporet eller et lydspor. Etter et kutt på hovedsporet flyttes tekster, overlegg,
 * undertekster og markører like mye som bildet. Lydspor på egne spor flyttes ikke av kutt i videoen, og omvendt.
 */
export function cutPauses(p: Project, kind: 'clip' | 'music', id: string, cuts: readonly [number, number][]): Project | null {
  if (!cuts.length) return null
  if (kind === 'music') {
    const m = p.music.find((x) => x.id === id)
    if (!m || m.loop) return null
    const parts = keep(m.in, m.out, cuts)
    if (!parts.length) return null
    let at = m.start
    const list: Music[] = parts.map(([a, b], i) => {
      const r: Music = { ...m, id: i ? uid('a') : m.id, start: at, in: a, out: b, fadeIn: i ? SOFT : m.fadeIn, fadeOut: i < parts.length - 1 ? SOFT : m.fadeOut }
      at += b - a
      return r
    })
    const music = p.music.flatMap((x) => (x.id === id ? list : [x]))
    // bare lyd i prosjektet: tekster, undertekster og markører hører til lyden
    if (p.clips.length) return { ...p, music }
    const gone = cuts.map(([a, b]) => [m.start + Math.max(a, m.in) - m.in, m.start + Math.min(b, m.out) - m.in] as const)
    const map = (t: number) => {
      let d = 0
      for (const [a, b] of gone) if (t > a) d += Math.min(t, b) - a
      return Math.max(0, t - d)
    }
    return shift({ ...p, music }, map, m.start + m.out - m.in, at)
  }
  const old = layout(p).find((x) => x.c.id === id)
  if (!old || old.c.kind !== 'video' || old.c.rev) return null
  const c: MediaClip = old.c
  const sp = c.speed || 1
  const parts = keep(c.in, c.out, cuts)
  if (!parts.length) return null
  const list = parts.map(([a, b], n): MediaClip => {
    const first = !n
    const last = n === parts.length - 1
    const x: MediaClip = {
      ...c, id: first ? c.id : uid('c'), in: a, out: b, afi: first ? c.afi : SOFT, afo: last ? c.afo : SOFT,
      trans: first ? c.trans : { type: 'none', dur: 0.5 },
    }
    // en gruppe har høyst ett klipp på hovedsporet: den første biten
    if (!first) delete x.link
    // toning inn og ut (og filmstriper som åpner seg) hører til hele klippet, ikke hver bit
    if (c.effects) x.effects = c.effects.map((e) => (e.kind === 'fade' ? { ...e, v: first ? e.v : 0, v2: last ? e.v2 ?? 0 : 0 } : e.kind === 'bars' && !first ? { ...e, v2: 0 } : e))
    if (!first && x.kf && c.effects) x.kf = Object.fromEntries(Object.entries(x.kf).filter(([k]) => !c.effects?.some((e) => e.kind === 'fade' && k === `fx:${e.id}`)))
    return a > c.in ? withKf(x, -(a - c.in) / sp) : x
  })
  const n: Project = { ...p, clips: p.clips.flatMap((y) => (y.id === id ? list : [y])) }
  // tidene hentes fra den nye plasseringen: en kort bit ved en overgang kan gjøre overgangen kortere
  const L = layout(n)
  const placed = list.map((x) => ({ x, l: L.find((q) => q.c.id === x.id) as Placed }))
  const end = (placed[placed.length - 1] as { l: Placed }).l.end
  // etter klippet: følg starten på det neste (overgangen dit kan være kortere enn før)
  const i0 = layout(p)
  const nx = i0[old.i + 1]
  const nx1 = nx && L.find((q) => q.c.id === nx.c.id)
  const after = nx && nx1 ? nx1.start - nx.start : end - old.end
  const map = (t: number) => {
    if (t <= old.start) return t
    if (t >= (nx ? nx.start : old.end)) return Math.max(0, t + after)
    const src = c.in + (t - old.start) * sp
    for (const { x, l } of placed) if (src < x.out) return Math.min(l.start + Math.max(0, src - x.in) / sp, nx1 ? nx1.start : end)
    return nx1 ? nx1.start : end
  }
  const last = i0[i0.length - 1] as Placed
  // lydspor som er koblet til et senere klipp, følger det klippet
  n.music = p.music.map((m) => {
    const o = m.link ? i0.find((q) => 'link' in q.c && q.c.link === m.link) : undefined
    const w = o && L.find((q) => q.c.id === o.c.id)
    return o && w ? { ...m, start: Math.max(0, m.start + w.start - o.start) } : m
  })
  return shift(n, map, last.end, (L[L.length - 1] as Placed).end)
}

/** Korteste visning av et lag som krymper fordi det dekker et kutt (en tittel skal fortsatt kunne leses). */
const READ = 3

/** Flytter lagene til den nye tiden. `was`/`end`: slutten av innholdet før og etter; det som var innenfor, skal fortsatt være det. */
function shift(p: Project, map: (t: number) => number, was: number, end: number): Project {
  const place = (start: number, dur: number, fixed: boolean): { start: number; dur: number; held: boolean } => {
    const cut = map(start + dur) - map(start)
    const held = !fixed && cut < Math.min(dur, READ) - 1e-6
    let d = fixed ? dur : Math.max(cut, Math.min(dur, READ))
    let s = map(start)
    if (start + dur <= was + 0.05 && s + d > end) {
      s = Math.min(s, Math.max(0, end - Math.min(d, READ)))
      d = Math.max(0.2, end - s)
    }
    return { start: s, dur: d, held }
  }
  /** Keyframes følger innholdet. Holdes laget lengre enn kuttet tilsier, presses de sammen i stedet, ellers havnet alle på samme tid. */
  const keyed = <T extends { kf?: Keys }>(x: T, start: number, dur: number, q: { start: number; dur: number; held: boolean }): T => {
    if (!q.held) return keys(x, start, q.start)
    const kf = scaleKeys(x.kf, q.dur / dur)
    return kf ? { ...x, kf } : x
  }
  const keys = <T extends { kf?: Keys }>(x: T, start: number, to: number): T => (x.kf ? { ...x, kf: Object.fromEntries(Object.entries(x.kf).map(([k, l]) => [k, l.map((q) => ({ ...q, t: q.t > 0 ? map(start + q.t) - to : q.t }))])) } : x)
  return {
    ...p,
    // valgt prosjektlengde: like mye kortere, ellers ble det svart på slutten
    ...(p.dur ? { dur: Math.max(0.5, map(p.dur)) } : {}),
    subs: p.subs.map((s) => {
      const a = map(s.start), b = map(s.end)
      // ordene følger talen, også når en pause inne i underteksten blir borte
      return { ...s, start: a, end: b, ...(s.w && b > a ? { w: s.w.map((f) => (map(s.start + f * (s.end - s.start)) - a) / (b - a)) } : {}) }
    }).filter((s) => s.end - s.start > 0.1),
    markers: p.markers.map((m) => ({ ...m, t: map(m.t) })),
    texts: p.texts.map((t) => {
      const q = place(t.start, t.dur, !!t.countdown)
      if (Math.abs(q.dur - t.dur) < 1e-6) return { ...t, start: q.start }
      return { ...keyed(t, t.start, t.dur, q), ...cdBefore(t), start: q.start, dur: q.dur }
    }),
    ov: p.ov.map((o) => {
      const was0 = ovDur(o)
      const q = place(o.start, was0, o.kind === 'video')
      if (Math.abs(q.dur - was0) < 1e-6) return { ...o, start: q.start }
      if (o.kind !== 'video') return { ...keyed(o, o.start, was0, q), start: q.start, dur: q.dur }
      const len = q.dur * (o.speed || 1)
      return { ...o, start: q.start, ...(o.rev ? { in: o.out - len } : { out: o.in + len }) }
    }),
  }
}

/** Undertekster som ligger helt inne i en pause og forsvinner med den. */
export const lostSubs = (p: Project, n: Project | null): number => (n ? p.subs.length - n.subs.length : 0)
