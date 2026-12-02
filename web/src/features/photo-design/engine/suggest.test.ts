import { describe, expect, it } from 'vitest'
import { newDoc, shapeLayer, textLayer, type PdDoc, type TextLayer } from './model'
import { applyScheme } from './palette'
import { applyFonts, brandFonts, fontsOf, lookOf, replaceWith, suggestionDoc, tplScheme } from './suggest'
import type { LibPhoto } from './templates'

function doc(): PdDoc {
  const d = newDoc(1080, 1350, undefined, 1)
  d.bg = '#f5efe3'
  d.layers = [
    shapeLayer({ id: 's1', x: 540, y: 1200, w: 900, h: 20, fill: '#c0392b' }),
    textLayer({ id: 't1', text: 'Tittel', size: 120, font: 'Anton', weight: 400, color: '#111111' }),
    textLayer({ id: 't2', text: 'Under', size: 40, font: 'Inter', weight: 500, color: '#111111' }),
    textLayer({ id: 't3', text: 'Mer', size: 30, font: 'Inter', weight: 400, color: '#444444' }),
    textLayer({ id: 't4', text: 'Dato', size: 80, font: 'Oswald', weight: 600, color: '#111111' }),
  ]
  return d
}
const tpl = (d: PdDoc): LibPhoto => ({ id: 'T1', name: 'Mal', cat: 'Arrangement og plakater', format: 'Instagram 4:5 · 1080×1350', doc: d })
const texts = (d: PdDoc) => d.layers.filter((L): L is TextLayer => L.type === 'text')

describe('Photo Design: designforslag som dokumentendringer', () => {
  it('fontsOf: største tekst = overskrift, vanligste blant de små = brødtekst', () => {
    expect(fontsOf(doc())).toEqual({ heading: { font: 'Anton', weight: 400 }, body: { font: 'Inter', weight: 500 } })
    expect(fontsOf({ ...doc(), layers: [] })).toBe(null)
  })

  it('«Bare fonter»: tekstlagene rangeres etter størrelse; farger, tekst og plassering røres ikke', () => {
    const d = doc()
    const out = applyFonts(d, { heading: { font: 'Playfair Display', weight: 700 }, body: { font: 'Lora' } })
    expect(texts(out).map((L) => [L.id, L.font, L.weight])).toEqual([['t1', 'Playfair Display', 700], ['t2', 'Lora', 500], ['t3', 'Lora', 400], ['t4', 'Playfair Display', 700]])
    expect(texts(out).map((L) => [L.text, L.color, L.x, L.y, L.size])).toEqual(texts(d).map((L) => [L.text, L.color, L.x, L.y, L.size]))
    expect(out.layers[0]).toBe(d.layers[0])
    expect(texts(d)[0]?.font).toBe('Anton') // det gamle dokumentet er uendret (angre)
    expect(applyFonts({ ...d, layers: [] }, { heading: { font: 'A' }, body: { font: 'B' } }).layers).toEqual([])
  })

  it('«Bare fonter» gjelder også baksiden', () => {
    const d = { ...doc(), back: { bg: '#ffffff', layers: [textLayer({ id: 'b1', size: 20, font: 'Inter' })] } }
    const back = applyFonts(d, { heading: { font: 'H' }, body: { font: 'B' } }).back
    expect((back?.layers[0] as TextLayer | undefined)?.font).toBe('B')
  })

  it('profilens fonter: overskrift og brødtekst, eller den ene for begge', () => {
    expect(brandFonts({ heading: 'Fraunces', body: null })).toEqual({ heading: { font: 'Fraunces' }, body: { font: 'Fraunces' } })
    expect(brandFonts({ heading: null, body: null })).toBe(null)
    expect(brandFonts(null)).toBe(null)
  })

  it('«Bare farger»: malens tre farger (katalogen, ellers malen) som vanlig fargevalg', () => {
    const t = tpl(doc())
    expect(tplScheme(t, { id: 'T1', name: '', cat: '', format: '', stil: '', ref: '', bruk: '', fonter: '', farger: 'Bakgrunn #E8E5DF · Tekst #1C1C1A · Støttefarge #D6A21E' }))
      .toEqual({ k: 'custom', c: ['#e8e5df', '#1c1c1a', '#d6a21e'], r: [0, 1, 2] })
    const own = tplScheme(t, null)
    expect(own).toEqual({ k: 'custom', c: ['#f5efe3', '#111111', '#c0392b'], r: [0, 1, 2] })
    // brukes med den vanlige fargemekanismen: bakgrunnen får fargevalgets bakgrunn, og valget kan tas tilbake
    const user = { ...doc(), bg: '#ffffff' }
    const sc = { k: 'custom', c: ['#102030', '#fafafa', '#ffcc00'] as [string, string, string], r: [0, 1, 2] as [number, number, number] }
    const out = applyScheme(user, sc)
    expect(out.bg).toBe('#102030')
    expect(out.scheme).toEqual(sc)
    expect(applyScheme(out, null).bg).toBe('#ffffff')
  })

  it('lookOf: en form over nesten hele flaten er bakgrunnen; bildeandel', () => {
    const d = doc()
    expect(lookOf(d)).toEqual({ bg: '#f5efe3', photo: 0 })
    d.layers.unshift(shapeLayer({ x: 540, y: 675, w: 1080, h: 1350, fill: '#101010' }))
    expect(lookOf(d).bg).toBe('#101010')
  })

  it('suggestionDoc: kopi med egne ID-er, tilpasset format, farger og fonter', () => {
    const t = tpl(doc())
    const out = suggestionDoc(t, { format: { w: 1080, h: 1920 }, scheme: { k: 'custom', c: ['#000000', '#ffffff', '#ff0000'], r: [0, 1, 2] }, fonts: { heading: { font: 'H' }, body: { font: 'B' } } }, 5)
    expect([out.w, out.h]).toEqual([1080, 1920])
    expect(out.bg).toBe('#000000')
    expect(texts(out)[0]?.font).toBe('H')
    expect(out.layers.map((L) => L.id)).not.toContain('t1')
    expect(t.doc.layers[1]?.id).toBe('t1') // malen er uendret
    expect(suggestionDoc(t).w).toBe(1080)
  })

  it('«Bruk hele forslaget» i et åpent prosjekt: samme prosjekt (ID, navn, kategori), nytt innhold', () => {
    const cur = { ...doc(), id: 'p1', name: 'Mitt', cat: 'Høst', created: 7 }
    const next = suggestionDoc(tpl({ ...doc(), bg: '#000000' }))
    const out = replaceWith(cur, next)
    expect([out.id, out.name, out.cat, out.created, out.bg]).toEqual(['p1', 'Mitt', 'Høst', 7, '#000000'])
    expect('cat' in replaceWith({ ...cur, cat: undefined } as unknown as PdDoc, { ...next, cat: 'x' })).toBe(false)
  })
})
