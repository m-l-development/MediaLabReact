/**
 * Versjoner av maler delt med menigheten (plan 8, L6), felles for Photo og Thumbnail:
 * - Hver delt mal har `ver` (heltall; mangler = 1) og `updated` (ms). `src` er ID-en til malen den ble delt fra.
 * - «Del med menigheten» på en mal som allerede er delt (samme `src`), gir en ny versjon av den delte malen i stedet
 *   for en kopi til. «Oppdater for menigheten» øker også versjonen.
 * - En egen kopi husker `{ from: sharedId, ver }`. Finnes en nyere versjon, vises «Ny versjon finnes» med «Oppdater»
 *   (ny kopi; den gamle beholdes) og «Behold» (skjul for den versjonen). Ingenting overskrives automatisk.
 */
export interface Origin { id: string; ver: number }
export interface Versioned { id: string; ver?: number; updated?: number; src?: string }

/** Versjonen til en delt mal; mangler (eldre data) = 1. */
export const verOf = (x: { ver?: unknown } | null | undefined): number => {
  const v = x?.ver
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1
}

/** Gyldig opprinnelse fra lagrede data, ellers null. */
export function cleanOrigin(v: unknown): Origin | null {
  if (!v || typeof v !== 'object') return null
  const o = v as { id?: unknown; ver?: unknown }
  if (typeof o.id !== 'string' || !o.id || o.id.length > 80) return null
  return { id: o.id, ver: verOf(o) }
}

/** Opprinnelsen til en kopi av den delte malen `e`. */
export const originOf = (e: Versioned): Origin => ({ id: e.id, ver: verOf(e) })

/** Ny versjon av en delt mal: endringene, `ver` + 1 og nytt tidspunkt. */
export function bump<T extends Versioned>(x: T, patch: Partial<T>, now: number): T {
  return { ...x, ...patch, id: x.id, ver: verOf(x) + 1, updated: now }
}

/**
 * «Del med menigheten»: `e` (med `src`) legges til som versjon 1, eller, hvis en delt mal med samme `src` finnes,
 * blir den en ny versjon av den (samme id). Kaster `Error('full')` når en ny mal ville gått over `max`.
 */
export function publishInto<T extends Versioned>(list: readonly T[], e: T, now: number, max: number): { list: T[]; entry: T; again: boolean } {
  const i = e.src ? list.findIndex((x) => x.src === e.src) : -1
  if (i >= 0) {
    const old = list[i] as T
    const entry = bump(old, { ...e, id: old.id }, now)
    return { list: list.map((x, j) => (j === i ? entry : x)), entry, again: true }
  }
  if (list.length >= max) throw new Error('full')
  const entry: T = { ...e, ver: 1, updated: now }
  return { list: [...list, entry], entry, again: false }
}

/** «Behold»: kopiene der brukeren har skjult en bestemt versjon (kopi-id → versjon). */
export type Kept = Record<string, number>

export function parseKept(raw: string | null | undefined): Kept {
  try {
    const v = JSON.parse(raw || '{}') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Kept = {}
    for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && Number.isInteger(n) && n >= 1) out[k] = n
    return out
  } catch {
    return {}
  }
}

/** Den delte malen kopien kom fra, når den har en nyere versjon som ikke er skjult med «Behold». Ellers null. */
export function newerFor<T extends Versioned>(from: Origin | null | undefined, shared: readonly T[] | null | undefined, kept?: number): T | null {
  if (!from || !shared) return null
  const s = shared.find((x) => x.id === from.id)
  if (!s) return null
  const v = verOf(s)
  if (v <= from.ver) return null
  if (kept !== undefined && kept >= v) return null
  return s
}
