import { request, written } from './idb'

/**
 * Masker for tekst bak personen i video (Motion design). Egen database per bruker, som arbeidskopiene (proxy-db):
 * maskene kan alltid lages på nytt fra videoen, så de kan slettes uten at noe går tapt.
 */
export const maskDbName = (uid: string | null): string => (uid ? `motionmask@${uid}` : 'motionmask')

export interface MaskRow { media: string; blob: Blob; at: number }
const STORE = 'mask'

async function withDb<T>(uid: string | null, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  const r = indexedDB.open(maskDbName(uid), 1)
  r.onupgradeneeded = () => void r.result.createObjectStore(STORE, { autoIncrement: true }).createIndex('media', 'media')
  const db = await request(r)
  try {
    return await fn(db.transaction(STORE, mode).objectStore(STORE))
  } finally {
    db.close()
  }
}

export const masksOf = (uid: string | null, media: string): Promise<MaskRow[]> => withDb(uid, 'readonly', (s) => request(s.index('media').getAll(media) as IDBRequest<MaskRow[]>))
export const maskAdd = (uid: string | null, row: MaskRow): Promise<void> => withDb(uid, 'readwrite', (s) => written(s, (o) => o.add(row)))
/** Sletter maskene `gone` sier ja til. */
export const maskTidy = (uid: string | null, gone: (r: MaskRow) => boolean): Promise<void> => withDb(uid, 'readwrite', async (s) => {
  const keys = await request(s.getAllKeys())
  for (const k of keys) {
    const r = await request(s.get(k) as IDBRequest<MaskRow | undefined>)
    if (r && gone(r)) await request(s.delete(k))
  }
})
