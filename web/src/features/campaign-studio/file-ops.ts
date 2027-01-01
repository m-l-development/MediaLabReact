import type { ProjectId } from '../../domain/ids'
import type { AssetService } from '../../services/assets/asset-service'
import { cloudErrorMessage } from '../../services/cloud-projects'
import { ServiceError } from '../../services/errors'
import type { ProjectService } from '../../services/projects/project-service'
import { exportProjectPackage, importProjectPackage, PACKAGE_EXT } from '../../services/projects/package'
import { bundle, each, type OpResult } from '../file-browser/ops'
import type { Trashed } from '../file-browser/trash'
import type { CampaignCloud } from './cloud'
import type { CampaignController } from './controller'
import { deletePlan, type FileRow } from './files'
import { CAMPAIGN_SCHEMA } from './model'

/** Handlingene i filoversikten, én kampanje om gangen. En som feiler, stopper ikke de andre, og ingenting går tapt. */
export class CampaignFileOps {
  private c: CampaignController
  private cloud: CampaignCloud | null

  constructor(c: CampaignController, cloud: CampaignCloud | null) {
    this.c = c
    this.cloud = cloud
  }

  /** Kampanjen på denne enheten; ligger den bare i skyen, hentes den først. */
  async here(r: FileRow): Promise<ProjectId> {
    if (r.local) return r.local.id as ProjectId
    if (!this.cloud || !r.cloud) throw new Error('not_found')
    return this.cloud.sync.fetch(r.cloud.id)
  }

  private async push(id: ProjectId, linked: boolean): Promise<void> {
    // uten nett ligger endringen her og lastes opp senere (pushPending)
    if (linked && this.cloud?.s.on) await this.cloud.sync.sync(id)
  }

  /** Navn, mappe eller kategori. Mappen hører til eieren, så delte kampanjer flyttes ikke. */
  organize(rows: readonly FileRow[], p: { name?: string; folder?: string | null; cat?: string | null }): Promise<OpResult> {
    return each(rows, async (r) => {
      if (p.folder !== undefined && r.shared) return false
      if ((r.cloud?.role ?? r.local?.role) === 'viewer') return false
      const id = await this.here(r)
      await this.c.organize(id, p)
      await this.push(id, !!r.cloud || !!r.local?.cloud)
      return true
    })
  }

  duplicate(rows: readonly FileRow[], folder?: string | null): Promise<OpResult> {
    return each(rows, async (r) => {
      const id = await this.c.duplicate(await this.here(r))
      const f = folder !== undefined ? folder : r.shared ? null : undefined
      if (f !== undefined) await this.c.organize(id, { folder: f })
    })
  }

  upload(rows: readonly FileRow[], churchId: string | null): Promise<OpResult> {
    return each(rows, async (r) => {
      if (r.cloud || r.local?.cloud || !r.local || !this.cloud) return false
      await this.cloud.sync.create(r.local.id as ProjectId, churchId)
      return true
    })
  }

  /** Se deletePlan. En kampanje som ligger i skyen, fjernes bare herfra når skyen bekrefter at alt er lastet opp. */
  async remove(rows: readonly FileRow[]): Promise<OpResult> {
    const p = deletePlan(rows, !!this.cloud?.s.on)
    const skip = new Set(p.skip), gone = new Set(p.gone), trash = new Set(p.trash)
    return each(rows, async (r) => {
      if (skip.has(r)) return false
      const id = r.local?.id as ProjectId | undefined
      if (gone.has(r)) {
        // skykoblingen beholdes, så kampanjen kan hentes tilbake hel
        if (id) await this.c.remove(id)
        return true
      }
      const cid = r.cloud?.id ?? ''
      if (id && !(await this.cloud?.sync.safeToDrop(id))) return false
      if (trash.has(r)) await this.cloud?.svc.remove(cid)
      if (id) await this.c.remove(id, true)
      await this.cloud?.sync.forget(cid)
      return true
    })
  }

  /** Bare kopien her fjernes, når skyen har alt. */
  dropLocal(rows: readonly FileRow[]): Promise<OpResult> {
    return each(rows, async (r) => {
      const id = r.local?.id as ProjectId | undefined
      if (!id || !r.cloud || !(await this.cloud?.sync.safeToDrop(id))) return false
      await this.c.remove(id, true)
      await this.cloud?.sync.forget(r.cloud.id)
      return true
    })
  }

  restore(rows: readonly FileRow[]): Promise<OpResult> {
    return each(rows, async (r) => {
      if (!r.here) return void (await this.cloud?.svc.undelete(r.key))
      return this.c.untrash(r.here)
    })
  }

  purge(rows: readonly FileRow[], local: (p: Trashed) => Promise<void>): Promise<OpResult> {
    return each(rows, (r) => (r.here ? local(r.here) : this.cloud?.svc.purge(r.key)) ?? Promise.resolve())
  }

  /** Rydder synkroniseringsdata når en kampanje er slettet for godt herfra (og ingen annen kopi her er koblet til den). */
  async cleanup(p: Trashed, projects: ProjectService): Promise<void> {
    const id = p.cloud?.id
    if (!id) return
    const rest = [...(await projects.list('campaign-studio')), ...(await projects.listTrash('campaign-studio'))]
    if (!rest.some((x) => x.cloud?.id === id)) await this.cloud?.sync.forget(id)
  }

  /** Én prosjektfil som den er, flere som én ZIP. */
  async pack(rows: readonly FileRow[], deps: { projects: ProjectService; assets: AssetService }): Promise<{ blob: Blob; name: string; r: OpResult }> {
    const files: { name: string; blob: Blob }[] = []
    const r = await each(rows, async (x) => {
      const p = await exportProjectPackage(deps, CAMPAIGN_SCHEMA, await this.here(x))
      files.push({ name: p.fileName, blob: p.blob })
    })
    return { ...(await bundle(files, 'kampanjer.zip')), r }
  }

  /** Prosjektfiler sluppet fra maskinen. Andre filer røres ikke. */
  async importFiles(files: readonly File[], folder: string | null, deps: { projects: ProjectService; assets: AssetService }): Promise<OpResult & { other: number }> {
    const mine = files.filter((f) => f.name.toLowerCase().endsWith(PACKAGE_EXT))
    const out = { ok: 0, kept: [] as string[], error: null as unknown, other: files.length - mine.length }
    for (const f of mine) {
      try {
        await importProjectPackage(deps, CAMPAIGN_SCHEMA, f, { adjust: (d) => ({ ...d, folder }) })
        out.ok++
      } catch (e) {
        out.kept.push(f.name)
        out.error ??= e
      }
    }
    await this.c.refresh()
    return out
  }
}
export const opError = (e: unknown): string => (e instanceof ServiceError ? cloudErrorMessage(e) : 'Kunne ikke lagre. Prøv igjen.')
