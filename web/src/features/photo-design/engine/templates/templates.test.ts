import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { fontByName } from '../../../../shared/fonts/catalog'
import { loadLibrary as loadOld } from '../../../../test/gamle-maler'
import { PROJECT_SCHEMA } from '../../repo'
import { syncFront } from '../front'
import { FORMATS, textBox } from '../model'
import { LIB_CATS, loadLibrary } from '.'

const WEB = path.resolve(import.meta.dirname, '../../../../..')

describe('fotomalene', () => {
  it('200 maler med egne nummer, kjente kategorier og et format appen har', async () => {
    const lib = await loadLibrary()
    expect(lib).toHaveLength(200)
    expect(new Set(lib.map((t) => t.id)).size).toBe(200)
    for (const t of lib) {
      expect(LIB_CATS).toContain(t.cat)
      expect(FORMATS.some((f) => f.w === t.doc.w && f.h === t.doc.h), t.id).toBe(true)
      expect(t.format).toContain(`${t.doc.w}×${t.doc.h}`)
    }
    for (const k of LIB_CATS) expect(lib.some((t) => t.cat === k), k).toBe(true)
  })
  it('bildene, utklippene og miniatyrene følger med appen, og ingen ligger der ubrukt', async () => {
    const used = new Set<string>()
    for (const t of await loadLibrary()) {
      used.add(`mini/${t.id}.webp`)
      for (const l of t.doc.layers) if (l.type === 'image') used.add(`${l.src?.replace(/^t:/, '')}.webp`)
    }
    const dir = path.join(WEB, 'public/maler')
    const have = fs.readdirSync(dir, { recursive: true }).map(String).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.webp'))
    expect(have.sort()).toEqual([...used].sort())
    // kildene til alle bildene står i dokumentasjonen
    const doc = fs.readFileSync(path.join(WEB, '../docs/malbilder.md'), 'utf8')
    for (const f of used) if (!f.startsWith('mini/')) expect(doc, f).toContain(/(\d+)(-f)?\.webp$/.exec(f)?.[1])
  })
  it('utklippet hører til bildet under og ligger over tittelen', async () => {
    let n = 0
    for (const t of await loadLibrary()) {
      expect(syncFront(t.doc), t.id).toBe(t.doc)
      const i = t.doc.layers.findIndex((l) => l.type === 'image' && l.cutOf)
      if (i < 0) continue
      n++
      expect(t.doc.layers.slice(0, i).some((l) => l.type === 'text'), t.id).toBe(true)
      expect(t.doc.layers.filter((l) => l.type === 'image' && !l.cutOf)).toHaveLength(1)
    }
    expect(n).toBeGreaterThan(20)
  })
  it('prosjektformatet godtar dem uendret, fontene finnes, og teksten er innenfor flaten', async () => {
    for (const t of await loadLibrary()) {
      const v = PROJECT_SCHEMA.validate({ doc: t.doc, masks: {}, thumb: '', tpl: null })
      expect(v.ok, t.id).toBe(true)
      if (v.ok) expect(v.value.doc).toEqual(t.doc)
      for (const l of t.doc.layers) {
        if (l.type !== 'text') continue
        expect(fontByName(l.font)?.name, `${t.id}: ${l.font}`).toBe(l.font)
        expect(textBox(l).w, t.id).toBeGreaterThan(0)
        expect(l.x > 0 && l.x < t.doc.w && l.y > 0 && l.y < t.doc.h, `${t.id}: ${l.text}`).toBe(true)
      }
    }
  })
})

describe('de eldre malene (lagrede prosjekter)', () => {
  it('prosjektformatet godtar alle 165 uendret', async () => {
    const lib = await loadOld()
    expect(lib).toHaveLength(165)
    for (const t of lib) {
      const v = PROJECT_SCHEMA.validate({ doc: t.doc, masks: {}, thumb: '', tpl: null })
      expect(v.ok && v.value.doc, t.id).toEqual(t.doc)
    }
  })
})
