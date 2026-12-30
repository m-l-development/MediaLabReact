import { useEffect, useState } from 'react'
import type { AssetId } from '../../domain/ids'
import type { AssetService } from '../../services/assets/asset-service'
import type { FontUse, Missing } from '../../shared/export/missing'
import { pdFonts, pdMissing, pdSrcs } from '../photo-design/engine/missing'
import type { Page } from './model'
import type { MediaCache } from './ui'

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

/** Bildene som ikke lar seg hente. Bilder forhåndsvisningen alt har lastet, hentes ikke på nytt; resten prøves ett om gangen. */
export function useLostSrcs(pages: readonly Page[], media: MediaCache, assets: AssetService): ReadonlySet<string> {
  const [lost, setLost] = useState<ReadonlySet<string>>(() => new Set())
  const key = JSON.stringify([...new Set(pages.flatMap((p) => pdSrcs(p.stored.doc, true)))].sort())
  useEffect(() => {
    let live = true
    void (async () => {
      const bad = new Set<string>()
      for (const src of JSON.parse(key) as string[]) {
        if (!live) return
        if (media.media.has(src)) continue
        const ok = src.startsWith('m:') && (await assets.open(src.slice(2) as AssetId).then((b) => !!b, () => false))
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
