/**
 * Varsel om lav oppløsning: et bildelag som må forstørres mye i den ferdige filen, får ikke ekte detaljer (bare
 * mykere kanter). Varselet stopper aldri eksporten.
 */

/** Forstørrelse over dette (kildepunkter per ferdig punkt < 1/1,5) gir varsel. */
export const LOWRES_LIMIT = 1.5

export interface LowResItem {
  /** Navnet som vises (lagnavn). */
  name: string
  /** Hvor mange ferdige bildepunkter ett kildepunkt blir (1 = 1:1). */
  factor: number
}

/**
 * Forstørrelsen til et bilde som fyller (cover) eller passer inn i (contain) en boks.
 * src = synlig del av kilden i kildepunkter, box = boksen i dokumentpunkter, scale = eksportskala, zoom = ekstra zoom.
 */
export function upscale(srcW: number, srcH: number, boxW: number, boxH: number, scale: number, fit: 'cover' | 'contain' = 'cover', zoom = 1): number {
  if (!(srcW > 0 && srcH > 0)) return 0
  const bw = Math.abs(boxW)
  const bh = Math.abs(boxH)
  const s = fit === 'contain' ? Math.min(bw / srcW, bh / srcH) : Math.max(bw / srcW, bh / srcH)
  return s * (zoom || 1) * scale
}

/** Lagene som forstørres mer enn grensen, størst forstørrelse først. */
export function lowResLayers(items: LowResItem[], limit = LOWRES_LIMIT): LowResItem[] {
  return items.filter((x) => Number.isFinite(x.factor) && x.factor > limit).sort((a, b) => b.factor - a.factor)
}
