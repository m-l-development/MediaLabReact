import { sha256, type ChunkStore } from '../../services/projects/chunk-store'
import { collectAssetRefs } from '../../services/projects/asset-refs'
import type { Campaign, Page, Version } from './model'

/**
 * F-08: versjonenes sider ligger i versjonslageret (innholdsadressert), ikke i kampanjedokumentet.
 *
 * - En side lagres som JSON uten skisse, med maskene byttet ut med `#<hash>`; hver maske (PNG som data-URL) lagres for
 *   seg. En side eller maske som er lik i flere versjoner (eller kampanjer), lagres derfor bare én gang.
 * - Versjonen i dokumentet har bare referansene (`refs`, `masks`, `baseRefs`, `n`), så en vanlig lagring skriver ikke
 *   historikken på nytt.
 * - Delene skrives før dokumentet som viser til dem (aldri en referanse til noe som mangler). Feiler skrivingen, blir
 *   versjonen liggende i dokumentet som før (ingenting går tapt).
 * - Eldre kampanjer med sidene i versjonene leses og gjenopprettes som før, og flyttes til lageret ved neste lagring.
 */

export class VersionMissingError extends Error {
  constructor() {
    super('Versjonens innhold finnes ikke i denne nettleseren.')
    this.name = 'VersionMissingError'
  }
}

const MASK = /^#([0-9a-f]{64})$/

/** Hash-hurtigbuffer for masker (samme maske hashes ikke på nytt for hver versjon i økten). */
const hashCache = new Map<string, string>()
async function hashOf(s: string): Promise<string> {
  const hit = hashCache.get(s)
  if (hit) return hit
  const h = await sha256(s)
  if (hashCache.size > 400) hashCache.clear()
  hashCache.set(s, h)
  return h
}

export async function encodePage(p: Page, out: Map<string, string>, masks: Set<string>): Promise<string> {
  const m: Record<string, string> = {}
  for (const [k, v] of Object.entries(p.stored.masks)) {
    const h = await hashOf(v)
    out.set(h, v)
    masks.add(h)
    m[k] = `#${h}`
  }
  const json = JSON.stringify({ ...p, stored: { ...p.stored, thumb: '', masks: m } })
  const h = await hashOf(json)
  out.set(h, json)
  return h
}

/** Versjonen med sidene i lageret: delene som skal skrives og versjonen slik den står i dokumentet. */
export async function encodeVersion(v: Version): Promise<{ chunks: Map<string, string>; version: Version }> {
  const chunks = new Map<string, string>()
  const masks = new Set<string>(v.masks ?? [])
  const refs: string[] = []
  for (const p of v.pages) refs.push(await encodePage(p, chunks, masks))
  const baseRefs: string[] = []
  for (const p of v.base ?? []) baseRefs.push(await encodePage(p, chunks, masks))
  const { base: _b, ...rest } = v
  // S-P-08: bildene sidene bruker, så de forblir «i bruk» selv om sidene ligger i lageret
  const assets = [...collectAssetRefs([v.pages, v.base ?? [], v.assets ?? []])].concat(v.assets ?? [])
  return { chunks, version: { ...rest, pages: [], refs, n: refs.length, masks: [...masks], ...(v.base ? { baseRefs } : {}), ...(assets.length ? { assets: [...new Set(assets)] } : {}) } }
}

/** Versjoner med sidene i dokumentet (eldre eller nye) som bør flyttes til lageret. */
export const inlineVersions = (c: Pick<Campaign, 'versions'>): Version[] => c.versions.filter((v) => !v.refs && (v.pages.length > 0 || (v.base?.length ?? 0) > 0))

/**
 * Flytter sidene i versjonene til lageret. Gir versjonene som er flyttet (id → ny versjon); feiler skrivingen, gis et
 * tomt kart, og versjonene blir liggende i dokumentet.
 */
export async function externalize(c: Pick<Campaign, 'versions'>, store: ChunkStore): Promise<Map<string, Version>> {
  const out = new Map<string, Version>()
  const all = new Map<string, string>()
  for (const v of inlineVersions(c)) {
    const e = await encodeVersion(v)
    for (const [h, s] of e.chunks) all.set(h, s)
    out.set(v.id, e.version)
  }
  if (!out.size) return out
  try {
    await store.put(all)
  } catch {
    return new Map()
  }
  return out
}

/** Bytter ut de flyttede versjonene i en kampanje (den nyeste tilstanden, som kan være endret imens). */
export function applyExternalized<T extends Pick<Campaign, 'versions'>>(c: T, moved: ReadonlyMap<string, Version>): T {
  if (!moved.size || !c.versions.some((v) => moved.has(v.id))) return c
  return { ...c, versions: c.versions.map((v) => moved.get(v.id) ?? v) }
}

async function decode(refs: readonly string[], store: ChunkStore): Promise<Page[]> {
  const got = await store.get(refs)
  const pages = refs.map((h) => {
    const s = got.get(h)
    if (s == null) throw new VersionMissingError()
    return JSON.parse(s) as Page
  })
  const need = new Set<string>()
  for (const p of pages) for (const v of Object.values(p.stored.masks)) { const m = MASK.exec(v); if (m?.[1]) need.add(m[1]) }
  const masks = need.size ? await store.get([...need]) : new Map<string, string>()
  return pages.map((p) => {
    const m: Record<string, string> = {}
    for (const [k, v] of Object.entries(p.stored.masks)) {
      const h = MASK.exec(v)?.[1]
      const data = h ? masks.get(h) : v
      if (data == null) throw new VersionMissingError()
      m[k] = data
    }
    return { ...p, stored: { ...p.stored, masks: m } }
  })
}

/** Versjonens sider (fra dokumentet eller lageret). Mangler innholdet: VersionMissingError. */
export async function versionPages(v: Version, store: ChunkStore | null | undefined): Promise<Page[]> {
  if (!v.refs) return v.pages
  if (!store) throw new VersionMissingError()
  return decode(v.refs, store)
}

/** Grunnlaget for en uløst konflikt (sidene før konflikten), hvis det finnes. */
export async function versionBase(v: Version, store: ChunkStore | null | undefined): Promise<Page[] | null> {
  if (v.base) return v.base
  if (!v.baseRefs) return null
  if (!store) throw new VersionMissingError()
  return decode(v.baseRefs, store)
}

/** Alle deler versjonene i kampanjene viser til (for opprydding i lageret). */
export function referencedChunks(docs: Iterable<Pick<Campaign, 'versions'>>): Set<string> {
  const out = new Set<string>()
  for (const c of docs) for (const v of c.versions) for (const h of [...(v.refs ?? []), ...(v.baseRefs ?? []), ...(v.masks ?? [])]) out.add(h)
  return out
}

/**
 * Kampanjen med alle versjonene i dokumentet (prosjektpakker): sidene hentes fra versjonslageret. En versjon som ikke kan
 * leses, utelates (referansene ville ikke virket på en annen enhet).
 */
export async function inlineAll(c: Campaign, store: ChunkStore | null | undefined): Promise<Campaign> {
  const versions: Version[] = []
  for (const v of c.versions) {
    if (!v.refs) {
      versions.push(v)
      continue
    }
    try {
      const pages = await versionPages(v, store)
      const base = await versionBase(v, store).catch(() => null)
      const { refs: _r, baseRefs: _b, masks: _m, n: _n, ...rest } = v
      versions.push({ ...rest, pages, ...(base ? { base } : {}) })
    } catch {
      // innholdet mangler her
    }
  }
  return { ...c, versions }
}
