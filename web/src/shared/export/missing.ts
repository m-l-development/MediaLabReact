import { fontByName } from '../fonts/catalog'
import { loadFont } from '../fonts/loader'

/**
 * Kontroll før eksport (F-10): tomme bildeplasser, bilder som ikke kan hentes, og fonter som ikke lar seg laste.
 * Kontrollen informerer bare; den stopper aldri eksporten.
 */
export interface Missing {
  /** Lag med plass til et bilde, uten bilde. */
  empty: string[]
  /** Lag med et bilde som ikke finnes eller ikke kunne hentes. */
  lost: string[]
}

export interface FontUse { font: string; weight?: number | string; italic?: boolean }

export const NO_MISSING: Missing = { empty: [], lost: [] }

/** Navnene som kort liste: like navn telles («Bilde (3)»), og lange lister kortes av («… +4»). */
export function nameList(names: readonly string[], max = 6): string {
  const n = new Map<string, number>()
  for (const x of names) n.set(x, (n.get(x) ?? 0) + 1)
  const all = [...n].map(([k, v]) => (v > 1 ? `${k} (${v})` : k))
  return all.length > max ? `${all.slice(0, max).join(', ')} … +${all.length - max}` : all.join(', ')
}

/**
 * Fontene fra biblioteket som ikke kunne lastes (filen bruker da en reservefont). Systemfonter og fonter utenfor
 * biblioteket har ingen fil å laste, så de meldes ikke.
 */
export async function missingFonts(list: readonly FontUse[], load: typeof loadFont = loadFont): Promise<string[]> {
  const uses = new Map<string, FontUse>()
  for (const x of list) if (fontByName(x.font)) uses.set(`${x.font}|${x.weight ?? 400}|${x.italic ? 1 : 0}`, x)
  const bad = await Promise.all([...uses.values()].map(async (x) => ((await load(x.font, x.weight ?? 400, !!x.italic)) ? null : x.font)))
  return [...new Set(bad.filter((x): x is string => !!x))]
}
