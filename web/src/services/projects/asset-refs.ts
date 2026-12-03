/**
 * Alle bilder (Dine medier, `m:<asset-id>`) et dokument refererer til, uansett hvor i dokumentet referansen står
 * (S-P-08): bildelag, bildefyll i tekst (`textStyle.effect.image`), originaler, panoramakilder, bildeserier,
 * bakgrunner og felt som kommer senere. Brukes til «i bruk»-kontrollen, så et bilde som trengs aldri kan slettes for godt.
 * Gjennomgangen er dyp og generell med vilje: en ny referanseplass i dokumentformatet blir talt med automatisk.
 */
const M_REF = /^m:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

export function collectAssetRefs(value: unknown, out: Set<string> = new Set()): Set<string> {
  const stack: unknown[] = [value]
  const seen = new Set<object>()
  while (stack.length) {
    const v = stack.pop()
    if (typeof v === 'string') {
      // data-URL-er og lange tekster kan ikke være referanser
      if (v.length <= 40) {
        const m = M_REF.exec(v)
        if (m?.[1]) out.add(m[1])
      }
    } else if (v && typeof v === 'object') {
      if (seen.has(v)) continue
      seen.add(v)
      if (Array.isArray(v)) for (const x of v) stack.push(x)
      else for (const x of Object.values(v as Record<string, unknown>)) stack.push(x)
    }
  }
  return out
}
