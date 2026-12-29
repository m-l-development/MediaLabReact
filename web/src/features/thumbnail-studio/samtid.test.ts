import { describe, expect, it } from 'vitest'
import { createKeyValue, createProjectRepository, openMediaDb, STORES } from '../../infrastructure/idb/media-db'
import { createProjectService } from '../../services/projects/project-service'
import type { Category, Template } from './engine/backup'
import type { Doc } from './engine/model'
import { mergeThumb } from './merge'
import { ThumbRepo } from './repo'

/**
 * S-P-03 / S-T-06: samme Thumbnail-maler i to faner (to ThumbRepo på samme IndexedDB). Ingen lagring skal slette eller
 * overskrive den andre fanens endringer i stillhet, og en mal slettet i én fane skal ikke gjenoppstå fordi den andre
 * fanen lagrer uten å ha endret den.
 */
const doc = (texts: string[]): Doc => ({
  v: 1, bg: { type: 'color', color: '#000000', src: null, orig: null } as unknown as Doc['bg'], vig: { on: false } as unknown as Doc['vig'],
  layers: texts.map((t, i) => ({ id: `l${i}`, type: 'text', text: t, x: 10, y: 10 * i, size: 40 }) as unknown as Doc['layers'][number]),
})
const tpl = (id: string, name: string, texts: string[]): Template => ({ id, catId: 'c1', name, doc: doc(texts), thumb: '', updated: 1 })
const texts = (t: Template | undefined) => (t?.doc.layers ?? []).map((l) => (l as unknown as { text: string }).text)

async function twoTabs() {
  const name = `ts-${Math.random().toString(36).slice(2)}`
  const db1 = await openMediaDb(name)
  const db2 = await openMediaDb(name)
  const a = new ThumbRepo(createProjectService(createProjectRepository(db1)), createKeyValue(db1, STORES.settings))
  const b = new ThumbRepo(createProjectService(createProjectRepository(db2)), createKeyValue(db2, STORES.settings))
  return { a, b }
}

describe('mergeThumb', () => {
  it('lag lagt til der, tekst endret her: begge; samme lag ulikt: konflikt', () => {
    const base = tpl('x', 'M', ['A'])
    const theirs = { ...base, doc: { ...base.doc, layers: [...base.doc.layers, ...doc(['', 'Ny']).layers.slice(1)] } }
    const mine = { ...base, doc: doc(['Endret']) }
    const r = mergeThumb(base, mine, theirs)
    expect(r.conflicts).toEqual([])
    expect(r.tpl.doc.layers.map((l) => (l as unknown as { text: string }).text)).toEqual(['Endret', 'Ny'])
    expect(mergeThumb(base, { ...base, doc: doc(['B']) }, { ...base, doc: doc(['C']) }).conflicts).toEqual(['doc.layers'])
  })
})

describe('ThumbRepo i to faner (S-T-06)', () => {
  it('ulike maler endret i hver fane: begge beholdes', async () => {
    const { a, b } = await twoTabs()
    const [m1, m2] = await a.saveTpls([tpl('new-1', 'En', ['1']), tpl('new-2', 'To', ['2'])])
    const la = await a.listTpls()
    const lb = await b.listTpls()
    await a.saveTpls(la.map((t) => (t.id === m1!.id ? { ...t, doc: doc(['1 fra A']) } : t)))
    await b.saveTpls(lb.map((t) => (t.id === m2!.id ? { ...t, doc: doc(['2 fra B']) } : t)))
    expect(b.takeReport()).toBeNull()
    const now = await a.listTpls()
    expect(texts(now.find((t) => t.id === m1!.id))).toEqual(['1 fra A'])
    expect(texts(now.find((t) => t.id === m2!.id))).toEqual(['2 fra B'])
  })

  it('samme mal, ulike lag: slått sammen; samme lag: mine som kopi på malens plass, deres sist', async () => {
    const { a, b } = await twoTabs()
    const [m] = await a.saveTpls([tpl('new-1', 'M', ['A', 'B'])])
    const la = await a.listTpls()
    const lb = await b.listTpls()
    await a.saveTpls([{ ...la[0]!, doc: { ...la[0]!.doc, layers: [la[0]!.doc.layers[0]!, { ...la[0]!.doc.layers[1]!, text: 'B fra A' } as never] } }])
    const r1 = await b.saveTpls([{ ...lb[0]!, doc: { ...lb[0]!.doc, layers: [{ ...lb[0]!.doc.layers[0]!, text: 'A fra B' } as never, lb[0]!.doc.layers[1]!] } }])
    expect(b.takeReport()?.merged).toEqual([m!.id])
    expect(texts(r1[0])).toEqual(['A fra B', 'B fra A'])
    // samme lag
    const la2 = await a.listTpls()
    await a.saveTpls([{ ...la2[0]!, doc: doc(['X fra A', 'B fra A']) }])
    const r2 = await b.saveTpls([{ ...r1[0]!, doc: doc(['X fra B', 'B fra A']) }])
    const rep = b.takeReport()
    expect(rep?.conflicts).toHaveLength(1)
    expect(r2).toHaveLength(2)
    expect(r2[0]!.name).toBe('M (min versjon)')
    expect(texts(r2[0])).toEqual(['X fra B', 'B fra A'])
    expect(texts(r2[1])).toEqual(['X fra A', 'B fra A'])
    // «Bruk mine»: originalen får mitt innhold, kopien slettes
    await b.resolveConflicts(rep!.conflicts, 'mine')
    const end = await a.listTpls()
    expect(end).toHaveLength(1)
    expect(texts(end[0])).toEqual(['X fra B', 'B fra A'])
  })

  it('mal slettet i fane 1 gjenoppstår ikke når fane 2 lagrer noe annet', async () => {
    const { a, b } = await twoTabs()
    await a.saveTpls([tpl('new-1', 'Behold', ['1']), tpl('new-2', 'Slett', ['2'])])
    const la = await a.listTpls()
    const lb = await b.listTpls()
    await a.saveTpls(la.filter((t) => t.name !== 'Slett'))
    // fane 2 endrer «Behold» og lagrer hele listen (med «Slett» uendret)
    await b.saveTpls(lb.map((t) => (t.name === 'Behold' ? { ...t, doc: doc(['1 fra B']) } : t)))
    const now = await a.listTpls()
    expect(now.map((t) => t.name)).toEqual(['Behold'])
    expect(texts(now[0])).toEqual(['1 fra B'])
  })

  it('mal slettet her, men endret i en annen fane: slettes ikke, og det sies fra', async () => {
    const { a, b } = await twoTabs()
    await a.saveTpls([tpl('new-1', 'M', ['1'])])
    const la = await a.listTpls()
    const lb = await b.listTpls()
    await b.saveTpls([{ ...lb[0]!, doc: doc(['endret i B']) }])
    const out = await a.saveTpls(la.filter(() => false))
    expect(a.takeReport()?.kept).toEqual(['M'])
    expect(out.map((t) => t.name)).toEqual(['M'])
    expect((await b.listTpls()).length).toBe(1)
  })

  it('mal slettet i en annen fane, men endret her: lagres på nytt med beskjed', async () => {
    const { a, b } = await twoTabs()
    await a.saveTpls([tpl('new-1', 'M', ['1'])])
    const la = await a.listTpls()
    const lb = await b.listTpls()
    await a.saveTpls([])
    await b.saveTpls([{ ...lb[0]!, doc: doc(['reddet']) }])
    expect(b.takeReport()?.revived).toEqual(['M'])
    expect(texts((await a.listTpls())[0])).toEqual(['reddet'])
    expect(la).toHaveLength(1)
  })

  it('kategorier endret i hver fane: begge tas med', async () => {
    const { a, b } = await twoTabs()
    const cat = (id: string, name: string): Category => ({ id, name, desc: '', base: 'sunday' } as unknown as Category)
    await a.loadCats()
    await a.saveCats([cat('c1', 'En'), cat('c2', 'To')])
    await a.loadCats()
    await b.loadCats()
    await a.saveCats([cat('c1', 'En endret'), cat('c2', 'To')])
    await b.saveCats([cat('c1', 'En'), cat('c2', 'To'), cat('c3', 'Tre')])
    const merged = await b.catsAfterMerge()
    expect(merged?.map((c) => c.name)).toEqual(['En endret', 'To', 'Tre'])
  })

  it('én fane: som før (ingen rapport)', async () => {
    const { a } = await twoTabs()
    let l = await a.saveTpls([tpl('new-1', 'M', ['1'])])
    for (let i = 0; i < 4; i++) {
      l = await a.saveTpls([{ ...l[0]!, doc: doc([String(i)]) }])
      expect(a.takeReport()).toBeNull()
    }
    expect(texts(l[0])).toEqual(['3'])
  })
})

describe('Kategorier: lagring og lesing samtidig (S-P-03 + kategorivarsel mellom faner)', () => {
  const cat = (id: string, name: string): Category => ({ id, name, desc: '', base: 'blank' })
  const names = (c: Category[] | null) => (c ?? []).map((x) => x.name)
  const start = async () => {
    const { a, b } = await twoTabs()
    await a.loadCats()
    await a.saveCats([cat('c1', 'En'), cat('c2', 'To')])
    await b.loadCats()
    return { a, b }
  }

  it('lagring bedt om mens en lesing pågår: den andre fanens endring beholdes', async () => {
    const { a, b } = await start()
    await a.saveCats([cat('c1', 'En fra A'), cat('c2', 'To')])
    const lese = b.loadCats()
    const lagre = b.saveCats([cat('c1', 'En'), cat('c2', 'To fra B')])
    await Promise.all([lese, lagre])
    expect(names(await b.catsAfterMerge())).toEqual(['En fra A', 'To fra B'])
    expect(names(await a.loadCats())).toEqual(['En fra A', 'To fra B'])
  })

  it('to raske lagringer etter hverandre: ingen falsk melding, siste gjelder', async () => {
    const { a, b } = await start()
    await Promise.all([b.saveCats([cat('c1', '1'), cat('c2', 'To')]), b.saveCats([cat('c1', '2'), cat('c2', 'To')])])
    expect(b.takeReport()).toBeNull()
    expect(names(await a.loadCats())).toEqual(['2', 'To'])
  })

  it('to raske lagringer mens en annen fane har endret: alle endringene er med', async () => {
    const { a, b } = await start()
    await a.saveCats([cat('c1', 'En'), cat('c2', 'To'), cat('c3', 'Fra A')])
    const en = b.saveCats([cat('c1', '1'), cat('c2', 'To')])
    const to = b.saveCats([cat('c1', '1'), cat('c2', '2')])
    await en
    expect(await b.catsAfterMerge()).toBeNull()
    await to
    expect(names(await b.catsAfterMerge())).toEqual(['1', '2', 'Fra A'])
    expect(names(await a.loadCats())).toEqual(['1', '2', 'Fra A'])
  })

  it('sammenslåing som kalleren ikke tar i bruk: neste lagring sletter ikke den andre fanens kategori', async () => {
    const { a, b } = await start()
    await a.saveCats([cat('c1', 'En'), cat('c2', 'To'), cat('c3', 'Fra A')])
    await b.saveCats([cat('c1', '1'), cat('c2', 'To')])
    await b.saveCats([cat('c1', '1'), cat('c2', '2')])
    expect(names(await a.loadCats())).toEqual(['1', '2', 'Fra A'])
  })

  it('QL-14: første lagring i begge faner samtidig (ingenting lagret fra før): begge endringene er med', async () => {
    const { a, b } = await twoTabs()
    const std = [cat('c1', 'En'), cat('c2', 'To')]
    for (const r of [a, b]) {
      expect(await r.loadCats()).toBeNull()
      r.assumeCats(std)
    }
    await Promise.all([a.saveCats([cat('c1', 'A'), cat('c2', 'To')]), b.saveCats([cat('c1', 'En'), cat('c2', 'B')])])
    expect(names(await a.loadCats())).toEqual(['A', 'B'])
  })

  it('QL-14: samtidig lagring, også ulike felt i samme kategori: begge er med, uten konfliktmelding', async () => {
    const { a, b } = await start()
    await a.loadCats()
    await Promise.all([a.saveCats([cat('c1', 'A'), cat('c2', 'To')]), b.saveCats([{ ...cat('c1', 'En'), desc: 'B' }, cat('c2', 'To')])])
    const now = await a.loadCats()
    expect([now?.[0]?.name, now?.[0]?.desc]).toEqual(['A', 'B'])
    expect([...(a.takeReport()?.cats ?? []), ...(b.takeReport()?.cats ?? [])].filter(Boolean)).toEqual([])
  })

  it('QL-15: lagring feiler, den andre fanen lagrer, ny lagring her: alt er med', async () => {
    const { a, b } = await start()
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => { throw new DOMException('Simulert', 'QuotaExceededError') }
    await expect(a.saveCats([cat('c1', 'A feilet'), cat('c2', 'To')])).rejects.toThrow()
    IDBObjectStore.prototype.put = put
    await b.saveCats([cat('c1', 'En'), cat('c2', 'B')])
    await a.saveCats([{ ...cat('c1', 'A feilet'), desc: 'igjen' }, cat('c2', 'To')])
    const now = await b.loadCats()
    expect(names(now)).toEqual(['A feilet', 'B'])
    expect(now?.[0]?.desc).toBe('igjen')
  })
})
