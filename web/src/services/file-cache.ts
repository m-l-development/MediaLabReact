/**
 * Hurtigbuffer for bilder fra skyen. Signerte lenker er nye hver gang, så nettleserens egen hurtigbuffer treffer aldri:
 * uten denne lastes de samme bildene ned på nytt ved hvert besøk, og nedlastingene er det første som bruker opp
 * kvoten hos leverandøren når mange er innlogget.
 * - En fil endres aldri etter opplasting (ny fil = ny ID), så innholdet kan huskes på ID.
 * - Tilgangen avgjøres fortsatt av serveren: bufferen brukes først etter at `files.urls` har gitt en lenke til filen.
 * - Bare en reserve: feiler Cache API (privat vindu, full disk), hentes bildet som før.
 * - Lite og avgrenset, så den aldri fortrenger brukerens egne prosjekter i nettleseren. Tømmes ved utlogging.
 */
const NAME = 'ch-files-v1'
const LIMITS = { thumb: { max: 600, bytes: 400_000 }, original: { max: 40, bytes: 2_000_000 } } as const
export type CacheKind = keyof typeof LIMITS

const keyOf = (kind: CacheKind, id: string) => `${location.origin}/__ch-files/${kind}/${encodeURIComponent(id)}`
const store = async (): Promise<Cache | null> => {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(NAME)
  } catch {
    return null
  }
}

export async function cachedBlob(kind: CacheKind, id: string): Promise<Blob | null> {
  try {
    const r = await (await store())?.match(keyOf(kind, id))
    return r ? await r.blob() : null
  } catch {
    return null
  }
}

export async function rememberBlob(kind: CacheKind, id: string, blob: Blob): Promise<void> {
  const limit = LIMITS[kind]
  if (!blob.size || blob.size > limit.bytes) return
  try {
    // nesten full disk: prosjektene går foran
    const room = await navigator.storage?.estimate?.()
    if (room?.quota && (room.usage ?? 0) > room.quota * 0.7) return
    const c = await store()
    if (!c) return
    await c.put(keyOf(kind, id), new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } }))
    const mine = (await c.keys()).filter((q) => q.url.includes(`/__ch-files/${kind}/`))
    for (const old of mine.slice(0, Math.max(0, mine.length - limit.max))) await c.delete(old)
  } catch {
    // bare en hurtigbuffer
  }
}

/** Ved utlogging: bilder skal ikke bli liggende på en delt PC. */
export async function clearFileCache(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete(NAME)
  } catch {
    // ingenting å tømme
  }
}

/** Høyst `n` oppgaver samtidig; resten venter på tur. */
export function limiter(n: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0
  const queue: (() => void)[] = []
  return async (fn) => {
    if (active >= n) await new Promise<void>((r) => queue.push(r))
    else active++
    try {
      return await fn()
    } finally {
      const next = queue.shift()
      if (next) next()
      else active--
    }
  }
}

const slot = limiter(6)
const running = new Map<string, Promise<Blob | null>>()

/** Originalen: fra bufferen, ellers fra den signerte lenken (høyst seks nedlastinger samtidig, samme fil hentes én gang). */
export function originalBlob(id: string, url: string, timeoutMs = 30_000): Promise<Blob | null> {
  const hit = running.get(id)
  if (hit) return hit
  const p = slot(async () => {
    const known = await cachedBlob('original', id)
    if (known) return known
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!r.ok) return null
    const b = await r.blob()
    void rememberBlob('original', id, b)
    return b
  }).finally(() => running.delete(id))
  running.set(id, p)
  return p
}
