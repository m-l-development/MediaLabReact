import { describe, expect, it } from 'vitest'
import { resolveFontPatch, widthPatch } from './font-width'

describe('fontbredde ved fontbytte (F1)', () => {
  it('brukerens 125 % følger med til en ny font', () => {
    expect(resolveFontPatch({ font: 'Archivo', ...widthPatch(125) }, { font: 'Anton', stretch: 100 })).toEqual({ font: 'Anton', stretch: 125 })
  })
  it('bredden fra en Expanded-oppføring nullstilles som før', () => {
    expect(resolveFontPatch({ font: 'Archivo', stretch: 125 }, { font: 'Anton', stretch: 100 })).toEqual({ font: 'Anton', stretch: 100 })
  })
  it('samme font uten bredde gir vanlig bredde igjen', () => {
    expect(resolveFontPatch({ font: 'Archivo', ...widthPatch(125) }, { font: 'Archivo', stretch: 100 })).toEqual({ font: 'Archivo', stretch: 100, stretchSrc: null })
  })
  it('en oppføring med egen bredde overstyrer brukerens', () => {
    expect(resolveFontPatch({ font: 'Anton', ...widthPatch(80) }, { font: 'Archivo', stretch: 125 })).toEqual({ font: 'Archivo', stretch: 125, stretchSrc: null })
  })
  it('tilbakestilling til 100 % fjerner merket', () => {
    expect(widthPatch(100)).toEqual({ stretch: 100, stretchSrc: null })
  })
})
