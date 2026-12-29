import { describe, expect, it } from 'vitest'
import { cover } from '../../features/photo-design/engine/render'
import { carryCrop, cropFor, focusOf, keepCropOnReplace, KEEP_CROP_ON_NEW_SHAPE, replaceCrop, resolveFocus, sameShape, srcDims, type CropLayer } from './focus'

const IMG = { w: 1080, h: 1920 }
/** Motivpunktet (kildepiksler) slik rendereren tegner det: midten av cover()-utsnittet. */
const motiv = (img: { w: number; h: number }, L: { w: number; h: number; cz: number; cx: number; cy: number }) => {
  const r = cover(img.w, img.h, L.w, L.h, L.cz, L.cx, L.cy)
  return { x: r.sx + r.sw / 2, y: r.sy + r.sh / 2 }
}
const lay = (o: Partial<CropLayer> = {}): CropLayer => ({ src: 'm:a', w: 1080, h: 540, cz: 1.25, cx: 0.3, cy: -0.9, ...o })

describe('focus – motivpunkt i kildebildet', () => {
  it('focusOf gir samme punkt som cover() tegner', () => {
    const L = lay()
    const f = focusOf(IMG, L, L.cz, L.cx, L.cy)
    const m = motiv(IMG, L)
    expect(f.x! * IMG.w).toBeCloseTo(m.x, 6)
    expect(f.y! * IMG.h).toBeCloseTo(m.y, 6)
    expect(Math.round(f.y! * IMG.h)).toBe(290)
  })

  it('focusOf og cropFor er inverse når punktet kan nås (flere felt og zoomnivåer)', () => {
    for (const field of [{ w: 1080, h: 540 }, { w: 400, h: 900 }, { w: 1920, h: 540 }, { w: 700, h: 700 }]) {
      for (const cz of [0.6, 1, 1.25, 3]) {
        for (const [cx, cy] of [[0, 0], [0.3, -0.9], [-0.5, 0.4], [1, -1]] as const) {
          const f = focusOf(IMG, field, cz, cx, cy)
          const c = cropFor(IMG, field, cz, f, { cx: 9, cy: 9 })
          if (f.x != null) expect(c.cx).toBeCloseTo(cx, 9)
          if (f.y != null) expect(c.cy).toBeCloseTo(cy, 9)
        }
      }
    }
  })

  it('akse uten slark gir null, og cropFor beholder tallet på den aksen', () => {
    // feltet har samme form som bildet: ingen slark på noen akse ved cz 1
    const f = focusOf(IMG, { w: 540, h: 960 }, 1, 0.4, -0.7)
    expect(f).toEqual({ x: null, y: null })
    // stående bilde i et liggende felt: bare loddrett slark
    const g = focusOf(IMG, { w: 1080, h: 540 }, 1, 0.4, -0.7)
    expect(g.x).toBeNull()
    expect(g.y).not.toBeNull()
    expect(cropFor(IMG, { w: 1080, h: 540 }, 1, { x: null, y: 0.2 }, { cx: 0.4, cy: 0 }).cx).toBe(0.4)
  })

  it('klemming lagres ikke i fokus: et felt som ikke når punktet gir ±1, men punktet er det samme', () => {
    const f = { x: 0.53, y: 290 / 1920 }
    // høyt felt med lite loddrett slark: punktet nås ikke
    const c = cropFor(IMG, { w: 1080, h: 1700 }, 1.25, f, { cx: 0, cy: 0 })
    expect(c.cy).toBe(-1)
    const back = cropFor(IMG, { w: 1080, h: 540 }, 1.25, f, { cx: 0, cy: 0 })
    expect(back.cy).toBeCloseTo(-0.9, 2)
  })

  it('resolveFocus bruker lagret fokus når det stemmer, og avleder på nytt når cx, cy eller cz er endret', () => {
    const stored = { x: 0.53, y: 290 / 1920 }
    // klemt felt: cy = −1 stemmer med lagret fokus → intensjonen beholdes
    const tall = lay({ h: 1700, cx: cropFor(IMG, { w: 1080, h: 1700 }, 1.25, stored, { cx: 0, cy: 0 }).cx, cy: -1, focus: stored })
    expect(resolveFocus(tall, IMG)?.y).toBe(stored.y)
    // brukeren har dratt utsnittet: nytt punkt
    const moved = { ...tall, cy: -0.5 }
    expect(resolveFocus(moved, IMG)?.y).toBeCloseTo(focusOf(IMG, moved, moved.cz, moved.cx, moved.cy).y!, 9)
    // brukeren har zoomet: lagret punkt gir ikke lenger samme cy (punktet nås i det nye utsnittet) → avledes på nytt
    const wide = lay({ focus: stored, cy: cropFor(IMG, { w: 1080, h: 540 }, 1.25, stored, { cx: 0, cy: 0 }).cy })
    expect(resolveFocus(wide, IMG)?.y).toBe(stored.y)
    const zoomed = { ...wide, cz: 2 }
    expect(resolveFocus(zoomed, IMG)?.y).not.toBe(stored.y)
    // cx endret alene: x avledes på nytt, y beholdes
    const dx = { ...wide, cx: -0.2 }
    const r = resolveFocus(dx, IMG)!
    expect(r.y).toBe(stored.y)
    expect(r.x).not.toBe(stored.x)
  })

  it('urørt utsnitt (0/0/1) gir midten og blir 0/0/1 i alle felt', () => {
    const L = lay({ cz: 1, cx: 0, cy: 0 })
    const f = resolveFocus(L, IMG)!
    expect(f.y).toBe(0.5)
    for (const to of [{ w: 300, h: 900 }, { w: 1920, h: 400 }, { w: 500, h: 500 }]) {
      const c = carryCrop(L, to, () => IMG)
      expect([c.cz, c.cx, c.cy]).toEqual([1, 0, 0])
    }
  })

  it('carryCrop: ukjent størrelse beholder cz/cx/cy; dims og srcW/srcH gir samme resultat', () => {
    const L = lay()
    expect(carryCrop(L, { w: 300, h: 900 })).toEqual({ cz: 1.25, cx: 0.3, cy: -0.9 })
    const a = carryCrop(L, { w: 1920, h: 540 }, () => IMG)
    const b = carryCrop({ ...L, srcW: 1080, srcH: 1920 }, { w: 1920, h: 540 })
    expect(a).toEqual(b)
    expect(a.srcW).toBe(1080)
    expect(Math.round(motiv(IMG, { w: 1920, h: 540, ...a }).y)).toBe(290)
  })

  it('srcDims: lastet bilde først, ellers srcW/srcH, ellers null', () => {
    expect(srcDims(lay({ srcW: 10, srcH: 20 }), () => IMG)).toEqual(IMG)
    expect(srcDims(lay({ srcW: 10, srcH: 20 }), () => null)).toEqual({ w: 10, h: 20 })
    expect(srcDims(lay())).toBeNull()
    expect(srcDims(lay({ src: null, srcW: 10, srcH: 20 }), () => IMG)).toEqual({ w: 10, h: 20 })
  })

  it('replaceCrop: samme form gir identisk utsnitt; annen form samme relative punkt; tom plass midtstilt', () => {
    const L = lay()
    const same = replaceCrop(L, IMG, { w: 540, h: 960 })
    expect([same.cz, same.cx, same.cy].map((v) => +v.toFixed(9))).toEqual([1.25, 0.3, -0.9])
    const want = resolveFocus(L, IMG)!
    // annen form (3:4), punktet kan nås: samme relative punkt i det nye bildet
    const other = { w: 1200, h: 1600 }
    const r = replaceCrop(L, IMG, other)
    expect(r.cz).toBe(1.25)
    expect(r.focus).toEqual(want)
    const m = motiv(other, { ...L, ...r })
    expect(m.y / other.h).toBeCloseTo(want.y!, 9)
    expect(m.x / other.w).toBeCloseTo(want.x!, 9)
    // liggende bilde: punktet nås ikke loddrett → klemt mot toppen (nærmest mulig), fokus uendret
    const land = replaceCrop(L, IMG, { w: 1600, h: 1200 })
    expect(land.cy).toBe(-1)
    expect(land.focus).toEqual(want)
    expect(replaceCrop({ ...L, src: null }, IMG, other)).toMatchObject({ cz: 1, cx: 0, cy: 0, focus: null })
    // ukjent gammelt bilde: midtstilt
    expect(replaceCrop(L, null, other)).toMatchObject({ cz: 1, cx: 0, cy: 0 })
    // urørt: urørt
    expect(replaceCrop(lay({ cz: 1, cx: 0, cy: 0 }), IMG, other)).toMatchObject({ cz: 1, cx: 0, cy: 0 })
  })

  it('eierbeslutning 1 ligger bak én konstant', () => {
    expect(KEEP_CROP_ON_NEW_SHAPE).toBe(true)
    expect(sameShape({ w: 1080, h: 1920 }, { w: 540, h: 961 })).toBe(true)
    expect(sameShape({ w: 1080, h: 1920 }, { w: 1920, h: 1080 })).toBe(false)
    expect(keepCropOnReplace({ w: 1080, h: 1920 }, { w: 1920, h: 1080 })).toBe(true)
  })
})
