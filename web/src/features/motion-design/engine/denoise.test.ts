import { describe, expect, it } from 'vitest'
import { audioDur, create, FORMATS, mediaClip, music, normalize, overlay, text, totalDur, type Media, type MediaClip } from './model'
import { hasSound } from './audio'
import { cleanDn, Denoiser, denoiseInPlace } from './denoise'

const SR = 48000
let seed = 1
const rnd = () => {
  seed = (seed * 16807) % 2147483647
  return (seed / 2147483647) * 2 - 1
}
/** «Tale»: stavelser på 0,25 s med overtoner og pauser imellom. */
const voice = (t: number) => {
  const ph = (t % 0.5) / 0.25
  if (ph >= 1) return 0
  const f = 140 + 40 * Math.floor((t * 2) % 5)
  let v = 0
  for (let h = 1; h < 12; h++) v += Math.sin(2 * Math.PI * f * h * t) / h
  return 0.15 * v * Math.sin(Math.PI * ph) ** 2
}
const make = (sec: number, noise: number, from = 0) => {
  const clean = Float32Array.from({ length: sec * SR }, (_, i) => (i / SR < from ? 0 : voice(i / SR)))
  return { clean, noisy: clean.map((v) => v + noise * rnd()) }
}
/** Nivå (dB) der `clean` er stille eller ikke, etter ett sekund. */
const db = (x: Float32Array, clean: Float32Array, speech: boolean, a = SR) => {
  let s = 0
  let n = 0
  for (let i = a; i < x.length - 2000; i++) {
    const t = i / SR
    const p = t % 0.5
    if (speech ? p < 0.05 || p > 0.2 : p < 0.35 || p > 0.48) continue
    s += (x[i] as number) ** 2
    n++
  }
  void clean
  return 10 * Math.log10(s / n + 1e-12)
}

describe('støyfjerning', () => {
  it('demper jevn støy i pausene kraftig og lar talen stå', async () => {
    const { clean, noisy } = make(8, 0.02)
    const x = noisy.slice()
    await denoiseInPlace([x], SR, 0.7, 0, x.length)
    expect(db(noisy, clean, false) - db(x, clean, false)).toBeGreaterThan(14)
    expect(Math.abs(db(x, clean, true) - db(clean, clean, true))).toBeLessThan(1)
    // og feilen mot den rene lyden er mindre enn før, uten forskyvning i tid
    const err = (y: Float32Array) => y.reduce((s, v, i) => s + (v - (clean[i] as number)) ** 2, 0)
    expect(err(x)).toBeLessThan(err(noisy) * 0.5)
  })

  it('renser også starten av opptaket', async () => {
    const { clean, noisy } = make(6, 0.02, 1)
    const x = noisy.slice()
    await denoiseInPlace([x], SR, 0.7, 0, x.length)
    const r = (y: Float32Array) => Math.sqrt(y.subarray(4800, 40000).reduce((s, v) => s + v * v, 0) / 35200)
    void clean
    expect(r(x)).toBeLessThan(r(noisy) * 0.25)
  })

  it('styrke 0 gir samme lyd, og bare området endres', async () => {
    const { noisy } = make(3, 0.02)
    const d = new Denoiser(SR, 0)
    const y = new Float32Array(noisy.length)
    d.process([noisy], [y], 0, noisy.length)
    let m = 0
    for (let i = 5000; i < noisy.length; i++) m = Math.max(m, Math.abs((y[i] as number) - (noisy[i - d.latency] as number)))
    expect(m).toBeLessThan(1e-5)
    const x = noisy.slice()
    await denoiseInPlace([x], SR, 1, SR, 2 * SR)
    expect(x.subarray(0, SR)).toEqual(noisy.subarray(0, SR))
    expect(x.subarray(2 * SR)).toEqual(noisy.subarray(2 * SR))
    expect(x.subarray(SR, 2 * SR)).not.toEqual(noisy.subarray(SR, 2 * SR))
  })

  it('beholder stereobildet, og tåler stillhet og veldig korte klipp', async () => {
    const { noisy } = make(4, 0.02)
    const L = noisy.slice()
    const R = noisy.map((v) => v * 0.5)
    await denoiseInPlace([L, R], SR, 0.8, 0, L.length)
    let m = 0
    for (let i = 0; i < L.length; i++) m = Math.max(m, Math.abs((L[i] as number) * 0.5 - (R[i] as number)))
    expect(m).toBeLessThan(1e-4)
    const z = new Float32Array(SR)
    await denoiseInPlace([z], SR, 1, 0, SR)
    expect(z.every((v) => v === 0)).toBe(true)
    const s = noisy.slice(0, 300)
    await denoiseInPlace([s], SR, 1, 0, 300)
    expect(s.every(Number.isFinite)).toBe(true)
  })

  it('er på plass etter ett sekund under avspilling, også når lyden tones inn', () => {
    const noise = Float32Array.from({ length: 2 * SR }, (_, i) => 0.02 * rnd() * Math.min(1, i / 2000))
    const y = new Float32Array(noise.length)
    new Denoiser(SR, 0.7).process([noise], [y], 0, y.length)
    const r = (x: Float32Array) => Math.sqrt(x.subarray(1.1 * SR, 1.9 * SR).reduce((s, v) => s + v * v, 0))
    expect(r(y)).toBeLessThan(r(noise) * 0.25)
  })

  it('kan avbrytes, og styrken renses ved innlesing', async () => {
    const { noisy } = make(8, 0.02)
    const long = new Float32Array(noisy.length * 8)
    for (let i = 0; i < 8; i++) long.set(noisy, i * noisy.length)
    await expect(denoiseInPlace([long], SR, 1, 0, long.length, { aborted: () => true })).rejects.toThrow('abort')
    expect([cleanDn(0.5), cleanDn(9), cleanDn(0), cleanDn(-1), cleanDn('x'), cleanDn(NaN)]).toEqual([0.5, 1, undefined, undefined, undefined, undefined])
  })
})

describe('støyfjerning i prosjektet', () => {
  it('styrken følger med når prosjektet lagres og åpnes, og prosjekter uten er uendret', () => {
    const v: Media = { id: 'm-v', name: 'v.mp4', kind: 'video', dur: 10, w: 1920, h: 1080, thumb: '' }
    const a: Media = { id: 'm-a', name: 'a.wav', kind: 'audio', dur: 30, w: 0, h: 0, thumb: '' }
    const p = { ...create(FORMATS[0]!, 'blank'), media: [v, a], clips: [mediaClip(v, { dn: 0.4 })], ov: [overlay(v, { dn: 7 })], music: [music(a, { dn: 0.9 }), music(a)] }
    const q = normalize(JSON.parse(JSON.stringify(p)))
    expect([(q.clips[0] as MediaClip).dn, q.ov[0]?.dn, q.music[0]?.dn]).toEqual([0.4, 1, 0.9])
    expect('dn' in (q.music[1] ?? {})).toBe(false)
  })

  it('et prosjekt med bare lyd er like langt som lyden', () => {
    const a: Media = { id: 'm-a', name: 'a.wav', kind: 'audio', dur: 30, w: 0, h: 0, thumb: '' }
    const p = { ...create(FORMATS[0]!, 'blank'), clips: [], texts: [], subs: [], ov: [], music: [music(a, { start: 2, in: 5 })] }
    expect(totalDur(p)).toBe(27)
    expect(totalDur({ ...p, music: [music(a, { loop: true })] })).toBe(30)
    // korte bilder kutter ikke lydfilen, men en valgt prosjektvarighet gjelder
    const q = { ...p, texts: [text({ start: 0, dur: 4 })] }
    expect([audioDur(q), audioDur({ ...q, dur: 10 }), audioDur({ ...q, muteA: [0] })]).toEqual([27, 10, 4])
    expect(totalDur({ ...p, texts: [text({ start: 0, dur: 4 })] })).toBe(4)
  })
})

describe('lyd som ikke kan leses', () => {
  it('skiller en stum video fra en fil med lyd', async () => {
    const f = (t: string, type: string) => new Blob([new Uint8Array(100), t, new Uint8Array(100)], { type })
    expect(await hasSound(f('hdlrvide', 'video/mp4'))).toBe(false)
    expect(await hasSound(f('hdlrsoun', 'video/mp4'))).toBe(true)
    expect(await hasSound(f('A_OPUS', 'video/webm'))).toBe(true)
    expect(await hasSound(f('', 'audio/mpeg'))).toBe(true)
  })
})
