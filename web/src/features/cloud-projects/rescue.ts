/**
 * Nødlagring av ulagrede endringer (S-P-04): når fanen lukkes eller lastes på nytt (pagehide), eller når en vanlig
 * lagring feiler (IndexedDB-feil, full kvote), skrives endringene synkront til localStorage. Det er det eneste lageret
 * nettleseren garantert rekker å skrive når siden forsvinner. Neste gang dokumentet åpnes (på alle måter: fra listen,
 * etter omlasting, som nytt dokument), tilbys de.
 *
 * Regel (QL-01): en oppføring slettes bare når NØYAKTIG det innholdet er trygt lagret (samme signatur, `rescueClearIf`),
 * eller når brukeren selv forkaster den. En lagring av et annet dokument, eller av en annen tilstand, rører den ikke.
 *
 * Grenser: localStorage har plass til noen få MB per side. Får ikke endringene plass, gir `rescuePut` false, og
 * kalleren varsler brukeren.
 */
import { localDataWiped, localUser, RESCUE_PREFIX as PREFIX } from '../../infrastructure/local-user'

/** `o` = brukeren endringene tilhører (delt PC: en annen bruker får dem aldri tilbudt). Eldre oppføringer mangler den. */
export interface Rescue<T> { at: number; data: T; sig?: string; o?: string }

/** Kanonisk JSON (sorterte nøkler, uten undefined), så samme innhold gir samme tekst uansett feltrekkefølge. */
function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon)
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {}
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const x = (v as Record<string, unknown>)[k]
      if (x !== undefined) o[k] = canon(x)
    }
    return o
  }
  return v === undefined ? null : v
}

/** Signatur av innhold (FNV-1a over kanonisk JSON, pluss lengde). */
export function sigOf(value: unknown): string {
  const s = JSON.stringify(canon(value))
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${(h >>> 0).toString(16)}.${s.length}`
}

export function rescuePut(key: string, data: unknown, sig?: string, now = Date.now()): boolean {
  if (localDataWiped()) return false
  const o = localUser()
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ at: now, data, ...(sig ? { sig } : {}), ...(o ? { o } : {}) }))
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

/** Sletter oppføringen (brukeren har forkastet den, eller den er tatt inn). */
export function rescueClear(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key)
  } catch {
    // ingenting å rydde
  }
}

/** Sletter oppføringen bare hvis den gjelder nøyaktig dette innholdet (som nå er trygt lagret). */
export function rescueClearIf(key: string, sig: string): void {
  const r = rescueGet(key)
  if (r?.sig && r.sig === sig) rescueClear(key)
}

/**
 * Hver fane (sideinnlasting) har sin egen nøkkel (QL-05): to faner som lukkes med hver sine ulagrede endringer i samme
 * dokument, skriver ikke over hverandre, og en lagring i én fane rører aldri en annen fanes oppføring.
 */
export const TAB_ID = (() => {
  try {
    return crypto.randomUUID().slice(0, 8)
  } catch {
    return Math.random().toString(36).slice(2, 10)
  }
})()

/** Nøkkelen denne fanen bruker for et dokument (`base` = f.eks. `pd.<id>`). */
export const rescueKey = (base: string): string => `${base}.${TAB_ID}`

/** Alle oppføringer for et dokument, fra alle faner (også eldre uten fane-ID), nyeste først. */
export function rescueEntries<T>(base: string): { key: string; r: Rescue<T> }[] {
  const out: { key: string; r: Rescue<T> }[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const full = localStorage.key(i)
      if (!full?.startsWith(PREFIX)) continue
      const key = full.slice(PREFIX.length)
      if (key !== base && !(key.startsWith(`${base}.`) && !key.slice(base.length + 1).includes('.'))) continue
      const r = rescueGet<T>(key)
      if (r && (!r.o || r.o === localUser())) out.push({ key, r })
    }
  } catch {
    // ingen tilgang til localStorage
  }
  return out.sort((a, b) => b.r.at - a.r.at)
}

/**
 * Oppføringen er tatt inn i editoren, men ennå ikke lagret: den flyttes til denne fanens nøkkel for dokumentet (`base`)
 * i stedet for å slettes, så den overlever til innholdet faktisk er lagret (da rydder fanen sin egen nøkkel).
 */
export function rescueAdopt(key: string, base: string): void {
  const target = rescueKey(base)
  if (key === target) return
  const r = rescueGet(key)
  if (r && rescuePut(target, r.data, r.sig, r.at)) rescueClear(key)
}
