import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ENV_HZ, type Envelope } from './long'
import { create, FORMATS, layout, mediaClip, music, text, totalDur, type Media, type Project } from './model'
import { openMp4, sampleAt, samples } from './mp4'
import { cutPauses, findPauses, PAUSE_STD, pauseSum } from './pauses'

const file = () => new Blob([readFileSync('src/features/motion-design/engine/fixtures/kort.mp4')], { type: 'video/mp4' })

describe('MP4 bit for bit', () => {
  it('leser sporene med tider, størrelser og nøkkelbilder', async () => {
    const m = await openMp4(file())
    const v = m?.video
    const a = m?.audio
    expect([v?.n, v?.w, v?.h, v?.rot, a?.n, a?.sr, a?.ch, a?.codec]).toEqual([75, 128, 72, 0, 131, 44100, 2, 'mp4a.40.2'])
    expect(v?.codec).toMatch(/^avc1\.[0-9a-f]{6}$/)
    expect([...(v?.pts ?? [])].sort((x, y) => x - y).slice(0, 3).map((x) => Math.round(x * 1000))).toEqual([0, 40, 80])
    expect([...(v?.key ?? [])].filter(Boolean).length).toBe(3)
    // samme plassering og størrelse som ffprobe oppgir
    expect([v?.off[0], v?.size[0], v?.off[1], a?.off[129], a?.size[129]]).toEqual([48, 1280, 1328, 23473, 150])
    expect((a?.pts[130] ?? 0) - 2.995374).toBeCloseTo(0, 4)
  })

  it('henter riktige byte, og starter på et nøkkelbilde', async () => {
    const f = file()
    const all = new Uint8Array(await f.arrayBuffer())
    const m = await openMp4(f)
    for (const t of [m?.video, m?.audio]) {
      if (!t) throw new Error('spor')
      let n = 0
      for await (const s of samples(f, t, 0, t.n)) {
        const o = t.off[s.i] as number
        expect(s.data).toEqual(all.slice(o, o + (t.size[s.i] as number)))
        n++
      }
      expect(n).toBe(t.n)
    }
    expect(m?.video && sampleAt(m.video, 1.7)).toBe(25)
  })

  it('andre og skadede filer gir null', async () => {
    const b = new Uint8Array(await file().arrayBuffer())
    expect(await openMp4(new Blob(['ikke en video, men en tekst']))).toBeNull()
    expect(await openMp4(new Blob([b.slice(0, 20000)]))).toBeNull()
    expect(await openMp4(new Blob([]))).toBeNull()
  })
})

/** Tale (−20 dB) med pauser: [start, slutt, nivå i dB]. */
const env = (dur: number, quiet: [number, number][], noise = -60): Envelope => {
  const rms = Float32Array.from({ length: dur * ENV_HZ }, (_, i) => {
    const t = i / ENV_HZ
    return 10 ** ((quiet.some(([a, b]) => t >= a && t < b) ? noise + Math.sin(i) : -20 + 3 * Math.sin(i * 1.7)) / 20)
  })
  return { rms, peak: rms, dur }
}
const near = (x: [number, number][] | null, y: [number, number][]) => {
  expect(x?.length).toBe(y.length)
  x?.forEach((r, i) => r.forEach((v, k) => expect(Math.abs(v - (y[i]?.[k] as number))).toBeLessThan(0.05)))
}

describe('pauser', () => {
  it('finner pauser over minstelengden, også med støy i opptaket, og lar litt stillhet stå', () => {
    const q: [number, number][] = [[5, 7], [10, 10.6], [14, 20]]
    near(findPauses(env(30, q), 0, 30, PAUSE_STD), [[5.2, 6.8], [14.2, 19.8]])
    near(findPauses(env(30, q, -40), 0, 30, PAUSE_STD), [[5.2, 6.8], [14.2, 19.8]])
    near(findPauses(env(30, q), 0, 30, { ...PAUSE_STD, min: 0.45 }), [[5.2, 6.8], [10.2, 10.4], [14.2, 19.8]])
    // stillhet i starten og slutten av klippet fjernes helt ut til kanten, og bare innenfor klippet
    near(findPauses(env(30, [[0, 3], [27, 30]]), 1, 29, PAUSE_STD), [[1, 2.8], [27.2, 29]])
  })

  it('jevn lyd (musikk eller bare støy) gir ingen forslag', () => {
    expect(findPauses(env(30, []), 0, 30, PAUSE_STD)).toBeNull()
  })

  const v: Media = { id: 'm-v', name: 'v.mp4', kind: 'video', dur: 60, w: 1920, h: 1080, thumb: '' }
  const a: Media = { ...v, id: 'm-a', name: 'a.mp3', kind: 'audio' }
  const base = (): Project => ({ ...create(FORMATS[0]!, 'blank'), media: [v, a], clips: [], texts: [], subs: [], ov: [], music: [], markers: [] })

  it('kutter videoklippet og flytter undertekster, tekster og markører like mye', () => {
    const p = { ...base(), clips: [mediaClip(v, { id: 'c1', in: 10, out: 40, speed: 2, afi: 1, afo: 2 }), mediaClip(v, { id: 'c2', in: 0, out: 5, trans: { type: 'none', dur: 0.5 } })],
      subs: [{ id: 's1', start: 1, end: 2, text: 'a' }, { id: 's2', start: 5.2, end: 6.8, text: 'pause' }, { id: 's3', start: 10, end: 12, text: 'b' }],
      texts: [text({ start: 11, dur: 2 })], markers: [{ id: 'k', t: 10, label: '', color: '#fff' }] }
    const cuts: [number, number][] = [[20, 24]] // 4 s av filen = 2 s på tidslinjen (fart 2), fra 5 s
    const q = cutPauses(p, 'clip', 'c1', cuts)
    expect(q?.clips.map((c) => ('in' in c ? [c.in, c.out, c.afi, c.afo] : []))).toEqual([[10, 20, 1, 0.02], [24, 40, 0.02, 2], [0, 5, 0, 0]])
    expect(totalDur(q!)).toBeCloseTo(totalDur(p) - 2, 6)
    expect(layout(q!).map((l) => l.start)).toEqual([0, 5, 13])
    expect(q?.subs.map((s) => [s.id, s.start, s.end])).toEqual([['s1', 1, 2], ['s3', 8, 10]])
    expect([q?.texts[0]?.start, q?.markers[0]?.t]).toEqual([9, 8])
    expect(new Set(q?.clips.map((c) => c.id)).size).toBe(3)
    expect(cutPauses({ ...p, clips: [mediaClip(v, { id: 'c1', rev: true })] }, 'clip', 'c1', cuts)).toBeNull()
  })

  it('en tekst over hele talen blir like lang som talen, også med overgang ved en kort bit', () => {
    const c2 = mediaClip(v, { id: 'c2', in: 0, out: 10, trans: { type: 'fade', dur: 1 } })
    const p = { ...base(), clips: [mediaClip(v, { id: 'c1', in: 0, out: 30, link: 'g', effects: [{ id: 'e', kind: 'fade', on: true, v: 1, v2: 1 }] }), c2],
      texts: [text({ start: 0, dur: 39, kf: { opacity: [{ t: 0, v: 0 }, { t: 38, v: 1 }] } }), text({ start: 12, dur: 5 }), text({ start: 31, dur: 4 })] }
    expect(totalDur(p)).toBeCloseTo(39, 6)
    const q = cutPauses(p, 'clip', 'c1', [[10, 20], [21, 29.2]])!
    // siste bit er 0,8 s, så overgangen blir 0,4 s
    expect(totalDur(q)).toBeCloseTo(10 + 1 + 0.8 - 0.4 + 10, 6)
    expect(q.texts[0]?.dur).toBeCloseTo(totalDur(q), 6)
    expect(q.texts[0]?.kf?.opacity?.[1]?.t).toBeCloseTo(totalDur(q) - 1, 6)
    // tittelen midt i en pause kan fortsatt leses, og teksten i neste klipp står på samme sted i klippet
    expect([q.texts[1]?.start, q.texts[1]?.dur]).toEqual([10, 3])
    const [o1, n1] = [layout(p)[1]!.start, layout(q)[3]!.start]
    expect((q.texts[2]?.start ?? 0) - n1).toBeCloseTo(31 - o1, 6)
    expect(q.clips.map((c) => [c.link, 'effects' in c ? c.effects?.map((e) => [e.v, e.v2]) : null])).toEqual([['g', [[1, 0]]], [undefined, [[0, 0]]], [undefined, [[0, 1]]], [undefined, null]])
  })

  it('en tekst inne i en pause beholder animasjonen, og et lydspor koblet til neste klipp følger det', () => {
    const p = { ...base(), clips: [mediaClip(v, { id: 'c1', in: 0, out: 30 }), mediaClip(v, { id: 'c2', in: 0, out: 10, trans: { type: 'none', dur: 0.5 }, link: 'g' })],
      texts: [text({ start: 12, dur: 5, kf: { opacity: [{ t: 0, v: 0 }, { t: 1, v: 1 }, { t: 4, v: 1 }, { t: 5, v: 0 }] } })],
      music: [music(a, { id: 'a1', start: 30, in: 0, out: 10, link: 'g' }), music(a, { id: 'a2', start: 30, in: 0, out: 10 })] }
    const q = cutPauses(p, 'clip', 'c1', [[10, 20]])!
    expect([q.texts[0]?.start, q.texts[0]?.dur]).toEqual([10, 3])
    expect(q.texts[0]?.kf?.opacity?.map((k) => Math.round(k.t * 10) / 10)).toEqual([0, 0.6, 2.4, 3])
    expect(q.music.map((m) => m.start)).toEqual([20, 30])
  })

  it('kutter et lydspor, og prosjektet blir like mye kortere', () => {
    const p = { ...base(), music: [music(a, { id: 'a1', start: 0, in: 0, out: 60 })] }
    const cuts: [number, number][] = [[0, 2], [10, 13], [50, 60]]
    const q = cutPauses(p, 'music', 'a1', cuts)!
    expect(q.music.map((m) => [m.start, m.in, m.out])).toEqual([[0, 2, 10], [8, 13, 50]])
    expect(totalDur(q)).toBeCloseTo(60 - pauseSum(cuts), 6)
  })
})
