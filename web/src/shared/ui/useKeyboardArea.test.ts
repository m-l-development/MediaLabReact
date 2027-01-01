import { describe, expect, it } from 'vitest'
import { keyboardArea } from './useKeyboardArea'

describe('keyboardArea', () => {
  it('gir området over tastaturet, også når Safari har flyttet utsnittet', () => {
    expect(keyboardArea({ height: 420.4, offsetTop: 96.2, scale: 1 }, 760)).toEqual({ top: 96, height: 420 })
  })
  it('er null uten tastatur, ved liten endring (adresselinjen) og når siden er zoomet inn', () => {
    expect(keyboardArea(null, 760)).toBeNull()
    expect(keyboardArea({ height: 760, offsetTop: 0, scale: 1 }, 760)).toBeNull()
    expect(keyboardArea({ height: 680, offsetTop: 0, scale: 1 }, 760)).toBeNull()
    expect(keyboardArea({ height: 380, offsetTop: 0, scale: 2 }, 760)).toBeNull()
  })
})
