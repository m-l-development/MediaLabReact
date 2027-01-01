import type { DataAdapter } from './auth/types'
import { ServiceError } from './errors'
import { isPassing } from './retry'

/**
 * Skyprosjekter, deling og versjonshistorikk (supabase/migrations/20261203100000_cloud_projects.sql, endret i bølge 2 S5).
 * Bare prosjektdata (JSON), ikke originalfiler: bildene er referanser (`m:`, `ch:`, `dbx:`, se project-refs.ts).
 *
 * Skyformatet er et skjelett (`doc`, ≤ 1 MB) med innholdsadresserte deler (`parts`, hver ≤ 1 MB, hash = sha256 av teksten).
 * Skjelettet lister alle delene i `doc.parts`; bare deler serveren ikke har, sendes (`parts`). Mangler en del, svarer
 * serveren `parts_missing` (CH058) med listen ({@link missingParts}). Logisk prosjekt ≤ 16 MB.
 *
 * Databasen avgjør all tilgang: eier, personlige roller (Kan se / Kan redigere), rollegruppene «Alle Admin» og «Alle
 * Designere», hele menigheten (bare Kan se, B-16) og Admin for delte prosjekter. Lagring skjer med versjonsnummer –
 * lagring mot en eldre versjon gir `project_conflict` (CH050). Andre koder: `project_too_large` (CH051), `project_limit`
 * (CH052, 200 per bruker), `version_limit` (CH053, 50 navngitte), `keep_limit` (CH059, 30 beskyttede).
 *
 * Kvoter (skjeletter + unike deler + versjonsskjeletter; bildene teller ikke): `cloud_quota_user` (CH054, 25 MB per
 * bruker, papirkurven teller), `cloud_quota_owner` (CH057, eierens kvote er full når en annen lagrer),
 * `cloud_quota_church` (CH055, 60 MB delt per menighet) og `cloud_quota_total` (CH056, vern når databasen er over 420 MB).
 * En automatisk versjon over grensen hoppes over (`quota: true` / `auto_version: false`). Ingenting slettes stille.
 *
 * Sky-UI skal være skjult til {@link CloudProjectsService.probe} gir `available` (migreringen er kjørt og brukeren er
 * innlogget). Uten migreringen (eller med første utkast av A) finnes ikke `cloud_project_head`, og probe gir `unavailable`.
 */
export type CloudTool = 'photo-design' | 'thumbnail-studio' | 'campaign-studio'
export type CloudVersionKind = 'auto' | 'manual'
export type CloudRole = 'owner' | 'editor' | 'viewer' | 'admin'
export type CloudShareRole = 'viewer' | 'editor'
/** Rollegrupper: alle Admin i menigheten, eller alle med Designer-tillatelsen (migrering C). */
export type CloudPrincipal = 'role:church_admin' | 'perm:brand_profile_edit'
export type CloudProbe = 'available' | 'unavailable' | 'offline'

/** Databasens grenser (octet_length av teksten): skjelett, én del og hele prosjektet. */
export const CLOUD_DOC_MAX = 1024 * 1024
export const CLOUD_PART_MAX = 1024 * 1024
export const CLOUD_PROJECT_MAX = 16 * 1024 * 1024
/** Høyst så mange id-er per `head` og hash per `parts_get`. */
export const CLOUD_HEAD_MAX = 200
export const CLOUD_PARTS_GET_MAX = 2000

export interface CloudProjectMeta {
  id: string
  church_id: string | null
  owner: string
  owner_name: string
  /** Innlogget bruker eier prosjektet. */
  mine: boolean
  /** Innlogget brukers rolle (eier ser også egne prosjekter i papirkurven som 'owner'). */
  role: CloudRole | null
  tool: CloudTool
  name: string
  folder: string | null
  /** Delt med hele menigheten. */
  shared: boolean
  share_role: CloudShareRole
  /** Antall personer og rollegrupper i tilgangslisten. */
  member_count: number
  doc_bytes: number
  parts_bytes: number
  version: number
  created_at: string
  updated_at: string
  updated_by_name: string | null
  deleted_at: string | null
  deleted_by_name: string | null
  /** Når prosjektet ryddes fra papirkurven (30 dager etter sletting). */
  purge_at: string | null
}
export interface CloudProject<TDoc = unknown> extends CloudProjectMeta { doc: TDoc; parts: string[] }

export interface CloudVersionMeta {
  id: string
  /** Prosjektets versjon da øyeblikksbildet ble tatt. */
  version: number
  kind: CloudVersionKind
  /** Beskyttet: «Før gjenoppretting» eller det som ble valgt bort i en konflikt. */
  keep: boolean
  name: string | null
  doc_bytes: number
  created_by_name: string | null
  /** Innlogget bruker laget versjonen. */
  mine: boolean
  created_at: string
}
export interface CloudVersion<TDoc = unknown> extends Omit<CloudVersionMeta, 'mine' | 'created_by_name'> { project_id: string; doc: TDoc; parts: string[] }

/** Én del: hash (sha256 heks av teksten, UTF-8) og teksten. */
export interface CloudPart { h: string; d: string }

export interface CloudSaveInput<TDoc = unknown> {
  /** null = nytt prosjekt. */
  id: string | null
  tool: CloudTool
  name: string
  folder?: string | null
  /** Skjelettet; `doc.parts` lister alle delene det bruker. */
  doc: TDoc
  /** Delene serveren ikke har fra før (andre sendes ikke). */
  parts?: CloudPart[]
  /** Versjonen brukeren har sett (null for nytt). */
  expectedVersion: number | null
  /** Menigheten prosjektet hører til. Ved endring betyr null «uendret». */
  churchId?: string | null
  /** La serveren lage en automatisk versjon av forrige tilstand (høyst én per 10 minutter). */
  autoVersion?: boolean
}
export interface CloudSaveResult { id: string; version: number; updated_at: string; parts_bytes?: number; auto_version?: boolean }
export interface CloudVersionSaveResult { id: string | null; version: number | null; kind: CloudVersionKind | null; keep?: boolean; created: boolean; /** Automatisk versjon hoppet over fordi kvoten er nådd. */ quota?: boolean }
export interface CloudRestoreResult { id: string; version: number; updated_at: string; /** «Før gjenoppretting», eller null når nåværende allerede var en versjon. */ kept_version_id: string | null }
/** Billig polling. Prosjekter uten tilgang er utelatt. */
export interface CloudHead { id: string; version: number; updated_at: string; updated_by_name?: string | null; deleted: boolean; deleted_at?: string; deleted_by_name?: string | null }
export interface CloudMember { user_id: string | null; principal: CloudPrincipal | null; name: string | null; role: CloudShareRole; added_at: string }
export type CloudMemberTarget = { userId: string } | { principal: CloudPrincipal }
/** Forbruk og grenser i byte (church_* er null uten menighet). */
export interface CloudUsage { user_bytes: number; user_limit: number; church_bytes: number | null; church_limit: number | null; db_ok?: boolean; trash_bytes?: number }
export interface CloudChurchUsage { owner_name: string; bytes: number; projects: number }
export interface CloudPartsResult { parts: Record<string, string>; missing: string[] }

export interface CloudProjectsService {
  available(): boolean
  /** Er skyprosjektene i bruk? `unavailable` (ingen backend, ikke innlogget, migreringen mangler) skjuler sky-UI. */
  probe(): Promise<CloudProbe>
  /** Egne og prosjekter du har en rolle i (uten innhold), nyeste først. Uten verktøy: alle. `trash`: egen papirkurv. */
  list(tool?: CloudTool, opts?: { trash?: boolean }): Promise<CloudProjectMeta[]>
  /** null når prosjektet ikke finnes, er slettet eller du ikke har tilgang. */
  get<TDoc = unknown>(id: string): Promise<CloudProject<TDoc> | null>
  /** Innholdet i delene (henter i flere kall ved behov). */
  parts(id: string, hashes: string[]): Promise<CloudPartsResult>
  head(ids: string[]): Promise<CloudHead[]>
  save<TDoc = unknown>(input: CloudSaveInput<TDoc>): Promise<CloudSaveResult>
  /** Del med / trekk tilbake fra hele menigheten (eier; Admin kan trekke tilbake). Hele menigheten får bare «Kan se». */
  share(id: string, shared: boolean, role?: CloudShareRole): Promise<CloudProjectMeta>
  members(id: string): Promise<CloudMember[]>
  /** Gi (rolle) eller fjerne (null) tilgang for en person eller rollegruppe (eier; Admin kan fjerne). */
  setMember(id: string, target: CloudMemberTarget, role: CloudShareRole | null): Promise<CloudMember[]>
  /** Fjerne seg selv fra tilgangslisten. */
  leave(id: string): Promise<void>
  /** Gi prosjektet til et aktivt medlem (eier). Forrige eier beholder «Kan redigere». */
  transfer(id: string, toUserId: string): Promise<CloudProjectMeta>
  /** Legg i papirkurven (eieren, eller Admin når prosjektet er delt). */
  remove(id: string): Promise<void>
  /** Gjenopprett fra papirkurven (eieren, innen 30 dager). */
  undelete(id: string): Promise<CloudProjectMeta>
  /** Slett for godt fra papirkurven (eieren). */
  purge(id: string): Promise<void>
  versions(id: string): Promise<CloudVersionMeta[]>
  /** Øyeblikksbilde av det som er lagret nå. `created: false` når en automatisk versjon ikke trengtes. */
  saveVersion(id: string, kind: CloudVersionKind, name?: string | null, opts?: { keep?: boolean }): Promise<CloudVersionSaveResult>
  /** Eier: alle; redigerer: egne navngitte; Admin: delte prosjekter. */
  deleteVersion(versionId: string): Promise<void>
  getVersion<TDoc = unknown>(versionId: string): Promise<CloudVersion<TDoc> | null>
  /**
   * Gjenoppretter en versjon i én transaksjon på serveren. Er nåværende innhold ikke allerede en versjon, tas det vare på
   * som beskyttet versjon «Før gjenoppretting». Ingen versjon slettes. `expectedVersion`: versjonen brukeren har sett (CH050).
   */
  restore(id: string, versionId: string, expectedVersion: number): Promise<CloudRestoreResult>
  /** Brukerens forbruk og grense (og menighetens delte prosjekter når churchId er gitt). */
  usage(churchId?: string | null): Promise<CloudUsage>
  /** Menighetens delte prosjekter per eier (bare Admin). */
  churchUsage(churchId: string): Promise<CloudChurchUsage[]>
}

const enc = new TextEncoder()

/** Omtrentlig størrelse slik databasen teller (jsonb-teksten har mellomrom etter «:» og «,», så den er litt større). */
export function docBytes(doc: unknown): number {
  return enc.encode(JSON.stringify(doc) ?? '').length
}

/** sha256 av teksten (UTF-8) som heks – samme som serverens encode(sha256(convert_to(d, 'UTF8')), 'hex'). */
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** En del klar til sending. */
export async function makePart(text: string): Promise<CloudPart> {
  return { h: await sha256Hex(text), d: text }
}

/** Hash-listen i en `parts_missing`-feil (CH058), ellers tom. */
export function missingParts(e: unknown): string[] {
  if (!(e instanceof ServiceError) || e.code !== 'parts_missing') return []
  return Array.from(new Set(e.message.match(/\b[0-9a-f]{64}\b/g) ?? []))
}

export const CLOUD_FAILED = 'Kunne ikke lagre i skyen. Prøv igjen.'
export const CLOUD_MESSAGES: Record<string, string> = {
  project_conflict: 'Prosjektet er endret på en annen enhet eller av en annen i menigheten. Åpne det på nytt for å se endringene.',
  project_too_large: 'Prosjektet er for stort til å lagres i skyen (over 16 MB, eller én side over 1 MB). Lagre det lokalt i stedet.',
  project_limit: 'Du har nådd grensen på 200 skyprosjekter. Slett noen før du lagrer flere.',
  version_limit: 'Prosjektet har allerede 50 navngitte versjoner. Slett noen du ikke trenger.',
  keep_limit: 'Prosjektet har allerede 30 beskyttede versjoner. Slett noen du ikke trenger.',
  parts_missing: 'Noe av prosjektet ble ikke lastet opp. Prøv igjen.',
  cloud_quota_user: 'Skyprosjektene dine har nådd grensen på 25 MB (papirkurven teller med). Tøm papirkurven, slett versjoner eller gamle prosjekter, eller lagre lokalt.',
  cloud_quota_owner: 'Eierens skykvote er full. Be eieren rydde, eller lagre en kopi.',
  cloud_quota_church: 'Menighetens delte skyprosjekter har nådd grensen på 60 MB. Trekk tilbake delingen av gamle prosjekter, eller lagre lokalt.',
  cloud_quota_total: 'Skylagringen for prosjekter er full. Lagre lokalt, eller arkiver gamle prosjekter som .mlproj og fjern dem fra skyen. Si fra til Admin.',
  forbidden: 'Du har ikke tilgang til prosjektet.',
  not_uploaded: 'Endringene dine er ikke lastet opp ennå. Se statusen for skylagringen, og prøv igjen.',
  newer: 'Prosjektet er lagret med en nyere versjon av MediaLab. Last siden på nytt, og prøv igjen.',
  invalid_project: 'Innholdet i skyen kunne ikke leses. Ingenting er endret på denne enheten.',
  unavailable: 'Skylagring er ikke tilgjengelig.',
  timeout: 'Skylagringen svarer ikke. Prøv igjen.',
  overloaded: 'Mange bruker MediaLab akkurat nå. Prøv igjen om litt.',
  network: 'Ingen forbindelse. Endringene er lagret på denne enheten.',
}

/** Norsk melding for en feil fra skyprosjektene. `ownerName` gir navnet i meldingen om eierens kvote (CH057). */
export function cloudErrorMessage(e: unknown, ctx?: { ownerName?: string | null }): string {
  const code = e instanceof ServiceError ? e.code : ''
  if (code === 'cloud_quota_owner' && ctx?.ownerName) return `Eierens skykvote (${ctx.ownerName}) er full. Be eieren rydde, eller lagre en kopi.`
  return CLOUD_MESSAGES[code] ?? CLOUD_FAILED
}

const absent = (e: unknown) => e instanceof ServiceError && (e.code === 'forbidden' || e.code === 'not_found')
const transient = (e: unknown) => e instanceof ServiceError && (e.code === 'timeout' || isPassing(e))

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
    probe: async () => {
      if (!data) return 'unavailable'
      try {
        // finnes bare i den endrede A; tom liste er gratis. Mangler funksjonen (PGRST202/42883 → not_found) eller
        // brukeren er ikke innlogget (42501 → forbidden), skjules sky-UI.
        await data.rpc('cloud_project_head', { p_ids: [] })
        return 'available'
      } catch (e) {
        return transient(e) ? 'offline' : 'unavailable'
      }
    },
    list: async (tool, opts) =>
      (await db().rpc<CloudProjectMeta[] | null>('cloud_project_list', { p_tool: tool ?? null, p_trash: !!opts?.trash })) ?? [],
    get: <TDoc>(id: string) => orNull(db().rpc<CloudProject<TDoc>>('cloud_project_get', { p_id: id })),
    parts: async (id, hashes) => {
      const out: CloudPartsResult = { parts: {}, missing: [] }
      let todo = Array.from(new Set(hashes))
      while (todo.length) {
        const batch = todo.slice(0, CLOUD_PARTS_GET_MAX)
        const r = await db().rpc<{ parts?: Record<string, string>; rest?: string[]; missing?: string[] }>('cloud_project_parts_get', { p_id: id, p_hashes: batch })
        const got = r.parts ?? {}
        Object.assign(out.parts, got)
        out.missing.push(...(r.missing ?? []))
        const rest = r.rest ?? []
        // serveren gir alltid minst én del når noen finnes; ellers ville løkken aldri slutte
        if (rest.length && !Object.keys(got).length) throw new ServiceError('invalid', 'parts_get gikk ikke videre')
        todo = [...rest, ...todo.slice(CLOUD_PARTS_GET_MAX)]
      }
      return out
    },
    head: async (ids) => {
      const out: CloudHead[] = []
      for (let i = 0; i < ids.length; i += CLOUD_HEAD_MAX) {
        out.push(...((await db().rpc<CloudHead[] | null>('cloud_project_head', { p_ids: ids.slice(i, i + CLOUD_HEAD_MAX) })) ?? []))
      }
      return out
    },
    save: async (input) => {
      const name = input.name.trim().slice(0, 120)
      if (!name) throw new ServiceError('invalid')
      if (docBytes(input.doc) > CLOUD_DOC_MAX) throw new ServiceError('project_too_large')
      const parts = input.parts ?? []
      if (parts.some((p) => enc.encode(p.d).length > CLOUD_PART_MAX)) throw new ServiceError('project_too_large')
      return db().rpc<CloudSaveResult>('cloud_project_save', {
        p_id: input.id, p_tool: input.tool, p_name: name, p_folder: input.folder?.trim().slice(0, 120) || null,
        p_doc: input.doc, p_parts: parts, p_expected_version: input.expectedVersion, p_church: input.churchId ?? null,
        p_auto_version: !!input.autoVersion,
      })
    },
    share: (id, shared, role = 'viewer') => db().rpc<CloudProjectMeta>('cloud_project_share', { p_id: id, p_shared: shared, p_role: role }),
    members: async (id) => (await db().rpc<CloudMember[] | null>('cloud_project_members', { p_id: id })) ?? [],
    setMember: async (id, target, role) =>
      (await db().rpc<CloudMember[] | null>('cloud_project_member_set', {
        p_id: id, p_user: 'userId' in target ? target.userId : null, p_principal: 'principal' in target ? target.principal : null, p_role: role,
      })) ?? [],
    leave: async (id) => void (await db().rpc('cloud_project_leave', { p_id: id })),
    transfer: (id, toUserId) => db().rpc<CloudProjectMeta>('cloud_project_transfer', { p_id: id, p_to: toUserId }),
    remove: async (id) => void (await db().rpc('cloud_project_delete', { p_id: id })),
    undelete: (id) => db().rpc<CloudProjectMeta>('cloud_project_undelete', { p_id: id }),
    purge: async (id) => void (await db().rpc('cloud_project_purge', { p_id: id })),
    versions: async (id) => (await db().rpc<CloudVersionMeta[] | null>('cloud_project_versions', { p_id: id })) ?? [],
    saveVersion: (id, kind, name, opts) =>
      db().rpc<CloudVersionSaveResult>('cloud_project_version_save', { p_id: id, p_kind: kind, p_name: name?.trim().slice(0, 120) || null, p_keep: !!opts?.keep }),
    deleteVersion: async (versionId) => void (await db().rpc('cloud_project_version_delete', { p_vid: versionId })),
    getVersion: <TDoc>(versionId: string) => orNull(db().rpc<CloudVersion<TDoc>>('cloud_project_version_get', { p_vid: versionId })),
    restore: (id, versionId, expectedVersion) =>
      db().rpc<CloudRestoreResult>('cloud_project_restore', { p_id: id, p_vid: versionId, p_expected_version: expectedVersion }),
    usage: (churchId) => db().rpc<CloudUsage>('cloud_project_usage', { p_church: churchId ?? null }),
    churchUsage: async (churchId) => (await db().rpc<CloudChurchUsage[] | null>('cloud_project_church_usage', { p_church: churchId })) ?? [],
  }
  return svc
}
