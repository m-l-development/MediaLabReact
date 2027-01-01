import type { Asset } from '../../domain/asset'
import type { AssetId, ContentHash } from '../../domain/ids'
import type { ProjectEnvelope } from '../../domain/project'
import type { AssetRepository } from '../../services/assets/types'
import { revMatches, withCloud, type ProjectRepository, type PutIfResult } from '../../services/projects/types'
import type { ChunkStore } from '../../services/projects/chunk-store'
import { isQuotaError, openDatabase, request, transactionDone, written } from './idb'

/**
 * Den nye appens database, én per bruker: `medialab@<bruker-id>` (se docs/media-model.md §7).
 * Gamle databaser (photodesign, thumbstudio …) røres aldri; de leses av infrastructure/legacy-import.
 */
export const MEDIA_DB_VERSION = 1

export const STORES = {
  assets: 'assets',
  blobs: 'blobs',
  projects: 'projects',
  elements: 'elements',
  settings: 'settings',
  legacyImports: 'legacy-imports',
} as const

export function mediaDbName(userId: string | null): string {
  return `medialab@${userId ?? 'lokal'}`
}

export function openMediaDb(userId: string | null, factory?: IDBFactory): Promise<IDBDatabase> {
  return openDatabase(mediaDbName(userId), MEDIA_DB_VERSION, (db, oldVersion) => {
    if (oldVersion < 1) {
      const assets = db.createObjectStore(STORES.assets, { keyPath: 'id' })
      assets.createIndex('hash', 'content.hash')
      assets.createIndex('createdAt', 'createdAt')
      db.createObjectStore(STORES.blobs)
      const projects = db.createObjectStore(STORES.projects, { keyPath: 'id' })
      projects.createIndex('tool', 'tool')
      projects.createIndex('updatedAt', 'updatedAt')
      projects.createIndex('assets', 'assets', { multiEntry: true })
      db.createObjectStore(STORES.elements, { keyPath: 'id' })
      db.createObjectStore(STORES.settings)
      db.createObjectStore(STORES.legacyImports)
    }
  }, factory)
}

/**
 * Innhold lagres som Blob (nettleseren lagrer den effektivt). Der Blob ikke kan klones (enkelte testmiljøer),
 * lagres bytes + type og gjøres om til Blob ved lesing.
 */
type StoredBlob = Blob | { bytes: ArrayBuffer; type: string }

async function toStored(blob: Blob, blobCloneable: boolean): Promise<StoredBlob> {
  return blobCloneable ? blob : { bytes: await blob.arrayBuffer(), type: blob.type }
}

function fromStored(v: StoredBlob | undefined): Blob | undefined {
  if (!v) return undefined
  return v instanceof Blob ? v : new Blob([v.bytes], { type: v.type })
}

export function createAssetRepository(db: IDBDatabase, opts: { blobCloneable?: boolean } = {}): AssetRepository {
  // false når nettleseren har avvist en Blob (WebKit/Safari i privat modus): da lagres bytes + type resten av økten
  let blobCloneable = opts.blobCloneable ?? true
  const store =(name: string, mode: IDBTransactionMode) => db.transaction(name, mode).objectStore(name)
  return {
    async putAsset(asset) {
      await written(store(STORES.assets, 'readwrite'), (s) => s.put(asset))
    },
    async getAsset(id) {
      return request(store(STORES.assets, 'readonly').get(id) as IDBRequest<Asset | undefined>)
    },
    async listAssets() {
      return request(store(STORES.assets, 'readonly').getAll() as IDBRequest<Asset[]>)
    },
    async findByHash(hash) {
      return request(store(STORES.assets, 'readonly').index('hash').getAll(hash) as IDBRequest<Asset[]>)
    },
    async deleteAsset(id: AssetId) {
      await written(store(STORES.assets, 'readwrite'), (s) => s.delete(id))
    },
    async putBlob(hash: ContentHash, blob) {
      // Lag verdien før transaksjonen åpnes (asynkron lesing ville lukket den).
      const write = async (asBlob: boolean) => {
        const value = await toStored(blob, asBlob)
        const tx = db.transaction(STORES.blobs, 'readwrite')
        tx.objectStore(STORES.blobs).put(value, hash)
        await transactionDone(tx)
      }
      if (!blobCloneable) return write(false)
      try {
        await write(true)
      } catch (e) {
        // full lagring: bytes tar like mye plass, og en stor video ville blitt lest helt inn i minnet (krasj)
        if (isQuotaError(e)) throw e
        // WebKit (Safari i privat modus, Playwright WebKit) kan avvise Blob i IndexedDB; bytes + type virker overalt
        blobCloneable = false
        await write(false)
      }
    },
    async getBlob(hash) {
      return fromStored(await request(store(STORES.blobs, 'readonly').get(hash) as IDBRequest<StoredBlob | undefined>))
    },
    async deleteBlob(hash) {
      await written(store(STORES.blobs, 'readwrite'), (s) => s.delete(hash))
    },
  }
}

/**
 * Versjonsdeler (F-08) i nøkkel/verdi-lageret `settings` (ingen ny databaseversjon, så åpne faner med eldre kode
 * påvirkes ikke): `chunk:<hash>` = innholdet, `chunkmeta:<hash>` = { at, size } (så oversikten kan leses uten å laste
 * innholdet). Skriving og sjekk av eksisterende deler skjer i én transaksjon.
 */
export function createChunkStore(db: IDBDatabase): ChunkStore {
  const S = STORES.settings
  const range = (p: string) => IDBKeyRange.bound(p, `${p}￿`)
  return {
    put(entries) {
      if (!entries.size) return Promise.resolve()
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(S, 'readwrite')
        const s = tx.objectStore(S)
        const at = Date.now()
        for (const [h, v] of entries) {
          const meta = s.get(`chunkmeta:${h}`)
          meta.onsuccess = () => {
            if (meta.result) return
            s.put(v, `chunk:${h}`)
            s.put({ at, size: v.length }, `chunkmeta:${h}`)
          }
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error ?? new Error('Transaksjonen ble avbrutt'))
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-feil'))
      })
    },
    get(hashes) {
      return new Promise((resolve, reject) => {
        const out = new Map<string, string>()
        const tx = db.transaction(S, 'readonly')
        const s = tx.objectStore(S)
        for (const h of new Set(hashes)) {
          const r = s.get(`chunk:${h}`)
          r.onsuccess = () => {
            if (typeof r.result === 'string') out.set(h, r.result)
          }
        }
        tx.oncomplete = () => resolve(out)
        tx.onabort = () => reject(tx.error ?? new Error('Transaksjonen ble avbrutt'))
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-feil'))
      })
    },
    async list() {
      const tx = db.transaction(S, 'readonly')
      const s = tx.objectStore(S)
      const keys = request(s.getAllKeys(range('chunkmeta:')))
      const vals = request(s.getAll(range('chunkmeta:')) as IDBRequest<{ at: number; size: number }[]>)
      const [k, v] = await Promise.all([keys, vals])
      return k.map((key, i) => ({ hash: String(key).slice('chunkmeta:'.length), at: v[i]?.at ?? 0, size: v[i]?.size ?? 0 }))
    },
    async delete(hashes) {
      const tx = db.transaction(S, 'readwrite')
      const s = tx.objectStore(S)
      for (const h of hashes) {
        s.delete(`chunk:${h}`)
        s.delete(`chunkmeta:${h}`)
      }
      await transactionDone(tx)
    },
  }
}

/**
 * Hvilke prosjekter som ligger i papirkurven (ID → verktøy), så den kan vises uten å lese alle prosjektene. Fasiten er
 * `trashedAt` på selve prosjektet; begge skrives i samme transaksjon.
 */
const TRASH_KEY = 'projects.trash'
type TrashIndex = Record<string, string>
const live = (p: ProjectEnvelope | undefined) => (p && p.trashedAt === undefined ? p : undefined)

export function createProjectRepository(db: IDBDatabase): ProjectRepository {
  const store = (mode: IDBTransactionMode) => db.transaction(STORES.projects, mode).objectStore(STORES.projects)
  /** Leser prosjektet og listen over papirkurven, og lar `fn` skrive, i én transaksjon (se `putIf` om tilbakekallene). */
  const inTrash = <T>(id: string, start: T, fn: (o: { s: IDBObjectStore; p: ProjectEnvelope | undefined; mark: (tool: string | null) => void }) => T): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let out = start
      const tx = db.transaction([STORES.projects, STORES.settings], 'readwrite')
      const s = tx.objectStore(STORES.projects)
      const set = tx.objectStore(STORES.settings)
      const get = s.get(id) as IDBRequest<ProjectEnvelope | undefined>
      get.onsuccess = () => {
        const idx = set.get(TRASH_KEY) as IDBRequest<TrashIndex | undefined>
        idx.onsuccess = () => {
          out = fn({
            s, p: get.result, mark: (tool) => {
              const { [id]: _old, ...rest } = idx.result ?? {}
              set.put(tool ? { ...rest, [id]: tool } : rest, TRASH_KEY)
            },
          })
        }
      }
      tx.oncomplete = () => resolve(out)
      tx.onabort = () => reject(tx.error ?? new Error('Transaksjonen ble avbrutt'))
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-feil'))
    })
  return {
    chunks: createChunkStore(db),
    async put(project) {
      await written(store('readwrite'), (s) => s.put(project))
    },
    putIf(project, expectedRev, opts) {
      // Lesing og skriving i samme readwrite-transaksjon, koblet med tilbakekall (ingen await imellom: nettleseren,
      // særlig Safari, lukker transaksjonen når den går tom for forespørsler). To faner kan derfor ikke begge «vinne».
      return new Promise<PutIfResult>((resolve, reject) => {
        let result: PutIfResult = { ok: true }
        const tx = db.transaction(STORES.projects, 'readwrite')
        const s = tx.objectStore(STORES.projects)
        const get = s.get(project.id) as IDBRequest<ProjectEnvelope | undefined>
        get.onsuccess = () => {
          const current = live(get.result)
          if (revMatches(current, expectedRev)) s.put(withCloud(project, current, opts))
          else result = { ok: false, current }
        }
        tx.oncomplete = () => resolve(result)
        tx.onabort = () => reject(tx.error ?? new Error('Transaksjonen ble avbrutt'))
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-feil'))
      })
    },
    async get(id) {
      return live(await request(store('readonly').get(id) as IDBRequest<ProjectEnvelope | undefined>))
    },
    async list(tool) {
      const s = store('readonly')
      const all = tool ? s.index('tool').getAll(tool) : s.getAll()
      return (await request(all as IDBRequest<ProjectEnvelope[]>)).filter(live)
    },
    async delete(id) {
      await written(store('readwrite'), (s) => s.delete(id))
    },
    deleteIf(id, expectedRev) {
      return new Promise<PutIfResult>((resolve, reject) => {
        let result: PutIfResult = { ok: true }
        const tx = db.transaction(STORES.projects, 'readwrite')
        const s = tx.objectStore(STORES.projects)
        const get = s.get(id) as IDBRequest<ProjectEnvelope | undefined>
        get.onsuccess = () => {
          const current = live(get.result)
          if (!current) return
          if ((current.rev ?? 0) === expectedRev) s.delete(id)
          else result = { ok: false, current }
        }
        tx.oncomplete = () => resolve(result)
        tx.onabort = () => reject(tx.error ?? new Error('Transaksjonen ble avbrutt'))
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-feil'))
      })
    },
    trash: (id, expectedRev, at) => inTrash<PutIfResult>(id, { ok: true }, ({ s, p, mark }) => {
      if (!live(p) || !p) return { ok: true }
      if (expectedRev !== null && (p.rev ?? 0) !== expectedRev) return { ok: false, current: p }
      s.put({ ...p, trashedAt: at })
      mark(p.tool)
      return { ok: true }
    }),
    async listTrash(tool) {
      const tx = db.transaction([STORES.projects, STORES.settings], 'readonly')
      const s = tx.objectStore(STORES.projects)
      return new Promise((resolve, reject) => {
        const out: ProjectEnvelope[] = []
        const idx = tx.objectStore(STORES.settings).get(TRASH_KEY) as IDBRequest<TrashIndex | undefined>
        idx.onsuccess = () => {
          for (const [id, t] of Object.entries(idx.result ?? {})) {
            if (t !== tool) continue
            const g = s.get(id) as IDBRequest<ProjectEnvelope | undefined>
            g.onsuccess = () => { if (g.result?.trashedAt !== undefined) out.push(g.result) }
          }
        }
        tx.oncomplete = () => resolve(out)
        tx.onabort = () => reject(tx.error ?? new Error('Transaksjonen ble avbrutt'))
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-feil'))
      })
    },
    untrash: (id) => inTrash(id, false, ({ s, p, mark }) => {
      mark(null)
      if (p?.trashedAt === undefined) return false
      const { trashedAt: _at, ...rest } = p
      s.put(rest)
      return true
    }),
    purge: (id) => inTrash<void>(id, undefined, ({ s, p, mark }) => {
      mark(null)
      if (p?.trashedAt !== undefined) s.delete(id)
    }),
    async usedBy(assetId) {
      // A-2/S-P-08: den lagrede `assets`-listen kan være ufullstendig (prosjekter lagret før S-P-08 mangler f.eks.
      // bildefyll i tekst). Derfor leses selve innholdet i alle prosjekter: lag, fyll, gruppemaler, versjoner i dokumentet
      // og versjonsmanifestenes `assets`. Brukes bare før et bilde slettes, så kostnaden er akseptabel.
      const rows = await request(store('readonly').getAll() as IDBRequest<ProjectEnvelope[]>)
      const ids = rows.filter((p) => (p.assets ?? []).includes(assetId) || JSON.stringify(p.doc ?? null).includes(assetId)).map((p) => p.id)
      // QL-12: et bilde som bare finnes i ulagrede endringer i nødlageret (localStorage), er også i bruk
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (k?.startsWith('medialab.rescue.') && (localStorage.getItem(k) ?? '').includes(assetId)) {
            ids.push(`rescue:${k}` as ProjectEnvelope['id'])
            break
          }
        }
      } catch {
        // ingen tilgang til localStorage
      }
      return ids
    },
  }
}

/** Liten nøkkel/verdi-lager for importlogg og innstillinger. */
export function createKeyValue(db: IDBDatabase, name: typeof STORES.legacyImports | typeof STORES.settings) {
  const store = (mode: IDBTransactionMode) => db.transaction(name, mode).objectStore(name)
  return {
    get: <T>(key: string) => request(store('readonly').get(key) as IDBRequest<T | undefined>),
    set: async (key: string, value: unknown) => {
      await written(store('readwrite'), (s) => s.put(value, key))
    },
    /** Leser og skriver i én transaksjon: ingen annen fane kan lagre imellom. Kaster `fn`, skrives ingenting. */
    update: <T>(key: string, fn: (current: T | undefined) => T): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(name, 'readwrite')
        const s = tx.objectStore(name)
        let out: T
        let failed: unknown = null
        const get = s.get(key) as IDBRequest<T | undefined>
        get.onsuccess = () => {
          try {
            out = fn(get.result)
            s.put(out, key)
          } catch (e) {
            failed = e
            tx.abort()
          }
        }
        tx.oncomplete = () => resolve(out)
        tx.onabort = () => reject(failed ?? tx.error ?? new Error('idb'))
        tx.onerror = () => reject(tx.error ?? new Error('idb'))
      }),
  }
}
