/**
 * Innholdsadressert lager for store, uforanderlige deler av prosjektversjoner (F-08): en del lagres én gang under
 * SHA-256 av innholdet, uansett hvor mange versjoner eller prosjekter som bruker den. Dokumentet har bare
 * referansene (hashene), så hver vanlig lagring skriver lite, og like sider og masker deles mellom versjonene.
 *
 * Samme form passer skyen senere (en tabell `hash → innhold` eller filer i en bøtte): bare implementasjonen byttes.
 * Opprydding (`sweep`) sletter bare deler ingen versjon viser til, og aldri deler som er nyere enn `minAgeMs`
 * (en annen fane kan ha skrevet delen, men ikke lagret versjonen som viser til den ennå).
 */
export interface ChunkStore {
  /** Lagrer delene (idempotent: finnes en del fra før, er den uendret). */
  put(entries: ReadonlyMap<string, string>): Promise<void>
  /** Delene som finnes (manglende hash = ikke i kartet). */
  get(hashes: readonly string[]): Promise<Map<string, string>>
  /** Alle lagrede deler med tidspunktet de først ble skrevet. */
  list(): Promise<{ hash: string; at: number; size: number }[]>
  delete(hashes: readonly string[]): Promise<void>
}

const HEX = '0123456789abcdef'

/** SHA-256 (heksadesimal) av en tekst. */
export async function sha256(text: string): Promise<string> {
  const buf = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  let s = ''
  for (const b of buf) s += (HEX[b >> 4] as string) + (HEX[b & 15] as string)
  return s
}

/** Sletter deler ingen viser til (og som er eldre enn `minAgeMs`). Gir antall slettede og frigjorte tegn. */
export async function sweepChunks(store: ChunkStore, referenced: ReadonlySet<string>, opts: { minAgeMs?: number; now?: number } = {}): Promise<{ deleted: number; freed: number }> {
  const now = opts.now ?? Date.now()
  const minAge = opts.minAgeMs ?? 60 * 60 * 1000
  const drop = (await store.list()).filter((c) => !referenced.has(c.hash) && now - c.at >= minAge)
  if (drop.length) await store.delete(drop.map((c) => c.hash))
  return { deleted: drop.length, freed: drop.reduce((n, c) => n + c.size, 0) }
}

/** Lager i minnet (tester, og der IndexedDB ikke finnes). */
export function memChunkStore(now: () => number = Date.now): ChunkStore & { data: Map<string, { v: string; at: number }> } {
  const data = new Map<string, { v: string; at: number }>()
  return {
    data,
    async put(entries) {
      for (const [h, v] of entries) if (!data.has(h)) data.set(h, { v, at: now() })
    },
    async get(hashes) {
      const out = new Map<string, string>()
      for (const h of hashes) {
        const x = data.get(h)
        if (x) out.set(h, x.v)
      }
      return out
    },
    async list() {
      return [...data].map(([hash, x]) => ({ hash, at: x.at, size: x.v.length }))
    },
    async delete(hashes) {
      for (const h of hashes) data.delete(h)
    },
  }
}
