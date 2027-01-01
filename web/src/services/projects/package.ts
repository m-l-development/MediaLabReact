/**
 * Prosjektpakke `.mlproj` (L10): ett prosjekt med alle lokale medier i én fil, så det kan tas vare på eller flyttes til
 * en annen PC og fortsatt redigeres. Felles for alle verktøy (verktøyet gir bare sitt `ProjectSchema`).
 *
 * Formatet er et vanlig ZIP-arkiv (kan åpnes med Windows/macOS for å se innholdet):
 *   manifest.json            { format: 'medialab.package', formatVersion: 1, tool, schemaVersion, project, assets, external, missing }
 *   media/<assetId>.<ext>    hvert lokalt medium prosjektet bruker (`m:<id>` o.l.), uendret
 * Referanser til Fellesmappe (`ch:`) og Dropbox (`dbx:`) pakkes ikke inn, men listes som eksterne.
 *
 * Import lager alltid et NYTT prosjekt (overskriver aldri). Mediene registreres i «Dine medier»; får et medium en ny ID
 * (annen PC), byttes referansene i dokumentet ut (bare hele strenger som er nøyaktig en kjent referanseform).
 */
import type { Asset } from '../../domain/asset'
import type { AssetId, ProjectId } from '../../domain/ids'
import { isUuid } from '../../domain/ids'
import { migrateDoc, type ProjectEnvelope } from '../../domain/project'
import { listZip, readEntry, ZipReadError, type ZipEntry } from '../../shared/lib/unzip'
import { ZipWriter } from '../../shared/lib/zip'
import type { AssetService } from '../assets/asset-service'
import { ServiceError } from '../errors'
import type { ProjectSchema, ProjectService } from './project-service'

export const PACKAGE_FORMAT = 'medialab.package'
export const PACKAGE_FORMAT_VERSION = 1
export const PACKAGE_EXT = '.mlproj'
export const PACKAGE_MIME = 'application/x-medialab-project'
/** Pakker over denne størrelsen lages/leses ikke. */
export const PACKAGE_MAX_BYTES = 2 * 1024 ** 3
/** Største prosjektbeskrivelse (manifest.json) i en pakke. Samme grense når pakken lages, så en fil som er laget, alltid kan åpnes. */
export const MANIFEST_MAX_BYTES = 256 * 1024 ** 2
/** Over denne størrelsen varsles brukeren (filen blir stor å flytte). */
export const PACKAGE_WARN_BYTES = 500 * 1024 ** 2

/** Feilkoder (ServiceError.code) med norsk tekst til brukeren. */
export const PACKAGE_ERRORS = {
  pakke_ikke_zip: 'Filen er ikke en prosjektpakke (.mlproj).',
  pakke_skadet: 'Prosjektpakken er skadet og kan ikke leses.',
  pakke_ukjent_format: 'Filen er ikke en prosjektpakke fra Media Lab.',
  pakke_ny_versjon: 'Prosjektpakken er laget med en nyere versjon av appen. Last inn siden på nytt og prøv igjen.',
  pakke_feil_verktoy: 'Prosjektpakken hører til et annet verktøy.',
  pakke_ugyldig_prosjekt: 'Prosjektet i pakken kunne ikke leses.',
  pakke_for_stor: 'Prosjektpakken er for stor (over 2 GB).',
  pakke_historikk: 'Prosjektet er for stort for én prosjektfil. Slett noen eldre versjoner i historikken, og prøv igjen.',
  pakke_lagring: 'Kunne ikke lagre prosjektet. Nettleseren kan være full.',
} as const
export type PackageErrorCode = keyof typeof PACKAGE_ERRORS
const PACKAGE_ERRORS_EN: Record<PackageErrorCode, string> = {
  pakke_ikke_zip: 'The file is not a project package (.mlproj).',
  pakke_skadet: 'The project package is damaged and cannot be read.',
  pakke_ukjent_format: 'The file is not a project package from Media Lab.',
  pakke_ny_versjon: 'The project package was made with a newer version of the app. Reload the page and try again.',
  pakke_feil_verktoy: 'The project package belongs to another tool.',
  pakke_ugyldig_prosjekt: 'The project in the package could not be read.',
  pakke_for_stor: 'The project package is too large (over 2 GB).',
  pakke_historikk: 'The project is too large for one project file. Delete some older versions in the history and try again.',
  pakke_lagring: 'Could not save the project. The browser may be full.',
}

export function packageErrorText(e: unknown, lang: 'no' | 'en' = 'no'): string {
  const code = e instanceof ServiceError ? e.code : ''
  const text = lang === 'en' ? PACKAGE_ERRORS_EN : PACKAGE_ERRORS
  return code in PACKAGE_ERRORS ? text[code as PackageErrorCode] : text.pakke_lagring
}

const fail = (code: PackageErrorCode, detail?: string) => new ServiceError(code, detail ? `${PACKAGE_ERRORS[code]} (${detail})` : PACKAGE_ERRORS[code])

export interface PackageAssetEntry {
  id: string
  name: string
  /** MIME-type. */
  type: string
  kind: Asset['kind']
  size: number
  hash: string
  /** Sti i arkivet (`media/<id>.<ext>`). */
  file: string
}

export interface PackageManifest {
  format: typeof PACKAGE_FORMAT
  formatVersion: typeof PACKAGE_FORMAT_VERSION
  tool: string
  schemaVersion: number
  createdAt: string
  project: ProjectEnvelope
  assets: PackageAssetEntry[]
  /** Referanser som ikke er pakket inn (Fellesmappe `ch:`, Dropbox `dbx:`). */
  external: string[]
  /** Lokale medier som manglet da pakken ble laget. */
  missing: string[]
}

// ---------- referanser i dokumentet ----------

/** Formene en lokal asset-referanse har i verktøyene: Photo/Thumbnail `m:<id>`, Motion `m-<id>`, Loop `img-/vid-/aud-<id>`. */
const LOCAL_PREFIXES = ['m:', 'm-', 'img-', 'vid-', 'aud-'] as const
const EXTERNAL = /^(ch|dbx):\S+$/

function walkStrings(v: unknown, fn: (s: string) => void, depth = 0): void {
  if (depth > 200) return
  if (typeof v === 'string') fn(v)
  else if (Array.isArray(v)) for (const x of v) walkStrings(x, fn, depth + 1)
  else if (v && typeof v === 'object') for (const x of Object.values(v)) walkStrings(x, fn, depth + 1)
}

/** Asset-ID-er i lokale referanser i dokumentet. */
export function localRefsOf(doc: unknown): AssetId[] {
  const out = new Set<AssetId>()
  walkStrings(doc, (s) => {
    if (s.startsWith('m:')) {
      const id = s.slice(2)
      if (isUuid(id)) out.add(id as AssetId)
    }
  })
  return [...out]
}

/** Eksterne referanser (`ch:`, `dbx:`) i dokumentet. */
export function externalRefsOf(doc: unknown): string[] {
  const out = new Set<string>()
  walkStrings(doc, (s) => {
    if (EXTERNAL.test(s)) out.add(s)
  })
  return [...out]
}

/**
 * Kopi av dokumentet der asset-ID-er er byttet ut. Bare strenger som i sin helhet er `<prefiks><gammel-id>` (eller
 * selve ID-en) endres; tekst som tilfeldigvis inneholder ID-en, røres ikke.
 */
export function remapAssetRefs<T>(doc: T, map: ReadonlyMap<string, string>): T {
  if (!map.size) return doc
  const swap = (s: string): string => {
    const direct = map.get(s)
    if (direct) return direct
    for (const p of LOCAL_PREFIXES) {
      if (s.startsWith(p)) {
        const to = map.get(s.slice(p.length))
        if (to) return p + to
      }
    }
    return s
  }
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 200) return v
    if (typeof v === 'string') return swap(v)
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1))
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) o[k] = walk(x, depth + 1)
      return o
    }
    return v
  }
  return walk(doc, 0) as T
}

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'weba', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
}
export const extOfMime = (mime: string): string => EXT[mime] ?? 'bin'

/** Trygt filnavn for pakken ut fra prosjektnavnet. */
export function packageFileName(name: string): string {
  const base = [...(name || '')].map((c) => ('\\/:*?"<>|'.includes(c) || c.charCodeAt(0) < 32 ? '_' : c)).join('').trim().slice(0, 80)
  return (base || 'prosjekt') + PACKAGE_EXT
}

// ---------- eksport ----------

export type PackAssets = Pick<AssetService, 'get' | 'open'>

export interface PackEstimate {
  bytes: number
  warn: boolean
  tooLarge: boolean
}

/** Alle lokale assets prosjektet bruker (konvolutten, verktøyets `assetsOf` og `m:`-referanser i dokumentet). */
function assetIdsFor<TDoc>(project: ProjectEnvelope<TDoc>, schema?: ProjectSchema<TDoc>): AssetId[] {
  const ids = new Set<AssetId>(project.assets.filter((x) => isUuid(x)))
  if (schema) for (const id of schema.assetsOf(project.doc)) if (isUuid(id)) ids.add(id)
  for (const id of localRefsOf(project.doc)) ids.add(id)
  return [...ids]
}

/** Omtrentlig størrelse på pakken (uten å lese mediene). */
export async function estimatePackage<TDoc>(project: ProjectEnvelope<TDoc>, assets: PackAssets, schema?: ProjectSchema<TDoc>): Promise<PackEstimate> {
  let bytes = JSON.stringify(project).length + 4096
  for (const id of assetIdsFor(project, schema)) {
    const a = await assets.get(id).catch(() => undefined)
    if (a) bytes += a.content.size + 120
  }
  return { bytes, warn: bytes > PACKAGE_WARN_BYTES, tooLarge: bytes > PACKAGE_MAX_BYTES }
}

export interface PackResult {
  blob: Blob
  fileName: string
  manifest: PackageManifest
  bytes: number
  /** Over 500 MB: brukeren bør varsles. */
  warn: boolean
  /** Eldre versjoner som ikke kunne leses her, og derfor ikke er med. */
  versionsLeftOut?: number
}

export interface PackOptions {
  schema?: ProjectSchema<unknown>
  now?: Date
  /** For tester. */
  limits?: { max: number; warn: number; manifest?: number }
}

/** Lager pakken for et prosjekt som allerede er åpnet. Kaster `pakke_for_stor` over 2 GB. */
export async function packProject<TDoc>(project: ProjectEnvelope<TDoc>, assets: PackAssets, opts: PackOptions = {}): Promise<PackResult> {
  const max = opts.limits?.max ?? PACKAGE_MAX_BYTES, warnAt = opts.limits?.warn ?? PACKAGE_WARN_BYTES
  const now = opts.now ?? new Date()
  const found: { asset: Asset; file: string }[] = []
  const missing: string[] = []
  let total = 0
  for (const id of assetIdsFor(project, opts.schema as ProjectSchema<TDoc> | undefined)) {
    const a = await assets.get(id).catch(() => undefined)
    if (!a) {
      missing.push(id)
      continue
    }
    total += a.content.size
    if (total > max) throw fail('pakke_for_stor')
    found.push({ asset: a, file: `media/${a.id}.${extOfMime(a.content.mime)}` })
  }
  const blobs: Blob[] = []
  const entries: PackageAssetEntry[] = []
  for (const f of found) {
    let b: Blob
    try {
      b = await assets.open(f.asset.id)
    } catch {
      missing.push(f.asset.id)
      continue
    }
    blobs.push(b)
    entries.push({ id: f.asset.id, name: f.asset.name, type: f.asset.content.mime, kind: f.asset.kind, size: b.size, hash: f.asset.content.hash, file: f.file })
  }
  const manifest: PackageManifest = {
    format: PACKAGE_FORMAT,
    formatVersion: PACKAGE_FORMAT_VERSION,
    tool: project.tool,
    schemaVersion: project.schemaVersion,
    createdAt: now.toISOString(),
    project: project as ProjectEnvelope,
    assets: entries,
    external: externalRefsOf(project.doc),
    missing,
  }
  const json = new Blob([JSON.stringify(manifest)], { type: 'application/json' })
  if (json.size > (opts.limits?.manifest ?? MANIFEST_MAX_BYTES)) throw fail('pakke_historikk')
  const bytes = json.size + blobs.reduce((n, b) => n + b.size, 0)
  if (bytes > max) throw fail('pakke_for_stor')
  const zip = new ZipWriter()
  await zip.add('manifest.json', json, now)
  for (let i = 0; i < blobs.length; i++) await zip.add((entries[i] as PackageAssetEntry).file, blobs[i] as Blob, now, { folders: true })
  const blob = new Blob([zip.blob()], { type: PACKAGE_MIME })
  return { blob, fileName: packageFileName(project.name), manifest, bytes: blob.size, warn: blob.size > warnAt }
}

const versionCount = (doc: unknown): number => (isRec(doc) && Array.isArray(doc.versions) ? doc.versions.length : 0)

/** Åpner prosjektet (med migrering og kontroll) og lager pakken. */
export async function exportProjectPackage<TDoc>(
  deps: { projects: Pick<ProjectService, 'open' | 'chunks'>; assets: PackAssets },
  schema: ProjectSchema<TDoc>,
  id: ProjectId,
  opts: Omit<PackOptions, 'schema'> = {},
): Promise<PackResult> {
  // en pakke er en løs kopi: skykobling og lagringsrevisjon hører til originalen
  const { cloud: _cloud, rev: _rev, ...opened } = await deps.projects.open(schema, id)
  const project: ProjectEnvelope<TDoc> = schema.forPackage ? { ...opened, doc: await schema.forPackage(opened.doc, deps.projects.chunks) } : opened
  const r = await packProject(project, deps.assets, { ...opts, schema: schema as ProjectSchema<unknown> })
  return { ...r, versionsLeftOut: versionCount(opened.doc) - versionCount(project.doc) }
}

// ---------- import ----------

export interface ReadPackage {
  manifest: PackageManifest
  /** Filene i arkivet etter sti. */
  entries: Map<string, ZipEntry>
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Leser og kontrollerer manifestet (uten å lese mediene). */
export async function readPackage(file: Blob, opts: { limits?: { max: number } } = {}): Promise<ReadPackage> {
  if (file.size > (opts.limits?.max ?? PACKAGE_MAX_BYTES)) throw fail('pakke_for_stor')
  let list: ZipEntry[]
  try {
    list = await listZip(file)
  } catch (e) {
    throw fail(e instanceof ZipReadError && e.code === 'corrupt' ? 'pakke_skadet' : 'pakke_ikke_zip')
  }
  const entries = new Map(list.map((e) => [e.name, e]))
  const me = entries.get('manifest.json')
  if (!me) throw fail('pakke_ukjent_format')
  if (me.size > MANIFEST_MAX_BYTES) throw fail('pakke_skadet', 'manifest')
  let raw: unknown
  try {
    raw = JSON.parse(await (await readEntry(file, me)).text())
  } catch (e) {
    throw e instanceof ZipReadError ? fail('pakke_skadet') : fail('pakke_ukjent_format')
  }
  if (!isRec(raw) || raw.format !== PACKAGE_FORMAT) throw fail('pakke_ukjent_format')
  if (typeof raw.formatVersion !== 'number' || raw.formatVersion > PACKAGE_FORMAT_VERSION) throw fail('pakke_ny_versjon')
  if (raw.formatVersion !== PACKAGE_FORMAT_VERSION) throw fail('pakke_ukjent_format')
  const p = raw.project
  if (!isRec(p) || p.format !== 'medialab.project' || typeof p.tool !== 'string' || !('doc' in p)) throw fail('pakke_ugyldig_prosjekt')
  if (typeof p.schemaVersion !== 'number' || !Number.isInteger(p.schemaVersion) || p.schemaVersion < 1) throw fail('pakke_ugyldig_prosjekt')
  const assets: PackageAssetEntry[] = []
  for (const a of Array.isArray(raw.assets) ? raw.assets : []) {
    if (!isRec(a) || !isUuid(a.id) || typeof a.file !== 'string') continue
    assets.push({
      id: a.id, file: a.file,
      name: typeof a.name === 'string' ? a.name : 'medium',
      type: typeof a.type === 'string' ? a.type : 'application/octet-stream',
      kind: a.kind === 'video' || a.kind === 'audio' ? a.kind : 'image',
      size: typeof a.size === 'number' ? a.size : 0,
      hash: typeof a.hash === 'string' ? a.hash : '',
    })
  }
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  return {
    manifest: {
      format: PACKAGE_FORMAT, formatVersion: PACKAGE_FORMAT_VERSION,
      tool: typeof raw.tool === 'string' ? raw.tool : p.tool,
      schemaVersion: p.schemaVersion,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
      project: p as unknown as ProjectEnvelope,
      assets, external: strs(raw.external), missing: strs(raw.missing),
    },
    entries,
  }
}

export interface ImportResult<TDoc> {
  project: ProjectEnvelope<TDoc>
  projectId: ProjectId
  /** Referanser som ikke ligger i pakken (Fellesmappe, Dropbox); hentes fra kilden når prosjektet åpnes. */
  external: string[]
  /** Lokale medier som mangler (manglet da pakken ble laget, eller kunne ikke leses/lagres). */
  missing: string[]
  /** Gammel → ny asset-ID der mediet fikk ny ID. */
  remapped: Record<string, string>
}

export interface ImportOptions<TDoc> {
  /** Verktøyet kan tilpasse dokumentet før det lagres (f.eks. en kategori som ikke finnes her). */
  adjust?: (doc: TDoc) => TDoc
  /** Navn på det nye prosjektet (standard: navnet i pakken). */
  name?: string
  limits?: { max: number }
}

/**
 * Leser en `.mlproj`, legger mediene i «Dine medier» og lager et nytt prosjekt (migrert og kontrollert av verktøyets
 * schema via ProjectService). Kaster ServiceError med en av PACKAGE_ERRORS-kodene.
 */
export async function importProjectPackage<TDoc>(
  deps: { projects: Pick<ProjectService, 'create'>; assets: Pick<AssetService, 'register'> },
  schema: ProjectSchema<TDoc>,
  file: Blob,
  opts: ImportOptions<TDoc> = {},
): Promise<ImportResult<TDoc>> {
  const { manifest, entries } = await readPackage(file, opts.limits ? { limits: opts.limits } : {})
  const src = manifest.project
  if (src.tool !== schema.tool || manifest.tool !== schema.tool) throw fail('pakke_feil_verktoy')
  if (src.schemaVersion > schema.version) throw fail('pakke_ny_versjon')
  // kontroller dokumentet før mediene lagres (så en ugyldig pakke ikke etterlater filer)
  let migrated: unknown
  try {
    migrated = migrateDoc(src.doc, src.schemaVersion, schema.version, schema.migrations)
  } catch {
    throw fail('pakke_ugyldig_prosjekt')
  }
  if (!schema.validate(migrated).ok) throw fail('pakke_ugyldig_prosjekt')

  const map = new Map<string, string>()
  const missing = new Set<string>(manifest.missing)
  for (const a of manifest.assets) {
    const e = entries.get(a.file)
    if (!e) {
      missing.add(a.id)
      continue
    }
    let blob: Blob
    try {
      blob = await readEntry(file, e, { type: a.type })
    } catch {
      throw fail('pakke_skadet', a.file)
    }
    try {
      const reg = await deps.assets.register(blob, { name: a.name })
      if (reg.id !== a.id) map.set(a.id, reg.id)
    } catch {
      missing.add(a.id)
    }
  }
  let doc = remapAssetRefs(migrated, map) as TDoc
  const checked = schema.validate(doc)
  if (!checked.ok) throw fail('pakke_ugyldig_prosjekt')
  doc = checked.value
  if (schema.reidentify) doc = schema.reidentify(doc)
  if (opts.adjust) doc = opts.adjust(doc)
  let created: ProjectEnvelope<TDoc>
  try {
    created = await deps.projects.create(schema, opts.name ?? (typeof src.name === 'string' ? src.name : 'Importert prosjekt'), doc, {
      ...(typeof src.createdAt === 'number' && src.createdAt > 0 ? { createdAt: Math.min(src.createdAt, Date.now()) } : {}),
    })
  } catch (e) {
    throw e instanceof ServiceError && e.code === 'invalid_project' ? fail('pakke_ugyldig_prosjekt') : fail('pakke_lagring')
  }
  return {
    project: created,
    projectId: created.id,
    external: [...new Set([...manifest.external, ...externalRefsOf(created.doc)])],
    missing: [...missing],
    remapped: Object.fromEntries(map),
  }
}
