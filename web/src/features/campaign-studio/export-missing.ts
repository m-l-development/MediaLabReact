import { useEffect, useState } from 'react'
import type { AssetId } from '../../domain/ids'
import type { AssetService } from '../../services/assets/asset-service'
import type { FontUse, Missing } from '../../shared/export/missing'
import { isBundled, openBundled } from '../photo-design/engine/bundled'
import { pdFonts, pdMissing, pdSrcs, pdUses } from '../photo-design/engine/missing'
import type { Page } from './model'
import { readable, type MediaCache } from './ui'

/** Det som mangler på sidene som skal eksporteres, med sidenavnet foran lagnavnet (F-10). */
export function exportMissing(pages: readonly Page[], both: boolean, lost: ReadonlySet<string>, word: string): { missing: Missing; fonts: FontUse[] } {
  const missing: Missing = { empty: [], lost: [] }
  for (const p of pages) {
    const m = pdMissing(p.stored.doc, both, (x) => !lost.has(x), word)
    missing.empty.push(...m.empty.map((n) => `${p.name}: ${n}`))
    missing.lost.push(...m.lost.map((n) => `${p.name}: ${n}`))
  }
  return { missing, fonts: pages.flatMap((p) => pdFonts(p.stored.doc, both)) }
}

/** Alle bildene sidene viser, med «side: lag» (ST-03). */
export const pageUses = (pages: readonly Page[], word: string): { ref: string; where: string }[] =>
  pages.flatMap((p) => pdUses(p.stored.doc, word).map((u) => ({ ...u, where: `${p.name}: ${u.where}` })))

/**
 * Bildene som ikke lar seg hente eller tegne. Eksporten leser bildene på nytt, så også bilder forhåndsvisningen har lastet,
 * må fortsatt finnes; de andre må dessuten kunne leses som bilde. Ett om gangen (minne).
 */
export function useLostSrcs(pages: readonly Page[], media: MediaCache, assets: AssetService): ReadonlySet<string> {
  const [lost, setLost] = useState<ReadonlySet<string>>(() => new Set())
  const key = JSON.stringify([...new Set(pages.flatMap((p) => pdSrcs(p.stored.doc, true)))].sort())
  useEffect(() => {
    let live = true
    void (async () => {
      const bad = new Set<string>()
      for (const src of JSON.parse(key) as string[]) {
        if (!live) return
        const ok = isBundled(src) ? await openBundled(src).then((b) => !!b, () => false) : src.startsWith('m:') && (await assets.open(src.slice(2) as AssetId).then((b) => !!b && (media.media.has(src) || readable(b)), () => false))
        if (!ok) bad.add(src)
      }
      if (live) setLost(bad)
    })()
    return () => {
      live = false
    }
  }, [key, media, assets])
  return lost
}
