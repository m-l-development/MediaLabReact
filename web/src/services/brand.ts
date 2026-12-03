import { BRAND_SCOPE, brandErrors, parseBrand, type BrandProfile } from '../domain/brand'
import { ServiceError } from './errors'
import type { ChurchSettingsService } from './shared-setup'

/**
 * Menighetens merkevareprofil i `church_settings` (scope `brand:profile`), med samme regler som resten av det
 * felles grunnoppsettet: optimistisk lås med versjonsnummer, og ved `settings_conflict` hentes nyeste versjon og
 * endringen kjøres på nytt (som delte maler i Photo Design, PhotoWorkspace sharedTpls.mutate).
 *
 * Tilgang: bare Admin og «Designer» (tillatelsen brand_profile_edit) i menigheten kan lagre profilen. Det håndheves i
 * databasen (church_settings_save, migreringen 20261203120000); medlemmene leser den.
 */
export interface BrandRow { profile: BrandProfile | null; version: number; canAdmin: boolean; /** Admin eller Designer i menigheten (can_edit fra databasen). */ canEdit: boolean; by?: string; at?: string }

export interface BrandService {
  available(): boolean
  get(churchId: string): Promise<BrandRow>
  /** Kjører `fn` på nyeste profil og lagrer; ved samtidig endring hentes ny versjon og `fn` kjøres på nytt (høyst 4 ganger). */
  mutate(churchId: string, fn: (cur: BrandProfile | null) => BrandProfile): Promise<BrandProfile>
}

export function createBrandService(settings: ChurchSettingsService): BrandService {
  const get = async (churchId: string): Promise<BrandRow> => {
    const r = await settings.get(churchId, BRAND_SCOPE)
    return {
      profile: r ? parseBrand(r.data) : null,
      version: r ? r.version : 0,
      canAdmin: !!r?.can_admin,
      canEdit: !!(r?.can_edit ?? r?.can_admin),
      ...(r?.updated_by_name ? { by: r.updated_by_name } : {}),
      ...(r?.updated_at ? { at: r.updated_at } : {}),
    }
  }
  return {
    available: () => settings.available(),
    get,
    async mutate(churchId, fn) {
      for (let i = 0; i < 4; i++) {
        const cur = await get(churchId)
        const next = fn(cur.profile)
        if (brandErrors(next).length) throw new ServiceError('invalid')
        try {
          await settings.save(churchId, BRAND_SCOPE, next, cur.version)
          brandCache.put(churchId, next)
          return next
        } catch (e) {
          if (!(e instanceof ServiceError) || e.code !== 'settings_conflict') throw e
        }
      }
      throw new ServiceError('settings_conflict')
    },
  }
}

/**
 * Felles hurtigbuffer per menighet, så flere verktøy og komponenter (fargevalget på startsiden og i editoren) deler
 * én henting. Oppdateres når profilen lagres her; hentes ellers på nytt etter et minutt.
 */
type Entry = { profile: BrandProfile | null; at: number; /** Admin eller Designer (kan endre profilen og malprofilen sentralt). */ canEdit: boolean }
const entries = new Map<string, Entry>()
const pending = new Map<string, Promise<BrandProfile | null>>()
const subs = new Set<() => void>()
const emit = () => { for (const f of subs) f() }

export const brandCache = {
  TTL: 60_000,
  peek: (churchId: string): Entry | undefined => entries.get(churchId),
  put(churchId: string, profile: BrandProfile | null, canEdit?: boolean): void {
    entries.set(churchId, { profile, at: Date.now(), canEdit: canEdit ?? entries.get(churchId)?.canEdit ?? false })
    emit()
  },
  load(svc: BrandService, churchId: string, force = false): Promise<BrandProfile | null> {
    const e = entries.get(churchId)
    if (!force && e && Date.now() - e.at < brandCache.TTL) return Promise.resolve(e.profile)
    const p0 = pending.get(churchId)
    if (p0) return p0
    const p = svc.get(churchId).then(
      (r) => { brandCache.put(churchId, r.profile, r.canEdit); return r.profile },
      () => { brandCache.put(churchId, e?.profile ?? null); return e?.profile ?? null },
    ).finally(() => pending.delete(churchId))
    pending.set(churchId, p)
    return p
  },
  subscribe(f: () => void): () => void {
    subs.add(f)
    return () => { subs.delete(f) }
  },
  clear(): void {
    entries.clear()
    pending.clear()
    emit()
  },
}
