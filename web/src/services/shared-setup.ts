import type { Me } from '../domain/account'
import type { MessageKey } from '../shared/i18n/messages'
import { localStore } from '../shared/lib/storage'
import type { DataAdapter } from './auth/types'
import { ServiceError } from './errors'
import { merge3, same } from '../shared/lib/merge3'

export { merge3, same }

/**
 * Felles grunnoppsett for menigheten i verktøyene (Thumbnail Studio, Loop Studio …), samme regler som
 * media-lab/src/shared/shared-setup.js:
 * - Ett oppsett per menighet og område (scope) i `church_settings` (RPC `church_settings_get` / `church_settings_save`).
 * - Lagring med versjonsnummer. Har noen andre lagret i mellomtiden (`settings_conflict`), hentes nyeste versjon og
 *   endringene slås sammen felt for felt (merge3); en eldre versjon kan aldri overskrive en nyere.
 * - Felt bare Admin kan endre (`admin_keys`), sendes aldri endret fra andre roller.
 * - Nyere versjoner hentes når fanen blir synlig og hvert 30. sekund.
 */
export interface SettingsRow { data: unknown; version: number; updated_at?: string; updated_by_name?: string; can_admin?: boolean; admin_keys?: string[]; /** Kan innlogget bruker lagre området (brand:profile: Admin eller Designer). Mangler før 20261203120000. */ can_edit?: boolean }

export interface ChurchSettingsService {
  available(): boolean
  get(churchId: string, scope: string): Promise<SettingsRow | null>
  save(churchId: string, scope: string, value: unknown, version: number): Promise<{ version: number }>
}

export function createChurchSettings(data: DataAdapter | null): ChurchSettingsService {
  /**
   * Sist hentede rad per område. Oppsettene kan være opptil 512 kB og hentes av hver åpen fane hvert 30. sekund, så når
   * raden er kjent, spørres det først bare om versjonen (`church_settings_head`). Er den uendret, brukes den kjente raden
   * med ferske rettigheter. Mangler funksjonen i databasen (før migreringen 20261230190000), hentes alt som før.
   */
  const known = new Map<string, string>()
  let head = true
  const full = async (d: DataAdapter, k: string, args: Record<string, unknown>) => {
    const row = (await d.rpc<SettingsRow | null>('church_settings_get', args)) ?? null
    if (row) known.set(k, JSON.stringify(row))
    else known.delete(k)
    return row
  }
  return {
    available: () => !!data,
    async get(churchId, scope) {
      if (!data) return null
      const k = `${churchId}|${scope}`, args = { p_church: churchId, p_scope: scope }
      const text = known.get(k)
      if (!text || !head) return full(data, k, args)
      let h: Omit<SettingsRow, 'data'> | null
      try {
        h = (await data.rpc<Omit<SettingsRow, 'data'> | null>('church_settings_head', args)) ?? null
      } catch (e) {
        if (!(e instanceof ServiceError) || e.code !== 'not_found') throw e
        head = false
        return full(data, k, args)
      }
      if (!h) return full(data, k, args) // slettet, eller ukjent: spør om alt
      const row = JSON.parse(text) as SettingsRow // egen kopi: mottakeren kan endre den
      if (h.version !== row.version || h.updated_at !== row.updated_at) return full(data, k, args)
      return { ...row, ...h }
    },
    async save(churchId, scope, value, version) {
      if (!data) throw new ServiceError('unavailable')
      return data.rpc<{ version: number }>('church_settings_save', { p_church: churchId, p_scope: scope, p_data: value, p_version: version })
    },
  }
}

type Rec = Record<string, unknown>

export const ACTIVE_CHURCH_KEY = 'ch.activeChurch'

/**
 * Skal de innebygde Livets Ord-standardene (kategorien og grunnoppsettet «Kveldsbibelskole») vises? Bare for menigheter
 * som fantes før avgrensningen (churches.legacy_defaults). Uten innlogging/backend, eller før migreringen, som før: ja.
 */
export function legacyDefaults(me: Me | null): boolean {
  const c = activeChurch(me)
  return !c || c.legacy_defaults !== false
}

/** Menigheten verktøyene arbeider i: valgt menighet hvis brukeren er medlem der, ellers den første. */
export function activeChurch(me: Me | null): Me['churches'][number] | null {
  const list = me?.churches ?? []
  const pick = localStore.get(ACTIVE_CHURCH_KEY)
  return list.find((c) => c.id === pick) ?? list[0] ?? null
}

export type SetupStatus = { state: 'saving' | 'saved' | 'error' | 'merged' | 'conflict'; text: MessageKey; fields?: string }

export class SharedSetup<T extends Rec = Rec> {
  readonly scope: string
  readonly church: { id: string; name: string } | null
  version = 0
  base: T | null = null
  canAdmin = false
  adminKeys: string[] = []
  exists = false
  info: { by?: string; at?: string } | null = null
  private pending: T | null = null
  private saving: Promise<boolean> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private interval: ReturnType<typeof setInterval> | undefined
  private vis: (() => void) | null = null
  private service: ChurchSettingsService
  private me: Me | null
  private onRemote: (data: T, info: { merged: boolean; conflicts?: string[]; by?: string }) => void
  private onStatus: (s: SetupStatus) => void

  constructor(service: ChurchSettingsService, me: Me | null, scope: string, opts: { onRemote?: SharedSetup<T>['onRemote']; onStatus?: SharedSetup<T>['onStatus'] } = {}) {
    this.service = service
    this.me = me
    this.scope = scope
    this.church = service.available() ? activeChurch(me) : null
    this.onRemote = opts.onRemote ?? (() => undefined)
    this.onStatus = opts.onStatus ?? (() => undefined)
  }

  get available(): boolean {
    return !!this.church
  }

  async load(): Promise<T | null> {
    if (!this.church) return null
    const r = await this.service.get(this.church.id, this.scope)
    this.exists = !!r
    this.version = r ? r.version : 0
    this.base = r ? (r.data as T) : null
    const churchId = this.church.id
    this.canAdmin = r ? !!r.can_admin : !!this.me?.roles.some((x) => x.role === 'church_admin' && x.church_id === churchId)
    this.adminKeys = r ? (r.admin_keys ?? []) : this.scope.startsWith('loopstudio:') ? ['imgRules'] : []
    this.info = r ? { ...(r.updated_by_name ? { by: r.updated_by_name } : {}), ...(r.updated_at ? { at: r.updated_at } : {}) } : null
    return r ? (r.data as T) : null
  }

  /** Holder tilbake endringer i felt brukeren ikke har lov til å endre. */
  guard(next: T): T {
    if (this.canAdmin || !this.adminKeys.length) return next
    const out: Rec = { ...next }
    const base: Rec = this.base ?? {}
    for (const k of this.adminKeys) {
      if (k in base) out[k] = base[k]
      else delete out[k]
    }
    return out as T
  }

  /** Lagrer etter en kort pause (raske endringer samles). Løses når lagringen er ferdig. */
  save(next: T, delay = 800): Promise<boolean> {
    if (!this.church) return Promise.resolve(false)
    this.pending = this.guard(next)
    clearTimeout(this.timer)
    return new Promise((res) => {
      this.timer = setTimeout(() => res(this.flush()), delay)
    })
  }

  async flush(): Promise<boolean> {
    if (this.saving) await this.saving.catch(() => undefined)
    if (!this.pending) return true
    const want = this.pending
    this.pending = null
    if (this.base && same(want, this.base)) return true
    this.onStatus({ state: 'saving', text: 'shared.saving' })
    this.saving = this.write(want)
    try {
      return await this.saving
    } finally {
      this.saving = null
    }
  }

  private async write(want: T, tries = 0): Promise<boolean> {
    if (!this.church) return false
    try {
      const r = await this.service.save(this.church.id, this.scope, want, this.version)
      this.version = r.version
      this.base = want
      this.exists = true
      this.onStatus({ state: 'saved', text: 'shared.saved' })
      return true
    } catch (e) {
      const code = e instanceof ServiceError ? e.code : ''
      if (code === 'settings_conflict' && tries < 3) {
        const base = this.base
        const theirs = await this.load()
        const { data, conflicts } = merge3(base, want, theirs)
        const merged = this.guard(data as T)
        this.onRemote(merged, { merged: true, conflicts })
        this.onStatus(conflicts.length ? { state: 'conflict', text: 'shared.conflict', fields: conflicts.join(', ') } : { state: 'merged', text: 'shared.merged' })
        return this.write(merged, tries + 1)
      }
      this.pending = this.pending ?? want
      this.onStatus({ state: 'error', text: code === 'forbidden' ? 'shared.forbidden' : 'shared.error' })
      return false
    }
  }

  /** Henter nyere versjon fra andre brukere når det ikke ligger ulagrede endringer her. */
  async refresh(): Promise<boolean> {
    if (!this.church || this.pending || this.saving) return false
    const before = this.version
    let d: T | null | undefined
    try {
      d = await this.load()
    } catch {
      return false
    }
    if (this.version === before || !d) return false
    this.onRemote(d, { merged: false, ...(this.info?.by ? { by: this.info.by } : {}) })
    return true
  }

  watch(ms = 30000): () => void {
    const tick = () => {
      if (document.visibilityState === 'visible') void this.refresh()
    }
    this.interval = setInterval(tick, ms)
    this.vis = tick
    document.addEventListener('visibilitychange', tick)
    return () => this.stop()
  }

  stop(): void {
    clearInterval(this.interval)
    if (this.vis) document.removeEventListener('visibilitychange', this.vis)
    clearTimeout(this.timer)
  }
}
