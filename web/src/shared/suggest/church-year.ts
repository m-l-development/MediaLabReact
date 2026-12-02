/**
 * Kirkeåret for designforslagene (L8, docs/plan-videreutvikling-2026-12.md §9): hvilke høytider og sesonger som er nå,
 * og hvilke som kommer snart, for en gitt dato. Rent regelbasert og uten tidssoner: datoen leses som lokal kalenderdato.
 *
 * Reglene (forenklet, nok til å foreslå maler):
 * - advent: første søndag i advent (fjerde søndag før 25. des.) til 23. des.
 * - jul: 24. des. til 6. jan.; nyttår: 27. des. til 6. jan.
 * - epifani: 6. jan. til dagen før fastelavnssøndag
 * - fastetid: fastelavnssøndag (påskedag − 49) til lørdag før palmesøndag
 * - påske: palmesøndag (påskedag − 7) til 2. påskedag (påskedag etter computus, gregoriansk)
 * - pinse: uka før pinsedag (påskedag + 49) til 2. pinsedag
 * - 17. mai: 10.–17. mai; konfirmasjon: 1. mai–30. juni; sankthans: 17.–24. juni; sommer: 25. juni–15. aug.
 * - høsttakkefest: september–oktober; allehelgen: uka før første søndag i november til den søndagen
 */
export const SEASONS = ['advent', 'jul', 'nyttar', 'epifani', 'faste', 'paske', 'pinse', '17mai', 'konfirmasjon', 'sankthans', 'sommer', 'hosttakk', 'allehelgen'] as const
export type Season = (typeof SEASONS)[number]

/** Dager før starten der en høytid regnes som «kommer snart». */
export const LEAD_DAYS = 42

/** Dagnummer (dager siden 1970-01-01) for en kalenderdato; UTC, så sommertid ikke forskyver noe. */
export const dayNum = (y: number, m: number, d: number): number => Math.round(Date.UTC(y, m - 1, d) / 864e5)
const dayOf = (t: Date): number => dayNum(t.getFullYear(), t.getMonth() + 1, t.getDate())

/** Påskedag (anonym gregoriansk computus, Meeus/Jones/Butcher): [måned, dag]. */
export function easter(y: number): [number, number] {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return [month, day]
}

/** Ukedag for et dagnummer (0 = søndag). 1970-01-01 var en torsdag. */
const weekday = (n: number): number => (((n + 4) % 7) + 7) % 7

/** Første søndag i advent: søndagen mellom 27. nov. og 3. des. */
export function firstAdvent(y: number): number {
  const d24 = dayNum(y, 12, 24)
  // fjerde søndag før 25. des.: siste søndag på eller før 24. des., minus tre uker
  return d24 - weekday(d24) - 21
}

/** Første søndag i november (allehelgensdag i Norge). */
export function allSaints(y: number): number {
  const n1 = dayNum(y, 11, 1)
  return n1 + ((7 - weekday(n1)) % 7)
}

/** Periodene i ett kalenderår (dagnummer, begge ender med). Jul og nyttår går over årsskiftet. */
function periods(y: number): [Season, number, number][] {
  const [em, ed] = easter(y)
  const E = dayNum(y, em, ed)
  return [
    ['jul', dayNum(y - 1, 12, 24), dayNum(y, 1, 6)],
    ['nyttar', dayNum(y - 1, 12, 27), dayNum(y, 1, 6)],
    ['epifani', dayNum(y, 1, 6), E - 50],
    ['faste', E - 49, E - 8],
    ['paske', E - 7, E + 1],
    ['17mai', dayNum(y, 5, 10), dayNum(y, 5, 17)],
    ['pinse', E + 42, E + 50],
    ['konfirmasjon', dayNum(y, 5, 1), dayNum(y, 6, 30)],
    ['sankthans', dayNum(y, 6, 17), dayNum(y, 6, 24)],
    ['sommer', dayNum(y, 6, 25), dayNum(y, 8, 15)],
    ['hosttakk', dayNum(y, 9, 1), dayNum(y, 10, 31)],
    ['allehelgen', allSaints(y) - 7, allSaints(y)],
    ['advent', firstAdvent(y), dayNum(y, 12, 23)],
    ['jul', dayNum(y, 12, 24), dayNum(y + 1, 1, 6)],
    ['nyttar', dayNum(y, 12, 27), dayNum(y + 1, 1, 6)],
  ]
}

export interface Upcoming { season: Season; start: Date; days: number }
export interface ChurchYear {
  /** Høytider/sesonger som gjelder nå, de korteste (mest bestemte) først. */
  current: Season[]
  /** Høytider som starter innen LEAD_DAYS dager, nærmeste først. */
  upcoming: Upcoming[]
}

const dateOf = (n: number): Date => {
  const t = new Date(n * 864e5)
  return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())
}

export function churchYear(date: Date): ChurchYear {
  const today = dayOf(date)
  const y = date.getFullYear()
  const all = [...periods(y), ...periods(y + 1)]
  const cur = all.filter(([, a, b]) => a <= today && today <= b).sort((p, q) => (p[2] - p[1]) - (q[2] - q[1]) || SEASONS.indexOf(p[0]) - SEASONS.indexOf(q[0]))
  const current = [...new Set(cur.map((p) => p[0]))]
  const seen = new Set<Season>(current)
  const upcoming: Upcoming[] = []
  for (const [s, a] of all.filter(([, a]) => a > today && a - today <= LEAD_DAYS).sort((p, q) => p[1] - q[1] || SEASONS.indexOf(p[0]) - SEASONS.indexOf(q[0]))) {
    if (seen.has(s)) continue
    seen.add(s)
    upcoming.push({ season: s, start: dateOf(a), days: a - today })
  }
  return { current, upcoming }
}

/** Anledningen forslagene starter med: det som gjelder nå, ellers det som kommer først (innen LEAD_DAYS), ellers null. */
export function defaultSeason(date: Date): Season | null {
  const cy = churchYear(date)
  return cy.current[0] ?? cy.upcoming[0]?.season ?? null
}
