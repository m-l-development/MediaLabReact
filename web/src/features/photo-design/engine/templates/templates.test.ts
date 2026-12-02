import { describe, expect, it } from 'vitest'
import katalog from '../../../../../../docs/maler-katalog.json'
import { fontByName } from '../../../../shared/fonts/catalog'
import { PROJECT_SCHEMA } from '../../repo'
import { FORMATS, textBox, type TextLayer } from '../model'
import { LIB_CATS, loadLibrary } from '.'

const cat = (katalog as { photo: { id: string; name: string; cat: string; format: string; spec: Record<string, string> }[] }).photo

describe('ferdige Photo Design-maler fra designsamlingen (fase 5)', () => {
  it('alle 165 (100 fra materialet + 20 i malbølge 1 + 45 i malbølge 2), med nummer, navn, kategori og format fra katalogen', async () => {
    const lib = await loadLibrary()
    expect(lib).toHaveLength(165)
    expect(new Set(lib.map((t) => t.id)).size).toBe(165)
    for (const t of lib) {
      const m = cat.find((x) => x.id === t.id)
      expect(m, t.id).toBeTruthy()
      expect([t.name, t.cat]).toEqual([m?.name, m?.cat])
      expect(LIB_CATS).toContain(t.cat)
      // formatet i materialet («Instagram 4:5 · 1080×1350») er malens størrelse
      const wh = /(\d+)×(\d+)/.exec(m?.format ?? '')
      expect([t.doc.w, t.doc.h], t.id).toEqual([Number(wh?.[1]), Number(wh?.[2])])
    }
    for (const k of LIB_CATS.slice(0, 5)) expect(lib.filter((t) => t.cat === k && !/^P\d-/.test(t.id))).toHaveLength(20)
  })
  it('ekte lag (ikke flate bilder), tomme bildefelt, og prosjektformatet godtar dem uendret', async () => {
    for (const t of await loadLibrary()) {
      expect(t.doc.layers.some((l) => l.type === 'text'), t.id).toBe(true)
      expect(t.doc.layers.every((l) => l.type !== 'image' || l.src == null), t.id).toBe(true)
      const v = PROJECT_SCHEMA.validate({ doc: t.doc, masks: {}, thumb: '', tpl: null })
      expect(v.ok, t.id).toBe(true)
      if (v.ok) expect(v.value.doc).toEqual(t.doc)
    }
  })
  it('bildefelt der materialet har bilde', async () => {
    for (const t of await loadLibrary()) {
      const spec = cat.find((x) => x.id === t.id)?.spec.Bildefelt ?? ''
      const n = t.doc.layers.filter((l) => l.type === 'image').length
      // «valgfritt» (017, 066): designet har en gradient som standard, bildet legges inn ved behov
      if (/valgfritt/i.test(spec)) continue
      if (/^ingen/i.test(spec.trim())) expect(n, `${t.id}: ${spec}`).toBe(0)
      else expect(n, `${t.id}: ${spec}`).toBeGreaterThan(0)
    }
  })
  it('blokkjustert tekst (062, 061, 100) har bredden fra originalen', async () => {
    for (const id of ['061', '062', '100']) {
      const t = (await loadLibrary()).find((x) => x.id === id)
      const j = t?.doc.layers.filter((l) => l.type === 'text' && l.justify) ?? []
      expect(j.length, id).toBeGreaterThan(0)
      for (const l of j) expect(l.type === 'text' && (l.jw ?? 0) > 100, id).toBe(true)
    }
  })
  it('bare fonter fra biblioteket, og kursiv bare der fonten har den', async () => {
    for (const t of await loadLibrary()) {
      for (const l of t.doc.layers) {
        if (l.type !== 'text') continue
        const f = fontByName(l.font)
        expect(f?.name, `${t.id}: ${l.font}`).toBe(l.font)
        if (l.italic) expect(!!f && (f.italic || f.snitt.i), `${t.id}: ${l.font} kursiv`).toBe(true)
      }
    }
  })
})

describe('malbølge 1 (P1-01–20): nye formater og kategorier', () => {
  it('20 maler fordelt på alle kategoriene, i formatene fra FORMATS, med norske tekster innenfor flaten', async () => {
    const p1 = (await loadLibrary()).filter((t) => t.id.startsWith('P1-'))
    expect(p1.map((t) => t.id)).toEqual(Array.from({ length: 20 }, (_, i) => `P1-${String(i + 1).padStart(2, '0')}`))
    expect(new Set(p1.map((t) => t.cat))).toEqual(new Set(LIB_CATS.slice(0, 5)))
    // de nye formatene er tatt i bruk (A5, diplom, kirkeskjerm, presentasjon, nyhetsbrev, Facebook-arrangement, kanalbanner, TikTok)
    for (const k of ['inv-a5', 'flyer-a5', 'prog-a5', 'diploma', 'screen', 'pres', 'newsletter', 'fbevent', 'ytbanner', 'tiktok']) {
      const f = FORMATS.find((x) => x.k === k)
      expect(p1.some((t) => t.format.startsWith(`${f?.l} · `) && t.doc.w === f?.w && t.doc.h === f?.h), k).toBe(true)
    }
    for (const t of p1) {
      const texts = t.doc.layers.filter((l): l is TextLayer => l.type === 'text')
      expect(texts.length, t.id).toBeGreaterThanOrEqual(2)
      for (const l of texts) {
        const b = textBox(l)
        // Node har ikke fontene, så bredden er bare et anslag: midtpunktet skal ligge godt inne på flaten, og høyden
        // (linjer × størrelse) innenfor. Den virkelige bredden er kontrollert i oversiktsbildet (jul-preview.mjs).
        const m = Math.abs(l.rot || 0) > 1 ? 60 : 2
        expect(l.x, `${t.id}: ${l.text}`).toBeGreaterThan(t.doc.w * 0.05)
        expect(l.x, `${t.id}: ${l.text}`).toBeLessThan(t.doc.w * 0.95)
        expect(l.y - b.h / 2, `${t.id}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.y + b.h / 2, `${t.id}: ${l.text}`).toBeLessThanOrEqual(t.doc.h + m)
        // ingen tomme tekstlag, engelske plassholdere eller linjer som tekstlisten ville nummerert på nytt
        expect(String(l.text).trim(), t.id).not.toMatch(/^$|lorem|ipsum|your text|title here/i)
        for (const line of String(l.text).split('\n')) expect(line, t.id).not.toMatch(/^\s*\d+\.\s/)
      }
    }
  })
})

describe('malbølge 2 (P2-01–45): høytider, kirkeåret og menighetsliv', () => {
  it('45 maler i anledningskategoriene og innholdskategoriene, mange formater, norske tekster innenfor flaten', async () => {
    const p2 = (await loadLibrary()).filter((t) => t.id.startsWith('P2-'))
    expect(p2.map((t) => t.id)).toEqual(Array.from({ length: 45 }, (_, i) => `P2-${String(i + 1).padStart(2, '0')}`))
    // alle fire anledningskategoriene er i bruk, og menighetsaktivitetene står i innholdskategoriene
    for (const k of LIB_CATS.slice(5)) expect(p2.filter((t) => t.cat === k).length, k).toBeGreaterThanOrEqual(5)
    expect(p2.filter((t) => (LIB_CATS.slice(0, 5) as readonly string[]).includes(t.cat)).length).toBeGreaterThanOrEqual(8)
    // innholdstypen for designforslagene står i katalogen («Innhold») for malene i anledningskategoriene
    for (const t of p2) {
      const inn = cat.find((x) => x.id === t.id)?.spec.Innhold
      expect(LIB_CATS.slice(0, 5), t.id).toContain(inn)
    }
    // mange formater, ikke bare skalert: kvadrat, 4:5, story, 16:9, kirkeskjerm, A4, A3, A5 (invitasjon, program, flygeblad), Facebook
    for (const k of ['sq', 'p45', 'story', 'wide', 'screen', 'a4', 'a3', 'inv-a5', 'prog-a5', 'flyer-a5', 'fbevent']) {
      const f = FORMATS.find((x) => x.k === k)
      expect(p2.some((t) => t.format.startsWith(`${f?.l} · `) && t.doc.w === f?.w && t.doc.h === f?.h), k).toBe(true)
    }
    for (const t of p2) {
      const texts = t.doc.layers.filter((l): l is TextLayer => l.type === 'text')
      expect(texts.length, t.id).toBeGreaterThanOrEqual(2)
      for (const l of texts) {
        const b = textBox(l)
        const m = Math.abs(l.rot || 0) > 1 ? 60 : 2
        expect(l.x, `${t.id}: ${l.text}`).toBeGreaterThan(t.doc.w * 0.05)
        expect(l.x, `${t.id}: ${l.text}`).toBeLessThan(t.doc.w * 0.95)
        expect(l.y - b.h / 2, `${t.id}: ${l.text}`).toBeGreaterThanOrEqual(-m)
        expect(l.y + b.h / 2, `${t.id}: ${l.text}`).toBeLessThanOrEqual(t.doc.h + m)
        expect(String(l.text).trim(), t.id).not.toMatch(/^$|lorem|ipsum|your text|title here/i)
        for (const line of String(l.text).split('\n')) expect(line, t.id).not.toMatch(/^\s*\d+\.\s/)
      }
    }
  })
  it('søk på anledningen finner malene (navnet har høytiden eller handlingen)', async () => {
    const p2 = (await loadLibrary()).filter((t) => t.id.startsWith('P2-'))
    const find = (q: string) => p2.filter((t) => `${t.name} ${t.id} ${t.cat}`.toLowerCase().includes(q.toLowerCase())).map((t) => t.id)
    for (const q of ['advent', 'lucia', 'julaften', 'nyttår', 'helligtrekonger', 'fastelavn', 'askeonsdag', 'fastetiden', 'palmesøndag', 'skjærtorsdag', 'langfredag', 'påskeaften', 'påskedag', 'himmelfart', 'pinse', 'treenighet', 'allehelgen', 'reformasjon', 'dåp', 'bryllup', 'gravferd', 'konfirmasjon', 'bibelgruppe', 'bønnemøte', 'lovsang', 'leir', 'konferanse', 'misjon', 'diakoni', 'påmelding', 'jubileum', 'søndagsskole']) expect(find(q).length, q).toBeGreaterThan(0)
  })
})
