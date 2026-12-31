import { describe, expect, it } from 'vitest'
import { blurArea, colorArea } from './blur'
import { inpaint } from './inpaint'
import { lamaCrop, lamaFill, SIZE } from './lama'
import { keyRegion } from './keybox'
import { hitMark, pendingMask, type Mark } from './marks'
import { colorKey, cropBox, hasContent, isDegenerate, isGraphic, maxMask, refineMask, subtractMask, textStrokes } from './mask'

/** Lager et RGBA-bilde W×H fylt med `bg`, med et rektangel i `fg`. */
function image(W: number, H: number, bg: number[], fg?: { color: number[]; x0: number; y0: number; x1: number; y1: number }) {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inFg = fg && x >= fg.x0 && x < fg.x1 && y >= fg.y0 && y < fg.y1
      const c = inFg ? fg.color : bg
      d.set([c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, 255], (y * W + x) * 4)
    }
  }
  return d
}

const at = (m: Uint8ClampedArray, W: number, x: number, y: number) => m[y * W + x] ?? -1

describe('fargenøkkel (Logo/Tekst)', () => {
  it('fjerner ensfarget bakgrunn og beholder motivet', () => {
    const W = 60
    const H = 40
    const a = colorKey(image(W, H, [255, 255, 255], { color: [20, 40, 200], x0: 20, y0: 10, x1: 40, y1: 30 }), W, H)
    expect(a).not.toBeNull()
    if (!a) return
    expect(at(a, W, 2, 2)).toBe(0)
    expect(at(a, W, 30, 20)).toBe(255)
  })

  it('gir null når kanten ikke er ensfarget (da brukes AI-modellen)', () => {
    const W = 40
    const H = 40
    const d = new Uint8ClampedArray(W * H * 4)
    for (let i = 0; i < W * H; i++) d.set([(i * 37) % 256, (i * 91) % 256, (i * 13) % 256, 255], i * 4)
    expect(colorKey(d, W, H)).toBeNull()
  })
})

describe('masker', () => {
  it('kjenner igjen ubrukelige masker (helt tom eller helt full)', () => {
    expect(isDegenerate(new Uint8ClampedArray(1000))).toBe(true)
    expect(isDegenerate(new Uint8ClampedArray(1000).fill(255))).toBe(true)
    const half = new Uint8ClampedArray(1000)
    half.fill(255, 0, 500)
    expect(isDegenerate(half)).toBe(false)
  })

  it('kombinerer: maks av to fjern-masker, og fjern fra alfa', () => {
    const a = Uint8ClampedArray.from([0, 100, 255])
    const b = Uint8ClampedArray.from([50, 50, 50])
    expect([...maxMask(a, b)]).toEqual([50, 100, 255])
    expect([...subtractMask(Uint8ClampedArray.from([255, 255, 10]), Uint8ClampedArray.from([255, 0, 0]))]).toEqual([0, 255, 10])
    expect([...subtractMask(null, Uint8ClampedArray.from([200]))]).toEqual([55])
    expect(hasContent(Uint8ClampedArray.from([0, 128]))).toBe(true)
    expect(hasContent(Uint8ClampedArray.from([0, 127]))).toBe(false)
  })

  it('«Stram inn kantene» krymper motivet, og kantene finnes', () => {
    const W = 100
    const H = 100
    const alpha = new Uint8ClampedArray(W * H)
    for (let y = 30; y < 70; y++) for (let x = 30; x < 70; x++) alpha[y * W + x] = 255
    const loose = refineMask(alpha, W, H, 0, 0)
    expect(loose.box).toEqual([30, 30, 69, 69])
    const tight = refineMask(alpha, W, H, 50, 0) // 50 per 1000 px → 5 px her
    expect(tight.box).toEqual([35, 35, 64, 64])
    const soft = refineMask(alpha, W, H, 0, 20)
    expect(at(soft.mask, W, 50, 50)).toBe(255)
    expect(at(soft.mask, W, 30, 50)).toBeLessThan(255) // myk kant, men ikke utenfor motivet
    expect(at(soft.mask, W, 25, 50)).toBe(0)
  })

  it('beskjæring til motivet gir 4 % luft innenfor bildet', () => {
    expect(cropBox([10, 10, 59, 59], 100, 100)).toEqual({ x: 8, y: 8, w: 54, h: 54 })
    expect(cropBox([0, 0, 99, 99], 100, 100)).toEqual({ x: 0, y: 0, w: 100, h: 100 })
  })
})

describe('fyll med omgivelser', () => {
  it('fyller det fjernede området med fargen rundt, og rører ikke resten av bildet', () => {
    const W = 80
    const H = 80
    const rgba = image(W, H, [10, 120, 200], { color: [250, 0, 0], x0: 30, y0: 30, x1: 50, y1: 50 })
    const remove = new Uint8ClampedArray(W * H)
    for (let y = 30; y < 50; y++) for (let x = 30; x < 50; x++) remove[y * W + x] = 255
    expect(inpaint(rgba, W, H, remove, { seed: 3 })).toBe(true)
    const p = (40 * W + 40) * 4
    expect([rgba[p], rgba[p + 1], rgba[p + 2]]).toEqual([10, 120, 200])
    const far = (2 * W + 2) * 4
    expect([rgba[far], rgba[far + 1], rgba[far + 2]]).toEqual([10, 120, 200])
  })

  it('gjør ingenting med tom maske', () => {
    expect(inpaint(new Uint8ClampedArray(16), 2, 2, new Uint8ClampedArray(4))).toBe(false)
  })

  it('stort område: fylles helt inn til midten, uten synlig strek der avstanden til kanten er stor', () => {
    const W = 900, H = 900
    const rgba = new Uint8ClampedArray(W * H * 4)
    const remove = new Uint8ClampedArray(W * H)
    for (let i = 0; i < W * H; i++) {
      const x = i % W, y = (i / W) | 0
      const hole = Math.hypot(x - 450, y - 450) < 400
      const v = hole ? 255 : 20 + ((x * 7 + y * 13) % 5)
      rgba.set([v, v, v, 255], i * 4)
      if (hole) remove[i] = 255
    }
    expect(inpaint(rgba, W, H, remove, { seed: 2 })).toBe(true)
    let max = 0
    for (let i = 0; i < W * H; i++) max = Math.max(max, rgba[i * 4] as number)
    expect(max).toBeLessThanOrEqual(25)
  }, 30_000)

  it('bygger opp mønsteret bak (striper fortsetter), ikke en uskarp flekk', () => {
    // loddrette striper, 4 px svart / 4 px hvit, med et hull midt i
    const W = 96, H = 96
    const rgba = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = (x >> 2) % 2 ? 255 : 0; rgba.set([v, v, v, 255], (y * W + x) * 4) }
    const remove = new Uint8ClampedArray(W * H)
    for (let y = 40; y < 56; y++) for (let x = 30; x < 66; x++) remove[y * W + x] = 255
    expect(inpaint(rgba, W, H, remove, { seed: 5, grow: 0 })).toBe(true)
    // kontrasten i hullet er som i stripene rundt (ikke grått), og hver kolonne følger stripen over
    let right = 0, n = 0, mid = 0
    for (let y = 42; y < 54; y++) for (let x = 32; x < 64; x++) {
      const v = rgba[(y * W + x) * 4] as number, want = (x >> 2) % 2 ? 255 : 0
      if (Math.abs(v - want) < 60) right++
      if (v > 70 && v < 185) mid++
      n++
    }
    expect(right / n).toBeGreaterThan(0.85)
    expect(mid / n).toBeLessThan(0.1)
  })
})

describe('fyll med omgivelser med AI (LaMa rundt modellen)', () => {
  it('sender et 512×512-utsnitt med masken, og setter svaret inn bare i området (med fargejustering)', async () => {
    const W = 300, H = 200
    const rgba = image(W, H, [40, 60, 80], { color: [250, 250, 0], x0: 100, y0: 80, x1: 160, y1: 110 })
    const before = new Uint8ClampedArray(rgba)
    const remove = new Uint8ClampedArray(W * H)
    for (let y = 80; y < 110; y++) for (let x = 100; x < 160; x++) remove[y * W + x] = 255
    let seen = 0
    // «modellen» svarer med bakgrunnsfargen litt forskjøvet (+10): fargejusteringen skal ta den bort
    const ok = await lamaFill(rgba, W, H, remove, async (image, mask) => {
      expect(image.length).toBe(3 * SIZE * SIZE)
      seen = mask.reduce((a, v) => a + v, 0)
      const out = new Float32Array(3 * SIZE * SIZE)
      for (let i = 0; i < SIZE * SIZE; i++) { out[i] = 50; out[SIZE * SIZE + i] = 70; out[2 * SIZE * SIZE + i] = 90 }
      return out
    }, 2)
    expect(ok).toBe(true)
    expect(seen).toBeGreaterThan(0)
    const px = (x: number, y: number) => [...rgba.slice((y * W + x) * 4, (y * W + x) * 4 + 3)]
    expect(px(130, 95)).toEqual([40, 60, 80])
    // utenfor området og overgangen: urørt
    expect([...rgba.slice(0, 4)]).toEqual([...before.slice(0, 4)])
    expect(px(100 - 8, 95)).toEqual([40, 60, 80])
    expect(px(160 + 8, 95)).toEqual([40, 60, 80])
  })

  it('utsnittet har margin rundt området og ligger innenfor bildet', () => {
    const c = lamaCrop({ x0: 10, y0: 10, x1: 60, y1: 30 }, 400, 300, 3)
    expect(c.x).toBe(0)
    expect(c.y).toBe(0)
    expect(c.w).toBeGreaterThanOrEqual(256)
    const big = lamaCrop({ x0: 0, y0: 0, x1: 999, y1: 50 }, 1000, 400, 3)
    expect(big.w).toBe(1000)
    expect(big.h).toBe(400)
  })
})

describe('gjør uskarp (eget verktøy)', () => {
  const W = 80, H = 80
  const stripes = () => { const d = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = x % 2 ? 255 : 0; d.set([v, v, v, 255], (y * W + x) * 4) } return d }
  const area = () => { const m = new Uint8ClampedArray(W * H); for (let y = 30; y < 50; y++) for (let x = 30; x < 50; x++) m[y * W + x] = 255; return m }
  const spread = (d: Uint8ClampedArray) => { let lo = 255, hi = 0; for (let x = 36; x < 44; x++) { const v = d[(40 * W + x) * 4] as number; lo = Math.min(lo, v); hi = Math.max(hi, v) } return hi - lo }
  it('gjør bare det merkede uskarpt, sterkere med høyere styrke', () => {
    const weak = stripes(), strong = stripes()
    expect(blurArea(weak, W, H, area(), 5)).toBe(true)
    expect(blurArea(strong, W, H, area(), 100)).toBe(true)
    expect(spread(weak)).toBeLessThan(255)
    expect(spread(strong)).toBeLessThan(spread(weak))
    // langt utenfor: urørt
    expect(strong[(5 * W + 5) * 4]).toBe(weak[(5 * W + 5) * 4])
    expect([strong[(5 * W + 4) * 4], strong[(5 * W + 5) * 4]]).toEqual([0, 255])
  })
  it('gjør ingenting med tom maske', () => {
    expect(blurArea(stripes(), W, H, new Uint8ClampedArray(W * H), 50)).toBe(false)
  })
})

describe('merk i bildet', () => {
  it('finner objektet i firkanten uten AI (fargeklynger)', () => {
    const W = 80
    const H = 80
    const d = image(W, H, [240, 240, 240], { color: [30, 30, 30], x0: 30, y0: 30, x1: 50, y1: 50 })
    const r = keyRegion(d, W, H, { x0: 20, x1: 60, y0: 20, y1: 60 }, 1)
    expect(r.kind).toBe('mask')
    if (r.kind !== 'mask') return
    expect(at(r.mask, W, 40, 40)).toBe(255)
    expect(at(r.mask, W, 22, 22)).toBe(0)
  })

  it('gir «ingenting» når firkanten bare inneholder bakgrunn', () => {
    const W = 40
    const H = 40
    expect(keyRegion(image(W, H, [200, 200, 200]), W, H, { x0: 5, x1: 35, y0: 5, y1: 35 }, 1).kind).toBe('none')
  })

  it('rød/grønn forhåndsvisning og treff på markeringer', () => {
    const W = 10
    const H = 10
    const a = new Uint8ClampedArray(4).fill(255)
    const marks: Mark[] = [
      { type: 'box', x0: 0, y0: 0, x1: 0.2, y1: 0.2, keep: false, km: { X0: 0, Y0: 0, w: 2, h: 2, a } },
      { type: 'point', x: 0.75, y: 0.75, keep: false },
    ]
    const p = pendingMask(marks, W, H)
    expect(p && p[0]).toBe(255)
    expect(p && p[5 * W + 5]).toBe(0)
    expect(hitMark(marks, 0.05, 0.05, W, H, 1)).toBe(0)
    expect(hitMark(marks, 0.76, 0.75, W, H, 1)).toBe(1)
    expect(hitMark(marks, 0.5, 0.1, W, H, 1)).toBe(-1)
    // En grønn firkant oppå den røde fjerner forhåndsvisningen der.
    const kept = pendingMask([...marks, { type: 'box', x0: 0, y0: 0, x1: 0.2, y1: 0.2, keep: true, km: { X0: 0, Y0: 0, w: 2, h: 2, a } }], W, H)
    expect(kept).toBeNull()
  })
})

describe('AI-modellen bare der minnet holder', () => {
  it('ikke i Safari eller på iPhone/iPad (siden lastes på nytt), og ikke under 4 GB', async () => {
    const { aiCapable } = await import('./fill')
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
    expect(aiCapable({ userAgent: mac + ' Version/26.0 Safari/605.1.15' })).toBe(false)
    expect(aiCapable({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/140.0 Mobile Safari/604.1' })).toBe(false)
    expect(aiCapable({ userAgent: mac + ' Version/26.0 Safari/605.1.15', maxTouchPoints: 5 })).toBe(false)
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0 Safari/537.36'
    expect(aiCapable({ userAgent: chrome, deviceMemory: 8 })).toBe(true)
    expect(aiCapable({ userAgent: chrome, deviceMemory: 2 })).toBe(false)
    expect(aiCapable({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0' })).toBe(true)
  })
})

describe('fjerning: grafikk og farge', () => {
  const N = 400
  const all = new Uint8ClampedArray(N).fill(255)
  it('logo med få flate farger er grafikk, fotofarger er ikke', () => {
    const logo = new Uint8ClampedArray(N * 4)
    for (let i = 0; i < N; i++) logo.set(i % 3 ? [220, 30, 30, 255] : [20, 20, 20, 255], i * 4)
    expect(isGraphic(logo, all)).toBe(true)
    const photo = new Uint8ClampedArray(N * 4)
    for (let i = 0; i < N; i++) photo.set([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255], i * 4)
    expect(isGraphic(photo, all)).toBe(false)
    expect(isGraphic(logo, new Uint8ClampedArray(N))).toBe(false)
  })
  it('Farge fyller bare det merkede, utvidet med kanten', () => {
    const W = 20, H = 20
    const rgba = new Uint8ClampedArray(W * H * 4).fill(255)
    const m = new Uint8ClampedArray(W * H)
    for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) m[y * W + x] = 255
    expect(colorArea(rgba, W, H, m, '#102030', 2)).toBe(true)
    expect([...rgba.slice((10 * W + 10) * 4, (10 * W + 10) * 4 + 4)]).toEqual([16, 32, 48, 255])
    expect(rgba[(10 * W + 6) * 4]).toBe(16)
    expect(rgba[(10 * W + 2) * 4]).toBe(255)
    expect(colorArea(rgba, W, H, new Uint8ClampedArray(W * H), '#000000')).toBe(false)
  })
})

describe('fyll med omgivelser: skarphet', () => {
  it('bred, tynn tekst fylles i full oppløsning (flere 512-utsnitt), ikke nedskalert og uskarp', async () => {
    const W = 1400, H = 700
    const rgba = new Uint8ClampedArray(W * H * 4).fill(100)
    const remove = new Uint8ClampedArray(W * H)
    for (let y = 500; y < 530; y++) for (let x = 200; x < 1200; x++) remove[y * W + x] = 255
    let calls = 0
    const ok = await lamaFill(rgba, W, H, remove, async () => {
      calls++
      // modellen svarer med et rutemønster på 1 piksel: overlever bare uten skalering
      const out = new Float32Array(3 * SIZE * SIZE)
      for (let i = 0; i < SIZE * SIZE; i++) for (let c = 0; c < 3; c++) out[c * SIZE * SIZE + i] = ((i % SIZE) + Math.floor(i / SIZE)) % 2 ? 255 : 0
      return out
    }, 2)
    expect(ok).toBe(true)
    expect(calls).toBeGreaterThan(1)
    let lo = 255, hi = 0
    for (let x = 600; x < 610; x++) { const v = rgba[(515 * W + x) * 4] as number; lo = Math.min(lo, v); hi = Math.max(hi, v) }
    expect(hi - lo, 'mønsteret er skarpt').toBeGreaterThan(150)
  })
  it('et stort, tett område fylles fortsatt i ett utsnitt (oversikt)', async () => {
    const W = 1400, H = 900
    const rgba = new Uint8ClampedArray(W * H * 4).fill(100)
    const remove = new Uint8ClampedArray(W * H)
    for (let y = 100; y < 800; y++) for (let x = 300; x < 1000; x++) remove[y * W + x] = 255
    let calls = 0
    await lamaFill(rgba, W, H, remove, async () => { calls++; return new Float32Array(3 * SIZE * SIZE).fill(128) }, 2)
    expect(calls).toBe(1)
  })
})

describe('tekst i en firkant', () => {
  it('finner bare de lyse bokstavstrekene på et mønstret foto, ikke hele firkanten', () => {
    const W = 300, H = 120
    const rgba = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = 40 + ((x * 7 + y * 3) % 50); rgba.set([v, v - 10, v + 20, 255], (y * W + x) * 4) }
    // «bokstaver»: loddrette hvite strøk, 6 px brede
    for (let x = 30; x < 270; x += 20) for (let y = 30; y < 90; y++) for (let k = 0; k < 6; k++) rgba.set([250, 250, 250, 255], (y * W + x + k) * 4)
    const m = textStrokes(rgba, W, H, { x0: 10, y0: 10, x1: 290, y1: 110 })
    expect(m).not.toBeNull()
    expect(m![(60 * W + 32)]).toBe(255)
    expect(m![(60 * W + 45)], 'mellom bokstavene beholdes').toBe(0)
    expect(m![(5 * W + 5)], 'utenfor firkanten').toBe(0)
  })
})
