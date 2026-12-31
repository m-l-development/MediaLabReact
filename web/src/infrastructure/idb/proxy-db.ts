import { request, written } from './idb'

/**
 * Lette arbeidskopier av store videoer (Motion design). Egen database per bruker: kopiene kan alltid lages på nytt fra
 * originalen, så de holdes utenfor «Dine medier» og prosjektene, og kan slettes uten at noe går tapt.
 */
export const proxyDbName = (uid: string | null): string => (uid ? `motionproxy@${uid}` : 'motionproxy')

export interface ProxyRow { blob: Blob; at: number }
const STORE = 'proxy'

async function withDb<T>(uid: string | null, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  const r = indexedDB.open(proxyDbName(uid), 1)
  r.onupgradeneeded = () => void r.result.createObjectStore(STORE)
  const db = await request(r)
  try {
    return await fn(db.transaction(STORE, mode).objectStore(STORE))
  } finally {
    db.close()
  }
}

export const proxyGet = (uid: string | null, id: string): Promise<ProxyRow | undefined> => withDb(uid, 'readonly', (s) => request(s.get(id) as IDBRequest<ProxyRow | undefined>))
export const proxyPut = (uid: string | null, id: string, row: ProxyRow): Promise<void> => withDb(uid, 'readwrite', (s) => written(s, (o) => o.put(row, id)))
export const proxyDel = (uid: string | null, id: string): Promise<void> => withDb(uid, 'readwrite', (s) => written(s, (o) => o.delete(id)))
export const proxyIds = async (uid: string | null): Promise<string[]> => (await withDb(uid, 'readonly', (s) => request(s.getAllKeys()))).map(String)
