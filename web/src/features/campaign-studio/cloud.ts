import type { ProjectId } from '../../domain/ids'
import { cloudErrorMessage, type CloudProjectMeta, type CloudProjectsService, type CloudUsage } from '../../services/cloud-projects'
import { ServiceError } from '../../services/errors'
import { roleCanEdit, type CloudMedia, type CloudSync, type MergeChoice, type SyncResult } from '../../services/projects/cloud-sync'
import type { ProjectCloudLink } from '../../domain/project'
import { createStore, type Store } from '../../shared/lib/store'
import type { CampaignController } from './controller'
import type { Conflict } from './merge'
import type { Campaign } from './model'

/**
 * Skyprosjekter i Campaign: når den åpne kampanjen synkroniseres, og det skjermene viser. Selve synkroniseringen ligger i
 * services/projects/cloud-sync.ts. Kampanjen lagres alltid lokalt først; skyen lastes opp litt etter.
 */
export type CloudStatus = 'none' | 'waiting' | 'saving' | 'synced' | 'offline' | 'busy' | 'error' | 'conflict' | 'deleted' | 'lost' | 'newer'

/** Skylisten, og skyprosjektene som var koblet til en kampanje her da den ble hentet. */
export interface CloudList { list: CloudProjectMeta[]; asked: string[] }

export interface CloudState {
  /** Vises skyfunksjonene? (Migreringen er kjørt, brukeren er innlogget, og de er slått på.) */
  on: boolean
  link: ProjectCloudLink | null
  status: CloudStatus
  error: string
  /** Den som sist endret eller slettet i skyen. */
  by: string | null
  conflicts: Conflict[]
  /** Bilder som mangler på denne enheten, og hvor mange som bare finnes her. */
  missing: { ref: string; entry: CloudMedia | null }[]
  localOnly: number
  /** En handling brukeren startet, pågår. */
  busy: boolean
  list: CloudProjectMeta[] | null
  /** Se CloudList. */
  asked: string[]
  trash: CloudProjectMeta[] | null
  usage: CloudUsage | null
  listError: string
}

/** Ventetid etter en lokal lagring før opplasting, og hvor ofte den åpne kampanjen sjekkes. */
const PUSH_AFTER = 4000
const POLL = 60_000
const EMPTY: Partial<CloudState> = { link: null, status: 'none', error: '', by: null, conflicts: [], missing: [], localOnly: 0 }

export class CampaignCloud {
  readonly state: Store<CloudState>
  readonly svc: CloudProjectsService
  readonly sync: CloudSync<Campaign, Conflict>
  private c: CampaignController
  private id: ProjectId | null = null
  private pushT: ReturnType<typeof setTimeout> | undefined
  private pollT: ReturnType<typeof setInterval> | undefined
  private alive = true
  private asks = 0
  private answered = 0
  private onMedia: (() => void) | null = null

  constructor(c: CampaignController, svc: CloudProjectsService, sync: CloudSync<Campaign, Conflict>) {
    this.c = c
    this.svc = svc
    this.sync = sync
    this.state = createStore<CloudState>({ on: false, link: null, status: 'none', error: '', by: null, conflicts: [], missing: [], localOnly: 0, busy: false, list: null, asked: [], trash: null, usage: null, listError: '' })
  }

  get s(): CloudState {
    return this.state.get()
  }
  private set(p: Partial<CloudState>): void {
    if (this.alive) this.state.set((s) => ({ ...s, ...p }))
  }

  /** Kalles når bilder er kommet på plass (forhåndsvisningene leser dem på nytt). */
  setMediaListener(fn: (() => void) | null): void {
    this.onMedia = fn
  }

  /** Starter når tjenesten svarer. Uten nett prøves det igjen når nettet er tilbake. */
  async start(): Promise<void> {
    this.alive = true
    window.addEventListener('online', this.wake)
    window.addEventListener('focus', this.wake)
    document.addEventListener('visibilitychange', this.onHide)
    this.pollT = setInterval(() => {
      if (document.visibilityState !== 'hidden') void this.run()
    }, POLL)
    this.c.onSaved = (id) => this.changed(id)
    await this.probe()
  }

  private async probe(): Promise<void> {
    const p = await this.svc.probe().catch(() => 'offline' as const)
    if (!this.alive) return
    if (p === 'available') {
      this.set({ on: true })
      void this.run()
      void this.pushPending()
    }
  }

  dispose(): void {
    this.alive = false
    clearTimeout(this.pushT)
    clearInterval(this.pollT)
    window.removeEventListener('online', this.wake)
    window.removeEventListener('focus', this.wake)
    document.removeEventListener('visibilitychange', this.onHide)
    this.c.onSaved = null
  }

  private wake = (): void => {
    if (!this.s.on) {
      void this.probe()
      return
    }
    void this.run()
    void this.pushPending()
  }

  /** Brukeren går fra fanen: det som venter, lastes opp med en gang. */
  private onHide = (): void => {
    if (document.visibilityState === 'hidden' && this.pushT) void this.run()
  }

  /**
   * Kampanjer som ikke er åpne, men har endringer som ikke rakk å bli lastet opp (nettet var borte, eller fanen ble lukket).
   * En konflikt blir liggende til kampanjen åpnes.
   */
  private async pushPending(): Promise<void> {
    try {
      for (const id of await this.sync.pending()) {
        if (!this.alive || id === this.id) continue
        const r = await this.sync.sync(id)
        if (r.changed) await this.c.cloudChanged(id, r.by ?? null)
        if (r.state === 'offline' || r.state === 'busy') return
      }
    } catch {
      // prøves igjen neste gang fanen får fokus
    }
  }

  /** Den åpne kampanjen er byttet (null = oversikten). */
  async attach(id: ProjectId | null): Promise<void> {
    if (this.id === id) return
    const before = this.id
    const pending = !!this.pushT
    clearTimeout(this.pushT)
    this.pushT = undefined
    this.id = id
    this.set({ ...EMPTY })
    // endringer som ikke var lastet opp ennå da kampanjen ble lukket
    if (before && pending && this.s.on) void this.sync.sync(before).then((r) => { if (r.changed) void this.c.cloudChanged(before, r.by ?? null) })
    if (id) {
      await this.show()
      void this.run()
    }
  }

  private async show(): Promise<void> {
    const id = this.id
    if (!id) return
    const st = await this.sync.state(id).catch(() => null)
    if (!st || this.id !== id) return
    this.c.setReadOnly(!!st.link && !roleCanEdit(st.link.role))
    this.set({ link: st.link, ...(st.link ? {} : { status: 'none' as const }) })
    if (st.link && st.pending && this.s.status === 'none') this.set({ status: 'waiting' })
  }

  private changed(id: ProjectId): void {
    if (id !== this.id || !this.s.link) return
    if (this.s.status !== 'conflict') this.set({ status: 'waiting' })
    clearTimeout(this.pushT)
    this.pushT = setTimeout(() => {
      this.pushT = undefined
      void this.run()
    }, PUSH_AFTER)
  }

  /** Synkroniserer den åpne kampanjen nå. */
  async run(choice?: MergeChoice): Promise<void> {
    const id = this.id
    // et ubesvart valg (her eller mellom faner) besvares først
    if (!id || !this.s.on || this.c.held || (this.s.status === 'conflict' && !choice)) return
    clearTimeout(this.pushT)
    this.pushT = undefined
    await this.c.flush()
    if (this.id !== id || this.c.held) return
    const st = await this.sync.state(id).catch(() => null)
    if (this.id !== id) return
    if (!st?.link) {
      // koblingen er fjernet i en annen fane
      if (st && this.s.link) this.set({ ...EMPTY })
      return
    }
    if (st.pending) this.set({ status: 'saving' })
    const r = await this.sync.sync(id, choice ? { choice } : {})
    if (r.changed) await this.c.cloudChanged(id, r.by ?? null)
    if (this.id !== id) return
    await this.show()
    this.apply(r)
    if (r.copied) this.c.flash('Du kan ikke lenger redigere kampanjen. Endringene dine er lagret som en egen kopi på denne enheten.')
    await this.checkMedia()
  }

  private apply(r: SyncResult<Conflict>): void {
    if (this.id === null) return
    const status: CloudStatus = r.state === 'unlinked' ? 'none' : r.state
    this.set({
      status: status === 'synced' && this.pushT ? 'waiting' : status,
      error: r.state === 'error' ? cloudErrorMessage(r.error) : '',
      by: r.by ?? null, conflicts: r.conflicts ?? [],
    })
  }

  // ---------- bilder ----------

  async checkMedia(fetch = true): Promise<void> {
    const id = this.id
    if (!id || !this.s.link) return
    try {
      if (fetch && (await this.sync.media(id)).missing.length && (await this.sync.fetchMedia(id))) this.onMedia?.()
      const m = await this.sync.media(id)
      if (this.id === id) this.set({ missing: m.missing, localOnly: m.localOnly.length })
    } catch {
      // sjekkes igjen ved neste synkronisering
    }
  }

  /** Bildene brukeren valgte fra PC-en, kobles til dem som mangler (samme innhold). */
  async relink(files: readonly File[]): Promise<void> {
    const id = this.id
    if (!id) return
    await this.action(async () => {
      const n = await this.sync.relink(id, files)
      if (n) this.onMedia?.()
      this.c.flash(n ? '{n} bilder er koblet til.' : 'Ingen av filene er de samme bildene som mangler.', { n })
      await this.checkMedia(false)
    })
  }

  /** Brukeren har valgt å legge bildene i Fellesmappe, så de andre kan se dem. */
  async publishImages(): Promise<void> {
    const id = this.id
    if (!id) return
    await this.action(async () => {
      try {
        const n = await this.sync.publishMedia(id)
        this.c.flash('{n} bilder er lagt i Fellesmappe.', { n })
      } finally {
        await this.run()
        await this.checkMedia(false)
      }
    })
  }

  // ---------- handlinger ----------

  /** Kjører en handling brukeren startet; feil vises som melding. → true når den lyktes */
  async action(fn: () => Promise<void>): Promise<boolean> {
    if (this.s.busy) return false
    this.set({ busy: true, listError: '' })
    try {
      await fn()
      return true
    } catch (e) {
      this.fail(e)
      return false
    } finally {
      this.set({ busy: false })
    }
  }

  /** Viser en feil i dialogen. */
  fail(e: unknown): void {
    this.set({ listError: cloudErrorMessage(e) })
  }

  /** «Lagre i skyen». */
  async save(churchId: string | null): Promise<void> {
    const id = this.id
    if (!id) return
    await this.action(async () => {
      await this.c.flush()
      if (this.c.held) return
      await this.sync.create(id, churchId)
      await this.show()
      this.set({ status: 'synced' })
      await this.checkMedia(false)
    })
  }

  /** Åpner en kampanje fra skyen (den lokale kopien brukes når den finnes). */
  async open(cloudId: string): Promise<void> {
    await this.action(async () => {
      const id = await this.sync.fetch(cloudId)
      if (this.c.openId && this.c.openId !== id) await this.c.close()
      this.c.set({ dialog: null })
      if (this.c.openId !== id) await this.c.open(id)
    })
  }

  /** Koblingen fjernes; kampanjen blir liggende på denne enheten som en vanlig kampanje. */
  async keepLocal(): Promise<void> {
    const id = this.id
    if (!id) return
    await this.action(async () => {
      await this.sync.unlink(id)
      this.set({ ...EMPTY })
      this.c.setReadOnly(false)
    })
  }

  /** Listen over kampanjene i skyen. Egen lesing, ikke en handling: den skal aldri sperre det brukeren gjør imens. */
  async refresh(churchId: string | null): Promise<CloudList | null> {
    const n = ++this.asks
    try {
      // leses før skylisten: et prosjekt som er koblet her, var da alt lagret i skyen
      const asked = await this.c.linked()
      const [list, trash, usage] = await Promise.all([this.svc.list('campaign-studio'), this.svc.list('campaign-studio', { trash: true }), this.svc.usage(churchId)])
      // svarene kan komme i feil rekkefølge: et eldre svar erstatter aldri et nyere
      if (this.alive && n > this.answered) {
        this.answered = n
        this.set({ list, asked, trash, usage, listError: '' })
      }
      return { list, asked }
    } catch (e) {
      if (this.alive) this.fail(e)
      return null
    }
  }

  /** Det skyen har akkurat nå, også før den første kontrollen er ferdig. null = skyen svarte ikke. */
  async fresh(churchId: string | null): Promise<CloudList | null> {
    if (!this.s.on) await this.probe()
    return this.s.on ? this.refresh(churchId) : null
  }

  /** Gjenoppretter en skyversjon for alle. Endringer her lastes opp først, så de også blir tatt vare på. */
  async restore(versionId: string): Promise<boolean> {
    return this.action(async () => {
      const link = await this.uploaded()
      await this.svc.restore(link.id, versionId, link.version)
      await this.run()
    })
  }

  /** Navngitt versjon av kampanjen slik den er her nå (lastes opp først). */
  async saveVersion(name: string): Promise<boolean> {
    return this.action(async () => {
      const link = await this.uploaded()
      await this.svc.saveVersion(link.id, 'manual', name)
    })
  }

  /** Alt her er lastet opp; ellers feil (versjonen ville manglet endringene). */
  private async uploaded(): Promise<ProjectCloudLink> {
    await this.run()
    const id = this.id
    const st = id ? await this.sync.state(id) : null
    if (!st?.link || st.pending || this.s.status !== 'synced') throw new ServiceError('not_uploaded')
    return st.link
  }
}
