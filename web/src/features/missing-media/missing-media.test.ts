import { beforeEach, describe, expect, it } from 'vitest'
import type { Asset } from '../../domain/asset'
import type { AssetId, ContentHash } from '../../domain/ids'
import { sha256 } from '../../services/assets/hash'
import { ServiceError } from '../../services/errors'
import { findMissing, relinkMany, relinkOne } from './missing-media'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
const png = (t: string, name = 'x.png') => new File([t], name, { type: 'image/png' })

/** Som AssetService: posten kan finnes uten at innholdet ligger på enheten. */
function lib() {
  const rec = new Map<string, Asset>()
  const data = new Map<string, Blob>()
  const put = async (id: string, f: File, extra: Partial<Asset> = {}, here = true) => {
    rec.set(id, { id: id as AssetId, kind: 'image', name: f.name, content: { hash: await sha256(f), mime: f.type, size: f.size }, meta: {}, origin: { type: 'upload' }, locations: [{ type: 'local' }], ownerId: null, createdAt: 1, ...extra } as Asset)
    if (here) data.set(id, f)
  }
  return {
    rec, data, put,
    get: async (id: AssetId) => rec.get(id),
    open: async (id: AssetId) => {
      const b = data.get(id)
      if (!b) throw new ServiceError(rec.has(id) ? 'content_missing' : 'not_found')
      return b
    },
    adopt: async (id: AssetId, f: Blob, o?: { name?: string }) => {
      if (!data.has(id)) await put(id, new File([f], o?.name ?? '', { type: f.type }))
      return rec.get(id) as Asset
    },
    setFolder: async (id: AssetId, folder: string | null) => void rec.set(id, { ...(rec.get(id) as Asset), folder: folder as string }),
    addLocation: async (id: AssetId, l: Asset['locations'][number]) => {
      const a = rec.get(id) as Asset
      rec.set(id, { ...a, locations: [...a.locations, l] })
    },
  }
}

describe('bilder som mangler på enheten', () => {
  let L: ReturnType<typeof lib>
  beforeEach(() => {
    L = lib()
  })

  it('finner bare det som ikke kan åpnes, med navn, hvor det brukes og årsak', async () => {
    await L.put(A, png('a', 'her.png'))
    await L.put(B, png('b', 'mappe.png'), { locations: [{ type: 'project-folder', folderId: 'f', path: 'media/b.png' }] }, false)
    const m = await findMissing([
      { ref: `m:${A}`, where: 'Lag 1' }, { ref: `m:${B}`, where: 'Lag 2' }, { ref: `m:${B}`, where: 'Lag 3' }, { ref: `m:${B}`, where: 'Lag 2' },
      { ref: `m:${C}`, where: 'Lag 4' }, { ref: 'ch:fil', where: 'Logo' }, { ref: 'asset:innebygd', where: 'Pynt' },
    ], L, () => false)
    expect(m.map((x) => [x.ref, x.reason, x.name, x.where, x.canPick])).toEqual([
      [`m:${B}`, 'folder', 'mappe.png', ['Lag 2', 'Lag 3'], true],
      [`m:${C}`, 'absent', null, ['Lag 4'], true],
      ['ch:fil', 'church', null, ['Logo'], false],
    ])
  })

  it('valgt fil legges inn under samme ID og beholder mappen', async () => {
    await L.put(B, png('b', 'plakat.png'), { folder: 'Høst', locations: [{ type: 'project-folder', folderId: 'f', path: 'media/b.png' }] }, false)
    const [x] = await findMissing([{ ref: `m:${B}`, where: 'Lag' }], L)
    await relinkOne(L, x!, png('b', 'IMG_1.png'))
    expect(await findMissing([{ ref: `m:${B}`, where: 'Lag' }], L)).toEqual([])
    expect(L.rec.get(B)).toMatchObject({ name: 'plakat.png', folder: 'Høst' })
    expect(L.rec.get(B)!.locations).toHaveLength(2)
    await expect(relinkOne(L, x!, new File(['x'], 'a.txt', { type: 'text/plain' }))).rejects.toThrow()
  })

  it('en annen fil tas aldri uten et ja, og da følger ikke stedene til originalen med', async () => {
    await L.put(B, png('b', 'plakat.png'), { locations: [{ type: 'project-folder', folderId: 'f', path: 'media/b.png' }] }, false)
    const before = structuredClone(L.rec.get(B))
    const [x] = await findMissing([{ ref: `m:${B}`, where: 'Lag' }], L)
    expect(await relinkOne(L, x!, png('ANNET'))).toBe('different')
    expect(L.rec.get(B)).toEqual(before)
    expect(await relinkOne(L, x!, png('ANNET'), true)).toBe('ok')
    expect(L.rec.get(B)!.locations).toHaveLength(1)
  })

  it('mange filer: bare nøyaktig likt innhold kobles, aldri på filnavnet', async () => {
    await L.put(A, png('a', 'en.png'), {}, false)
    await L.put(B, png('b', 'to.png'), {}, false)
    const items = await findMissing([{ ref: `m:${A}`, where: '1' }, { ref: `m:${B}`, where: '2' }, { ref: `m:${C}`, where: '3' }], L)
    expect(await relinkMany(L, items, [png('b', 'helt annet navn.png'), png('ANNET', 'en.png')])).toBe(1)
    expect([...L.data.keys()]).toEqual([B])
    expect(L.rec.get(B)!.content.hash).toBe(await sha256(png('b')) as ContentHash)
  })
})
