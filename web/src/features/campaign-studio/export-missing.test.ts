import { describe, expect, it } from 'vitest'
import { imageLayer, newDoc, textLayer, type PdDoc, type PdLayer } from '../photo-design/engine/model'
import { pdFonts, pdMissing, pdSrcs } from '../photo-design/engine/missing'
import { exportMissing } from './export-missing'
import type { Page } from './model'

const doc = (layers: PdLayer[], back?: PdLayer[]): PdDoc => ({ ...newDoc(1000, 1000, 'blank', 0), layers, ...(back ? { back: { bg: null, layers: back } } : {}) })
const img = (o: object) => imageLayer({ x: 500, y: 500, w: 200, h: 200, ...o })
const none = () => false

describe('F-10: det som mangler i et Photo-dokument', () => {
  it('melder tomme plasser og bilder som ikke finnes, hver for seg', () => {
    const d = doc([img({ name: 'Tom' }), img({ name: 'Borte', src: 'm:1' }), img({ name: 'Her', src: 'm:2' })])
    expect(pdMissing(d, false, (x) => x === 'm:2', 'Bilde')).toEqual({ empty: ['Tom'], lost: ['Borte'] })
  })

  it('melder ikke lag som ikke synes i filen: skjult, helt gjennomsiktig eller utenfor flaten', () => {
    const d = doc([img({ hidden: true }), img({ op: 0 }), img({ x: -300 }), img({ y: 1200, src: 'm:1' })])
    expect(pdMissing(d, false, none, 'Bilde')).toEqual({ empty: [], lost: [] })
    expect(pdSrcs(d, true)).toEqual([])
  })

  it('tekst utenfor flaten meldes ikke, og PDF med utfall tar med det som bare ligger i utfallet', () => {
    const d = doc([textLayer({ name: 'Ute', x: -900, fillSrc: 'm:1', font: 'Anton' }), img({ name: 'Utfall', x: -115 })])
    expect(pdMissing(d, false, none, 'Bilde')).toEqual({ empty: [], lost: [] })
    expect(pdFonts(d, false)).toEqual([])
    expect(pdMissing({ ...d, bleed: true }, true, none, 'Bilde').empty).toEqual(['Utfall'])
    expect(pdMissing({ ...d, bleed: false }, true, none, 'Bilde').empty).toEqual([])
  })

  it('baksiden regnes bare med i PDF', () => {
    const d = doc([], [img({ name: 'Bak' })])
    expect(pdMissing(d, false, none, 'Bilde').empty).toEqual([])
    expect(pdMissing(d, true, none, 'Bilde').empty).toEqual(['Bak'])
  })

  it('bilde i bokstavene meldes når det mangler; tekst uten bilde er vanlig tekst', () => {
    const d = doc([textLayer({ name: 'A', fillSrc: 'm:9' }), textLayer({ name: 'B', fillSrc: null }), textLayer({ name: 'C', text: ' ', fillSrc: 'm:9', font: 'Anton' })])
    expect(pdMissing(d, false, none, 'Bilde')).toEqual({ empty: [], lost: ['A'] })
    expect(pdFonts(d, false).map((f) => f.font)).toEqual(['Archivo', 'Archivo'])
  })

  it('Campaign: sidenavnet står foran, og bare de valgte sidene er med', () => {
    const p = (name: string, layers: PdLayer[]) => ({ id: name, name, stored: { doc: doc(layers), masks: {} } }) as unknown as Page
    const a = p('Forside', [img({ name: 'Bilde' })])
    const b = p('Story', [img({ name: 'Logo', src: 'm:1' })])
    expect(exportMissing([a, b], false, new Set(['m:1']), 'Bilde').missing).toEqual({ empty: ['Forside: Bilde'], lost: ['Story: Logo'] })
    expect(exportMissing([b], false, new Set(), 'Bilde').missing).toEqual({ empty: [], lost: [] })
  })
})
