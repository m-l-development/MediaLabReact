/**
 * Nødlagring av ulagrede endringer (S-P-04): når fanen lukkes eller lastes på nytt (pagehide), eller når en vanlig
 * lagring feiler (IndexedDB-feil, full kvote), skrives endringene synkront til localStorage. Det er det eneste lageret
 * nettleseren garantert rekker å skrive når siden forsvinner. Neste gang prosjektet åpnes, tilbys de («Hent tilbake» /
 * «Forkast»), og de slettes når de er tatt inn eller lagret vanlig.
 *
 * Grenser: localStorage har plass til noen få MB per side. Får ikke endringene plass, gir `rescuePut` false, og
 * kalleren varsler brukeren.
 */
const PREFIX = 'medialab.rescue.'

export interface Rescue<T> { at: number; data: T }

export function rescuePut(key: string, data: unknown, now = Date.now()): boolean {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ at: now, data }))
    return true
  } catch {
    return false
  }
}

export function rescueGet<T>(key: string): Rescue<T> | null {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (!raw) return null
    const r = JSON.parse(raw) as Rescue<T>
    return r && typeof r.at === 'number' && r.data != null ? r : null
  } catch {
    return null
  }
}

export function rescueClear(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key)
  } catch {
    // ingenting å rydde
  }
}
