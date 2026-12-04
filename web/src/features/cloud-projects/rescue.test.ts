import { describe, expect, it } from 'vitest'
import { rescueClearIf, rescueEntries, rescueGet, rescueKey, rescuePut, sigOf, TAB_ID } from './rescue'

/** QL-01/QL-05: nødlageret slettes bare ved nøyaktig samme innhold, og hver fane har sin egen nøkkel. */
describe('nødlager', () => {
  it('signaturen er lik for samme innhold uansett feltrekkefølge, ulik ved endring', () => {
    expect(sigOf({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(sigOf({ b: [1, { d: 3, c: 2 }], a: 1 }))
    expect(sigOf({ a: 1 })).not.toBe(sigOf({ a: 2 }))
    expect(sigOf({ a: 1, x: undefined })).toBe(sigOf({ a: 1 }))
  })

  it('clearIf sletter bare ved samme innhold', () => {
    rescuePut('t.a', { v: 1 }, sigOf({ v: 1 }))
    rescueClearIf('t.a', sigOf({ v: 2 }))
    expect(rescueGet('t.a')).not.toBeNull()
    rescueClearIf('t.a', sigOf({ v: 1 }))
    expect(rescueGet('t.a')).toBeNull()
    // uten signatur (eldre oppføring): slettes aldri automatisk
    rescuePut('t.b', { v: 1 })
    rescueClearIf('t.b', sigOf({ v: 1 }))
    expect(rescueGet('t.b')).not.toBeNull()
  })

  it('egen nøkkel per fane; oppføringene for et dokument finnes fra alle faner, nyeste først', () => {
    expect(rescueKey('pd.x')).toBe(`pd.x.${TAB_ID}`)
    rescuePut('pd.x.fane1', { n: 1 }, undefined, 10)
    rescuePut('pd.x.fane2', { n: 2 }, undefined, 20)
    rescuePut('pd.x', { n: 0 }, undefined, 5)
    rescuePut('pd.xy.fane1', { n: 9 }, undefined, 30)
    rescuePut('pd.x.fane1.annet', { n: 8 }, undefined, 40)
    expect(rescueEntries<{ n: number }>('pd.x').map((e) => e.r.data.n)).toEqual([2, 1, 0])
  })
})
