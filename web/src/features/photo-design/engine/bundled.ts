/**
 * Bilder som følger med appen (eksempelbildene i de ferdige malene): `t:<navn>` → `/app/maler/<navn>.webp`.
 * De ligger ikke i Dine medier og tar ingen plass hos brukeren. Navnene er faste: en fil som er tatt i bruk, slettes eller
 * byttes aldri, for lagrede prosjekter peker på den. Kildene står i docs/malbilder.md.
 */
const REF = /^t:([\w-]{1,60})$/

export const isBundled = (src: string | null | undefined): boolean => !!src && REF.test(src)

export function bundledUrl(src: string): string | null {
  const m = REF.exec(src)
  return m ? `${import.meta.env.BASE_URL}maler/${m[1]}.webp` : null
}

export async function openBundled(src: string): Promise<Blob | null> {
  const u = bundledUrl(src)
  if (!u) return null
  const r = await fetch(u)
  if (!r.ok) return null
  const b = await r.blob()
  // et manglende bilde kan svare med appens HTML-side (reserveruten)
  return /^image\//.test(b.type) ? b : null
}
