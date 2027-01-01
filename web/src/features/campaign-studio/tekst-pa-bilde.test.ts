import { beforeAll, describe, expect, it } from 'vitest'
import { loadLibrary as oldLibrary } from '../../test/gamle-maler'
import { FORMATS, type Format, type PdDoc } from '../photo-design/engine/model'
import { loadLibrary, type LibPhoto } from '../photo-design/engine/templates'
import { choiceFor, groupFor, makePage, type TplPick } from './compose'
import { themeFromTemplate } from './derive-theme'
import { contrast } from './free-area'
import { identityOpts } from './identity'
import { EMPTY_EVENT, type PageLayout } from './model'
import { applyTheme, remapLayout } from './remap'

/** «Forside med bilde»: teksten står på et bilde med mørk toning og må være lys, også når malen har mørk tekst på lys bakgrunn. */
let lib: LibPhoto[]
beforeAll(async () => {
  lib = [...(await oldLibrary()), ...(await loadLibrary())]
})
const EVENT = { ...EMPTY_EVENT, title: 'Sommerkonsert' }
const pickOf = (t: LibPhoto): TplPick => {
  const ref = { kind: 'library' as const, id: t.id, name: t.name }
  return { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
}
/** Layoutens tekster (ikke parkert innhold) som er for mørke for toningen nederst på bildet. */
const dark = (doc: PdDoc, layout: PageLayout | null | undefined) =>
  doc.layers.flatMap((L) => (L.type === 'text' && /^(heading|sub|meta):/.test(layout?.slots[L.id] ?? '') && contrast(L.color, '#404040') < 4.5 ? [`${layout?.slots[L.id]} ${L.color}`] : []))

describe('tekst på bilde', { timeout: 60_000 }, () => {
  it('er lys i alle malene på ny side, ved layoutbytte og ved malbytte', () => {
    const bad: string[] = []
    lib.forEach((t, i) => {
      const own = { k: 'x', l: 'x', w: t.doc.w, h: t.doc.h } as Format
      const pick = pickOf(t)
      const g = groupFor(pick, t.name)
      const page = (l: string, f: Format) => makePage(choiceFor(pick, l), f, { groupId: g.id, event: EVENT })!
      for (const f of [own, FORMATS[i % FORMATS.length]!]) {
        const p = page('forside-bilde', f)
        bad.push(...dark(p.stored.doc, p.layout).map((x) => `${t.id} ny ${f.k}: ${x}`))
      }
      const r = remapLayout(page('program', own), pick.theme, 'forside-bilde', own, { ident: identityOpts(t.doc, own) })
      bad.push(...dark(r.doc, r.info).map((x) => `${t.id} layoutbytte: ${x}`))
      const n = lib[(i + 37) % lib.length]!
      const p = page('forside-bilde', own)
      const m = applyTheme(p.stored.doc, p.layout, pickOf(n).theme, undefined, { under: n.doc })
      bad.push(...dark(m.doc, m.layout).map((x) => `${t.id} → ${n.id} malbytte: ${x}`))
    })
    expect(bad).toEqual([])
  })
})
