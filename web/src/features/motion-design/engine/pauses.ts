/** Finner pauser i tale og fjerner dem fra klippet. Bare tidslinjen endres; filen er urørt, og «Angre» gir alt tilbake. */
import { withKf } from './edit'
import { ENV_HZ, type Envelope } from './long'
import { layout, uid, type MediaClip, type Music, type Project } from './model'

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
    // bare lyd i prosjektet: underteksten og markørene hører til lyden
    if (p.clips.length) return { ...p, music }
    const map = mapper(cuts.map(([a, b]) => [m.start + Math.max(a, m.in) - m.in, m.start + Math.min(b, m.out) - m.in]))
    return shift({ ...p, music }, map, false)
  }
  const l = layout(p).find((x) => x.c.id === id)
  if (!l || l.c.kind !== 'video' || l.c.rev) return null
  const c: MediaClip = l.c
  const sp = c.speed || 1
  const parts = keep(c.in, c.out, cuts)
  if (!parts.length) return null
  const list = parts.map(([a, b], i): MediaClip => {
    const x: MediaClip = {
      ...c, id: i ? uid('c') : c.id, in: a, out: b, afi: i ? SOFT : c.afi, afo: i < parts.length - 1 ? SOFT : c.afo,
      trans: i ? { type: 'none', dur: 0.5 } : c.trans,
    }
    return a > c.in ? withKf(x, -(a - c.in) / sp) : x
  })
  const gone: [number, number][] = []
  let x = c.in
  for (const [a, b] of [...parts, [c.out, c.out] as [number, number]]) {
    if (a - x > 1e-6) gone.push([l.start + (x - c.in) / sp, l.start + (a - c.in) / sp])
    x = Math.max(x, b)
  }
  return shift({ ...p, clips: p.clips.flatMap((y) => (y.id === id ? list : [y])) }, mapper(gone), true)
}

function mapper(gone: readonly (readonly [number, number])[]): (t: number) => number {
  return (t) => {
    let d = 0
    for (const [a, b] of gone) {
      if (t <= a) break
      d += Math.min(t, b) - a
    }
    return Math.max(0, t - d)
  }
}

function shift(p: Project, map: (t: number) => number, layers: boolean): Project {
  return {
    ...p,
    // valgt prosjektlengde: like mye kortere, ellers ble det svart på slutten
    ...(p.dur ? { dur: Math.max(0.5, map(p.dur)) } : {}),
    subs: p.subs.map((s) => ({ ...s, start: map(s.start), end: map(s.end) })).filter((s) => s.end - s.start > 0.1),
    markers: p.markers.map((m) => ({ ...m, t: map(m.t) })),
    ...(layers ? { texts: p.texts.map((t) => ({ ...t, start: map(t.start) })), ov: p.ov.map((o) => ({ ...o, start: map(o.start) })) } : {}),
  }
}
