import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { createWorkspace } from '../app/workspace-factory'
import { normalizeStyle } from '../components/fontpicker/TextStyle.jsx'
import type { TextStyle } from '../components/fontpicker/TextStyle.jsx'
import { PhotoController, type PDeps } from './photo-design/controller'
import { newDoc, TEMPLATES, type PdDoc, type TextLayer } from './photo-design/engine/model'
import LIB_PHOTO from './photo-design/engine/templates/photos.json'
import type { LibPhoto } from './photo-design/engine/templates'
import { PdRepo } from './photo-design/repo'
import { ThumbController, type Deps } from './thumbnail-studio/controller'
import type { Doc as ThumbDoc, TextLayer as ThumbText } from './thumbnail-studio/engine/model'
import { legacyClear } from './thumbnail-studio/engine/styled'
import LIB_THUMB from './thumbnail-studio/engine/templates/thumbs.json'
import type { LibTemplate } from './thumbnail-studio/engine/templates'
import { ThumbRepo } from './thumbnail-studio/repo'

/**
 * Regresjonsporten for editoren, del 1 av 2 (EDITOR trinn 0, plan/editor.md §6). Del 2 – gjengivelses-hash per mal og
 * vakttesten mot Motion/Loop/fontpicker – ligger i web/e2e-regresjon (Playwright, egen konfigurasjon).
 *
 *  1. Malfilene har uendret byte-hash (fasit: e2e-regresjon/fixtures/malfiler-sha256.json).
 *  2. Lagre → åpne gir et dypt likt dokument for alle Photo- og Thumbnail-malene (ekte lager over IndexedDB).
 *  3. En mal som åpnes i Photo-editoren, får ingen nye felt på lagene (bare nye ID-er), og lagre → åpne i en ny
 *     editor gir samme dokument.
 *  4. KARAKTERISERING av fontpopupen i dag (AK2/AK11): hver popup-handling på et eldre tekstlag gjør laget om til ny
 *     modell og fjerner malens effekter. Testene merket «SNUR» beskriver feilen F-05/N-04 og skal snus når del A
 *     (trinn 2 for Photo, trinn 6 for Thumbnail) implementeres – de er ikke ønsket oppførsel.
 *
 * Ny fasit: REG_UPDATE=1 npx vitest run src/features/editor-regresjon.test.ts (bare med godkjent endring av malene).
 */
const ROOT = path.resolve(import.meta.dirname, '../..')
const FIX = path.join(ROOT, 'e2e-regresjon/fixtures')
const UPDATE = process.env.REG_UPDATE === '1'

const photoLib = LIB_PHOTO as unknown as LibPhoto[]
const thumbLib = LIB_THUMB as unknown as LibTemplate[]
const clone = <T>(v: T): T => structuredClone(v)
const noId = <T extends { id: string }>(L: T) => {
  const { id: _id, ...rest } = L
  return rest
}

// ---------- 1. byte-hash på malfilene ----------

/** Maldata som ikke skal endres uten egen godkjenning (README-BOLGE1, editor.md §6). */
const DATA_FILES = [
  'src/features/photo-design/engine/templates/photos.json',
  'src/features/thumbnail-studio/engine/templates/thumbs.json',
  'src/features/thumbnail-studio/engine/layouts.ts',
]

/** SHA-256 av filen med linjeskift normalisert (git autocrlf gir CRLF på Windows, LF i CI). */
const fileHash = (rel: string) => createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')).digest('hex')

describe('regresjonsport: malfilene', () => {
  it('photos.json, thumbs.json og Thumbnail-oppsettene har uendret byte-hash', () => {
    const now = Object.fromEntries(DATA_FILES.map((f) => [f, fileHash(f)]))
    const file = path.join(FIX, 'malfiler-sha256.json')
    if (UPDATE) fs.writeFileSync(file, JSON.stringify(now, null, 2) + '\n')
    const fasit = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>
    const changed = DATA_FILES.filter((f) => fasit[f] !== now[f])
    expect(changed, `endrede malfiler (krever godkjenning og ny fasit): ${changed.join(', ')}`).toEqual([])
  })

  it('antall maler er som i fasiten (165 Photo, 211 Thumbnail) og ID-ene er unike', () => {
    expect(photoLib).toHaveLength(165)
    expect(thumbLib).toHaveLength(211)
    expect(new Set(photoLib.map((t) => t.id)).size).toBe(165)
    expect(new Set(thumbLib.map((t) => t.id)).size).toBe(211)
  })
})

// ---------- 2. lagre → åpne gjennom det ekte lageret ----------

async function workspace() {
  return createWorkspace(null, { factory: new IDBFactory(), blobCloneable: true })
}

describe('regresjonsport: lagre → åpne gir et dypt likt dokument', () => {
  it('alle 165 Photo-malene og Photos egne maler (PdRepo over IndexedDB)', async () => {
    const { workspace: w, close } = await workspace()
    try {
      const docs: [string, PdDoc][] = [...photoLib.map((t) => [t.id, t.doc] as [string, PdDoc]), ...TEMPLATES.filter((t) => t.k !== 'blank').map((t) => [t.k, newDoc(1080, 1080, t.k, 0)] as [string, PdDoc])]
      const ids: [string, string][] = []
      const repo = new PdRepo(w.projects)
      for (const [k, d] of docs) ids.push([k, await repo.save(null, { doc: clone(d), masks: {}, thumb: '', tpl: null })])
      // ny repo-instans: ingen mellomlagrede konvolutter, alt leses fra databasen
      const fresh = new PdRepo(w.projects)
      const bad: string[] = []
      for (const [i, [k, id]] of ids.entries()) {
        const s = await fresh.open(id)
        if (JSON.stringify(s.doc) !== JSON.stringify(docs[i]![1])) bad.push(k)
        expect(s.doc, k).toEqual(docs[i]![1])
      }
      expect(bad).toEqual([])
    } finally {
      close()
    }
  }, 120_000)

  it('alle 211 Thumbnail-malene (ThumbRepo over IndexedDB)', async () => {
    const { workspace: w, close } = await workspace()
    try {
      const repo = new ThumbRepo(w.projects, w.settings)
      // høyst 5 maler per kategori i appen; lageret har ingen grense, så alle lagres i én kategori
      const saved = await repo.saveTpls(thumbLib.map((t, i) => ({ id: 'lib-' + t.id, catId: 'c1', name: t.name, doc: clone(t.doc), thumb: '', updated: i + 1 })))
      expect(saved).toHaveLength(211)
      const back = await new ThumbRepo(w.projects, w.settings).listTpls()
      expect(back.map((t) => t.name)).toEqual(thumbLib.map((t) => t.name))
      for (const [i, t] of back.entries()) expect(t.doc, thumbLib[i]!.id).toEqual(thumbLib[i]!.doc)
    } finally {
      close()
    }
  }, 120_000)
})

// ---------- 3. Photo-editoren: åpne mal, lagre, åpne i ny editor ----------

const mem = () => {
  const m = new Map<string, string>()
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) }
}

function photoCtl(repo: PdRepo) {
  return new PhotoController({ repo, storage: mem(), t: (p: string) => p, openMedia: async () => null, putImage: async () => 'm:x', confirm: () => true, prompt: () => null } as unknown as PDeps)
}

describe('regresjonsport: Photo-editoren endrer ikke en mal ved åpning og lagring', () => {
  it('alle 165 malene: lagene er malens lag (bare nye ID-er); lagre → åpne i ny editor gir samme dokument', async () => {
    const { workspace: w, close } = await workspace()
    try {
      const repo = new PdRepo(w.projects)
      const bad: string[] = []
      for (const t of photoLib) {
        const c = photoCtl(repo)
        c.createLib(t)
        const d = c.s.doc as PdDoc
        // ingen urørt lag får nye felt
        if (JSON.stringify(d.layers.map(noId)) !== JSON.stringify(t.doc.layers.map(noId))) bad.push(t.id + ' (åpning)')
        expect({ w: d.w, h: d.h, bg: d.bg, back: d.back ?? null }, t.id).toEqual({ w: t.doc.w, h: t.doc.h, bg: t.doc.bg, back: t.doc.back ?? null })
        await c.saveNow()
        const id = c.s.projectId as string
        expect(id, t.id).toBeTruthy()
        const c2 = photoCtl(new PdRepo(w.projects))
        await c2.open(id)
        const d2 = c2.s.doc as PdDoc
        const { updated: _u1, ...a } = d
        const { updated: _u2, ...b } = d2
        if (JSON.stringify(a) !== JSON.stringify(b)) bad.push(t.id + ' (lagre → åpne)')
        c.dispose?.()
        c2.dispose?.()
      }
      expect(bad).toEqual([])
    } finally {
      close()
    }
  }, 300_000)
})

// ---------- 4. karakterisering: fontpopupen på eldre tekstlag i dag ----------

/** Det fontpopupen sender (FontPicker setSt + AppFontPicker onStyle) for en handling på laget. */
function popup(cur: TextStyle, patch: Partial<TextStyle>): TextStyle {
  const was = normalizeStyle(cur)
  const out = { ...was, ...patch } as TextStyle
  return out.weight && was.bold !== out.bold ? { ...out, weight: null } : out
}

type Action = [name: string, patch: (ts: TextStyle, size: number) => Partial<TextStyle>]
const step = (s: number, up: boolean) => (up ? (s >= 40 ? 4 : 1) : s > 40 ? 4 : 1)
const ACTIONS: Action[] = [
  ['størrelse (felt)', () => ({ size: 77 })],
  ['+', (ts, s) => ({ size: (ts.size ?? s) + step(ts.size ?? s, true) })],
  ['−', (ts, s) => ({ size: (ts.size ?? s) - step(ts.size ?? s, false) })],
  ['justering', (ts) => ({ alignH: ts.alignH === 'center' ? 'left' : 'center' })],
  ['linjeavstand', () => ({ lineHeight: 1.5 })],
  ['sperring', () => ({ tracking: 120 })],
  ['Fet', (ts) => ({ bold: !ts.bold })],
  ['kursiv', (ts) => ({ italic: !ts.italic })],
]

/** Malene AK2 nevner (editor.md §6), med tekstlag som har grunge (001), forløp (007, 048, 068) og grunnlinje (alle). */
const AK2 = ['001', '002', '007', '048', '068']
/** Photo: feltene setTextStyle tar bort fra et eldre lag i dag (controller.ts setTextStyle). */
const photoClear = (L: TextLayer): Partial<TextLayer> => ({ strokeW: 0, paint: null, fillSrc: null, grunge: 0, arc: 0, ...(L.shadows?.length ? { shadows: null } : {}) })

describe('KARAKTERISERING (dagens oppførsel, SNUR i del A): fontpopupen på eldre tekstlag i Photo', () => {
  for (const id of AK2) {
    it(`${id}: hver popup-handling gjør laget om til ny modell og fjerner effektene; ett angre gir originalen`, async () => {
      const { workspace: w, close } = await workspace()
      try {
        const t = photoLib.find((x) => x.id === id) as LibPhoto
        const c = photoCtl(new PdRepo(w.projects))
        c.createLib(t)
        const texts = (c.s.doc as PdDoc).layers.filter((L): L is TextLayer => L.type === 'text' && !L.textStyle)
        expect(texts.length).toBeGreaterThan(0)
        for (const L0 of texts) {
          for (const [name, patch] of ACTIONS) {
            const before = (c.s.doc as PdDoc).layers.find((L) => L.id === L0.id) as TextLayer
            const ts = popup(c.textStyleOf(before), patch(normalizeStyle(c.textStyleOf(before)), before.size))
            c.setTextStyle(before.id, ts)
            const after = (c.s.doc as PdDoc).layers.find((L) => L.id === L0.id) as TextLayer
            // SNUR (del A, A1/T1): etter del A skal laget forbli eldre (ingen textStyle) og bare få det oversatte feltet
            expect(after, `${id} ${L0.name} ${name}`).toEqual({ ...before, ...photoClear(before), textStyle: ts })
            // SNUR (del A, A1): grunge, forløp og skygger går tapt i dag; bl står igjen i dataene, men den nye
            // tekstmotoren leser den ikke (teksten flytter seg, R2)
            if ((before.grunge ?? 0) > 0) expect(after.grunge).toBe(0)
            if (before.paint?.length) expect(after.paint).toBeNull()
            expect(after.bl).toBe(before.bl)
            // forblir sann etter del A: ett angre gir det opprinnelige laget
            c.undo()
            expect((c.s.doc as PdDoc).layers.find((L) => L.id === L0.id), `${id} ${L0.name} ${name} angre`).toEqual(before)
          }
        }
        // «+» og så «−» (eierens selvtest på iPhone): i dag er laget konvertert etter første trykk
        const L = texts[0] as TextLayer
        const s0 = normalizeStyle(c.textStyleOf(L))
        c.setTextStyle(L.id, popup(s0, { size: (s0.size ?? L.size) + 4 }))
        const mid = (c.s.doc as PdDoc).layers.find((x) => x.id === L.id) as TextLayer
        c.setTextStyle(L.id, popup(normalizeStyle(c.textStyleOf(mid)), { size: (normalizeStyle(c.textStyleOf(mid)).size ?? L.size) - 4 }))
        const end = (c.s.doc as PdDoc).layers.find((x) => x.id === L.id) as TextLayer
        // SNUR (del A): etter del A er laget dypt likt originalen etter + og −
        expect(end.textStyle).toBeTruthy()
        expect(end).not.toEqual(L)
        c.dispose?.()
      } finally {
        close()
      }
    }, 60_000)
  }
})

/** Thumbnail-maler med eldre tekst som har forløp (pro-03), bildefyll (tsr-07) og kontur (bib-05) – AK11. */
const AK11 = ['pro-03', 'tsr-07', 'bib-05', 'tsr-17', 'gen-01', 'jul-03']

function thumbCtl() {
  return new ThumbController({
    images: { onLoad: () => () => undefined, loadAll: async () => undefined, get: () => null, url: () => null },
    renderer: {},
    repo: { loadCats: async () => null, saveCats: async () => undefined, listTpls: async () => [], saveTpls: async (t: unknown) => t },
    shared: null,
    storage: mem(),
    onLocation: () => undefined,
    t: (p: string) => p,
  } as unknown as Deps)
}

describe('KARAKTERISERING (dagens oppførsel, SNUR i del A trinn 6): fontpopupen på eldre tekstlag i Thumbnail', () => {
  for (const id of AK11) {
    it(`${id}: popup-handlingene gir laget textStyle og fjerner kontur/forløp/bildefyll; ett angre gir originalen`, () => {
      const t = thumbLib.find((x) => x.id === id) as LibTemplate
      expect(t, id).toBeTruthy()
      const c = thumbCtl()
      c.enterEdit(clone(t.doc), null, t.name)
      const texts = (c.s.doc as ThumbDoc).layers.filter((l): l is ThumbText => l.type === 'text' && !l.textStyle)
      expect(texts.length).toBeGreaterThan(0)
      for (const l0 of texts) {
        for (const [name, patch] of ACTIONS) {
          const before = c.layer(l0.id) as ThumbText
          const cur = c.textStyleOf(before.id) as TextStyle
          const ts = popup(cur, patch(normalizeStyle(cur), before.size))
          c.setTextStyle(before.id, ts)
          // SNUR (del A, A4): etter del A skal laget forbli eldre for oversettbare handlinger
          expect(c.layer(l0.id), `${id} ${l0.name || l0.text} ${name}`).toEqual({ ...before, ...legacyClear(before), textStyle: ts })
          c.undo()
          expect(c.layer(l0.id), `${id} ${name} angre`).toEqual(before)
        }
      }
      c.dispose()
    })
  }
})

// ---------- fasit-dokumenter der popupen er brukt (textStyle), til gjengivelsesporten ----------

/**
 * Lager e2e-regresjon/fixtures/popup-dokumenter.json: 10 dokumenter der fontpopupen er brukt på alle eldre tekstlag
 * («+» én gang) med dagens kode. Filen er frosset fasit for gjengivelsen av lagrede dokumenter med textStyle og lages
 * bare med REG_FIXTURES=1 (da er dagens oppførsel kilden; etter del A skal den IKKE lages på nytt).
 */
describe('fasit-dokumenter med textStyle', () => {
  const file = path.join(FIX, 'popup-dokumenter.json')
  it.runIf(process.env.REG_FIXTURES === '1')('lager popup-dokumenter.json', async () => {
    const { workspace: w, close } = await workspace()
    const out: { key: string; kind: 'photo' | 'thumb'; doc: unknown }[] = []
    try {
      for (const id of ['001', '007', '046', '048', '053', '068', '002']) {
        const c = photoCtl(new PdRepo(w.projects))
        c.createLib(photoLib.find((x) => x.id === id) as LibPhoto)
        for (const L of (c.s.doc as PdDoc).layers) {
          if (L.type !== 'text' || L.textStyle) continue
          const s = normalizeStyle(c.textStyleOf(L))
          c.setTextStyle(L.id, popup(s, { size: (s.size ?? L.size) + step(s.size ?? L.size, true) }))
        }
        const d = c.s.doc as PdDoc
        out.push({ key: 'popup-photo:' + id, kind: 'photo', doc: { ...d, id: 'popup-' + id, created: 0, updated: 0 } })
        c.dispose?.()
      }
    } finally {
      close()
    }
    for (const id of ['pro-03', 'tsr-07', 'bib-05']) {
      const t = thumbLib.find((x) => x.id === id) as LibTemplate
      const c = thumbCtl()
      c.enterEdit(clone(t.doc), null, t.name)
      for (const l of (c.s.doc as ThumbDoc).layers) {
        if (l.type !== 'text' || l.textStyle) continue
        const s = normalizeStyle(c.textStyleOf(l.id) as TextStyle)
        c.setTextStyle(l.id, popup(s, { size: (s.size ?? l.size) + step(s.size ?? l.size, true) }))
      }
      out.push({ key: 'popup-thumb:' + id, kind: 'thumb', doc: c.s.doc })
      c.dispose()
    }
    fs.writeFileSync(file, JSON.stringify(out) + '\n')
  }, 60_000)

  it('popup-dokumenter.json finnes, har 10 dokumenter og alle tekstlagene har textStyle', () => {
    const docs = JSON.parse(fs.readFileSync(file, 'utf8')) as { key: string; doc: { layers: { type: string; textStyle?: unknown }[] } }[]
    expect(docs).toHaveLength(10)
    for (const d of docs) expect(d.doc.layers.filter((l) => l.type === 'text').every((l) => !!l.textStyle), d.key).toBe(true)
  })
})
