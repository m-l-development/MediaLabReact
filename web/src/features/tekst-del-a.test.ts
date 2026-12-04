import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { createWorkspace } from '../app/workspace-factory'
import { normalizeStyle, type TextStyle } from '../components/fontpicker/TextStyle.jsx'
import { legacyPatch, nearestWeight, styleDiff, styleWeight } from '../components/text/legacy-style'
import { PhotoController, type PDeps } from './photo-design/controller'
import type { PdDoc, TextLayer } from './photo-design/engine/model'
import LIB_PHOTO from './photo-design/engine/templates/photos.json'
import type { LibPhoto } from './photo-design/engine/templates'
import { pdLossy } from './photo-design/engine/text-convert'
import { PdRepo } from './photo-design/repo'
import { ThumbController, type Deps } from './thumbnail-studio/controller'
import type { Doc as ThumbDoc, TextLayer as ThumbText } from './thumbnail-studio/engine/model'
import { legacyClear, thumbLossy } from './thumbnail-studio/engine/styled'
import LIB_THUMB from './thumbnail-studio/engine/templates/thumbs.json'
import type { LibTemplate } from './thumbnail-studio/engine/templates'

/**
 * Del A (start), TEKST-tillegget 2026-12-03: fontpopupen og tekstverktøylinjen på eldre tekstlag.
 * Dette er de snudde «SNUR»-karakteriseringene fra regresjonsporten (editor-regresjon.test.ts, AK2/AK11):
 * - T1: størrelse, +, −, justering, linjeavstand, sperring, Fet og kursiv holder laget eldre; bare det oversatte
 *   feltet endres, og bl/grunge/paint/shadows/hl/arc/kontur/bildefyll står urørt. «+» og så «−» gir originalen.
 * - T3: en endring som krever konvertering spør først når laget er tapsbærende; Avbryt = ingen endring.
 * - Fontbytte (F-17) og N-03.
 */
const photoLib = LIB_PHOTO as unknown as LibPhoto[]
const thumbLib = LIB_THUMB as unknown as LibTemplate[]
const clone = <T>(v: T): T => structuredClone(v)
const mem = () => {
  const m = new Map<string, string>()
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) }
}

function photoCtl(repo: PdRepo, confirm: () => boolean = () => true) {
  return new PhotoController({ repo, storage: mem(), t: (p: string) => p, openMedia: async () => null, putImage: async () => 'm:x', confirm, prompt: () => null } as unknown as PDeps)
}
function thumbCtl(confirm: () => boolean = () => true) {
  return new ThumbController({
    images: { onLoad: () => () => undefined, loadAll: async () => undefined, get: () => null, url: () => null },
    renderer: {},
    repo: { loadCats: async () => null, saveCats: async () => undefined, listTpls: async () => [], saveTpls: async (t: unknown) => t },
    shared: null,
    storage: mem(),
    onLocation: () => undefined,
    t: (p: string) => p,
    confirm,
  } as unknown as Deps)
}

/** Det fontpopupen og verktøylinjen sender (setSt + AppFontPicker onStyle / TextQuickBar). */
function popup(cur: TextStyle, patch: Partial<TextStyle>): TextStyle {
  const was = normalizeStyle(cur)
  const out = { ...was, ...patch } as TextStyle
  return out.weight && was.bold !== out.bold ? { ...out, weight: null } : out
}
type Action = [name: string, patch: (ts: TextStyle, size: number) => Partial<TextStyle>, field: string[]]
const step = (s: number, up: boolean) => (up ? (s >= 40 ? 4 : 1) : s > 40 ? 4 : 1)
const ACTIONS: Action[] = [
  ['størrelse (felt)', () => ({ size: 77 }), ['size']],
  ['+', (ts, s) => ({ size: (ts.size ?? s) + step(ts.size ?? s, true) }), ['size']],
  ['−', (ts, s) => ({ size: (ts.size ?? s) - step(ts.size ?? s, false) }), ['size']],
  ['justering', (ts) => ({ alignH: ts.alignH === 'center' ? 'left' : 'center' }), ['align']],
  ['linjeavstand', () => ({ lineHeight: 1.5 }), ['lh']],
  ['sperring', () => ({ tracking: 120 }), ['ls']],
  ['Fet', (ts) => ({ bold: !ts.bold }), ['weight']],
  ['kursiv', (ts) => ({ italic: !ts.italic }), ['italic']],
]
const changedKeys = (a: object, b: object) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify((a as Record<string, unknown>)[k]) !== JSON.stringify((b as Record<string, unknown>)[k]))

describe('legacy-style (rene funksjoner)', () => {
  it('styleDiff ser bare ekte endringer', () => {
    expect(styleDiff({ bold: true }, { bold: true })).toEqual([])
    expect(styleDiff({ size: 20 }, { size: 22 })).toEqual(['size'])
    expect(styleDiff({}, { effect: { type: 'glow' } } as Partial<TextStyle>)).toEqual(['effect'])
  })
  it('legacyPatch: oversettbare nøkler gir eldre felt, andre gir null', () => {
    const L = { size: 50, align: 'center' as const, lh: 1.1, ls: 2, weight: 800, italic: false }
    const ts = { bold: true, weight: 800, lineHeight: 1.1, tracking: 40 } as Partial<TextStyle>
    expect(legacyPatch(L, ts, { ...ts, size: 60 }, { lsPx: true, valign: false })).toEqual({ size: 60 })
    expect(legacyPatch(L, ts, { ...ts, tracking: 100 }, { lsPx: true, valign: false })).toEqual({ ls: 5 })
    expect(legacyPatch(L, ts, { ...ts, tracking: 100 }, { lsPx: false, valign: false })).toEqual({ ls: 0.1 })
    expect(legacyPatch(L, ts, { ...ts, bold: false, weight: null }, { lsPx: true, valign: false })).toEqual({ weight: 400 })
    expect(legacyPatch(L, ts, { ...ts, underline: 'single' }, { lsPx: true, valign: false })).toBeNull()
    expect(legacyPatch(L, ts, { ...ts, alignV: 'top' }, { lsPx: true, valign: false })).toBeNull()
    expect(legacyPatch(L, ts, { ...ts, alignV: 'top' }, { lsPx: true, valign: true })).toEqual({ valign: 'top' })
    expect(legacyPatch(L, { ...ts, size: 40 }, { ...ts, size: null }, { lsPx: true, valign: false })).toBeNull()
  })
  it('nearestWeight (F-17) og styleWeight (N-03)', () => {
    expect(nearestWeight(600, [400, 700, 900])).toBe(700)
    expect(nearestWeight(300, [400, 700])).toBe(400)
    expect(nearestWeight(800, [400])).toBe(400)
    expect(nearestWeight(500, [])).toBe(500)
    expect(styleWeight({ bold: true })).toEqual({ weight: 700, italic: false })
    expect(styleWeight({ bold: false, weight: 600, italic: true })).toEqual({ weight: 600, italic: true })
  })
})

const AK2 = ['001', '002', '007', '048', '068']

describe('Photo: popup/verktøylinje på eldre tekstlag (T1, snudd fra SNUR)', () => {
  for (const id of AK2) {
    it(`${id}: laget forblir eldre, bare det oversatte feltet endres; ett angre og «+ så −» gir originalen`, async () => {
      const { workspace: w, close } = await createWorkspace(null, { factory: new IDBFactory(), blobCloneable: true })
      try {
        const c = photoCtl(new PdRepo(w.projects))
        c.createLib(photoLib.find((x) => x.id === id) as LibPhoto)
        const texts = (c.s.doc as PdDoc).layers.filter((L): L is TextLayer => L.type === 'text' && !L.textStyle)
        expect(texts.length).toBeGreaterThan(0)
        const get = (lid: string) => (c.s.doc as PdDoc).layers.find((L) => L.id === lid) as TextLayer
        for (const L0 of texts) {
          for (const [name, patch, fields] of ACTIONS) {
            const before = get(L0.id)
            const ts = popup(c.textStyleOf(before), patch(normalizeStyle(c.textStyleOf(before)), before.size))
            c.setTextStyle(before.id, ts)
            const after = get(L0.id)
            const what = `${id} ${L0.name} ${name}`
            expect(after.textStyle, what).toBeUndefined()
            const ch = changedKeys(before, after)
            for (const k of ch) expect(fields, `${what}: ${k} endret`).toContain(k)
            for (const k of ['bl', 'grunge', 'paint', 'shadows', 'hl', 'arc', 'strokeW', 'fillSrc', 'shadow', 'justify'] as const) expect(after[k], `${what} ${k}`).toEqual(before[k])
            if (ch.length) {
              c.undo()
              expect(get(L0.id), `${what} angre`).toEqual(before)
            }
          }
          // «+» og så «−»: dypt likt originalen
          const L = get(L0.id)
          const s0 = normalizeStyle(c.textStyleOf(L))
          c.setTextStyle(L.id, popup(s0, { size: (s0.size ?? L.size) + 4 }))
          const s1 = normalizeStyle(c.textStyleOf(get(L.id)))
          c.setTextStyle(L.id, popup(s1, { size: (s1.size ?? get(L.id).size) - 4 }))
          expect(get(L.id), `${id} ${L0.name} + så −`).toEqual(L)
        }
        c.dispose?.()
      } finally {
        close()
      }
    }, 60_000)
  }

  it('T3: underlinje på et tapsbærende lag spør først; Avbryt gir ingen endring, Fortsett konverterer (ett angre = originalen)', async () => {
    const { workspace: w, close } = await createWorkspace(null, { factory: new IDBFactory(), blobCloneable: true })
    try {
      let answer = false
      let asked = 0
      const c = photoCtl(new PdRepo(w.projects), () => { asked++; return answer })
      c.createLib(photoLib.find((x) => x.id === '001') as LibPhoto)
      const L = (c.s.doc as PdDoc).layers.find((x): x is TextLayer => x.type === 'text' && (x.grunge ?? 0) > 0) as TextLayer
      expect(L, 'mal 001 har slitt tekst').toBeTruthy()
      expect(pdLossy(L)).toBe(true)
      const ts = popup(c.textStyleOf(L), { underline: 'single' })
      c.setTextStyle(L.id, ts)
      expect(asked).toBe(1)
      expect((c.s.doc as PdDoc).layers.find((x) => x.id === L.id)).toEqual(L)
      answer = true
      c.setTextStyle(L.id, ts)
      const conv = (c.s.doc as PdDoc).layers.find((x) => x.id === L.id) as TextLayer
      expect(conv.textStyle).toEqual(ts)
      // N-03: lagets tykkelse/kursiv følger stilen
      expect({ weight: conv.weight, italic: conv.italic }).toEqual(styleWeight(ts))
      c.undo()
      expect((c.s.doc as PdDoc).layers.find((x) => x.id === L.id)).toEqual(L)
      c.dispose?.()
    } finally {
      close()
    }
  })
})

const AK11 = ['pro-03', 'tsr-07', 'bib-05', 'tsr-17', 'gen-01', 'jul-03']
const THUMB_FIELDS: Record<string, string[]> = { size: ['size'], align: ['align'], lh: ['lh'], ls: ['ls'], weight: ['weight'], italic: ['italic'] }

describe('Thumbnail: popup/verktøylinje på eldre tekstlag (T1, snudd fra SNUR)', () => {
  for (const id of AK11) {
    it(`${id}: laget forblir eldre, bare det oversatte feltet endres; ett angre og «+ så −» gir originalen`, () => {
      const t = thumbLib.find((x) => x.id === id) as LibTemplate
      const c = thumbCtl()
      c.enterEdit(clone(t.doc), null, t.name)
      const texts = (c.s.doc as ThumbDoc).layers.filter((l): l is ThumbText => l.type === 'text' && !l.textStyle)
      expect(texts.length).toBeGreaterThan(0)
      for (const l0 of texts) {
        for (const [name, patch, fields] of ACTIONS) {
          const before = c.layer(l0.id) as ThumbText
          const cur = c.textStyleOf(before.id) as TextStyle
          c.setTextStyle(before.id, popup(cur, patch(normalizeStyle(cur), before.size)))
          const after = c.layer(l0.id) as ThumbText
          const what = `${id} ${l0.name || l0.text} ${name}`
          expect(after.textStyle, what).toBeUndefined()
          const ch = changedKeys(before, after)
          for (const k of ch) expect(fields.flatMap((f) => THUMB_FIELDS[f] ?? [f]), `${what}: ${k} endret`).toContain(k)
          for (const k of ['paint', 'stroke', 'strokeColor', 'fillSrc', 'sy', 'shadows'] as const) expect(after[k], `${what} ${k}`).toEqual(before[k])
          if (ch.length) {
            c.undo()
            expect(c.layer(l0.id), `${what} angre`).toEqual(before)
          }
        }
        const l = c.layer(l0.id) as ThumbText
        const s0 = normalizeStyle(c.textStyleOf(l.id) as TextStyle)
        c.setTextStyle(l.id, popup(s0, { size: (s0.size ?? l.size) + 4 }))
        const s1 = normalizeStyle(c.textStyleOf(l.id) as TextStyle)
        c.setTextStyle(l.id, popup(s1, { size: (s1.size ?? (c.layer(l.id) as ThumbText).size) - 4 }))
        expect(c.layer(l.id), `${id} + så −`).toEqual(l)
      }
      c.dispose()
    })
  }

  it('T3: effekt på tapsbærende lag spør først (Avbryt = ingen endring); ikke-tapsbærende lag konverteres uten spørsmål', () => {
    let answer = false
    let asked = 0
    const c = thumbCtl(() => { asked++; return answer })
    const lossy = thumbLib.flatMap((t) => t.doc.layers.filter((l): l is ThumbText => l.type === 'text' && thumbLossy(l)).map((l) => [t, l] as const))[0]
    expect(lossy, 'minst én Thumbnail-mal har tapsbærende tekst').toBeTruthy()
    const [t, l0] = lossy!
    c.enterEdit(clone(t.doc), null, t.name)
    const before = c.layer(l0.id) as ThumbText
    const ts = popup(c.textStyleOf(l0.id) as TextStyle, { strike: true })
    c.setTextStyle(l0.id, ts)
    expect(asked).toBe(1)
    expect(c.layer(l0.id)).toEqual(before)
    answer = true
    c.setTextStyle(l0.id, ts)
    expect((c.layer(l0.id) as ThumbText).textStyle).toEqual(ts)
    expect(c.layer(l0.id)).toMatchObject({ ...legacyClear(before), ...styleWeight(ts) })
    c.undo()
    expect(c.layer(l0.id)).toEqual(before)
    c.dispose()
  })

  it('F-17: fontbytte på eldre lag beholder tykkelse/kursiv når fonten har dem, ellers nærmeste ekte snitt; ingenting annet endres', () => {
    const c = thumbCtl()
    const t = thumbLib.find((x) => x.id === 'pro-03') as LibTemplate
    c.enterEdit(clone(t.doc), null, t.name)
    const l0 = (c.s.doc as ThumbDoc).layers.find((l): l is ThumbText => l.type === 'text' && !l.textStyle) as ThumbText
    c.setL(l0.id, { weight: 600, italic: true })
    const before = c.layer(l0.id) as ThumbText
    c.setTextFont(l0.id, { font: 'Anton', stretch: 100 })
    const a = c.layer(l0.id) as ThumbText
    expect(changedKeys(before, a).sort()).toEqual(['font', 'italic', 'stretch', 'weight'].filter((k) => JSON.stringify((before as unknown as Record<string, unknown>)[k]) !== JSON.stringify((a as unknown as Record<string, unknown>)[k])).sort())
    expect(c.weights('Anton')).toContain(a.weight)
    expect(a.italic).toBe(false) // Anton har ikke ekte kursiv (ingen simulering)
    for (const k of ['size', 'lh', 'ls', 'color', 'align', 'valign', 'upper', 'fit', 'bar'] as const) expect(a[k], k).toEqual(before[k])
    c.dispose()
  })

  it('lag med stil: fontbytte endrer bare font/bredde – fet/kursiv i stilen beholdes', () => {
    const c = thumbCtl()
    const t = thumbLib.find((x) => x.id === 'pro-03') as LibTemplate
    c.enterEdit(clone(t.doc), null, t.name)
    const l0 = (c.s.doc as ThumbDoc).layers.find((l): l is ThumbText => l.type === 'text') as ThumbText
    c.setTextStyle(l0.id, popup(c.textStyleOf(l0.id) as TextStyle, { bold: true, italic: true, underline: 'single' }))
    const before = c.layer(l0.id) as ThumbText
    c.setTextFont(l0.id, { font: 'Anton', stretch: 100 })
    const a = c.layer(l0.id) as ThumbText
    expect(a.textStyle).toEqual(before.textStyle)
    expect(changedKeys(before, a).every((k) => k === 'font' || k === 'stretch')).toBe(true)
    c.dispose()
  })
})

describe('Q2T-03: Photo tegner aldri falsk fet/kursiv', () => {
  it('fontbytte på eldre lag gir snittet fonten har; lagrede lag med snitt fonten mangler tegnes uten simulering', async () => {
    const { workspace: w, close } = await createWorkspace(null, { factory: new IDBFactory(), blobCloneable: true })
    try {
      const c = photoCtl(new PdRepo(w.projects))
      c.createLib(photoLib.find((x) => x.id === '001') as LibPhoto)
      const get = (lid: string) => (c.s.doc as PdDoc).layers.find((L) => L.id === lid) as TextLayer
      const L0 = (c.s.doc as PdDoc).layers.find((x): x is TextLayer => x.type === 'text' && !x.textStyle && /BLI MED/.test(x.text)) as TextLayer
      expect(L0.weight).toBeGreaterThanOrEqual(600)
      c.setTextStyle(L0.id, popup(c.textStyleOf(L0), { italic: true }))
      const before = get(L0.id)
      c.setTextFont(L0.id, { font: 'Anton', stretch: 100 })
      const a = get(L0.id)
      expect({ weight: a.weight, italic: a.italic }).toEqual({ weight: 400, italic: false })
      for (const k of changedKeys(before, a)) expect(['font', 'italic', 'stretch', 'weight'], k).toContain(k)
      for (const k of ['size', 'lh', 'ls', 'color', 'align', 'bl'] as const) expect(a[k], k).toEqual(before[k])
      const ts = normalizeStyle(c.textStyleOf(a))
      expect({ bold: ts.bold, italic: ts.italic }).toEqual({ bold: false, italic: false })
      // tilbake til en font med snittene: brukeren slår dem på igjen (ingen skjult tilstand)
      c.setTextFont(L0.id, { font: 'Montserrat', stretch: 100 })
      expect(get(L0.id).weight).toBe(400)
      c.dispose?.()
    } finally {
      close()
    }
  })

  it('pdFont/textStyleOf: lagret Anton 700 kursiv (eldre dokument) tegnes som Anton 400 uten kursiv; ukjent font som lagret', async () => {
    const { pdFont, pdFace } = await import('./photo-design/engine/model')
    const L = { ...(photoLib.find((x) => x.id === '001')!.doc.layers.find((x) => x.type === 'text') as TextLayer), font: 'Anton', weight: 700, italic: true, stretch: 100 }
    expect(pdFont(L)).toMatch(/^400 \d+px "Anton"/)
    expect(pdFace({ font: 'Oswald', weight: 900 })).toEqual({ weight: 700, italic: false })
    expect(pdFace({ font: 'Ukjent Font', weight: 800, italic: true })).toEqual({ weight: 800, italic: true })
  })
})
