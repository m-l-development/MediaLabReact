/**
 * Tynn, løftebasert innpakning rundt IndexedDB. Ingen avhengigheter; brukes av lagrene i infrastructure/.
 */

export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB-feil'))
  })
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('Transaksjonen ble avbrutt'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-feil'))
  })
}

/** Utfører en skriving og venter til den er trygt lagret (en full lagring kan avvise først når transaksjonen avsluttes). */
export async function written(store: IDBObjectStore, op: (s: IDBObjectStore) => IDBRequest): Promise<void> {
  const done = transactionDone(store.transaction)
  try {
    op(store)
  } catch (e) {
    done.catch(() => undefined)
    throw e
  }
  await done
}

/** Er lagringen full? */
export const isQuotaError = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'QuotaExceededError'

/**
 * Forbindelsen til databasen er borte (ikke en feil ved selve lagringen). Safari og iPhone bryter den når appen har
 * ligget i bakgrunnen, og Chromium når lageret startes på nytt; alt feilet da til siden ble lastet på nytt.
 */
export function isConnectionLost(e: unknown): boolean {
  const x = e as { name?: string; message?: string } | null
  if (!x) return false
  return x.name === 'InvalidStateError' || /connection (to .*server )?(is |was )?(lost|clos)|database connection|server lost/i.test(x.message ?? '')
}

/** En database som åpnes på nytt når forbindelsen er brutt. */
export interface LiveDb {
  /** Kjører `fn` mot databasen; er forbindelsen borte, åpnes den på nytt og `fn` prøves én gang til. */
  run<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T>
  /** Lukker for godt (utlogging, brukerbytte). */
  close(): void
}

/** Databasene som er åpne nå (lukkes for godt før brukerens lokale data slettes, ellers ville en lagring opprettet dem igjen). */
const alive = new Set<LiveDb>()
export function closeLiveDatabases(): void {
  for (const l of [...alive]) l.close()
}

export function liveDatabase(first: IDBDatabase, open: () => Promise<IDBDatabase>): LiveDb {
  let db = first
  let closed = false
  let opening: Promise<void> | null = null
  const reopen = (bad: IDBDatabase): Promise<void> => {
    if (db !== bad) return Promise.resolve() // en annen operasjon har alt koblet til igjen
    opening ??= open().then(
      (n) => {
        try {
          bad.close()
        } catch {
          // allerede lukket
        }
        db = n
        if (closed) n.close()
      },
    ).finally(() => { opening = null })
    return opening
  }
  const live: LiveDb = {
    async run(fn) {
      const used = db
      try {
        return await fn(used)
      } catch (e) {
        if (closed || !isConnectionLost(e)) throw e
        await reopen(used)
        return fn(db)
      }
    },
    close() {
      closed = true
      alive.delete(live)
      db.close()
    },
  }
  alive.add(live)
  return live
}

/** Et lager (samling av asynkrone metoder) som alltid bruker den forbindelsen som lever. `fixed` = felt som ikke er metoder. */
export function onLive<T extends object>(live: LiveDb, make: (db: IDBDatabase) => T, fixed: Partial<T> = {}): T {
  const made = new WeakMap<IDBDatabase, T>()
  const of = (db: IDBDatabase): T => {
    const have = made.get(db)
    if (have) return have
    const t = make(db)
    made.set(db, t)
    return t
  }
  return new Proxy({} as T, {
    get(_t, k) {
      if (typeof k !== 'string' || k === 'then') return undefined
      if (k in fixed) return fixed[k as keyof T]
      return (...a: unknown[]) => live.run(async (db) => {
        const f = (of(db) as Record<string, ((...x: unknown[]) => unknown) | undefined>)[k]
        if (!f) throw new TypeError(`Ukjent operasjon: ${k}`)
        return f(...a)
      })
    },
  })
}

export type Upgrade = (db: IDBDatabase, oldVersion: number, tx: IDBTransaction) => void

export function openDatabase(name: string, version: number, upgrade: Upgrade, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, version)
    req.onupgradeneeded = (e) => {
      const tx = req.transaction
      if (tx) upgrade(req.result, e.oldVersion, tx)
    }
    req.onsuccess = () => {
      const db = req.result
      // En annen fane med nyere versjon: lukk, så den kan oppgradere.
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => reject(req.error ?? new Error(`Kunne ikke åpne ${name}`))
    req.onblocked = () => reject(new Error(`${name} er åpen i en annen fane med en eldre versjon. Lukk den andre fanen og prøv igjen.`))
  })
}

/** Åpner en eksisterende database uten å opprette den (for lesing av gamle data). Returnerer null hvis den ikke finnes. */
export async function openExisting(name: string, factory: IDBFactory = indexedDB): Promise<IDBDatabase | null> {
  if (typeof factory.databases === 'function') {
    const all = await factory.databases()
    if (!all.some((d) => d.name === name)) return null
  }
  return new Promise((resolve, reject) => {
    let created = false
    const req = factory.open(name)
    req.onupgradeneeded = () => {
      // Databasen fantes ikke: avbryt så vi ikke lager en tom kopi.
      created = true
      req.transaction?.abort()
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => (created ? resolve(null) : reject(req.error ?? new Error(`Kunne ikke åpne ${name}`)))
  })
}

export async function readAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  if (!db.objectStoreNames.contains(store)) return []
  return request(db.transaction(store, 'readonly').objectStore(store).getAll() as IDBRequest<T[]>)
}
