import { describe, expect, it, vi } from 'vitest'
import { createProjectRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { createProjectService } from '../../services/projects/project-service'
import { rescueClear, rescueGet, rescuePut } from '../cloud-projects/rescue'
import { newDoc, type PdDoc, type TextLayer } from './engine/model'
import { mergePd } from './merge'
import { PdRepo, PROJECT_SCHEMA, type PdStored } from './repo'

/**
 * S-P-03: samme Photo-prosjekt i to faner (to PdRepo på samme IndexedDB, som to faner). Ingen lagring skal overskrive
 * den andre fanens endringer i stillhet.
 */
const text = (id: string, t: string): TextLayer => ({ id, type: 'text', text: t, x: 100, y: 100, size: 40 } as unknown as TextLayer)
const shape = (id: string) => ({ id, type: 'shape', shape: 'rect', x: 10, y: 10, w: 50, h: 50 }) as unknown as PdDoc['layers'][number]
function stored(layers: PdDoc['layers'], name = 'Prosjekt'): PdStored {
  return { doc: { ...newDoc(1080, 1080, 'blank'), name, layers }, masks: {}, thumb: '', tpl: null }
}
const withLayers = (s: PdStored, layers: PdDoc['layers'], extra: Partial<PdDoc> = {}): PdStored => ({ ...s, doc: { ...s.doc, ...extra, layers, updated: (s.doc.updated ?? 0) + 1 } })

async function twoTabs() {
  const name = `pd-${Math.random().toString(36).slice(2)}`
  const s1 = createProjectService(createProjectRepository(await openMediaDb(name)))
  const s2 = createProjectService(createProjectRepository(await openMediaDb(name)))
  return { a: new PdRepo(s1), b: new PdRepo(s2), svc: s1 }
}

describe('mergePd', () => {
  it('lag lagt til der og tekst endret her: begge tas med, ingen konflikt (flow7)', () => {
    const base = stored([text('t', 'Original')])
    const theirs = withLayers(base, [text('t', 'Original'), shape('s')])
    const mine = withLayers(base, [text('t', 'Fra fane 2')])
    const r = mergePd(base, mine, theirs)
    expect(r.conflicts).toEqual([])
    expect(r.stored.doc.layers.map((l) => `${l.type}:${(l as TextLayer).text ?? ''}`)).toEqual(['text:Fra fane 2', 'shape:'])
  })
  it('samme lag endret ulikt: konflikt', () => {
    const base = stored([text('t', 'A')])
    expect(mergePd(base, withLayers(base, [text('t', 'B')]), withLayers(base, [text('t', 'C')])).conflicts).toEqual(['layers'])
  })
  it('updated og visningsside er ikke innhold', () => {
    const base = stored([text('t', 'A')])
    const r = mergePd(base, withLayers(base, base.doc.layers, { side: 'back' }), withLayers(base, base.doc.layers, { side: 'front' }))
    expect(r.conflicts).toEqual([])
  })
})

describe('PdRepo i to faner', () => {
  it('flow7: form i fane 1, tekst i fane 2 → begge i lagret prosjekt, editoren får beskjed (merged)', async () => {
    const { a, b, svc } = await twoTabs()
    const id = await a.save(null, stored([text('t', 'Original')]))
    const s2 = await b.open(id)
    const s1 = await a.open(id)
    await a.save(id, withLayers(s1, [...s1.doc.layers, shape('s')]))
    expect(a.outcome()).toBeNull()
    await b.save(id, withLayers(s2, [text('t', 'Fra fane 2')]))
    const o = b.outcome()
    expect(o?.kind).toBe('merged')
    const now = (await svc.open(PROJECT_SCHEMA, id as never)).doc
    expect(now.doc.layers.map((l) => `${l.type}:${(l as TextLayer).text ?? ''}`)).toEqual(['text:Fra fane 2', 'shape:'])
  })

  it('samme lag endret begge steder: mine lagres som kopi FØR valget; originalen er den andre fanens', async () => {
    const { a, b, svc } = await twoTabs()
    const id = await a.save(null, stored([text('t', 'Original')], 'P'))
    const s2 = await b.open(id)
    const s1 = await a.open(id)
    await a.save(id, withLayers(s1, [text('t', 'Fane 1')]))
    const copyId = await b.save(id, withLayers(s2, [text('t', 'Fane 2')]))
    const o = b.outcome()
    expect(o).toMatchObject({ kind: 'conflict', originalId: id, copyId, name: 'P' })
    const all = await svc.list('photo-design')
    expect(all).toHaveLength(2)
    expect(((await svc.open(PROJECT_SCHEMA, id as never)).doc.doc.layers[0] as TextLayer).text).toBe('Fane 1')
    const copy = (await svc.open(PROJECT_SCHEMA, copyId as never)).doc
    expect((copy.doc.layers[0] as TextLayer).text).toBe('Fane 2')
    expect(copy.doc.name).toBe('P (min versjon)')
  })

  it.each(['both', 'mine', 'theirs'] as const)('konfliktvalg «%s»', async (choice) => {
    const { a, b, svc } = await twoTabs()
    const id = await a.save(null, stored([text('t', 'Original')], 'P'))
    const s2 = await b.open(id)
    const s1 = await a.open(id)
    await a.save(id, withLayers(s1, [text('t', 'Fane 1')]))
    const mine = withLayers(s2, [text('t', 'Fane 2')])
    await b.save(id, mine)
    const o = b.outcome()
    if (o?.kind !== 'conflict') throw new Error('konflikt ventet')
    const out = await b.resolve(o, choice, mine)
    const rows = await svc.list('photo-design')
    const texts = await Promise.all(rows.map(async (r) => ((await svc.open(PROJECT_SCHEMA, r.id)).doc.doc.layers[0] as TextLayer).text))
    if (choice === 'both') expect(texts.sort()).toEqual(['Fane 1', 'Fane 2'])
    if (choice === 'mine') expect(texts).toEqual(['Fane 2'])
    if (choice === 'theirs') expect(texts).toEqual(['Fane 1'])
    expect(out).toBe(choice === 'both' ? o.copyId : id)
  })

  it('slettet i en annen fane: lagring her lagrer på nytt (ingenting tapt), og sier fra', async () => {
    const { a, b, svc } = await twoTabs()
    const id = await a.save(null, stored([text('t', 'Original')]))
    const s2 = await b.open(id)
    await a.remove(id)
    await b.save(id, withLayers(s2, [text('t', 'Reddet')]))
    expect(b.outcome()).toEqual({ kind: 'revived', id })
    expect(((await svc.open(PROJECT_SCHEMA, id as never)).doc.doc.layers[0] as TextLayer).text).toBe('Reddet')
  })

  it('én fane: som før (ingen utfall, revisjon øker)', async () => {
    const { a } = await twoTabs()
    const id = await a.save(null, stored([text('t', '1')]))
    let s = await a.open(id)
    for (let i = 0; i < 5; i++) {
      s = withLayers(s, [text('t', String(i))])
      expect(await a.save(id, s)).toBe(id)
      expect(a.outcome()).toBeNull()
    }
    expect(await a.newer(id)).toBe(false)
  })
})

describe('nødlager (S-P-04)', () => {
  it('skriv, les og tøm; full kvote gir false', () => {
    expect(rescuePut('t.x', { a: 1 }, undefined, 5)).toBe(true)
    expect(rescueGet<{ a: number }>('t.x')).toEqual({ at: 5, data: { a: 1 } })
    rescueClear('t.x')
    expect(rescueGet('t.x')).toBeNull()
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    try {
      expect(rescuePut('t.y', { a: 1 })).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })
})
