import type { Mask } from './mask'

/**
 * Hovedmotivet fra tre små modeller som stemmer sammen. Hver for seg mister de noe: ormbg (Objekt) mister armer og mørke
 * klær, MODNet (Person) tar med bakgrunn, og personmodellen er grov i kanten. Målt på 16 ekte bilder av folk (2027-01-01)
 * ga de sammen armen, skjørtet og personen i kanten som ormbg manglet, uten bakgrunnen MODNet tok med.
 */

/** Så mye av bildet må være mennesker før personmodellene teller. */
const PEOPLE = 0.004

export function hasPeople(q: Mask): boolean {
  let n = 0
  for (let i = 0; i < q.length; i++) if ((q[i] as number) > 127) n++
  return n > q.length * PEOPLE
}

const LO = 0.56 * 255, SPAN = 0.34 * 255

/**
 * `o` = ormbg, `n` = MODNet, `q` = personmodellen, alle i samme størrelse. ormbg alene er nok (ting folk holder), de to
 * andre må være enige for å legge til noe ormbg ikke så, og det ormbg er usikker på, avgjøres av dem.
 * `onlyPeople` («Person»): ting ormbg tar med alene, for eksempel puten bak en person, og løse deler uten mennesker i tas bort.
 */
export function fuse(o: Mask, n: Mask, q: Mask, w: number, h: number, onlyPeople = false): Mask {
  const a = new Uint8ClampedArray(o.length)
  for (let i = 0; i < a.length; i++) {
    const N = n[i] as number, Q = q[i] as number
    const veto = onlyPeople ? (1 - N / 255) * Math.max(0, Math.min(255, (153 - Q) * 5)) : 0
    const t = Math.max(0, Math.min(1, ((o[i] as number) + 0.5 * (N + Q) - veto - LO) / SPAN))
    a[i] = Math.round(255 * t * t * (3 - 2 * t))
  }
  return isolated(a, w, h, onlyPeople ? q : null)
}

/**
 * Tar bort løse flekker: deler under 1 % av den største, og (`people`) deler uten mennesker i. Regnes på et grovt rutenett,
 * så det går raskt også på store bilder. Endrer og returnerer masken.
 */
export function isolated(a: Mask, W: number, H: number, people: Mask | null): Mask {
  const k = Math.max(1, Math.ceil(Math.max(W, H) / 512))
  const w = Math.ceil(W / k), h = Math.ceil(H / k)
  const on = new Uint8Array(w * h), who = new Uint8Array(w * h)
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const c = Math.floor(y / k) * w + Math.floor(x / k)
    if ((a[i] as number) > 20) on[c] = 1
    if (people && (people[i] as number) > 127) who[c] = 1
  }
  const id = new Int32Array(w * h)
  const size = [0], hit = [0]
  const stack: number[] = []
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || id[s]) continue
    const n = size.length
    let c = 0, p = 0
    id[s] = n
    stack.push(s)
    while (stack.length) {
      const v = stack.pop() as number
      c++
      p += who[v] as number
      const x = v % w
      for (const u of [v - w, v + w, x > 0 ? v - 1 : -1, x < w - 1 ? v + 1 : -1]) if (u >= 0 && u < on.length && on[u] && !id[u]) {
        id[u] = n
        stack.push(u)
      }
    }
    size.push(c)
    hit.push(p)
  }
  const max = Math.max(...size)
  const keep = size.map((c, n) => n > 0 && c >= max * 0.01 && (!people || (hit[n] as number) >= c * 0.08))
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (a[i] && !keep[id[Math.floor(y / k) * w + Math.floor(x / k)] as number]) a[i] = 0
  return a
}
