import { describe, expect, it } from 'vitest'
import { defaultsFor, ownFits } from './compose'
import { TPL_LAYOUT } from './layouts'

const doc = (w: number, h: number) => ({ id: 'p', name: 'Mal', w, h, bg: '#fff', layers: [], created: 1, updated: 1 })
const pick = (w: number, h: number) => ({ doc: doc(w, h) }) as unknown as Parameters<typeof defaultsFor>[0]

describe('malens egen komposisjon bare når formatet passer', () => {
  it('samme eller nesten samme sideforhold: ja; A4 i kvadrat eller story i 16:9: nei', () => {
    expect(ownFits({ doc: doc(1080, 1080) } as never, { w: 1080, h: 1080 })).toBe(true)
    expect(ownFits({ doc: doc(1080, 1350) } as never, { w: 1080, h: 1350 })).toBe(true)
    expect(ownFits({ doc: doc(2480, 3508) } as never, { w: 1080, h: 1350 })).toBe(true) // A4 ≈ 4:5 (innenfor 12 %)
    expect(ownFits({ doc: doc(2480, 3508) } as never, { w: 1080, h: 1080 })).toBe(false)
    expect(ownFits({ doc: doc(1080, 1920) } as never, { w: 1920, h: 1080 })).toBe(false)
    expect(ownFits(null, { w: 1080, h: 1080 })).toBe(false)
  })
  it('standardrekkefølgen starter med malens komposisjon bare når den passer', () => {
    expect(defaultsFor(pick(1080, 1080), 3, { w: 1080, h: 1080 })[0]).toBe(TPL_LAYOUT)
    expect(defaultsFor(pick(2480, 3508), 3, { w: 1080, h: 1080 })[0]).not.toBe(TPL_LAYOUT)
    const d = defaultsFor(pick(2480, 3508), 3, { w: 1080, h: 1080 })
    expect(new Set(d).size).toBe(3)
  })
})
