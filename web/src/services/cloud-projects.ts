import type { DataAdapter } from './auth/types'
import { ServiceError } from './errors'

/**
 * Skyprosjekter og versjonshistorikk (fase 2, L7; supabase/migrations/20261203100000_cloud_projects.sql).
 * Bare prosjektdata (JSON, ≤ 2 MB), ikke originalfiler: bildene er referanser (`m:`, `ch:`, `dbx:`, se project-refs.ts).
 *
 * Databasen avgjør alt: eier, eller aktive medlemmer når prosjektet er delt med menigheten (Menighetsbrukeren er et vanlig
 * medlem). Lagring skjer med versjonsnummer – lagring mot en eldre versjon gir `project_conflict` (CH050), så en eldre
 * kopi aldri overskriver en nyere. Andre koder: `project_too_large` (CH051), `project_limit` (CH052, 200 per bruker),
 * `version_limit` (CH053, 50 navngitte versjoner). Automatiske versjoner: høyst én per 10 minutter, de 20 nyeste beholdes.
 *
 * Kvoter (summen av octet_length(doc::text) i prosjekter og versjoner; bildene er referanser og teller ikke):
 * `cloud_quota_user` (CH054, 25 MB per bruker), `cloud_quota_church` (CH055, 100 MB delt per menighet) og
 * `cloud_quota_total` (CH056, 200 MB for alle). En automatisk versjon over grensen hoppes over (`quota: true`).
 */
export type CloudTool = 'photo-design' | 'thumbnail-studio' | 'campaign-studio'
export type CloudVersionKind = 'auto' | 'manual'

/** Databasens grense for innholdet (octet_length(doc::text)). */
export const CLOUD_DOC_MAX = 2 * 1024 * 1024

export interface CloudProjectMeta {
  id: string
  church_id: string | null
  owner: string
  owner_name: string
  /** Innlogget bruker eier prosjektet. */
  mine: boolean
  tool: CloudTool
  name: string
  folder: string | null
  shared: boolean
  doc_bytes: number
  version: number
  created_at: string
  updated_at: string
}
export interface CloudProject<TDoc = unknown> extends CloudProjectMeta { doc: TDoc }

export interface CloudVersionMeta {
  id: string
  /** Prosjektets versjon da øyeblikksbildet ble tatt. */
  version: number
  kind: CloudVersionKind
  name: string | null
  doc_bytes: number
  created_by_name: string | null
  created_at: string
}
export interface CloudVersion<TDoc = unknown> extends CloudVersionMeta { project_id: string; doc: TDoc }

export interface CloudSaveInput<TDoc = unknown> {
  /** null = nytt prosjekt. */
  id: string | null
  tool: CloudTool
  name: string
  folder?: string | null
  doc: TDoc
  /** Versjonen brukeren har sett (null for nytt). */
  expectedVersion: number | null
  /** Menigheten prosjektet hører til. Ved endring betyr null «uendret». */
  churchId?: string | null
}
export interface CloudSaveResult { id: string; version: number; updated_at: string }
export interface CloudVersionSaveResult { id: string | null; version: number | null; kind: CloudVersionKind | null; created: boolean; /** Automatisk versjon hoppet over fordi kvoten er nådd. */ quota?: boolean }
/** Forbruk og grenser i byte (church_* er null uten menighet). */
export interface CloudUsage { user_bytes: number; user_limit: number; church_bytes: number | null; church_limit: number | null }

export interface CloudProjectsService {
  available(): boolean
  /** Egne og delte i dine menigheter (uten innhold), nyeste først. Uten verktøy: alle. */
  list(tool?: CloudTool): Promise<CloudProjectMeta[]>
  /** null når prosjektet ikke finnes, er slettet eller du ikke har tilgang. */
  get<TDoc = unknown>(id: string): Promise<CloudProject<TDoc> | null>
  save<TDoc = unknown>(input: CloudSaveInput<TDoc>): Promise<CloudSaveResult>
  /** Del med / trekk tilbake fra menigheten (bare eieren). */
  share(id: string, shared: boolean): Promise<CloudProjectMeta>
  /** Myk sletting (eieren, eller Admin når prosjektet er delt). */
  remove(id: string): Promise<void>
  versions(id: string): Promise<CloudVersionMeta[]>
  /** Øyeblikksbilde av det som er lagret nå. `created: false` når en automatisk versjon ikke trengtes. */
  saveVersion(id: string, kind: CloudVersionKind, name?: string | null): Promise<CloudVersionSaveResult>
  getVersion<TDoc = unknown>(versionId: string): Promise<CloudVersion<TDoc> | null>
  /** Brukerens forbruk og grense (og menighetens delte prosjekter når churchId er gitt). */
  usage(churchId?: string | null): Promise<CloudUsage>
  /**
   * Gjenoppretter en versjon som ny versjon av prosjektet (ingenting slettes). Er nåværende innhold ikke allerede en
   * versjon, tas det først vare på som navngitt versjon «Før gjenoppretting» (eller automatisk hvis 50-grensen er nådd).
   */
  restore(id: string, versionId: string): Promise<CloudSaveResult>
}

/** Omtrentlig størrelse slik databasen teller (jsonb-teksten har mellomrom etter «:» og «,», så den er litt større). */
export function docBytes(doc: unknown): number {
  return new TextEncoder().encode(JSON.stringify(doc) ?? '').length
}

const MESSAGES: Record<string, string> = {
  project_conflict: 'Prosjektet er endret på en annen enhet eller av en annen i menigheten. Åpne det på nytt for å se endringene.',
  project_too_large: 'Prosjektet er for stort til å lagres i skyen (over 2 MB). Lagre det lokalt i stedet.',
  project_limit: 'Du har nådd grensen på 200 skyprosjekter. Slett noen før du lagrer flere.',
  version_limit: 'Prosjektet har allerede 50 navngitte versjoner.',
  cloud_quota_user: 'Skyprosjektene dine har nådd grensen på 25 MB. Slett gamle prosjekter eller navngitte versjoner, eller lagre lokalt.',
  cloud_quota_church: 'Menighetens delte skyprosjekter har nådd grensen på 100 MB. Trekk tilbake delingen av gamle prosjekter, eller lagre lokalt.',
  cloud_quota_total: 'Skylagringen for prosjekter er full. Lagre lokalt, og si fra til Admin.',
  forbidden: 'Du har ikke tilgang til prosjektet.',
  unavailable: 'Skylagring er ikke tilgjengelig.',
  timeout: 'Skylagringen svarer ikke. Prøv igjen.',
}

/** Norsk melding for en feil fra skyprosjektene. */
export function cloudErrorMessage(e: unknown): string {
  const code = e instanceof ServiceError ? e.code : ''
  return MESSAGES[code] ?? 'Kunne ikke lagre i skyen. Prøv igjen.'
}

const absent = (e: unknown) => e instanceof ServiceError && (e.code === 'forbidden' || e.code === 'not_found')

export function createCloudProjectsService(data: DataAdapter | null): CloudProjectsService {
  const db = () => {
    if (!data) throw new ServiceError('unavailable')
    return data
  }
  const orNull = async <T>(p: Promise<T>): Promise<T | null> => {
    try {
      return (await p) ?? null
    } catch (e) {
      if (absent(e)) return null
      throw e
    }
  }
  const svc: CloudProjectsService = {
    available: () => !!data,
    list: async (tool) => (await db().rpc<CloudProjectMeta[] | null>('cloud_project_list', { p_tool: tool ?? null })) ?? [],
    get: <TDoc>(id: string) => orNull(db().rpc<CloudProject<TDoc>>('cloud_project_get', { p_id: id })),
    save: async (input) => {
      const name = input.name.trim().slice(0, 120)
      if (!name) throw new ServiceError('invalid')
      if (docBytes(input.doc) > CLOUD_DOC_MAX) throw new ServiceError('project_too_large')
      return db().rpc<CloudSaveResult>('cloud_project_save', {
        p_id: input.id, p_tool: input.tool, p_name: name, p_folder: input.folder?.trim().slice(0, 120) || null,
        p_doc: input.doc, p_expected_version: input.expectedVersion, p_church: input.churchId ?? null,
      })
    },
    share: (id, shared) => db().rpc<CloudProjectMeta>('cloud_project_share', { p_id: id, p_shared: shared }),
    remove: async (id) => void (await db().rpc('cloud_project_delete', { p_id: id })),
    versions: async (id) => (await db().rpc<CloudVersionMeta[] | null>('cloud_project_versions', { p_id: id })) ?? [],
    saveVersion: (id, kind, name) =>
      db().rpc<CloudVersionSaveResult>('cloud_project_version_save', { p_id: id, p_kind: kind, p_name: name?.trim().slice(0, 120) || null }),
    getVersion: <TDoc>(versionId: string) => orNull(db().rpc<CloudVersion<TDoc>>('cloud_project_version_get', { p_vid: versionId })),
    usage: (churchId) => db().rpc<CloudUsage>('cloud_project_usage', { p_church: churchId ?? null }),
    restore: async (id, versionId) => {
      const [cur, v] = await Promise.all([svc.get(id), svc.getVersion(versionId)])
      if (!cur || !v || v.project_id !== id) throw new ServiceError('not_found')
      const kept = (await svc.versions(id)).some((x) => x.version === cur.version)
      if (!kept) {
        try {
          await svc.saveVersion(id, 'manual', 'Før gjenoppretting')
        } catch (e) {
          if (!(e instanceof ServiceError) || e.code !== 'version_limit') throw e
          if (!(await svc.saveVersion(id, 'auto')).created) throw e
        }
      }
      return svc.save({ id, tool: cur.tool, name: cur.name, folder: cur.folder, doc: v.doc, expectedVersion: cur.version })
    },
  }
  return svc
}
