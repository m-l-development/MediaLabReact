import { isUuid, type AssetId, type ProjectId } from '../../domain/ids'
import { revOf, type ProjectEnvelope } from '../../domain/project'
import type { Validation } from '../../domain/validation'
import { isProjectConflict, type ProjectSchema, type ProjectService } from '../../services/projects/project-service'
import { normalize, totalDur, uid, type Project } from './engine/model'

/** Lagret prosjekt: tidslinjen i samme format som dagens app (med miniatyr). */
export interface MdStored { project: Project }

/** Et prosjekt i oversikten. */
export interface MdEntry { id: string; name: string; fmt: string; w: number; h: number; dur: number; updated: number; thumb: string; docId: string }

/** Mediefiler i et prosjekt har ID-en `m-<AssetId>` (felles mediebibliotek). */
export const mediaIdOf = (asset: AssetId): string => `m-${asset}`
export function assetOf(mediaId: string): AssetId | null {
  const id = mediaId.startsWith('m-') ? mediaId.slice(2) : ''
  return isUuid(id) ? (id as AssetId) : null
}
export const assetIdsOf = (p: Project): AssetId[] => p.media.map((m) => assetOf(m.id)).filter((x): x is AssetId => !!x)

export const PROJECT_SCHEMA: ProjectSchema<MdStored> = {
  tool: 'motion-design',
  version: 1,
  migrations: {},
  validate(input: unknown): Validation<MdStored> {
    try {
      const p = (input as { project?: unknown } | null)?.project
      return { ok: true, value: { project: normalize(p) } }
    } catch {
      return { ok: false, errors: ['motion: ugyldig prosjekt'] }
    }
  },
  assetsOf: (s) => assetIdsOf(s.project),
}

/** Innholdet uten det som endres ved hver lagring (miniatyr og tid): er to versjoner egentlig like? */
const contentOf = (p: Project): string => JSON.stringify({ ...p, thumb: '', updated: 0 })

/** Prosjektene i brukerens database (verktøy `motion-design`). */
export class MdRepo {
  private projects: ProjectService
  private envs = new Map<string, ProjectEnvelope<MdStored>>()
  /** Mine endringer kolliderte med en annen fanes lagring og ligger i denne kopien (leses én gang med takeCopy). */
  private copy: { id: string; docId: string; name: string } | null = null

  constructor(projects: ProjectService) {
    this.projects = projects
  }

  async list(): Promise<MdEntry[]> {
    const rows = await this.projects.list('motion-design')
    const out: MdEntry[] = []
    for (const r of rows) {
      try {
        const env = await this.projects.open(PROJECT_SCHEMA, r.id)
        // grunnlaget for et åpent prosjekt byttes ikke ut av listen (den kan være nyere enn det editoren bygde på)
        if (!this.envs.has(env.id)) this.envs.set(env.id, env)
        const p = env.doc.project
        out.push({ id: env.id, name: env.name, fmt: p.fmt, w: p.w, h: p.h, dur: totalDur(p), updated: env.updatedAt, thumb: p.thumb, docId: p.id })
      } catch {
        // et prosjekt som ikke kan leses, hoppes over (originalen blir liggende)
      }
    }
    return out.sort((a, b) => b.updated - a.updated)
  }

  async open(id: string): Promise<Project> {
    // alltid det som er lagret nå (en annen fane kan ha lagret siden listen ble laget)
    const env = await this.projects.open(PROJECT_SCHEMA, id as ProjectId)
    this.envs.set(env.id, env)
    return structuredClone(env.doc.project)
  }

  /** Det lagrede prosjektet bare for visning: grunnlaget for neste lagring røres ikke. */
  async peek(id: string): Promise<Project> {
    return structuredClone((await this.projects.open(PROJECT_SCHEMA, id as ProjectId)).doc.project)
  }

  /** Revisjonen denne fanen sist leste eller lagret. */
  revOf(id: string): number | null {
    const e = this.envs.get(id)
    return e ? revOf(e) : null
  }

  /**
   * Har en annen fane lagret prosjektet siden det ble lest eller lagret her? Grunnlaget for neste lagring endres først med
   * `adopt` (→ false når denne fanen har lagret i mellomtiden).
   */
  async newer(id: string): Promise<{ project: Project; adopt: () => boolean } | null> {
    const mine = this.envs.get(id)
    if (!mine) return null
    const now = await this.projects.open(PROJECT_SCHEMA, id as ProjectId).catch(() => null)
    if (!now || revOf(now) === revOf(mine)) return null
    return {
      project: structuredClone(now.doc.project),
      adopt: () => {
        if (this.envs.get(id) !== mine) return false
        this.envs.set(id, now)
        return true
      },
    }
  }

  takeCopy(): { id: string; docId: string; name: string } | null {
    const c = this.copy
    this.copy = null
    return c
  }

  /**
   * Lagrer (oppretter første gang). → prosjektets ID. Har en annen fane lagret imellom, skrives ingenting over: mine
   * endringer blir et eget prosjekt («… (min versjon)»), og editoren fortsetter der (takeCopy).
   */
  async save(projectId: string | null, p: Project, opts: { legacy?: { source: string; id: string }; createdAt?: number } = {}): Promise<string> {
    const env = projectId ? this.envs.get(projectId) : undefined
    if (env) {
      const next = { ...env, name: p.name || 'Uten navn', doc: { project: p } }
      try {
        return this.keep(await this.projects.saveIfRev(PROJECT_SCHEMA, next, { expectedRev: revOf(env) }))
      } catch (e) {
        if (!isProjectConflict(e)) throw e
        const theirs = e.current as ProjectEnvelope<MdStored> | null
        // slettet i en annen fane: lagres på nytt. Samme innhold: bygger videre på det nyeste.
        if (!theirs) return this.keep(await this.projects.saveIfRev(PROJECT_SCHEMA, next, { expectedRev: null }))
        if (contentOf(theirs.doc.project) === contentOf(p) || contentOf(theirs.doc.project) === contentOf(env.doc.project)) {
          return this.keep(await this.projects.saveIfRev(PROJECT_SCHEMA, next, { expectedRev: revOf(theirs) }))
        }
        const name = `${p.name || 'Uten navn'} (min versjon)`
        const mine = { ...p, id: uid('p'), name }
        const made = await this.projects.create(PROJECT_SCHEMA, name, { project: mine })
        this.envs.set(theirs.id, theirs)
        this.copy = { id: made.id, docId: mine.id, name }
        return this.keep(made)
      }
    }
    const created = await this.projects.create(PROJECT_SCHEMA, p.name || 'Uten navn', { project: p }, { ...(opts.legacy ? { legacy: opts.legacy } : {}), ...(opts.createdAt ? { createdAt: opts.createdAt } : {}) })
    this.envs.set(created.id, created)
    return created.id
  }

  private keep(env: ProjectEnvelope<MdStored>): string {
    this.envs.set(env.id, env)
    return env.id
  }

  /** Til papirkurven på enheten. */
  async remove(id: string): Promise<void> {
    await this.projects.trash(id as ProjectId)
    this.envs.delete(id)
  }

  /** Prosjektet som ble laget fra et prosjekt i dagens app med denne ID-en. */
  findLegacy(id: string): string | null {
    for (const e of this.envs.values()) if (e.legacy?.source === 'motiondesign' && e.legacy.id === id) return e.id
    return null
  }

  /** Prosjektet med dette dokument-ID-et (f.eks. ved åpning av samme prosjektmappe igjen). */
  findDoc(docId: string): string | null {
    for (const e of this.envs.values()) if (e.doc.project.id === docId) return e.id
    return null
  }
}
