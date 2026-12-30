import type { AssetId, ProjectId } from '../../domain/ids'
import type { ProjectCloudLink, ProjectEnvelope } from '../../domain/project'
import type { ToolId } from '../../domain/tool'
import type { ChunkStore } from './chunk-store'

/** Resultatet av en betinget skriving: skrevet, eller konflikt med det som faktisk er lagret (mangler = slettet). */
export type PutIfResult = { ok: true } | { ok: false; current: ProjectEnvelope | undefined }

export interface PutIfOptions {
  /** Ny skykobling (null = fjern koblingen). Mangler = behold den som er lagret. */
  cloud?: ProjectCloudLink | null
}

export interface ProjectRepository {
  put(project: ProjectEnvelope): Promise<void>
  /**
   * Sammenlign-og-skriv i én transaksjon: skriver `project` bare hvis lagret revisjon (`rev`, mangler = 0) er
   * `expectedRev`. `expectedRev = null` betyr at prosjektet ikke skal finnes (ny eller gjenopprettet etter sletting).
   * Kalleren setter selv `project.rev`. Skykoblingen eies av synkroniseringen: uten `opts.cloud` beholdes den som er
   * lagret (se {@link withCloud}), så en fane med en eldre kopi i minnet aldri skriver den tilbake.
   */
  putIf(project: ProjectEnvelope, expectedRev: number | null, opts?: PutIfOptions): Promise<PutIfResult>
  get(id: ProjectId): Promise<ProjectEnvelope | undefined>
  list(tool?: ToolId): Promise<ProjectEnvelope[]>
  delete(id: ProjectId): Promise<void>
  /** Sletter i én transaksjon bare hvis lagret revisjon er `expectedRev`; finnes ikke = ok. */
  deleteIf(id: ProjectId, expectedRev: number): Promise<PutIfResult>
  /** Prosjekter som refererer til et asset (indeksert på `assets`). */
  usedBy(assetId: AssetId): Promise<ProjectId[]>
  /** Lager for versjonsdeler (F-08); mangler = versjonene ligger i dokumentet som før. */
  chunks?: ChunkStore
}

/** Regelen for `putIf` (felles for alle lagre, så de oppfører seg likt). */
export function revMatches(current: ProjectEnvelope | undefined, expectedRev: number | null): boolean {
  return expectedRev === null ? !current : !!current && (current.rev ?? 0) === expectedRev
}

/** Prosjektet slik det skal lagres av `putIf`, med riktig skykobling (felles for alle lagre). */
export function withCloud(project: ProjectEnvelope, current: ProjectEnvelope | undefined, opts?: PutIfOptions): ProjectEnvelope {
  const cloud = opts?.cloud !== undefined ? opts.cloud : (current?.cloud ?? project.cloud)
  const { cloud: _old, ...rest } = project
  return cloud ? { ...rest, cloud } : rest
}
