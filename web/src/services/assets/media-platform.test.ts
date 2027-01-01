import { Blob as NodeBlob } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { createWorkspace } from '../../app/workspace-factory'
import type { AssetId, ProjectId, UserId } from '../../domain/ids'
import { openDatabase } from '../../infrastructure/idb/idb'
import { createAssetRepository, openMediaDb } from '../../infrastructure/idb/media-db'
import { createAssetService } from './asset-service'
import { legacyName } from '../../infrastructure/legacy-import/local-user'
import { array, object, string } from '../../domain/validation'
import type { MediaProbe } from './types'
import type { ProjectSchema } from '../projects/project-service'

const probe: MediaProbe = {
  async probe(_blob, kind) {
    return kind === 'image' ? { meta: { width: 10, height: 5 }, thumb: new Blob(['thumb'], { type: 'image/webp' }) } : { meta: { duration: 3 } }
  },
}

let n = 0
async function workspace() {
  const userId = `test-${Date.now()}-${n++}` as UserId
  const { workspace: w, close } = await createWorkspace(userId, { probe, blobCloneable: false })
  return { ...w, close, userId }
}

const png = (text = 'bilde') => new File([text], 'bilde.png', { type: 'image/png' })

type Doc = { title: string; images: string[] }
const schema: ProjectSchema<Doc> = {
  tool: 'thumbnail-studio',
  version: 2,
  migrations: { 1: (d) => ({ ...(d as object), images: [] }) },
  validate: (d) => object({ title: string, images: array(string) })(d, 'doc') as ReturnType<ProjectSchema<Doc>['validate']>,
  assetsOf: (d) => d.images as AssetId[],
}

describe('mediebiblioteket', () => {
  it('lagrer samme fil én gang og gir samme asset ved ny opplasting', async () => {
    const w = await workspace()
    const a = await w.assets.register(png())
    const b = await w.assets.register(png())
    expect(b.id).toBe(a.id)
    expect(a.meta).toEqual({ width: 10, height: 5 })
    expect(a.thumb).toBeTruthy()
    expect(await (await w.assets.open(a.id)).text()).toBe('bilde')
    expect((await w.assets.query()).length).toBe(1)
    w.close()
  })

  it('avviser filtyper som ikke støttes', async () => {
    const w = await workspace()
    await expect(w.assets.register(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).rejects.toMatchObject({ code: 'unsupported_type' })
    w.close()
  })

  it('aldri video i skyen (SHR-08)', async () => {
    const w = await workspace()
    await expect(w.assets.register(new File(['v'], 'v.mp4', { type: 'video/mp4' }), { origin: { type: 'cloud', fileId: 'x' } }))
      .rejects.toMatchObject({ code: 'cloud_video_forbidden' })
    w.close()
  })

  it('ny versjon peker på originalen, og originalen er urørt', async () => {
    const w = await workspace()
    const original = await w.assets.register(png('original'))
    const cut = await w.assets.derive(original.id, new Blob(['utklipp'], { type: 'image/png' }), { name: 'isolate' }, 'isolate-subject', 'motiv.png')
    expect(cut.origin).toMatchObject({ type: 'derived', from: original.id, tool: 'isolate-subject' })
    expect((await w.assets.lineage(cut.id)).map((a) => a.id)).toEqual([original.id, cut.id])
    expect(await (await w.assets.open(original.id)).text()).toBe('original')
    expect(await (await w.assets.open(cut.id)).text()).toBe('utklipp')
    w.close()
  })

  it('mapper: flytting endrer bare mappen, og overlever at appen åpnes på nytt', async () => {
    const w = await workspace()
    const a = await w.assets.register(png('i mappe'))
    await w.assets.setFolder(a.id, 'Påske')
    await w.assets.touch(a.id)
    w.close()
    const again = await createWorkspace(w.userId, { probe, blobCloneable: false })
    const b = await again.workspace.assets.get(a.id)
    expect(b).toMatchObject({ id: a.id, name: a.name, content: a.content, folder: 'Påske' })
    expect(await (await again.workspace.assets.open(a.id)).text()).toBe('i mappe')
    await again.workspace.assets.setFolder(a.id, null)
    expect(await again.workspace.assets.get(a.id)).not.toHaveProperty('folder')
    again.close()
  })

  it('filtrerer og søker', async () => {
    const w = await workspace()
    await w.assets.register(png('a'))
    await w.assets.register(new File(['lyd'], 'sang.mp3', { type: 'audio/mpeg' }))
    expect((await w.assets.query({ kinds: ['audio'] })).map((a) => a.name)).toEqual(['sang.mp3'])
    expect((await w.assets.query({ text: 'BILDE' })).length).toBe(1)
    w.close()
  })

  it('sletter ikke en fil som brukes i et prosjekt; sletter innholdet når ingen bruker det', async () => {
    const w = await workspace()
    const a = await w.assets.register(png('brukt'))
    const p = await w.projects.create(schema, 'Søndag', { title: 'x', images: [a.id] })
    expect(await w.assets.release(a.id)).toBe('in-use')
    await w.projects.remove(p.id)
    expect(await w.assets.release(a.id)).toBe('deleted')
    await expect(w.assets.open(a.id)).rejects.toMatchObject({ code: 'not_found' })
    w.close()
  })

  it('video opp til 4 GB; andre filer opp til 2 GB', async () => {
    const w = await workspace()
    const big = (type: string, size: number) => Object.defineProperty(new Blob(['x'], { type }), 'size', { value: size })
    await expect(w.assets.register(big('video/mp4', 4.1e9))).rejects.toMatchObject({ code: 'too_large' })
    await expect(w.assets.register(big('audio/mpeg', 2.1e9))).rejects.toMatchObject({ code: 'too_large' })
    w.close()
  })
})

describe('prosjektmapper (filer på PC-en)', () => {
  const folder = { type: 'project-folder' as const, folderId: 'motion:p1', path: 'media/klipp.mp4' }
  const mp4 = (text: string) => new File([text], 'klipp.mp4', { type: 'video/mp4' })

  async function withFolder(content: string | null) {
    const db = await openMediaDb(`mappe-${Date.now()}-${n++}`)
    const assets = createAssetService({
      repo: createAssetRepository(db, { blobCloneable: false }),
      refs: { usedBy: async () => [] },
      probe,
      ownerId: null,
      external: { read: async (loc) => (content !== null && loc.type === 'project-folder' && loc.path === folder.path ? new Blob([content], { type: 'video/mp4' }) : undefined) },
    })
    return { assets, close: () => db.close() }
  }

  it('en fil som bare ligger i prosjektmappen, leses derfra og lagres ikke i nettleseren', async () => {
    const { assets, close } = await withFolder('VIDEO')
    const a = await assets.registerAt(mp4('VIDEO'), folder)
    expect(a.locations).toEqual([folder])
    expect(await assets.hasLocalCopy(a.id)).toBe(false)
    expect(await (await assets.open(a.id)).text()).toBe('VIDEO')
    // Samme innhold igjen: samme asset, ingen kopi
    expect((await assets.registerAt(mp4('VIDEO'), folder)).id).toBe(a.id)
    close()
  })

  it('kopien i nettleseren fjernes bare når filen også ligger i mappen, og kommer tilbake ved ny opplasting', async () => {
    const { assets, close } = await withFolder(null)
    const a = await assets.register(mp4('KLIPP'))
    expect(await assets.dropLocalCopy(a.id)).toBe(false)
    await assets.addLocation(a.id, folder)
    expect(await assets.dropLocalCopy(a.id)).toBe(true)
    expect(await assets.hasLocalCopy(a.id)).toBe(false)
    await expect(assets.open(a.id)).rejects.toMatchObject({ code: 'content_missing', message: expect.stringContaining('prosjektmappe') })
    const again = await assets.register(mp4('KLIPP'))
    expect(again.id).toBe(a.id)
    expect(again.locations.map((l) => l.type)).toEqual(['local', 'project-folder'])
    expect(await (await assets.open(a.id)).text()).toBe('KLIPP')
    close()
  })

  it('video kan aldri få et sky-sted', async () => {
    const { assets, close } = await withFolder(null)
    const a = await assets.register(mp4('V'))
    await expect(assets.addLocation(a.id, { type: 'cloud', fileId: 'x' })).rejects.toMatchObject({ code: 'cloud_video_forbidden' })
    close()
  })
})

describe('prosjekter', () => {
  it('lagrer, lister og åpner med migrering uten å endre det lagrede', async () => {
    const w = await workspace()
    const p = await w.projects.create(schema, ' Plakat ', { title: 'Hei', images: [] })
    expect(p.name).toBe('Plakat')
    expect(p.schemaVersion).toBe(2)
    const opened = await w.projects.open(schema, p.id)
    expect(opened.doc).toEqual({ title: 'Hei', images: [] })
    expect((await w.projects.list('thumbnail-studio')).length).toBe(1)
    const copy = await w.projects.duplicate(p.id, 'Kopi')
    expect(copy.id).not.toBe(p.id)
    w.close()
  })

  it('avviser ugyldige dokumenter og feil verktøy', async () => {
    const w = await workspace()
    await expect(w.projects.create(schema, 'x', { title: 1 } as unknown as Doc)).rejects.toMatchObject({ code: 'invalid_project' })
    const p = await w.projects.create(schema, 'x', { title: 'y', images: [] })
    await expect(w.projects.open({ ...schema, tool: 'mockups' }, p.id)).rejects.toMatchObject({ code: 'wrong_tool' })
    await expect(w.projects.open(schema, 'finnes-ikke' as ProjectId)).rejects.toMatchObject({ code: 'not_found' })
    w.close()
  })
})

describe('import fra dagens delte mappe', () => {
  it('bruker samme databasenavn per bruker som dagens app', () => {
    expect(legacyName('medialab-share', null)).toBe('medialab-share')
    expect(legacyName('medialab-share', 'u1', 'u1')).toBe('medialab-share')
    expect(legacyName('medialab-share', 'u1', 'annen')).toBe('medialab-share@u1')
  })

  it('kopierer filene én gang og lar dagens data være urørt', async () => {
    const w = await workspace()
    const legacy = await openDatabase(legacyName('medialab-share', w.userId, null), 1, (db) => db.createObjectStore('items', { keyPath: 'id' }))
    const tx = legacy.transaction('items', 'readwrite')
    // Nodes Blob kan klones av testmiljøets IndexedDB (happy-doms Blob kan ikke).
    tx.objectStore('items').put({ id: 's-1', name: 'Plakat.png', type: 'image/png', size: 4, from: 'Photo Design', created: 100, thumb: '', blob: new NodeBlob(['data'], { type: 'image/png' }) })
    tx.objectStore('items').put({ id: 's-2', name: 'Feil.txt', type: 'text/plain', size: 1, from: '', created: 50, thumb: '', blob: new NodeBlob(['x'], { type: 'text/plain' }) })
    await new Promise((r) => (tx.oncomplete = r))
    legacy.close()

    expect(await w.shareImport.pending()).toBe(2)
    const r = await w.shareImport.run()
    expect(r.imported).toBe(1)
    expect(r.failed.map((f) => f.name)).toEqual(['Feil.txt'])
    const [asset] = await w.assets.query()
    expect(asset).toMatchObject({ name: 'Plakat.png', createdAt: 100, legacy: { source: 'medialab-share', id: 's-1' } })

    const again = await w.shareImport.run()
    expect(again.imported).toBe(0)
    expect(again.skipped).toBe(1)

    const check = await openDatabase(legacyName('medialab-share', w.userId, null), 1, () => {})
    const count = await new Promise<number>((res) => {
      const req = check.transaction('items').objectStore('items').count()
      req.onsuccess = () => res(req.result)
    })
    expect(count).toBe(2)
    check.close()
    w.close()
  })
})

describe('Blob i IndexedDB', () => {
  it('når nettleseren avviser Blob (Safari i privat modus, WebKit), lagres bytes + type, og innholdet leses uendret', async () => {
    const real = await openMediaDb(`blobtest-${Date.now()}` as UserId)
    // som WebKit: en Blob i put() gjør at transaksjonen feiler
    let rejected = 0
    const db = new Proxy(real, {
      get(target, prop) {
        if (prop !== 'transaction') return Reflect.get(target, prop)
        return (names: string | string[], mode?: IDBTransactionMode) => {
          const tx = target.transaction(names, mode)
          return new Proxy(tx, {
            get(t2, p2) {
              if (p2 !== 'objectStore') { const v = Reflect.get(t2, p2); return typeof v === 'function' ? v.bind(t2) : v }
              return (n: string) => {
                const os = t2.objectStore(n)
                return new Proxy(os, {
                  get(o3, p3) {
                    if (p3 === 'put') return (v: unknown, k?: IDBValidKey) => { if (v instanceof Blob) { rejected++; t2.abort(); return {} } return o3.put(v, k) }
                    const v = Reflect.get(o3, p3)
                    return typeof v === 'function' ? v.bind(o3) : v
                  },
                })
              }
            },
            set(t2, p2, v) { return Reflect.set(t2, p2, v) },
          })
        }
      },
    })
    const repo = createAssetRepository(db) // standard: prøver Blob først
    const h = 'h1' as Parameters<typeof repo.putBlob>[0]
    await repo.putBlob(h, new Blob(['hei på deg'], { type: 'text/plain' }))
    expect(rejected, 'Blob ble prøvd først og avvist').toBe(1)
    const b = await repo.getBlob(h)
    expect(b?.type).toBe('text/plain')
    expect(new TextDecoder().decode(await b!.arrayBuffer())).toBe('hei på deg')
    // resten av økten: rett til bytes (ingen nytt forsøk med Blob)
    await repo.putBlob('h2' as typeof h, new Blob(['to'], { type: 'text/plain' }))
    expect(rejected).toBe(1)
    real.close()
  })
})
