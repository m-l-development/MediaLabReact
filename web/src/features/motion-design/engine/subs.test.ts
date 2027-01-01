import { describe, expect, it } from 'vitest'
import { FORMATS, create, normalize, SUBSTYLE, type Sub } from './model'
import { splitSub, trimAt } from './edit'
import { asr, spoken } from './transcribe'
import { balance, cutSub, pageOf, pagesOf, plainSubs, retext, retime, subAt, subsFromWords, SUBLOOKS, withLook, wordAt, wordStarts, wordsIn } from './subs'

const w = (s: string) => s.length * 10
const sub = (o: Partial<Sub> = {}): Sub => ({ id: 's1', start: 10, end: 14, text: 'en to tre fire', w: [0, 0.25, 0.5, 0.75], ...o })
/** Når hvert ord sies i videoen (sekunder). */
const abs = (s: Sub) => (s.w ?? []).map((f) => Math.round((s.start + f * (s.end - s.start)) * 1000) / 1000)
const lines = (t: string, words: number, n: number, max = 1000) => pagesOf(t, { words, lines: n }, max, w).map((p) => p.lines.map((l) => l.join(' ')))

describe('undertekster: gamle prosjekter', () => {
  it('stilen lagres nøyaktig som før når ingen nye valg er brukt', () => {
    const p = normalize({ subStyle: { ...SUBSTYLE }, subs: [{ id: 's1', start: 1, end: 2, text: 'Hei' }] })
    expect(p.subStyle).toEqual(SUBSTYLE)
    expect(p.subs).toEqual([{ id: 's1', start: 1, end: 2, text: 'Hei' }])
    expect(plainSubs(p.subStyle, p.subs[0]!)).toBe(true)
  })
  it('malenes undertekster bruker ingen av de nye valgene', () => {
    const p = create(FORMATS[0]!, 'worship')
    expect(p.subs.length).toBeGreaterThan(0)
    expect(plainSubs(p.subStyle, p.subs[0]!)).toBe(true)
  })
  it('alle stilene tåler lagring og åpning, og ugyldige verdier tas bort', () => {
    for (const l of SUBLOOKS) {
      const st = withLook(SUBSTYLE, l.k)
      expect(normalize({ subStyle: st }).subStyle, l.k).toEqual(st)
    }
    const bad = normalize({ subStyle: { ...SUBSTYLE, words: 'x', lines: -2, mark: 'nei', x: 9, stroke: NaN, look: '<b>' }, subs: [{ id: 's', start: 0, end: 1, text: 'a', w: ['x'], at: { x: 'a' } }] })
    expect(bad.subStyle).toEqual({ ...SUBSTYLE, x: 1 })
    expect(bad.subs[0]).toEqual({ id: 's', start: 0, end: 1, text: 'a' })
  })
})

describe('undertekster: ord og linjer på skjermen', () => {
  it('uten valg: hele teksten, med egne linjeskift', () => {
    expect(lines('en to\ntre', 0, 0)).toEqual([['en to', 'tre']])
    expect(lines('en to tre fire', 0, 0, 90)).toEqual([['en to tre', 'fire']])
  })
  it('høyst så mange ord som valgt, uten ett ensomt ord til slutt', () => {
    expect(lines('en to tre fire fem seks sju', 3, 1)).toEqual([['en to tre'], ['fire fem'], ['seks sju']])
    expect(lines('en to tre', 1, 1)).toEqual([['en'], ['to'], ['tre']])
  })
  it('antall linjer, jevnt fordelt', () => {
    expect(lines('en to tre fire', 4, 2)).toEqual([['en to', 'tre fire']])
    expect(lines('en to tre fire', 6, 3).flat()).toHaveLength(3)
    expect(balance(['a', 'b'], 4, w)).toEqual([['a'], ['b']])
  })
  it('bare linjer valgt: aldri flere linjer enn det', () => {
    const p = lines('en to tre fire fem seks sju åtte ni ti', 0, 2, 100)
    expect(p.length).toBeGreaterThan(1)
    for (const q of p) expect(q.length).toBeLessThanOrEqual(2)
    expect(p.flat().join(' ')).toBe('en to tre fire fem seks sju åtte ni ti')
  })
  it('skjermbildet slutter der setningen slutter', () => {
    expect(lines('Gud er god. Han bor her', 4, 1)).toEqual([['Gud er god.'], ['Han bor her']])
  })
  it('skjermbildet følger ordet som sies', () => {
    const p = pagesOf('en to tre fire', { words: 2, lines: 1 }, 1000, w)
    expect([0, 1, 2, 3].map((i) => pageOf(p, i))).toEqual([0, 0, 1, 1])
  })
})

describe('undertekster: ordtakt', () => {
  it('målte tider brukes, ellers anslås de', () => {
    const s = sub()
    expect(wordAt(wordStarts(s, wordsIn(s.text)), s, 11.5)).toEqual({ i: 1, k: 0.5 })
    const g = wordStarts({ ...s, w: [0] }, wordsIn(s.text))
    expect(g).toHaveLength(4)
    expect(g[0]).toBe(0)
  })
  it('ordene beholder tiden når en kant trimmes, og følger med når underteksten flyttes', () => {
    expect(abs(retime(sub(), { end: 12 }))).toEqual([10, 11, 12, 13])
    expect(abs(retime(sub(), { start: 9 }))).toEqual([10, 11, 12, 13])
    expect(abs(retime(retime(sub(), { end: 11 }), { end: 14 }))).toEqual([10, 11, 12, 13])
    expect(abs(retime(sub(), { start: 20, end: 24 }))).toEqual([20, 21, 22, 23])
    const p = { ...create(FORMATS[0]!, 'blank'), subs: [sub()] }
    const r = trimAt(p, 'sub', 's1', 11, 'l')
    expect('p' in r && abs(r.p.subs[0]!)).toEqual([10, 11, 12, 13])
  })
  it('rettet tekst: uendrede ord beholder tiden', () => {
    expect(retext(sub(), 'en TO tre fire').w).toEqual(sub().w)
    const more = retext(sub(), 'en to og tre fire')
    expect(more.w).toHaveLength(5)
    expect([more.w![0], more.w![1], more.w![3], more.w![4]]).toEqual([0, 0.25, 0.5, 0.75])
    expect(more.w![2]!).toBeGreaterThan(0.25)
    expect(more.w![2]!).toBeLessThan(0.5)
    expect(retext(sub(), 'en fire').w).toEqual([0, 0.75])
    const end = retext(sub(), 'en to tre fire fem')
    expect(end.w![4]!).toBeGreaterThan(0.75)
  })
  it('deling: hvert ord går til sin del, og uten målte ord beholder begge teksten', () => {
    const p = { ...create(FORMATS[0]!, 'blank'), subs: [sub()] }
    const r = splitSub(p, 's1', 12)
    expect('p' in r && r.p.subs.map((s) => [s.text, abs(s)])).toEqual([['en to', [10, 11]], ['tre fire', [12, 13]]])
    const { w: _, ...plain } = sub()
    expect(cutSub(plain, 12)).toEqual([{}, {}])
  })
})

describe('undertekster: plassering', () => {
  it('samme steder som før uten egne valg, og egen plass går foran', () => {
    expect(subAt(SUBSTYLE)).toEqual({ pos: 'bottom', align: 'center', x: 0.5, y: 0.9 })
    const at = { pos: 'top' as const, align: 'left' as const, x: 0.1, y: 0.2 }
    expect(subAt(SUBSTYLE, sub({ at }))).toEqual(at)
  })
})

describe('undertekster: ord fra talegjenkjenningen', () => {
  it('deles ved setninger og pauser, med tid for hvert ord', () => {
    const c = (text: string, a: number, b: number | null) => ({ text, timestamp: [a, b] as [number, number | null] })
    const words = spoken([c(' Velkommen', 1, 1.5), c(' til', 1.5, 1.7), c(' møte', 1.7, 2), c('.', 2, 2), c(' I', 2.2, 2.3), c(' dag', 2.3, null), c(' synger', 5, 5.5), { text: ' x' }])
    const s = subsFromWords(words, () => 'id')
    expect(s.map((x) => x.text)).toEqual(['Velkommen til møte.', 'I dag', 'synger'])
    for (const x of s) expect(x.w).toHaveLength(wordsIn(x.text).length)
    expect(s.map(abs).map((x) => x.map((n) => Math.round(n * 100) / 100))).toEqual([[1, 1.5, 1.7], [2.2, 2.3], [5]])
    for (let i = 1; i < s.length; i++) expect(s[i]!.start).toBeGreaterThanOrEqual(s[i - 1]!.end)
  })
  it('lange setninger deles på høyst 84 tegn', () => {
    const s = subsFromWords(Array.from({ length: 60 }, (_, i) => ({ text: ` ord${i}`, start: i * 0.3, end: i * 0.3 + 0.3 })), () => 'id')
    expect(Math.max(...s.map((x) => x.text.length))).toBeLessThanOrEqual(84)
  })
  it('ber modellen om tid per ord bare når det er valgt', async () => {
    const seen: unknown[] = []
    const pipe = async () => async (_a: Float32Array, o: { return_timestamps: unknown }) => { seen.push(o.return_timestamps); return { chunks: [] } }
    for (const on of [false, true]) await asr(pipe as unknown as Parameters<typeof asr>[0], new Float32Array(16000), 'norwegian', 'm', () => undefined, () => undefined, false, on)
    expect(seen).toEqual([true, 'word'])
  })
})
