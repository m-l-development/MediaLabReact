import { newId, type AssetId, type ProjectId } from '../../domain/ids'
import { migrateDoc, revOf, validateEnvelope, type Migration, type ProjectCloudLink, type ProjectEnvelope } from '../../domain/project'
import type { ToolId } from '../../domain/tool'
import type { Validation } from '../../domain/validation'
import { createStore, type Store } from '../../shared/lib/store'
import { ServiceError } from '../errors'
import type { ChunkStore } from './chunk-store'
import type { ProjectRepository } from './types'

/** Hvert verktøy beskriver sitt dokumentformat én gang. */
export interface ProjectSchema<TDoc> {
  tool: ToolId
  version: number
  /** `migrations[n]` løfter et dokument fra versjon n til n + 1. */
  migrations: Readonly<Record<number, Migration>>
  validate(doc: unknown): Validation<TDoc>
  /** Alle assets dokumentet bruker (for «i bruk»-kontroll, eksport og opprydding). */
  assetsOf(doc: TDoc): AssetId[]
  /** Nye interne ID-er for en kopi (duplisering, import), så to prosjekter aldri deler dokument-ID. */
  reidentify?(doc: TDoc): TDoc
  /** Dokumentet slik det skal ligge i en prosjektpakke: innhold i egne lagre (versjonsdeler) tas inn i dokumentet. */
  forPackage?(doc: TDoc, chunks: ChunkStore | undefined): Promise<TDoc>
}

/**
 * Lagringen bygde på en eldre revisjon enn den som er lagret (en annen fane eller enhet har lagret i mellomtiden).
 * `current` er det som faktisk er lagret, åpnet som med `open` (migrert og kontrollert); null = prosjektet er slettet.
 * Samme kode som skyens CH050, så samme sammenslåing kan brukes lokalt og i skyen.
 */
export class ProjectConflictError<TDoc = unknown> extends ServiceError {
  readonly current: ProjectEnvelope<TDoc> | null
  constructor(current: ProjectEnvelope<TDoc> | null) {
    super('project_conflict', current ? 'Prosjektet er endret et annet sted.' : 'Prosjektet er slettet et annet sted.')
    this.name = 'ProjectConflictError'
    this.current = current
  }
}

export const isProjectConflict = (e: unknown): e is ProjectConflictError => e instanceof ProjectConflictError

export interface ProjectService {
  revision: Store<number>
  /** Lager for versjonsdeler (F-08), når lagringen har et; ellers ligger versjonene i dokumentet. */
  chunks?: ChunkStore
  create<TDoc>(schema: ProjectSchema<TDoc>, name: string, doc: TDoc, opts?: { legacy?: ProjectEnvelope['legacy']; createdAt?: number }): Promise<ProjectEnvelope<TDoc>>
  open<TDoc>(schema: ProjectSchema<TDoc>, id: ProjectId): Promise<ProjectEnvelope<TDoc>>
  /** Lagrer uten revisjonskontroll (som før). Brukes av verktøy som ikke har tatt i bruk `saveIfRev`. */
  save<TDoc>(schema: ProjectSchema<TDoc>, project: ProjectEnvelope<TDoc>): Promise<ProjectEnvelope<TDoc>>
  /**
   * Lagrer bare hvis lagret revisjon er den prosjektet bygde på (`expectedRev`, standard `project.rev ?? 0`; null =
   * skal ikke finnes, f.eks. gjenoppretting etter sletting). Lest og skrevet i én transaksjon. Gir prosjektet med ny
   * revisjon (forventet + 1, eller 1 når det ikke fantes), ellers `ProjectConflictError` med det som er lagret.
   */
  saveIfRev<TDoc>(schema: ProjectSchema<TDoc>, project: ProjectEnvelope<TDoc>, opts?: { expectedRev?: number | null; cloud?: ProjectCloudLink | null }): Promise<ProjectEnvelope<TDoc>>
  /**
   * Setter (eller fjerner, null) skykoblingen på det som er lagret, uten å endre innhold eller revisjon. Finnes ikke
   * prosjektet, skjer ingenting.
   */
  setCloud(id: ProjectId, cloud: ProjectCloudLink | null): Promise<void>
  list(tool: ToolId): Promise<ProjectEnvelope[]>
  rename(id: ProjectId, name: string): Promise<void>
  duplicate(id: ProjectId, name: string): Promise<ProjectEnvelope>
  remove(id: ProjectId): Promise<void>
  /** Sletter bare hvis lagret revisjon er `expectedRev` (ellers ProjectConflictError med det som er lagret). Finnes ikke = ok. */
  removeIfRev<TDoc>(schema: ProjectSchema<TDoc>, id: ProjectId, expectedRev: number): Promise<void>
  /** Legger prosjektet i papirkurven på enheten, der det kan hentes tilbake i {@link TRASH_DAYS} dager. */
  trash(id: ProjectId): Promise<void>
  /** Som `trash`, men bare hvis lagret revisjon er `expectedRev` (ellers ProjectConflictError). Finnes ikke = ok. */
  trashIfRev<TDoc>(schema: ProjectSchema<TDoc>, id: ProjectId, expectedRev: number): Promise<void>
  /** Prosjektene i papirkurven, sist slettet først (`trashedAt` = når). */
  listTrash(tool: ToolId): Promise<ProjectEnvelope[]>
  /** Henter prosjektet tilbake uendret. → false når det ikke ligger i papirkurven lenger. */
  restore(id: ProjectId): Promise<boolean>
  /** Sletter et prosjekt i papirkurven for godt. */
  purge(id: ProjectId): Promise<void>
}

/** Så lenge ligger et slettet prosjekt i papirkurven (samme tid som i skyen). */
export const TRASH_DAYS = 30
export const purgeAt = (p: Pick<ProjectEnvelope, 'trashedAt'>): number => (p.trashedAt ?? 0) + TRASH_DAYS * 86_400_000

export function createProjectService(repo: ProjectRepository, now: () => number = Date.now): ProjectService {
  const revision = createStore(0)
  const bump = () => revision.set((n) => n + 1)

  function checkDoc<TDoc>(schema: ProjectSchema<TDoc>, doc: unknown): TDoc {
    const r = schema.validate(doc)
    if (!r.ok) throw new ServiceError('invalid_project', r.errors.slice(0, 5).join('; '))
    return r.value
  }

  function prepare<TDoc>(schema: ProjectSchema<TDoc>, p: ProjectEnvelope<TDoc>): ProjectEnvelope<TDoc> {
    const doc = checkDoc(schema, p.doc)
    const next: ProjectEnvelope<TDoc> = { ...p, doc, schemaVersion: schema.version, assets: [...new Set(schema.assetsOf(doc))] }
    const env = validateEnvelope(next)
    if (!env.ok) throw new ServiceError('invalid_project', env.errors.join('; '))
    return next
  }

  async function write<TDoc>(schema: ProjectSchema<TDoc>, p: ProjectEnvelope<TDoc>): Promise<ProjectEnvelope<TDoc>> {
    const next = prepare(schema, p)
    await repo.put(next as ProjectEnvelope)
    bump()
    return next
  }

  /** Lagret prosjekt → slik `open` gir det (kontrollert og migrert i minnet). */
  function opened<TDoc>(schema: ProjectSchema<TDoc>, raw: unknown): ProjectEnvelope<TDoc> {
    const env = validateEnvelope(raw)
    if (!env.ok) throw new ServiceError('invalid_project', env.errors.join('; '))
    if (env.value.tool !== schema.tool) throw new ServiceError('wrong_tool')
    // Migreringen gjøres i minnet; lagres først når brukeren lagrer (originalen er urørt til da).
    const doc = migrateDoc(env.value.doc, env.value.schemaVersion, schema.version, schema.migrations)
    return { ...env.value, schemaVersion: schema.version, doc: checkDoc(schema, doc) }
  }

  return {
    revision,
    ...(repo.chunks ? { chunks: repo.chunks } : {}),

    async create(schema, name, doc, opts = {}) {
      const t = now()
      return write(schema, {
        format: 'medialab.project', formatVersion: 1, id: newId<ProjectId>(), tool: schema.tool,
        schemaVersion: schema.version, name: name.trim() || 'Uten navn', createdAt: opts.createdAt ?? t, updatedAt: t,
        scope: 'personal', doc, assets: [], ...(opts.legacy ? { legacy: opts.legacy } : {}),
      })
    },

    async open(schema, id) {
      const raw = await repo.get(id)
      if (!raw) throw new ServiceError('not_found', 'Prosjektet finnes ikke.')
      return opened(schema, raw)
    },

    async save(schema, project) {
      return write(schema, { ...project, updatedAt: Math.max(now(), project.createdAt) })
    },

    async saveIfRev(schema, project, opts = {}) {
      const expected = opts.expectedRev === undefined ? revOf(project) : opts.expectedRev
      const next = prepare(schema, { ...project, rev: (expected ?? 0) + 1, updatedAt: Math.max(now(), project.createdAt) })
      const r = await repo.putIf(next as ProjectEnvelope, expected, opts.cloud !== undefined ? { cloud: opts.cloud } : {})
      if (!r.ok) throw new ProjectConflictError(r.current ? opened(schema, r.current) : null)
      bump()
      return next
    },

    async setCloud(id, cloud) {
      for (let i = 0; i < 10; i++) {
        const raw = await repo.get(id)
        if (!raw) return
        if ((await repo.putIf(raw, raw.rev ?? 0, { cloud })).ok) {
          bump()
          return
        }
      }
      throw new ServiceError('conflict')
    },

    async list(tool) {
      return (await repo.list(tool)).sort((a, b) => b.updatedAt - a.updatedAt)
    },

    async rename(id, name) {
      const p = await repo.get(id)
      if (!p) throw new ServiceError('not_found')
      await repo.put({ ...p, name: name.trim() || p.name, updatedAt: now() })
      bump()
    },

    async duplicate(id, name) {
      const p = await repo.get(id)
      if (!p) throw new ServiceError('not_found')
      const t = now()
      const copy: ProjectEnvelope = { ...structuredClone(p), id: newId<ProjectId>(), name, createdAt: t, updatedAt: t }
      delete copy.legacy
      // kopien er et nytt prosjekt: egen revisjon fra 0 og ingen skykobling
      delete copy.rev
      delete copy.cloud
      await repo.put(copy)
      bump()
      return copy
    },

    async remove(id) {
      await repo.delete(id)
      bump()
    },

    async removeIfRev(schema, id, expectedRev) {
      const r = await repo.deleteIf(id, expectedRev)
      if (!r.ok) throw new ProjectConflictError(r.current ? opened(schema, r.current) : null)
      bump()
    },

    async trash(id) {
      await repo.trash(id, null, now())
      bump()
    },

    async trashIfRev(schema, id, expectedRev) {
      const r = await repo.trash(id, expectedRev, now())
      if (!r.ok) throw new ProjectConflictError(r.current ? opened(schema, r.current) : null)
      bump()
    },

    async listTrash(tool) {
      return (await repo.listTrash(tool)).sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0))
    },

    async restore(id) {
      const ok = await repo.untrash(id)
      bump()
      return ok
    },

    async purge(id) {
      await repo.purge(id)
      bump()
    },
  }
}
