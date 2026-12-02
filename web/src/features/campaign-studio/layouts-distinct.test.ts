import { describe, expect, it } from 'vitest'
import { FORMATS } from '../photo-design/engine/model'
import { LAYOUTS, structureDiff, structureOf } from './layouts'

describe('layoutbiblioteket: ingen nesten like komposisjoner', () => {
  it('to ulike layouter skiller seg tydelig fra hverandre i hvert format', () => {
    const bad: string[] = []
    for (const k of ['sq', 'p45', 'story', 'wide', 'a4']) {
      const f = FORMATS.find((x) => x.k === k)!
      const sig = LAYOUTS.map((l) => ({ id: l.id, s: structureOf(l, f) }))
      for (let i = 0; i < sig.length; i++) for (let j = i + 1; j < sig.length; j++) {
        const d = structureDiff(sig[i]!.s, sig[j]!.s)
        if (d < 0.3) bad.push(`${k}: ${sig[i]!.id} ~ ${sig[j]!.id} (${d.toFixed(2)})`)
      }
    }
    expect(bad).toEqual([])
  })
})
