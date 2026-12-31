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

/** Øker ved hver tømming. En nedlasting som startet før tømmingen, skal ikke legge bildet tilbake etterpå. */
let cleared = 0
export const cacheMark = (): number => cleared

/** `mark` = cacheMark() da nedlastingen startet. */
export async function rememberBlob(kind: CacheKind, id: string, blob: Blob, mark = cleared): Promise<void> {
  const limit = LIMITS[kind]
  if (!blob.size || blob.size > limit.bytes) return
  try {
    // nesten full disk: prosjektene går foran
    const room = await navigator.storage?.estimate?.()
    if (room?.quota && (room.usage ?? 0) > room.quota * 0.7) return
    const c = await store()
    if (!c || mark !== cleared) return
    await c.put(keyOf(kind, id), new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } }))
    if (mark !== cleared) { await caches.delete(NAME); return }
    const mine = (await c.keys()).filter((q) => q.url.includes(`/__ch-files/${kind}/`))
    for (const old of mine.slice(0, Math.max(0, mine.length - limit.max))) await c.delete(old)
  } catch {
    // bare en hurtigbuffer
  }
}

/** Når innloggingen tar slutt (alle veier, se auth-service.ts): bilder skal ikke bli liggende på en delt PC. */
export async function clearFileCache(): Promise<void> {
  cleared++
  try {
    if (typeof caches !== 'undefined') await caches.delete(NAME)
  } catch {
    // ingenting å tømme
  }
}

const OWNER = 'ch.files.owner'
/** Ved innlogging: bilder etter en annen bruker på samme PC (økten kan ha utløpt mens appen var lukket) fjernes. */
export function claimFileCache(userId: string): void {
  try {
    if (localStorage.getItem(OWNER) === userId) return
    localStorage.setItem(OWNER, userId)
  } catch {
    // uten localStorage vet vi ikke hvem bildene hører til: tøm
  }
  void clearFileCache()
}

/** Høyst `n` oppgaver samtidig; resten venter på tur (`first` = foran i køen). */
export function limiter(n: number): <T>(fn: () => Promise<T>, first?: boolean) => Promise<T> {
  let active = 0
  const queue: (() => void)[] = []
  return async (fn, first) => {
    if (active >= n) await new Promise<void>((r) => { if (first) queue.unshift(r); else queue.push(r) })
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

/** Originalen: fra bufferen, ellers fra den signerte lenken (høyst seks nedlastinger samtidig, samme fil hentes én gang; `first` = noen venter på akkurat dette bildet). */
export function originalBlob(id: string, url: string, { timeoutMs = 30_000, first = false } = {}): Promise<Blob | null> {
  const hit = running.get(id)
  if (hit) return hit
  const mark = cacheMark() // når den bestilles, ikke når den slipper til: køen skal ikke gå videre etter utlogging
  const p = slot(async () => {
    if (mark !== cacheMark()) return null
    const known = await cachedBlob('original', id)
    if (known) return known
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!r.ok) return null
    const b = await r.blob()
    void rememberBlob('original', id, b, mark)
    return b
  }, first).finally(() => running.delete(id))
  running.set(id, p)
  return p
}
