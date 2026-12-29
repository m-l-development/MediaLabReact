import { fileSlug } from '../../shared/export/filename'

/**
 * Eksportnavn for kampanjesidene (uten filtype), én felles regel for eksport fra editoren og kampanjeeksporten (ZIP),
 * så samme side får samme filnavn begge steder (N-01, QA Q-03/Q-04):
 * - sidens navn som filnavn (fileSlug: «Story 1» → «story-1»);
 * - har flere sider i kampanjen samme navn (f.eks. appens standardnavn «Delt flate» × 3), får de sidens nummer i
 *   kampanjen bak navnet: «delt-flate-1», «delt-flate-3», …; navn som er unike, beholdes uten nummer;
 * - skulle et nummerert navn likevel finnes fra før, legges «-2», «-3» … til.
 * Avhenger bare av kampanjens sider og rekkefølge (ikke av hvilke sider som eksporteres), så navnet er stabilt.
 */
export function exportBases(pages: readonly { id: string; name: string }[]): Map<string, string> {
  const slugs = pages.map((p) => fileSlug(p.name))
  const count = new Map<string, number>()
  for (const s of slugs) count.set(s, (count.get(s) ?? 0) + 1)
  const used = new Set(slugs.filter((s) => count.get(s) === 1))
  const out = new Map<string, string>()
  pages.forEach((p, i) => {
    const s = slugs[i] as string
    if (count.get(s) === 1) {
      out.set(p.id, s)
      return
    }
    let n = `${s}-${i + 1}`
    for (let k = 2; used.has(n); k++) n = `${s}-${i + 1}-${k}`
    used.add(n)
    out.set(p.id, n)
  })
  return out
}

/** Eksportnavnet (uten filtype) for siden `id` i kampanjen; null = siden finnes ikke. */
export function exportBase(pages: readonly { id: string; name: string }[], id: string | null): string | null {
  return id ? (exportBases(pages).get(id) ?? null) : null
}
