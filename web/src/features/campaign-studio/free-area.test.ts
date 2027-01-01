import { beforeAll, describe, expect, it } from 'vitest'
import { loadLibrary } from '../../test/gamle-maler'
import { type LibPhoto } from '../photo-design/engine/templates'
import { themeFromTemplate } from './derive-theme'
import { contrast, spotFor, worstContrast } from './free-area'
import { identityOpts } from './identity'
import { buildPageFull, LAYOUTS } from './layouts'

let lib: LibPhoto[]
beforeAll(async () => {
  lib = await loadLibrary()
})

describe('innholdet på malens grafikk (F-04)', () => {
  it('kontrast etter WCAG', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 3)
    expect(contrast('#777777', '#777777')).toBe(1)
    expect(worstContrast('#ffffff', ['#000000', '#ffffff'])).toBe(1)
  })

  it('uten måling (ikke lerret) brukes kortet, og alt innhold står på det – alle maler, alle layouter', () => {
    for (const t of lib) {
      const f = { w: t.doc.w, h: t.doc.h }
      const o = identityOpts(t.doc, f)
      const theme = themeFromTemplate(t.doc, { kind: 'library', id: t.id, name: t.name })
      for (const l of LAYOUTS) {
        const s = spotFor(l, o.under, f)
        expect(s.mode).toBe('card')
        const b = buildPageFull(theme, l, f, undefined, o)
        expect([b.doc.w, b.doc.h, b.info.under]).toEqual([f.w, f.h, 'own'])
        expect(new Set(b.doc.layers.map((L) => L.id)).size).toBe(b.doc.layers.length)
        for (const L of b.doc.layers) {
          const k = b.info.slots[L.id]
          if (!k || k.startsWith('deco:')) continue
          expect(L.x >= s.rect.x - 1 && L.x <= s.rect.x + s.rect.w + 1 && L.y >= s.rect.y - 1 && L.y <= s.rect.y + s.rect.h + 1, `${t.id} ${l.id} ${k}`).toBe(true)
        }
      }
    }
  })
})
