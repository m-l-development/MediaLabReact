import { describe, expect, it } from 'vitest'
import type { Asset } from '../../domain/asset'
import type { AssetId, ContentHash, ProjectId } from '../../domain/ids'
import type { ProjectEnvelope } from '../../domain/project'
import { array, object, string } from '../../domain/validation'
import { crc32, ZipWriter } from '../../shared/lib/zip'
import { listZip, readEntry } from '../../shared/lib/unzip'
import { ServiceError } from '../errors'
import {
  exportProjectPackage, importProjectPackage, packageErrorText, packProject, readPackage, remapAssetRefs, PACKAGE_MAX_BYTES,
} from './package'
import { createProjectService, type ProjectSchema } from './project-service'
import { revMatches, type ProjectRepository } from './types'

type Doc = { title: string; images: string[]; nested: { logo: string; note: string } }

const M_REF = /^m:([0-9a-f-]{36})$/
const schema: ProjectSchema<Doc> = {
  tool: 'photo-design',
  version: 2,
  migrations: { 1: (d) => ({ ...(d as object), nested: { logo: '', note: 'migrert' } }) },
  validate: (d) => object({ title: string, images: array(string), nested: object({ logo: string, note: string }) })(d, 'doc') as ReturnType<ProjectSchema<Doc>['validate']>,
  assetsOf: (d) => [...d.images, d.nested.logo].map((s) => M_REF.exec(s)?.[1]).filter((x): x is AssetId => !!x),
}

function memRepo(): ProjectRepository {
  const m = new Map<string, ProjectEnvelope>()
  return {
    put: async (p) => void m.set(p.id, structuredClone(p)),
    putIf: async (p, expected) => {
      const current = structuredClone(m.get(p.id))
      if (!revMatches(current, expected)) return { ok: false, current }
      m.set(p.id, structuredClone(p))
      return { ok: true }
    },
    get: async (id) => structuredClone(m.get(id)),
    list: async (tool) => [...m.values()].filter((p) => !tool || p.tool === tool),
    delete: async (id) => void m.delete(id),
    deleteIf: async (id, expected) => {
      const current = structuredClone(m.get(id))
      if (current && (current.rev ?? 0) !== expected) return { ok: false, current }
      m.delete(id)
      return { ok: true }
    },
    usedBy: async () => [],
    trash: async (id) => { m.delete(id); return { ok: true } },
    listTrash: async () => [],
    untrash: async () => false,
    purge: async () => undefined,
  }
}

/** Liten asset-lager: `register` gir alltid en ny ID (som på en annen PC). */
function fakeAssets() {
  const store = new Map<string, { asset: Asset; blob: Blob }>()
  const put = (blob: Blob, name: string, id: string = crypto.randomUUID()): Asset => {
    const asset: Asset = {
      id: id as AssetId, kind: blob.type.startsWith('video/') ? 'video' : 'image', name,
      content: { hash: id.replace(/-/g, '').padEnd(64, '0') as ContentHash, mime: blob.type, size: blob.size },
      meta: {}, origin: { type: 'upload' }, locations: [{ type: 'local' }], ownerId: null, createdAt: 1,
    }
    store.set(id, { asset, blob })
    return asset
  }
  return {
    store,
    put,
    get: async (id: AssetId) => store.get(id)?.asset,
    open: async (id: AssetId) => {
      const x = store.get(id)
      if (!x) throw new ServiceError('not_found')
      return x.blob
    },
    register: async (blob: Blob, opts: { name?: string } = {}) => put(blob, opts.name ?? 'fil'),
  }
}

const png = (text: string) => new Blob([text], { type: 'image/png' })

async function setup() {
  const projects = createProjectService(memRepo())
  const assets = fakeAssets()
  const a = assets.put(png('bilde-a'), 'a.png')
  const b = assets.put(new Blob(['video-b'], { type: 'video/mp4' }), 'b.mp4')
  const doc: Doc = { title: 'Høsttakkefest', images: [`m:${a.id}`, `m:${b.id}`, 'ch:fil-123', 'dbx:/bilder/x.jpg'], nested: { logo: `m:${a.id}`, note: `tekst med m:${a.id} inni` } }
  const p = await projects.create(schema, 'Høsttakkefest', doc)
  return { projects, assets, a, b, p }
}

describe('prosjektpakke (.mlproj)', () => {
  it('rundtur: pakker og pakker ut uten tap, med nye asset-ID-er og eksterne referanser', async () => {
    const { projects, assets, a, b, p } = await setup()
    const out = await exportProjectPackage({ projects, assets }, schema, p.id)
    expect(out.fileName).toBe('Høsttakkefest.mlproj')
    expect(out.manifest.assets.map((x) => x.file).sort()).toEqual([`media/${a.id}.png`, `media/${b.id}.mp4`].sort())
    expect(out.manifest.external.sort()).toEqual(['ch:fil-123', 'dbx:/bilder/x.jpg'])
    expect((await listZip(out.blob)).map((e) => e.name)[0]).toBe('manifest.json')

    // «annen PC»: tomt lager og ny prosjekttjeneste
    const projects2 = createProjectService(memRepo())
    const assets2 = fakeAssets()
    const r = await importProjectPackage({ projects: projects2, assets: assets2 }, schema, out.blob)
    expect(r.projectId).not.toBe(p.id)
    expect(r.external.sort()).toEqual(['ch:fil-123', 'dbx:/bilder/x.jpg'])
    expect(r.missing).toEqual([])
    const na = r.remapped[a.id] as string, nb = r.remapped[b.id] as string
    expect(na && nb).toBeTruthy()
    const opened = await projects2.open(schema, r.projectId)
    expect(opened.doc).toEqual({ ...p.doc, images: [`m:${na}`, `m:${nb}`, 'ch:fil-123', 'dbx:/bilder/x.jpg'], nested: { logo: `m:${na}`, note: `tekst med m:${a.id} inni` } })
    expect(opened.assets.sort()).toEqual([na, nb].sort())
    expect(await (await assets2.open(na as AssetId)).text()).toBe('bilde-a')
    expect(await (await assets2.open(nb as AssetId)).text()).toBe('video-b')
  })

  it('import lager alltid et nytt prosjekt (to importer → to prosjekter, originalen urørt)', async () => {
    const { projects, assets, p } = await setup()
    const out = await exportProjectPackage({ projects, assets }, schema, p.id)
    const r1 = await importProjectPackage({ projects, assets }, schema, out.blob)
    const r2 = await importProjectPackage({ projects, assets }, schema, out.blob)
    expect(new Set([p.id, r1.projectId, r2.projectId]).size).toBe(3)
    expect((await projects.list('photo-design')).length).toBe(3)
    expect((await projects.open(schema, p.id)).doc).toEqual(p.doc)
  })

  it('beholder ID-ene når lageret gir samme ID, og migrerer eldre dokumenter', async () => {
    const { assets, a } = await setup()
    const old: ProjectEnvelope = {
      format: 'medialab.project', formatVersion: 1, id: crypto.randomUUID() as ProjectId, tool: 'photo-design', schemaVersion: 1,
      name: 'Gammel', createdAt: 1, updatedAt: 2, scope: 'personal', doc: { title: 'x', images: [`m:${a.id}`] }, assets: [a.id],
    }
    const out = await packProject(old, assets)
    const same = { ...fakeAssets(), register: async (blob: Blob) => ({ ...(await assets.get(a.id)), size: blob.size }) as unknown as Asset }
    const projects = createProjectService(memRepo())
    const r = await importProjectPackage({ projects, assets: same }, schema, out.blob)
    expect(r.remapped).toEqual({})
    expect(r.project.doc).toEqual({ title: 'x', images: [`m:${a.id}`], nested: { logo: '', note: 'migrert' } })
    expect(r.project.schemaVersion).toBe(2)
  })

  it('lister medier som mangler i lageret når pakken lages', async () => {
    const { projects, assets, a, p } = await setup()
    assets.store.delete(a.id)
    const out = await exportProjectPackage({ projects, assets }, schema, p.id)
    expect(out.manifest.missing).toEqual([a.id])
    const r = await importProjectPackage({ projects: createProjectService(memRepo()), assets: fakeAssets() }, schema, out.blob)
    expect(r.missing).toEqual([a.id])
    expect(r.project.doc.images[0]).toBe(`m:${a.id}`)
  })

  it('bytter bare hele referanser (remapAssetRefs)', () => {
    const o = '11111111-1111-4111-8111-111111111111', n = '22222222-2222-4222-8222-222222222222'
    const map = new Map([[o, n]])
    expect(remapAssetRefs({ a: `m:${o}`, b: `m-${o}`, c: [`img-${o}`, o, `x m:${o}`, `m:${o}x`] }, map))
      .toEqual({ a: `m:${n}`, b: `m-${n}`, c: [`img-${n}`, n, `x m:${o}`, `m:${o}x`] })
  })

  it('avviser filer som ikke er pakker, med norske feilkoder', async () => {
    const projects = createProjectService(memRepo()), assets = fakeAssets()
    const imp = (b: Blob) => importProjectPackage({ projects, assets }, schema, b)
    await expect(imp(new Blob(['{"hei": 1}'.repeat(10)]))).rejects.toMatchObject({ code: 'pakke_ikke_zip' })

    const z = new ZipWriter()
    await z.add('annet.txt', new Blob(['x']))
    await expect(imp(z.blob())).rejects.toMatchObject({ code: 'pakke_ukjent_format' })

    const foreign = new ZipWriter()
    await foreign.add('manifest.json', new Blob([JSON.stringify({ format: 'noe.annet' })]))
    await expect(imp(foreign.blob())).rejects.toMatchObject({ code: 'pakke_ukjent_format' })

    const newer = new ZipWriter()
    await newer.add('manifest.json', new Blob([JSON.stringify({ format: 'medialab.package', formatVersion: 9 })]))
    await expect(imp(newer.blob())).rejects.toMatchObject({ code: 'pakke_ny_versjon' })

    // pakke for et annet verktøy
    const s = await setup()
    const out = await exportProjectPackage({ projects: s.projects, assets: s.assets }, schema, s.p.id)
    await expect(importProjectPackage({ projects, assets }, { ...schema, tool: 'thumbnail-studio' }, out.blob)).rejects.toMatchObject({ code: 'pakke_feil_verktoy' })
    // ugyldig dokument for verktøyet → ingen medier lagres
    const bad = { ...schema, validate: () => ({ ok: false as const, errors: ['nei'] }) }
    await expect(importProjectPackage({ projects, assets }, bad, out.blob)).rejects.toMatchObject({ code: 'pakke_ugyldig_prosjekt' })
    expect(assets.store.size).toBe(0)

    // skadet: én byte endret i et medium → CRC stemmer ikke
    const buf = new Uint8Array(await out.blob.arrayBuffer())
    const at = indexOf(buf, new TextEncoder().encode('bilde-a'))
    buf[at] = 0x42
    await expect(imp(new Blob([buf]))).rejects.toMatchObject({ code: 'pakke_skadet' })
    // avkortet fil
    await expect(imp(out.blob.slice(0, out.blob.size - 30))).rejects.toMatchObject({ code: expect.stringMatching(/^pakke_(skadet|ikke_zip)$/) })

    expect(packageErrorText(new ServiceError('pakke_feil_verktoy'))).toBe('Prosjektpakken hører til et annet verktøy.')
  })

  it('størrelsesgrense: avviser over 2 GB, varsler over 500 MB', async () => {
    const { projects, assets, a, p } = await setup()
    expect(PACKAGE_MAX_BYTES).toBe(2 * 1024 ** 3)
    // en stor fil i lageret (bare oppgitt størrelse – innholdet leses ikke før grensen sjekkes)
    const big = assets.store.get(a.id)
    if (big) big.asset.content.size = PACKAGE_MAX_BYTES + 1
    await expect(exportProjectPackage({ projects, assets }, schema, p.id)).rejects.toMatchObject({ code: 'pakke_for_stor' })
    if (big) big.asset.content.size = 7

    const small = await exportProjectPackage({ projects, assets }, schema, p.id)
    expect(small.warn).toBe(false)
    const warned = await exportProjectPackage({ projects, assets }, schema, p.id, { limits: { max: 1e6, warn: 100 } })
    expect(warned.warn).toBe(true)
    await expect(exportProjectPackage({ projects, assets }, schema, p.id, { limits: { max: 100, warn: 50 } })).rejects.toMatchObject({ code: 'pakke_for_stor' })
    await expect(readPackage(small.blob, { limits: { max: 10 } })).rejects.toMatchObject({ code: 'pakke_for_stor' })
    // en for stor prosjektbeskrivelse stoppes når filen lages, ikke først når den skal åpnes igjen
    await expect(exportProjectPackage({ projects, assets }, schema, p.id, { limits: { max: 1e6, warn: 1e6, manifest: 10 } })).rejects.toMatchObject({ code: 'pakke_historikk' })
  })

  it('leser deflate-komprimerte filer (pakker laget med andre ZIP-programmer)', async () => {
    const text = 'hei hei hei hei hei hei hei hei'
    const raw = new TextEncoder().encode(text)
    const comp = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    const zip = deflateZip('a.txt', raw, comp)
    const [e] = await listZip(zip)
    expect(e?.method).toBe(8)
    expect(await (await readEntry(zip, e as NonNullable<typeof e>)).text()).toBe(text)
  })
})

function indexOf(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

/** Ett-fils ZIP med deflate (metode 8). */
function deflateZip(name: string, raw: Uint8Array, comp: Uint8Array): Blob {
  const nm = new TextEncoder().encode(name), crc = crc32(raw)
  const h = new DataView(new ArrayBuffer(30))
  h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 8, true); h.setUint32(14, crc, true)
  h.setUint32(18, comp.length, true); h.setUint32(22, raw.length, true); h.setUint16(26, nm.length, true)
  const c = new DataView(new ArrayBuffer(46))
  c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(10, 8, true); c.setUint32(16, crc, true)
  c.setUint32(20, comp.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, 0, true)
  const cdOff = 30 + nm.length + comp.length, cdSize = 46 + nm.length
  const e = new DataView(new ArrayBuffer(22))
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, 1, true); e.setUint16(10, 1, true); e.setUint32(12, cdSize, true); e.setUint32(16, cdOff, true)
  return new Blob([h.buffer, nm, comp, c.buffer, nm, e.buffer] as BlobPart[])
}
