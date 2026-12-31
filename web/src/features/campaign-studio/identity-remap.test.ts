import { beforeAll, describe, expect, it } from 'vitest'
import { FORMATS, imageLayer, textLayer, type Format, type PdDoc, type PdLayer } from '../photo-design/engine/model'
import { loadLibrary } from '../../test/gamle-maler'
import { type LibPhoto } from '../photo-design/engine/templates'
import { choiceFor, groupFor, makePage, type TplPick } from './compose'
import { themeFromTemplate } from './derive-theme'
import { identityOpts, pageIdentity } from './identity'
import { LAYOUTS } from './layouts'
import { DEFAULT_THREAD, EMPTY_EVENT, type Group, type Page } from './model'
import { applyTheme, remapLayout } from './remap'
import { threadPage } from './thread'
import { THEMES } from './themes'

/** F-04: malens underlag ved layoutbytte, malbytte og rød tråd – alle 165 maler, uten at brukerens innhold går tapt. */
let lib: LibPhoto[]
beforeAll(async () => {
  lib = await loadLibrary()
})
const pickOf = (t: LibPhoto): TplPick => {
  const ref = { kind: 'library' as const, id: t.id, name: t.name }
  return { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }
}
const own = (t: LibPhoto): Format => ({ k: 'x', l: 'x', w: t.doc.w, h: t.doc.h }) as Format
function start(t: LibPhoto, layout: string, f = own(t)): { g: Group; p: Page; pick: TplPick } {
  const pick = pickOf(t)
  const g = groupFor(pick, t.name)
  return { pick, g, p: makePage(choiceFor(pick, layout), f, { groupId: g.id, event: { ...EMPTY_EVENT, title: 'Sommerkonsert' } })! }
}
const mal = (d: PdDoc, slots: Record<string, string>) => d.layers.filter((L) => slots[L.id]?.startsWith('deco:mal:'))
const noId = (L: PdLayer) => JSON.stringify({ ...L, id: '' })
const near = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))) as unknown
const uniq = (d: PdDoc) => expect(new Set(d.layers.map((L) => L.id)).size).toBe(d.layers.length)
const edit = (p: Page, fn: (L: PdLayer, key: string | undefined) => PdLayer | null): Page => ({ ...p, stored: { ...p.stored, doc: { ...p.stored.doc, layers: p.stored.doc.layers.flatMap((L) => fn(L, p.layout?.slots[L.id]) ?? []) } } })

describe('F-04: malens underlag følger med', () => {
  it('layoutbytte: malens grafikk er hel og ikke doblet, og innholdet beholdes (alle maler)', () => {
    for (const t of lib) {
      const { p, pick } = start(t, 'tekstside')
      const q = edit(p, (L) => (L.type === 'text' && !p.layout?.slots[L.id]?.startsWith('deco:') ? { ...L, text: `Min ${p.layout?.slots[L.id]}` } : L))
      const ident = identityOpts(t.doc, own(t))
      for (const l of ['program', 'delt']) {
        const r = remapLayout(q, pick.theme, l, own(t), { ident })
        uniq(r.doc)
        expect(r.info.under).toBe('own')
        expect(mal(r.doc, r.info.slots).map(noId).sort(), `${t.id} ${l}`).toEqual(ident.under.layers.map((x) => noId(x.layer)).sort())
        const all = r.doc.layers.flatMap((L) => (L.type === 'text' ? [L.text] : []))
        for (const L of q.stored.doc.layers) if (L.type === 'text' && L.text.startsWith('Min ')) expect(all, `${t.id} ${l}`).toContain(L.text)
      }
    }
  })

  it('rød tråd på og av: grafikk, bakgrunn og rekkefølge står, og av gir nøyaktig samme side tilbake (alle maler)', () => {
    const lead = start(lib.find((x) => x.id === 'P2-03')!, 'tekstside')
    for (const t of lib) for (const l of ['program', 'delt']) {
      const { g, p } = start(t, l)
      const c = { groups: [g, lead.g] }
      const on = threadPage(c, p, DEFAULT_THREAD(lead.g.id)).page
      expect(mal(on.stored.doc, on.layout!.slots), t.id).toEqual(mal(p.stored.doc, p.layout!.slots))
      expect([on.stored.doc.bg, on.stored.doc.fill ?? null, on.stored.doc.bg2 ?? null]).toEqual([p.stored.doc.bg, p.stored.doc.fill ?? null, p.stored.doc.bg2 ?? null])
      expect(on.stored.doc.layers.map((L) => L.id), t.id).toEqual(p.stored.doc.layers.map((L) => L.id))
      const off = threadPage(c, on, null).page
      expect(near(off.stored.doc.layers), `${t.id} ${l}`).toEqual(near(p.stored.doc.layers))
      expect(near(off.layout?.base), `${t.id} ${l}`).toEqual(near(p.layout?.base))
    }
  })

  it('egne endringer overlever rød tråd: tekst, farge, flytting, slettet felt, egne lag, bilde og flyttet malgrafikk', () => {
    const lead = start(lib.find((x) => x.id === 'P2-03')!, 'tekstside')
    let withDeco = 0
    for (const t of lib) {
      const { g, p } = start(t, 'delt')
      const deco = mal(p.stored.doc, p.layout!.slots)[0]
      const e = edit(p, (L, k) => {
        if (k === 'heading:0' && L.type === 'text') return { ...L, text: 'Min tittel', color: '#ff00aa', x: L.x + 25, op: 0.7 }
        if (k === 'image:0' && L.type === 'image') return { ...L, src: 'm:a', x: L.x + 30, cz: 1.4 }
        if (k === 'body:0') return null
        if (L.id === deco?.id) return { ...L, x: L.x + 40 }
        return L
      })
      e.stored.doc.layers.push(textLayer({ id: 'mitt', text: 'Eget', x: 200, y: 200 }))
      const on = threadPage({ groups: [g, lead.g] }, e, DEFAULT_THREAD(lead.g.id)).page
      for (const q of [on, threadPage({ groups: [g, lead.g] }, on, null).page]) {
        uniq(q.stored.doc)
        const by = (id: string) => q.stored.doc.layers.find((L) => L.id === id)
        for (const L of e.stored.doc.layers) {
          const k = e.layout?.slots[L.id]
          const N = by(L.id)
          expect(N, `${t.id} ${k}`).toBeTruthy()
          if (k === 'heading:0') expect(N, t.id).toMatchObject({ text: 'Min tittel', color: '#ff00aa', x: L.x, y: L.y, op: 0.7 })
          if (k === 'image:0' || L.id === 'mitt' || L.id === deco?.id) expect(N, `${t.id} ${k}`).toEqual(L)
        }
        expect(Object.values(q.layout!.slots).includes('body:0')).toBe(false)
        expect(q.stored.doc.layers.length, t.id).toBe(e.stored.doc.layers.length)
      }
      if (deco) withDeco++
    }
    expect(withDeco).toBeGreaterThan(100)
  })

  it('ny mal: bare den nye malens grafikk, og tekst, bilde og egne lag beholdes; innebygd tema fjerner underlaget', () => {
    lib.forEach((t, i) => {
      const { p } = start(t, 'delt')
      const n = lib[(i + 37) % lib.length]!
      const e = edit(p, (L, k) => (k === 'heading:0' && L.type === 'text' ? { ...L, text: 'Min tittel' } : k === 'image:0' && L.type === 'image' ? { ...L, src: 'm:a', cz: 1.3 } : L))
      e.stored.doc.layers.push(imageLayer({ id: 'mitt', src: 'm:b', x: 300, y: 300, w: 100, h: 100 }))
      const r = applyTheme(e.stored.doc, e.layout, pickOf(n).theme, undefined, { under: n.doc })
      uniq(r.doc)
      const want = identityOpts(n.doc, own(t)).under
      expect(mal(r.doc, r.layout.slots).map(noId).sort(), `${t.id} → ${n.id}`).toEqual(want.layers.map((x) => noId(x.layer)).sort())
      expect(r.doc.bg).toBe(want.doc.bg)
      const ids = new Map(r.doc.layers.map((L) => [L.id, L]))
      for (const L of e.stored.doc.layers) {
        const k = e.layout?.slots[L.id]
        if (L.type === 'text' && !k?.startsWith('deco:')) expect(ids.get(L.id), `${t.id} ${k}`).toMatchObject({ text: L.text })
        if (L.type === 'image') expect(ids.get(L.id), `${t.id} ${k}`).toMatchObject({ src: L.src })
      }
      expect(ids.get('mitt')).toEqual(e.stored.doc.layers.at(-1))
      const b = applyTheme(e.stored.doc, e.layout, THEMES[0]!, undefined, { under: null })
      expect(mal(b.doc, b.layout.slots)).toHaveLength(0)
      expect([b.layout.under ?? null, Object.values(b.layout.slots).includes('deco:kort')]).toEqual([null, false])
    })
  })

  it('andre formater: alt innhold ligger på flaten, og siden kan leses tilbake som underlag', () => {
    for (const t of lib) for (const k of ['story', 'wide', 'sq']) {
      const f = FORMATS.find((x) => x.k === k)
      if (!f) continue
      const { p, g } = start(t, 'program', f)
      expect([p.stored.doc.w, p.stored.doc.h]).toEqual([f.w, f.h])
      for (const L of p.stored.doc.layers) if (L.type === 'text' && !p.layout?.slots[L.id]?.startsWith('deco:')) expect(L.x > 0 && L.x < f.w && L.y > 0 && L.y < f.h, `${t.id} ${k}`).toBe(true)
      expect(pageIdentity({ groups: [g] }, p)?.under?.layers.length).toBe(mal(p.stored.doc, p.layout!.slots).length)
    }
  })

  it('alle lagene og plassene får plass i lagringsformatet (400 per side), også med alle 24 layoutene', () => {
    let max = 0
    for (const t of lib) max = Math.max(max, identityOpts(t.doc, own(t)).under.layers.length)
    expect(max + Math.max(...LAYOUTS.map((l) => l.slots.length)) + 1).toBeLessThan(400)
  })
})
