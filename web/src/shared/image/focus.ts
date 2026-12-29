/**
 * Motivpunkt i kildebildet: utsnittet følger med når bildefeltet får en annen form (layoutbytte, formatbytte) og når
 * bildet byttes (F-03, N-02).
 *
 * Utsnittet tegnes med `cover()` (photo-design/engine/render.ts): `cx/cy` (−1…1) er en andel av *slarket* i feltet, og
 * klemmes til ±1. Samme tall gir derfor et annet motivpunkt i et felt med en annen form. Her regnes utsnittets midtpunkt
 * om til et punkt i kildebildet (andel 0…1, `focus`), og tilbake til `cx/cy` i det nye feltet.
 *
 * `focus` lagres bare ved overganger og endres aldri av klemmingen. Et felt som ikke kan nå punktet (klemt til kanten),
 * mister derfor ikke intensjonen: neste felt regner fra det lagrede punktet, ikke fra det klemte tallet.
 * Har brukeren endret utsnittet etterpå (dra, zoom), stemmer ikke det lagrede punktet med `cx/cy` lenger, og det nye
 * utsnittet vinner (`resolveFocus`). Ingen kroker i editorens redigeringsveier trengs.
 *
 * Rene funksjoner, ingen avhengigheter.
 */

export interface Dims { w: number; h: number }
/** Motivpunkt som andel av kildebildet (0…1). null på en akse = ukjent (feltet hadde ikke slark på den aksen). */
export interface Focus { x: number | null; y: number | null }
/** Utsnittsfeltene på et bildelag (ImageLayer). */
export interface CropLayer { src: string | null; w: number; h: number; cz: number; cx: number; cy: number; srcW?: number; srcH?: number; focus?: Focus | null }
export interface Crop { cz: number; cx: number; cy: number }

/**
 * Eierbeslutning 1 (F-03/N-02, ikke avgjort): skal utsnittet beholdes når et bilde byttes med et bilde med *annen form*
 * (f.eks. liggende → stående)? Anbefalt og valgt i bølge 1: ja (samme relative motivpunkt i det nye bildet).
 * Settes til `false` for å beholde utsnittet bare ved samme form (ellers midtstilt som før).
 */
export const KEEP_CROP_ON_NEW_SHAPE = true

/** Toleranse for «stemmer det lagrede punktet fortsatt med utsnittet?» (i cx/cy-enheter). */
export const FOCUS_TOL = 1e-3
/** Slark under denne andelen av kildesiden regnes som ingen slark (cx/cy har ingen synlig virkning). */
const NO_SLACK = 1e-4

const cl1 = (v: number): number => Math.max(-1, Math.min(1, v || 0))
const ok = (d: Dims | null | undefined): d is Dims => !!d && d.w > 0 && d.h > 0 && Number.isFinite(d.w) && Number.isFinite(d.h)

/** Halve slarket (kildepiksler) per akse, som i cover(). Negativt når cz < 1 (feltet viser mer enn bildet). */
function slack(img: Dims, field: Dims, cz: number): { mx: number; my: number } {
  const fw = Math.abs(field.w)
  const fh = Math.abs(field.h)
  const s = Math.max(fw / img.w, fh / img.h) * (cz || 1)
  return { mx: (img.w - fw / s) / 2, my: (img.h - fh / s) / 2 }
}

/** Utsnittets midtpunkt i kilden (andel 0…1). Samme regning som cover(); akse uten slark → null. */
export function focusOf(img: Dims, field: Dims, cz: number, cx: number, cy: number): Focus {
  if (!ok(img) || !field.w || !field.h) return { x: null, y: null }
  const { mx, my } = slack(img, field, cz)
  return {
    x: Math.abs(mx) > img.w * NO_SLACK ? (img.w / 2 + cl1(cx) * mx) / img.w : null,
    y: Math.abs(my) > img.h * NO_SLACK ? (img.h / 2 + cl1(cy) * my) / img.h : null,
  }
}

/** cx/cy som legger motivpunktet midt i feltet (klemt til ±1). Akse uten slark eller ukjent punkt beholder `cur`. */
export function cropFor(img: Dims, field: Dims, cz: number, focus: Focus | null | undefined, cur: { cx: number; cy: number }): { cx: number; cy: number } {
  if (!ok(img) || !field.w || !field.h || !focus) return { cx: cur.cx, cy: cur.cy }
  const { mx, my } = slack(img, field, cz)
  return {
    cx: focus.x != null && Math.abs(mx) > img.w * NO_SLACK ? cl1((focus.x * img.w - img.w / 2) / mx) : cur.cx,
    cy: focus.y != null && Math.abs(my) > img.h * NO_SLACK ? cl1((focus.y * img.h - img.h / 2) / my) : cur.cy,
  }
}

/**
 * Motivpunktet for laget nå: det lagrede punktet brukes (per akse) bare hvis det fortsatt gir lagets nåværende cx/cy
 * (innen FOCUS_TOL), ellers avledes det på nytt fra cx/cy. Uten slark på en akse kan det ikke kontrolleres, og det
 * lagrede punktet beholdes. null = ukjent kildestørrelse.
 */
export function resolveFocus(L: CropLayer, img: Dims | null | undefined): Focus | null {
  if (!ok(img)) return null
  const field = { w: L.w, h: L.h }
  const der = focusOf(img, field, L.cz, L.cx, L.cy)
  const st = L.focus
  if (!st) return der
  const back = cropFor(img, field, L.cz, st, { cx: NaN, cy: NaN })
  const pick = (s: number | null | undefined, d: number | null, b: number, c: number): number | null => {
    if (s == null || !Number.isFinite(s)) return d
    if (d == null) return s // ingen slark: kan ikke kontrolleres, intensjonen beholdes
    return Math.abs(b - cl1(c)) <= FOCUS_TOL ? s : d
  }
  return { x: pick(st.x, der.x, back.cx, L.cx), y: pick(st.y, der.y, back.cy, L.cy) }
}

/** Kildestørrelsen: lastet bilde (dims) først, ellers lagret srcW/srcH. */
export function srcDims(L: CropLayer, dims?: ((src: string) => Dims | null | undefined) | null): Dims | null {
  const d = L.src && dims ? dims(L.src) : null
  if (ok(d)) return { w: d.w, h: d.h }
  return L.srcW && L.srcH && L.srcW > 0 && L.srcH > 0 ? { w: L.srcW, h: L.srcH } : null
}

/**
 * Utsnittet når laget får et nytt felt (`to`, samme bilde): zoom beholdes, motivpunktet legges på samme sted i kilden.
 * Ukjent kildestørrelse: cz/cx/cy beholdes som andeler («øverst» blir fortsatt «øverst»).
 */
export function carryCrop(L: CropLayer, to: Dims, dims?: ((src: string) => Dims | null | undefined) | null): Crop & { focus?: Focus | null; srcW?: number; srcH?: number } {
  const img = srcDims(L, dims)
  if (!img) return { cz: L.cz, cx: L.cx, cy: L.cy }
  const focus = resolveFocus(L, img)
  return { cz: L.cz, ...cropFor(img, to, L.cz, focus, L), focus, srcW: img.w, srcH: img.h }
}

/** Har to bilder samme form (sideforhold innen 1 %)? */
export function sameShape(a: Dims, b: Dims): boolean {
  return Math.abs(a.w / a.h / (b.w / b.h) - 1) <= 0.01
}

/** Eierbeslutning 1: beholdes utsnittet når bildet `from` byttes med `to`? (se KEEP_CROP_ON_NEW_SHAPE) */
export function keepCropOnReplace(from: Dims, to: Dims): boolean {
  return KEEP_CROP_ON_NEW_SHAPE || sameShape(from, to)
}

/**
 * Utsnittet når bildet i en bildeplass byttes (N-02). Tom plass eller ukjent gammelt bilde: midtstilt som før.
 * Ellers beholdes zoom og motivpunktet (samme relative punkt i det nye bildet; samme form → identisk utsnitt).
 */
export function replaceCrop(L: CropLayer, oldImg: Dims | null | undefined, newImg: Dims): Crop & { focus: Focus | null; srcW: number; srcH: number } {
  const reset = { cz: 1, cx: 0, cy: 0, focus: null, srcW: newImg.w, srcH: newImg.h }
  const from = L.src ? srcDims(L, oldImg ? () => oldImg : null) : null
  if (!from || !ok(newImg) || !keepCropOnReplace(from, newImg)) return reset
  const focus = resolveFocus(L, from)
  return { cz: L.cz, ...cropFor(newImg, L, L.cz, focus, L), focus, srcW: newImg.w, srcH: newImg.h }
}
