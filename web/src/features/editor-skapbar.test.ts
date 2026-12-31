/// <reference types="node" />
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import photoLib from './photo-design/engine/templates/foto.json'
import thumbLib from './thumbnail-studio/engine/templates/thumbs.json'
import oldPhotos from '../test/gamle-maler/photos.json'

/**
 * F-05: det malene bruker, skal kunne lages og endres i editoren. Kommer en mal med en egenskap uten kontroll, feiler
 * testen, så kontrollen lages sammen med malen. Kontrollen må skrive feltet i en av filene under.
 */
type Lib = { id: string; doc: { layers: Record<string, unknown>[] } }[]
const src = (...f: string[]) => f.map((x) => fs.readFileSync(path.resolve(import.meta.dirname, x), 'utf8')).join('\n')
const PHOTO = src('photo-design/Props.tsx', 'photo-design/MalControls.tsx', 'photo-design/Editor.tsx', 'photo-design/controller.ts')
const THUMB = src('thumbnail-studio/ctrl-defs.ts', 'thumbnail-studio/Controls.tsx', 'thumbnail-studio/controller.ts', 'photo-design/MalControls.tsx')

/** Felt som ikke er et valg: identitet, malens egne merker og målte verdier. */
const NOT_CHOICES: Record<string, string> = {
  id: 'identitet', type: 'velges når laget lages', role: 'malens merke for bildefeltet', tone: 'malens merke for toningen',
  cutOf: 'utklippets kilde', cutSrc: 'utklippets kilde', autoC: 'fargen måles i bildet',
  bl: 'målt grunnlinje fra malen (flyttes med laget)', jw: 'målt linjebredde fra malen (blokkjustering)',
}
const off = (v: unknown) => v == null || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length)
function used(...libs: Lib[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const t of libs.flat()) for (const l of t.doc.layers) for (const k in l) {
    const id = `${String(l.type)}.${k}`
    if (!off(l[k]) && !(k in NOT_CHOICES) && !out.has(id)) out.set(id, t.id)
  }
  return out
}
/** Skriver kontrollene feltet? (`felt:` i en endring, eller kortformen `{ felt }`). */
const writes = (code: string, k: string) => new RegExp(`[{,(]\\s*${k}\\s*(:|[,}])|'${k}'`).test(code)

describe('alt malene bruker, kan lages i editoren', () => {
  it('Photo (nye og eldre maler)', () => {
    const missing = [...used(photoLib as unknown as Lib, oldPhotos as unknown as Lib)].filter(([id]) => !writes(PHOTO, id.split('.')[1] as string))
    expect(missing).toEqual([])
  })
  it('Thumbnail', () => {
    const missing = [...used(thumbLib as unknown as Lib)].filter(([id]) => !writes(THUMB, id.split('.')[1] as string))
    expect(missing).toEqual([])
  })
})
