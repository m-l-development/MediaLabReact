import { beforeAll, describe, expect, it } from 'vitest'
import { FORMATS, type PdDoc, type PdLayer, type TextLayer } from '../photo-design/engine/model'
import { loadLibrary } from '../../test/gamle-maler'
import { type LibPhoto } from '../photo-design/engine/templates'
import { adaptFormat } from './adapt'
import { classifyLayers, collides, compositeParts, COLLISION_LIMITS, IDENTITY_CLASSES, isContentClass, isUncertain, roleStylesOf, underlayOf, type LayerInfo } from './identity'
import { LAYOUTS } from './layouts'

/**
 * Fasit for malidentiteten (F-04 steg 1, plan/malidentitet.md §6 punkt 1, 2 og 5) over hele malbiblioteket: 165 maler × 24
 * layouter. Tallene er låst: endres klassifiseringen eller biblioteket, skal testen feile og tallene vurderes på nytt.
 */
let lib: LibPhoto[]
beforeAll(async () => {
  lib = await loadLibrary()
})
const tpl = (id: string): PdDoc => {
  const t = lib.find((x) => x.id === id)
  if (!t) throw new Error(`mangler mal ${id}`)
  return t.doc
}
const strip = (L: PdLayer) => {
  const { id: _id, ...rest } = L as PdLayer & { id: string }
  return rest
}
const byName = (d: PdDoc, info: LayerInfo[], name: string): LayerInfo[] => info.filter((i) => (d.layers[i.index] as PdLayer).name === name)

describe('classifyLayers: alle lag i alle maler får en klasse', () => {
  it('165 maler, 2 940 lag, ingen uten klasse; fordelingen er låst', () => {
    expect(lib.length).toBe(165)
    const cnt: Record<string, number> = {}
    let layers = 0
    for (const t of lib) {
      const info = classifyLayers(t.doc)
      expect(info.length, t.id).toBe(t.doc.layers.length)
      info.forEach((i, n) => {
        expect(i.index).toBe(n)
        expect(['bg', 'decor', 'ornament', 'bound', 'display', 'text', 'image']).toContain(i.cls)
        const k = i.cls === 'bg' || i.cls === 'decor' ? `${i.cls}:${i.sub}` : i.cls
        cnt[k] = (cnt[k] ?? 0) + 1
      })
      layers += info.length
    }
    expect(layers).toBe(2940)
    // som målingen i planen (klassifiser.cjs), med ett avvik: appens tekstmål tar med loddrett strekk (tsy) og blokkjustering,
    // så én strek i P1-15 ligger nå inntil en tekst (decor:free 174 → 173, bound 479 → 480)
    expect(cnt).toEqual({
      'bg:korn': 53, 'bg:flat': 32, 'bg:gradient': 38, 'bg:annet': 4,
      'decor:edge': 41, 'decor:free': 173, 'decor:central': 117,
      ornament: 41, bound: 480, display: 75, text: 1798, image: 88,
    })
  })

  it('fasit 047: himmel = bg (gradient), Korn = bg, sol = decor, «27» = ornament (tvetydig), pillen = bound', () => {
    const d = tpl('047')
    const info = classifyLayers(d)
    expect(info[0]).toMatchObject({ cls: 'bg', sub: 'gradient' })
    expect(byName(d, info, 'Korn')[0]).toMatchObject({ cls: 'bg', sub: 'korn' })
    // sola: rund form 320 × 320 med radial maling
    const sun = info.find((i) => {
      const L = d.layers[i.index] as PdLayer
      return L.type === 'shape' && L.w === 320 && L.h === 320
    })
    expect(sun).toMatchObject({ cls: 'decor', sub: 'central' })
    expect(sun?.flags).toContain('sentral')
    expect(byName(d, info, '27')[0]).toMatchObject({ cls: 'ornament', sub: 'kontur', flags: ['tvetydig-tall-eller-ord'] })
    // pillen rundt «12 – 16»: ramme uten fyll med runde hjørner
    const pill = info.find((i) => {
      const L = d.layers[i.index] as PdLayer
      return L.type === 'shape' && L.strokeW === 4 && !!L.radii
    })
    expect(pill).toMatchObject({ cls: 'bound', sub: 'flate-bak-tekst' })
  })

  it('fasit 062: gradient og korn = bg', () => {
    const d = tpl('062')
    const info = classifyLayers(d)
    expect(info[0]).toMatchObject({ cls: 'bg', sub: 'gradient' })
    expect(byName(d, info, 'Korn')[0]).toMatchObject({ cls: 'bg', sub: 'korn' })
  })

  it('fasit P2-06: kristtorn (frie former) = decor, streken = bound', () => {
    const d = tpl('P2-06')
    const info = classifyLayers(d)
    const paths = info.filter((i) => (d.layers[i.index] as PdLayer).type === 'shape' && (d.layers[i.index] as { kind: string }).kind === 'path')
    expect(paths.length).toBe(2)
    for (const p of paths) expect(p.cls).toBe('decor')
    const rule = info.filter((i) => i.cls === 'bound')
    expect(rule).toHaveLength(1)
    expect(rule[0]?.sub).toBe('strek-ved-tekst')
  })

  it('fasit 012: «FJELL» og «01–07.06» = display', () => {
    const d = tpl('012')
    const info = classifyLayers(d)
    expect(byName(d, info, 'FJELL')[0]?.cls).toBe('display')
    expect(byName(d, info, '01–07.06')[0]?.cls).toBe('display')
    expect(info.filter((i) => i.cls === 'display')).toHaveLength(2)
  })

  it('usikre lag er merket: konturtall (10 maler), bakgrunnsbilder (12), sentral pynt (41), frie former som bakgrunn (10)', () => {
    const withFlag = (f: string) => lib.filter((t) => classifyLayers(t.doc).some((i) => i.flags.includes(f as never))).map((t) => t.id)
    expect(withFlag('tvetydig-tall-eller-ord')).toEqual(['018', '030', '032', '047', '064', '076', '080', '082', '093', '099'])
    expect(withFlag('bakgrunnsbilde')).toEqual(['024', '031', '038', '069', '081', '083', '084', '088', '092', 'P1-20', 'P2-25', 'P2-35'])
    expect(withFlag('sentral')).toHaveLength(41)
    expect(withFlag('form-som-bakgrunn')).toEqual(['P1-02', 'P1-10', 'P1-15', 'P2-01', 'P2-09', 'P2-12', 'P2-23', 'P2-29', 'P2-31', 'P2-45'])
    let layers = 0
    let tpls = 0
    for (const t of lib) {
      const n = classifyLayers(t.doc).filter(isUncertain).length
      layers += n
      if (n) tpls++
    }
    expect({ layers, tpls }).toEqual({ layers: 181, tpls: 70 })
  })

  it('klassifiseringen endrer ikke malen', () => {
    const d = tpl('047')
    const before = JSON.stringify(d)
    classifyLayers(d)
    underlayOf(d, d)
    underlayOf(d, { w: 1080, h: 1920 })
    roleStylesOf(d)
    expect(JSON.stringify(d)).toBe(before)
  })
})

describe('underlayOf: malens grafikk 1:1, innholdet tatt ut', () => {
  it('i malens eget format: underlagets lag = malens bg/decor/ornament-lag (alle felt unntatt id), i samme rekkefølge, for alle 165 maler', () => {
    let kept = 0
    const composed: Record<string, number> = {}
    for (const t of lib) {
      const d = t.doc
      const info = classifyLayers(d)
      const u = underlayOf(d, d)
      const part = compositeParts(d, info)
      if (part.size) composed[t.id] = part.size
      const mine = info.filter((i) => IDENTITY_CLASSES.has(i.cls) || part.has(i.index))
      const want = mine.map((i) => strip(d.layers[i.index] as PdLayer))
      expect(u.doc.layers.map(strip), t.id).toEqual(want)
      expect(u.layers.map((x) => x.layer)).toEqual(u.doc.layers)
      expect(u.layers.map((x) => x.src)).toEqual(mine.map((i) => i.index))
      // dokumentets egen bakgrunn (farge, gradient, fyll, vignett) følger med
      expect({ w: u.doc.w, h: u.doc.h, bg: u.doc.bg, bg2: u.doc.bg2, bgAng: u.doc.bgAng, fill: u.doc.fill, vig: u.doc.vig }).toEqual({ w: d.w, h: d.h, bg: d.bg, bg2: d.bg2, bgAng: d.bgAng, fill: d.fill, vig: d.vig })
      // aldri innhold eller bilder; nye, unike lag-ID-er
      expect(u.layers.every((x) => (!isContentClass(x.cls) || part.has(x.src)) && x.layer.type !== 'image' && x.layer.type !== 'text' || x.cls === 'ornament')).toBe(true)
      const ids = new Set(u.doc.layers.map((L) => L.id))
      expect(ids.size).toBe(u.doc.layers.length)
      expect(d.layers.some((L) => ids.has(L.id))).toBe(false)
      kept += u.layers.length
    }
    // delene av sammensatte former (samme farge, overlapper) er med, også når det står tekst på dem
    expect(composed).toEqual({ '013': 6, '058': 1, 'P1-03': 2, 'P2-03': 31, 'P2-25': 2 })
    expect(kept - Object.values(composed).reduce((a, b) => a + b, 0)).toBe(127 + 331 + 41)
  })

  it('«over innholdet»: korn og pynt som lå over tekst/bilder i malen, merkes top', () => {
    const u = underlayOf(tpl('047'), tpl('047'))
    expect(u.layers.map((x) => [x.cls, x.top])).toEqual([['bg', false], ['ornament', false], ['decor', false], ['bg', true]])
  })

  it('i andre formater (1:1, 9:16, 16:9): samme lag i samme rekkefølge som malen tilpasset med adaptFormat, uten innhold', () => {
    const fmts = ['sq', 'story', 'wide'].map((k) => FORMATS.find((f) => f.k === k)!)
    for (const t of lib) {
      const info = classifyLayers(t.doc)
      const part = compositeParts(t.doc, info)
      const idx = info.filter((i) => IDENTITY_CLASSES.has(i.cls) || part.has(i.index)).map((i) => i.index)
      for (const f of fmts) {
        const u = underlayOf(t.doc, f)
        // i malens eget format brukes malen uendret (som malens egen komposisjon, template-fidelity.test.ts)
        const ad = f.w === t.doc.w && f.h === t.doc.h ? t.doc : adaptFormat(t.doc, f)
        expect({ w: u.doc.w, h: u.doc.h }).toEqual({ w: f.w, h: f.h })
        expect(u.doc.layers.map(strip), `${t.id} ${f.k}`).toEqual(idx.map((i) => strip(ad.layers[i] as PdLayer)))
      }
    }
  })
})

describe('roleStylesOf: malens rollestiler', () => {
  it('047: overskrift = største innholdstekst (Bebas Neue 200), panel = pillen rundt «12 – 16»', () => {
    const d = tpl('047')
    const r = roleStylesOf(d)
    expect(r.heading?.layer.text).toBe('SOMMER')
    expect(r.heading?.layer.font).toBe('Bebas Neue')
    expect(r.heading?.size).toBeCloseTo(200 / 1080, 5)
    expect(r.panel?.layer.radii).toEqual([48, 48, 48, 48, 48, 48, 48, 48])
    expect(r.panel?.layer.strokeW).toBe(4)
    expect(r.display).toEqual([])
    // «27» er ornament og kan ikke bli overskrift
    expect(r.heading?.layer.text).not.toBe('27')
  })

  it('012: plakattekstene «FJELL» og «01–07.06»; P2-06: streken', () => {
    const r = roleStylesOf(tpl('012'))
    expect(r.display.map((x) => x.layer.text).sort()).toEqual(['01–07.06', 'FJELL'])
    expect(r.heading?.layer.text).toBe(r.display[0]?.layer.text)
    expect(roleStylesOf(tpl('P2-06')).rule?.layer.type).toBe('shape')
  })

  it('alle maler: overskriften er en innholdstekst, og stilene er kopier', () => {
    for (const t of lib) {
      const r = roleStylesOf(t.doc)
      const info = classifyLayers(t.doc)
      if (r.heading) {
        expect(['text', 'display']).toContain(info[r.heading.src]?.cls)
        expect(r.heading.layer).not.toBe(t.doc.layers[r.heading.src])
        const max = Math.max(...info.filter((i) => i.cls === 'text' || i.cls === 'display').map((i) => (t.doc.layers[i.index] as TextLayer).size))
        expect(r.heading.layer.size, t.id).toBe(max)
      }
    }
  })
})

describe('collides: kollisjon mellom malens pynt og layoutenes innholdsplasser (165 × 24, malens eget format)', () => {
  const measure = () => {
    const fits: Record<string, number> = {}
    const hist: Record<number, number> = {}
    let pairs = 0
    for (const t of lib) {
      const u = underlayOf(t.doc, t.doc)
      let n = 0
      for (const l of LAYOUTS) {
        const c = collides(l, u, t.doc)
        if (c.fits) {
          n++
          // ingen layout som «passer» har en innholdsplass over grensen
          for (const s of c.slots) expect(s.cov, `${t.id} ${l.id} ${s.key}`).toBeLessThanOrEqual(s.lim)
        }
      }
      fits[t.id] = n
      hist[n] = (hist[n] ?? 0) + 1
      pairs += n
    }
    return { fits, hist, pairs }
  }

  it('tallene er låst: 89 maler tåler alle 24 layouter, 60 tåler færre enn 8; 2 528 av 3 960 par er kollisjonsfrie', () => {
    const { fits, hist, pairs } = measure()
    expect(LAYOUTS).toHaveLength(24)
    expect(hist[24]).toBe(89)
    expect(Object.values(fits).filter((n) => n < 8)).toHaveLength(60)
    expect(Object.values(fits).filter((n) => n >= 20)).toHaveLength(99)
    expect(pairs).toBe(2528)
    // som planen (klassifiser.cjs: 2 527): P1-15 har én kollisjonsfri layout mer (11 mot 10), se fordelingen over
    expect(hist).toEqual({ 0: 31, 1: 9, 2: 3, 3: 6, 4: 4, 5: 6, 6: 1, 11: 2, 14: 1, 17: 1, 18: 2, 20: 3, 21: 1, 22: 1, 23: 5, 24: 89 })
    expect(fits['047']).toBe(5)
    expect(fits['062']).toBe(24)
    expect(fits['P2-06']).toBe(18)
  })

  it('grensene: overskrift 10 %, annen tekst 15 %, bilde 30 %; bakgrunnen teller ikke', () => {
    expect(COLLISION_LIMITS).toEqual({ heading: 0.1, text: 0.15, image: 0.3 })
    // en mal med bare bakgrunn (gradient + korn) kolliderer aldri
    const d = tpl('062')
    const onlyBg: PdDoc = { ...d, layers: classifyLayers(d).filter((i) => i.cls === 'bg').map((i) => d.layers[i.index] as PdLayer) }
    const u = underlayOf(onlyBg, onlyBg)
    for (const l of LAYOUTS) expect(collides(l, u, onlyBg).worst).toBe(0)
    // 047: sola dekker overskriften i «Typografisk forside»
    const c = collides(LAYOUTS.find((l) => l.id === 'forside-typo')!, underlayOf(tpl('047'), tpl('047')), tpl('047'))
    expect(c.fits).toBe(false)
    expect(c.slots.find((s) => s.key === 'heading:0')!.cov).toBeGreaterThan(0.1)
  })
})
