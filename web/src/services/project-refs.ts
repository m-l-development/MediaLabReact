/**
 * Mediereferanser i et prosjekt og om de kan løses på denne enheten (grunnlag for «manglende filer», plan avsnitt 5).
 * - `m:<assetId>`  Dine medier (IndexedDB i denne nettleseren) → kind 'local'
 * - `ch:<fileId>`  menighetens bibliotek → kind 'church'
 * - `dbx:<path>`   brukerens Dropbox-appmappe → kind 'dropbox'
 * Rent og uten avhengigheter: kontrollene sendes inn. Andre strenger (innebygde bilder, data:-adresser) er ikke referanser.
 */
export type RefKind = 'local' | 'church' | 'dropbox'
export interface MissingRef { ref: string; kind: RefKind }
export interface RefReport { ok: string[]; missing: MissingRef[] }

type Check = (id: string) => boolean | Promise<boolean>
export interface RefChecks {
  /** Finnes eiendelen i Dine medier på denne enheten? */
  local: Check
  /** Har brukeren tilgang til filen i menighetens bibliotek? Mangler kontrollen, regnes den som tilgjengelig. */
  church?: Check
  /** Er Dropbox tilkoblet og finnes filen? Mangler kontrollen (ikke tilkoblet), regnes den som manglende. */
  dropbox?: Check
}

const PREFIX: [string, RefKind][] = [['m:', 'local'], ['ch:', 'church'], ['dbx:', 'dropbox']]

/** Typen referanse, eller null når strengen ikke er en mediereferanse. */
export function refKind(ref: string): RefKind | null {
  for (const [p, k] of PREFIX) if (ref.startsWith(p) && ref.length > p.length) return k
  return null
}

/** Alle mediereferanser i et dokument (dypt), uten duplikater, i rekkefølgen de står. */
export function collectRefs(doc: unknown): string[] {
  const out = new Set<string>()
  const seen = new Set<object>()
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      if (refKind(v)) out.add(v)
    } else if (v && typeof v === 'object' && !seen.has(v)) {
      seen.add(v)
      for (const x of Array.isArray(v) ? v : Object.values(v)) walk(x)
    }
  }
  walk(doc)
  return [...out]
}

/** Deler referansene i dem som kan løses her (`ok`) og dem som mangler. En kontroll som feiler, regnes som manglende. */
export async function classifyRefs(refs: Iterable<string>, checks: RefChecks): Promise<RefReport> {
  const list = [...new Set(refs)].filter((r) => refKind(r))
  const results = await Promise.all(list.map(async (ref) => {
    const kind = refKind(ref) as RefKind
    const id = ref.slice(ref.indexOf(':') + 1)
    const check = kind === 'local' ? checks.local : kind === 'church' ? checks.church : checks.dropbox
    let found: boolean
    try {
      found = check ? await check(id) : kind === 'church'
    } catch {
      found = false
    }
    return { ref, kind, found }
  }))
  return {
    ok: results.filter((r) => r.found).map((r) => r.ref),
    missing: results.filter((r) => !r.found).map(({ ref, kind }) => ({ ref, kind })),
  }
}
