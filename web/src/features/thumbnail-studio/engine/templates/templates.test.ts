import { describe, expect, it } from 'vitest'
import katalog from '../../../../../../docs/maler-katalog.json'
import { fontByName } from '../../../../shared/fonts/catalog'
import { cleanDoc } from '../backup'
import { countImgs, emptyDoc, imgLimit, MAX_IMG, refsOf, srcsOf, type Doc } from '../model'
import { LIB_CATS, loadLibrary, READY_CATS } from '.'

const cat = (katalog as { thumbs: { code: string; cat: string; name: string; spec: Record<string, string> }[] }).thumbs

describe('ferdige Thumbnail-maler fra designsamlingen (fase 3)', () => {
  it('alle 211 maler (151 fra materialet + 20 julemaler + 10 i malbølge 1 + 30 i malbølge 2), med kode, navn og kategori fra katalogen', async () => {
    const lib = await loadLibrary()
    expect(lib).toHaveLength(211)
    expect(new Set(lib.map((t) => t.code)).size).toBe(211)
    // «Jul»: de 20 julemalene + advent, jul, nyttår og helligtrekongersdag fra malbølge 2
    expect(lib.filter((t) => t.cat === 'Jul')).toHaveLength(26)
    for (const t of lib) {
      const m = cat.find((x) => x.code === t.code)
      expect(m, t.code).toBeTruthy()
      expect(t.name).toBe(m?.name)
      expect(t.cat).toBe(m?.cat)
      expect(LIB_CATS).toContain(t.cat)
    }
  })
  it('malene består av ekte lag (ikke flate bilder), og overlever lagring og åpning uendret', async () => {
    for (const t of await loadLibrary()) {
      expect(t.doc.layers.length, t.code).toBeGreaterThan(1)
      expect(t.doc.layers.some((l) => l.type === 'text'), t.code).toBe(true)
      // ingen bilder er bakt inn: bildefeltene er tomme til brukeren velger et bilde
      expect(srcsOf(t.doc), t.code).toEqual([])
      const back = cleanDoc(JSON.parse(JSON.stringify(t.doc)), () => null)
      expect(back, t.code).toEqual(t.doc)
    }
  })
  it('bildefelt der materialet har bilde', async () => {
    for (const t of await loadLibrary()) {
      const spec = cat.find((x) => x.code === t.code)?.spec.Bilde ?? ''
      const fields = t.doc.layers.filter((l) => l.type === 'image').length + t.doc.layers.filter((l) => l.type === 'text' && 'fillSrc' in l).length
      // «Ingen» = ingen bilde (tsr-21: papirflaten kan valgfritt være et foto)
      if (/^ingen/i.test(spec.trim()) && t.code !== 'tsr-21') expect(fields, t.code).toBe(0)
      else expect(fields, `${t.code}: ${spec}`).toBeGreaterThan(0)
    }
  })
  it('bare fonter fra biblioteket (åpen lisens), og bare snitt fonten har', async () => {
    for (const t of await loadLibrary()) {
      for (const l of t.doc.layers) {
        if (l.type !== 'text') continue
        const f = fontByName(l.font)
        expect(f?.name, `${t.code}: ${l.font}`).toBe(l.font)
        if (l.italic) expect(!!f && (f.italic || f.snitt.i), `${t.code}: ${l.font} kursiv`).toBe(true)
      }
    }
  })
  it('grensen for egne bilder: 5, eller antall bildefelt i en ferdig mal med flere (trl-22: 12); lagres og kontrolleres', async () => {
    expect(imgLimit(emptyDoc())).toBe(MAX_IMG)
    expect(imgLimit({ slots: 3 })).toBe(MAX_IMG)
    expect(imgLimit({ slots: 12 })).toBe(12)
    expect(imgLimit({ slots: 999 })).toBe(24)
    const t = (await loadLibrary()).find((x) => x.code === 'trl-22')
    expect(t?.doc.layers.filter((l) => l.type === 'image')).toHaveLength(12)
    const d = { ...emptyDoc(), slots: 12 }
    expect(cleanDoc(JSON.parse(JSON.stringify(d)), () => null)?.slots).toBe(12)
    expect(cleanDoc(JSON.parse(JSON.stringify({ ...emptyDoc(), slots: 2 })), () => null)?.slots).toBeUndefined()
  })
  it('bilde i teksten følger med i referansene (sikkerhetskopi, deling og bildegrensen)', () => {
    const d = { v: 1, bg: { type: 'color', color: '#000', c1: '#000', c2: '#000', angle: 0, radial: false, src: null, zoom: 1, px: 0.5, py: 0.5, blur: 0, dim: 0 }, vig: { on: false, amt: 0, size: 0, color: '#000', top: false }, layers: [{ id: 'a', type: 'text', text: 'HÅP', fillSrc: 'm:11111111-1111-1111-1111-111111111111' }] } as unknown as Doc
    expect(srcsOf(d)).toEqual(['m:11111111-1111-1111-1111-111111111111'])
    expect(refsOf(d)).toEqual(['m:11111111-1111-1111-1111-111111111111'])
    expect(countImgs(d)).toBe(1)
  })
})

describe('julemalene (kategori «Jul»)', () => {
  it('20 maler, norske tekster, all tekst innenfor det synlige området, rotert høyst litt', async () => {
    const jul = (await loadLibrary()).filter((t) => t.code.startsWith('JUL-'))
    expect(jul.map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `JUL-${String(i + 1).padStart(2, '0')}`))
    for (const t of jul) {
      const texts = t.doc.layers.filter((l) => l.type === 'text')
      expect(texts.length, t.code).toBeGreaterThanOrEqual(2)
      for (const l of texts) {
        // rotert tekst (billetten, pillene) kan stikke litt utenfor boksen; ellers helt innenfor 1920 × 1080
        const m = Math.abs(l.rot || 0) > 1 ? 120 : 2
        expect(l.x, `${t.code}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.y, `${t.code}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.x + l.w, `${t.code}: ${l.text}`).toBeLessThanOrEqual(1920 + m)
        expect(l.y + l.h, `${t.code}: ${l.text}`).toBeLessThanOrEqual(1080 + m)
      }
      // ingen tomme tekstlag eller engelske plassholdere
      for (const l of texts) expect(String(l.text).trim(), t.code).not.toMatch(/^$|lorem|ipsum|your text|title here/i)
    }
  })
})

describe('malbølge 1 (B1-01–10)', () => {
  it('10 maler i flere kategorier fra READY_CATS, norske tekster, all tekst innenfor det synlige området', async () => {
    const b1 = (await loadLibrary()).filter((t) => t.code.startsWith('B1-'))
    expect(b1.map((t) => t.code)).toEqual(Array.from({ length: 10 }, (_, i) => `B1-${String(i + 1).padStart(2, '0')}`))
    const cats = new Set(b1.map((t) => t.cat))
    expect(cats.size).toBeGreaterThanOrEqual(5)
    for (const c of cats) expect(READY_CATS as readonly string[]).toContain(c)
    for (const t of b1) {
      const texts = t.doc.layers.filter((l) => l.type === 'text')
      expect(texts.length, t.code).toBeGreaterThanOrEqual(2)
      for (const l of texts) {
        const m = Math.abs(l.rot || 0) > 1 ? 120 : 2
        expect(l.x, `${t.code}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.y, `${t.code}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.x + l.w, `${t.code}: ${l.text}`).toBeLessThanOrEqual(1920 + m)
        expect(l.y + l.h, `${t.code}: ${l.text}`).toBeLessThanOrEqual(1080 + m)
        expect(String(l.text).trim(), t.code).not.toMatch(/^$|lorem|ipsum|your text|title here/i)
        for (const line of String(l.text).split('\n')) expect(line, t.code).not.toMatch(/^\s*\d+\.\s/)
      }
    }
  })
})

describe('malbølge 2 (B2-01–30): høytider, kirkeåret, kirkelige handlinger og menighetsliv', () => {
  it('30 maler, laget for liten visning: få tekstlag, stor tittel, norske tekster innenfor det synlige området', async () => {
    const lib = await loadLibrary()
    const b2 = lib.filter((t) => t.code.startsWith('B2-'))
    expect(b2.map((t) => t.code)).toEqual(Array.from({ length: 30 }, (_, i) => `B2-${String(i + 1).padStart(2, '0')}`))
    for (const c of new Set(b2.map((t) => t.cat))) expect(READY_CATS as readonly string[]).toContain(c)
    // de nye anledningskategoriene, og advent/jul i «Jul»
    for (const c of ['Faste og påske', 'Kirkeårets merkedager', 'Kirkelige handlinger']) expect(lib.filter((t) => t.cat === c).length, c).toBeGreaterThanOrEqual(3)
    expect(b2.filter((t) => t.cat === 'Jul').length).toBeGreaterThanOrEqual(5)
    // prekenserier
    expect(b2.filter((t) => /prekenserie/i.test(t.name)).length).toBeGreaterThanOrEqual(3)
    for (const t of b2) {
      const texts = t.doc.layers.filter((l) => l.type === 'text')
      expect(texts.length, t.code).toBeGreaterThanOrEqual(2)
      expect(texts.length, t.code).toBeLessThanOrEqual(7)
      // en stor tittel (minst 140 px på 1920 × 1080, dvs. lesbar som miniatyr)
      expect(Math.max(...texts.map((l) => Number(l.size) || 0)), t.code).toBeGreaterThanOrEqual(140)
      for (const l of texts) {
        const m = Math.abs(l.rot || 0) > 1 ? 120 : 2
        expect(l.x, `${t.code}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.y, `${t.code}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.x + l.w, `${t.code}: ${l.text}`).toBeLessThanOrEqual(1920 + m)
        expect(l.y + l.h, `${t.code}: ${l.text}`).toBeLessThanOrEqual(1080 + m)
        expect(String(l.text).trim(), t.code).not.toMatch(/^$|lorem|ipsum|your text|title here/i)
        for (const line of String(l.text).split('\n')) expect(line, t.code).not.toMatch(/^\s*\d+\.\s/)
      }
    }
  })
})
