import { describe, expect, it } from 'vitest'
import { textBox, textLayer } from '../photo-design/engine/model'
import { bookletPages, fitSize, mainText, slidePages, splitSlides } from './make-pages'
import { newPage } from './model'

describe('sangtekst til lysbilder', () => {
  it('tom linje deler, og «Vers»/«Refreng» blir navn', () => {
    const r = splitSlides('Vers 1\na\nb\n\nRefreng:\nc\n\nVers 2\nd\n\nRefreng', 6, 'Sang')
    expect(r.map((x) => x.name)).toEqual(['Sang – Vers 1', 'Sang – Refreng', 'Sang – Vers 2', 'Sang – Refreng'])
    expect(r.map((x) => x.text)).toEqual(['a\nb', 'c', 'd', 'c'])
  })
  it('navnet kan stå i egen blokk over verset', () => {
    expect(splitSlides('Bro\n\nx\ny', 6)).toEqual([{ name: 'Bro', text: 'x\ny' }])
  })
  it('refrenget gjentas også når neste tekst ikke har navn, og beholder sin egen tekst', () => {
    const r = splitSlides('Vers 1\na\n\nRefreng\nr\n\nRefreng\n\nbro uten navn\n\n(Refreng x2)', 6)
    expect(r.map((x) => x.text)).toEqual(['a', 'r', 'r', 'bro uten navn', 'r'])
    expect(r.map((x) => x.name)).toEqual(['Vers 1', 'Refreng', 'Refreng', '4', 'Refreng'])
  })
  it('refrenget skrevet helt ut to ganger med navnet for seg, kommer ikke dobbelt', () => {
    expect(splitSlides('Refreng\n\nr\n\nVers\n\nv\n\nRefreng 2x\n\nr', 6).map((x) => x.text)).toEqual(['r', 'v', 'r'])
  })
  it('vers uten nummer er nye vers, og et refreng med små forskjeller kommer bare én gang', () => {
    expect(splitSlides('Vers\n\na\n\nVers\n\nb\n\nVers\n\nc', 6).map((x) => x.text)).toEqual(['a', 'b', 'c'])
    expect(splitSlides('Refreng\n\nr en\n\nRefreng\n\nR en!', 6).map((x) => x.text)).toEqual(['r en', 'R en!'])
  })
  it('en linje som bare begynner med «Vers», er tekst', () => {
    expect(splitSlides('Korset står\nVerset er langt', 6)[0]!.text).toBe('Korset står\nVerset er langt')
  })
  it('lange vers deles jevnt, og ingen linje forsvinner', () => {
    const r = splitSlides(Array.from({ length: 8 }, (_, i) => `l${i}`).join('\n'), 6)
    expect(r.map((x) => x.text.split('\n').length)).toEqual([4, 4])
    expect(r.map((x) => x.text).join('\n')).toBe('l0\nl1\nl2\nl3\nl4\nl5\nl6\nl7')
  })
  it('Windows-linjeskift og mellomrom på den tomme linjen', () => {
    expect(splitSlides('a\r\n  \r\n\r\nb\r\n', 6).map((x) => x.text)).toEqual(['a', 'b'])
  })
  it('teksten får plass, med samme størrelse på alle lysbildene', async () => {
    const p = await slidePages([{ name: '1', text: 'kort' }, { name: '2', text: Array(8).fill('en ganske lang linje med mange ord i seg').join('\n') }], 'dark', 'g0')
    const t = p.map((x) => mainText(x.stored.doc)!)
    expect(t[0]!.size).toBe(t[1]!.size)
    expect(textBox(t[1]!).h).toBeLessThanOrEqual(940)
  })
  it('som en annen side: bare hovedteksten byttes, originalen røres ikke, og feltkoblingen følger ikke med', async () => {
    const big = textLayer({ text: 'Tittel', size: 150, x: 960, y: 540 })
    const small = textLayer({ text: 'Kirken', size: 30, x: 960, y: 1000 })
    const src = { ...newPage({ id: 'd', name: 'm', w: 1920, h: 1080, bg: '#123456', layers: [big, small], created: 0, updated: 0 }), binds: { [big.id]: 'title' as const, [small.id]: 'place' as const } }
    const [p] = await slidePages([{ name: 'V1', text: 'ny' }], { page: src }, 'g1')
    expect(p!.stored.doc.layers.map((l) => (l.type === 'text' ? l.text : ''))).toEqual(['ny', 'Kirken'])
    expect(p!.binds).toEqual({ [small.id]: 'place' })
    expect(p).toMatchObject({ groupId: 'g1', name: 'V1' })
    expect(p!.id).not.toBe(src.id)
    expect(big.text).toBe('Tittel')
  })
  it('fitSize går aldri under minstemålet', () => {
    expect(fitSize(textLayer({ bw: 100 }), ['x'.repeat(400)], 100, 100, 90, 40)).toBe(40)
  })
})

it('hefte: forside, nummererte sider og bakside i A5', async () => {
  const p = await bookletPages(4, 'Program', { cover: 'Forside', page: (n) => `Side ${n}`, back: 'Bakside', head: 'O', body: 'B' }, 'g0')
  expect(p.map((x) => x.name)).toEqual(['Forside', 'Side 2', 'Side 3', 'Bakside'])
  expect(p.every((x) => x.stored.doc.w === 1748 && x.stored.doc.h === 2480)).toBe(true)
  expect(new Set(p.flatMap((x) => x.stored.doc.layers.map((l) => l.id))).size).toBe(p.flatMap((x) => x.stored.doc.layers).length)
})
