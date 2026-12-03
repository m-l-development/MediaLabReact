import { describe, expect, it } from 'vitest'
import type { PdDoc, PdLayer } from '../photo-design/engine/model'
import { loadLibrary } from '../photo-design/engine/templates'
import { libraryEntries } from './catalog'
import { choiceFor, defaultsFor, makePage, planPages, tplFormat, type TplPick } from './compose'
import { themeFromTemplate } from './derive-theme'
import { TPL_LAYOUT } from './layouts'
import { EMPTY_EVENT } from './model'

/**
 * Kritisk feil 2026-12-03: en valgt Photo-mal ble til en helt annen side (f.eks. «Søndag – tre felt» med tre bilder på
 * rad ble én bildeplass et annet sted). Rotårsak: «Ny kampanje» brukte alltid 1:1, og malens egen komposisjon ble bare
 * brukt når sideforholdet passet (±12 %) – 146 av 165 maler fikk da en generisk layout. Nå følger formatet malen, og
 * malens side er en tapsfri kopi: samme lag i samme rekkefølge med samme egenskaper (bare lag-ID-ene er nye).
 */
const strip = (L: PdLayer) => {
  const { id: _id, ...rest } = L as PdLayer & { id: string }
  return rest
}
const body = (d: PdDoc) => ({ w: d.w, h: d.h, bg: d.bg, layers: d.layers.map(strip), back: d.back ? { ...d.back, layers: d.back.layers.map(strip) } : (d.back ?? null) })

describe('Campaign Studio: den valgte Photo-malen blir siden – tapsfritt', () => {
  it('alle Photo-malene: formatet følger malen, og side 1 er malen nøyaktig (lag, rekkefølge, geometri, bilder, tekst)', async () => {
    const lib = await loadLibrary()
    const bad: string[] = []
    for (const t of libraryEntries(lib)) {
      const ref = { kind: 'library' as const, id: t.id, name: t.name }
      const pick: TplPick = { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
      const f = tplFormat(pick)
      if (!f || f.w !== t.doc.w || f.h !== t.doc.h) { bad.push(`${t.id}: format`); continue }
      // standardplanen begynner med malens egen komposisjon
      const plan = defaultsFor(pick, 3, f)
      if (plan[0] !== TPL_LAYOUT) bad.push(`${t.id}: standard ${plan[0]}`)
      const { pages } = planPages(pick, plan, f, EMPTY_EVENT)
      const doc = pages[0]!.stored.doc
      try {
        expect(body(doc)).toEqual(body(t.doc))
      } catch {
        bad.push(`${t.id}: lagene avviker`)
      }
      // og antallet bildeplasser og tekstfelt stemmer
      const n = (d: PdDoc, ty: string) => d.layers.filter((L) => L.type === ty).length
      if (n(doc, 'image') !== n(t.doc, 'image') || n(doc, 'text') !== n(t.doc, 'text')) bad.push(`${t.id}: antall`)
    }
    expect(bad).toEqual([])
  }, 120_000)

  it('«Søndag – tre felt» (001): tre bildeplasser på én rad, som i malen', async () => {
    const t = (await loadLibrary()).find((x) => x.id === '001')!
    const ref = { kind: 'library' as const, id: t.id, name: t.name }
    const pick: TplPick = { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
    const p = makePage(choiceFor(pick, TPL_LAYOUT), tplFormat(pick)!, { groupId: 'g', event: EMPTY_EVENT })!
    const imgs = p.stored.doc.layers.filter((L) => L.type === 'image')
    expect(imgs).toHaveLength(3)
    expect(imgs.map((L) => [L.x, L.y, L.w, L.h])).toEqual(t.doc.layers.filter((L) => L.type === 'image').map((L) => [L.x, L.y, (L as { w: number }).w, (L as { h: number }).h]))
    expect(p.stored.doc.w).toBe(1080)
    expect(p.stored.doc.h).toBe(1350)
  })
})
