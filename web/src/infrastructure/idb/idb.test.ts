import { describe, expect, it, vi } from 'vitest'
import { isConnectionLost, isQuotaError, liveDatabase, onLive, written } from './idb'
import { createKeyValue, openMediaDb, STORES } from './media-db'

const name = () => `idb-test-${Math.random().toString(36).slice(2)}`

describe('brutt forbindelse til databasen', () => {
  it('åpnes på nytt, og operasjonen som feilet, gjennomføres', async () => {
    const n = name()
    const first = await openMediaDb(n)
    const open = vi.fn(() => openMediaDb(n))
    const live = liveDatabase(first, open)
    const kv = onLive(live, (db) => createKeyValue(db, STORES.settings))
    await kv.set('a', 1)
    first.close() // som når Safari bryter forbindelsen i bakgrunnen
    // flere operasjoner samtidig åpner den bare én gang
    await Promise.all([kv.set('b', 2), kv.set('c', 3)])
    expect(open).toHaveBeenCalledOnce()
    expect([await kv.get('a'), await kv.get('b'), await kv.get('c')]).toEqual([1, 2, 3])
    live.close()
  })
  it('andre feil prøves ikke på nytt, og en lukket base åpnes ikke igjen', async () => {
    const n = name()
    const open = vi.fn(() => openMediaDb(n))
    const live = liveDatabase(await openMediaDb(n), open)
    await expect(live.run(async () => { throw new DOMException('full', 'QuotaExceededError') })).rejects.toMatchObject({ name: 'QuotaExceededError' })
    live.close()
    await expect(live.run(async (db) => { db.transaction(STORES.settings) })).rejects.toBeTruthy()
    expect(open).not.toHaveBeenCalled()
  })
  it('kjenner igjen feilene', () => {
    expect(isConnectionLost(new DOMException('x', 'InvalidStateError'))).toBe(true)
    expect(isConnectionLost(new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError'))).toBe(true)
    expect(isConnectionLost(new DOMException('x', 'QuotaExceededError'))).toBe(false)
    expect(isQuotaError(new DOMException('x', 'QuotaExceededError'))).toBe(true)
  })
})

describe('written', () => {
  it('feiler når transaksjonen avbrytes etter at skrivingen så vellykket ut (full lagring)', async () => {
    const db = await openMediaDb(name())
    const s = db.transaction(STORES.settings, 'readwrite').objectStore(STORES.settings)
    await expect(written(s, (o) => {
      const r = o.put({ key: 'a', value: 1 }, ...(o.keyPath ? [] : ['a']))
      r.onsuccess = () => o.transaction.abort()
      return r
    })).rejects.toBeTruthy()
  })
})
