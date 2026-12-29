import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useServices } from '../../app/services'
import type { BrandProfile } from '../../domain/brand'
import { brandCache, createBrandService, type BrandService } from '../../services/brand'
import { activeChurch } from '../../services/shared-setup'
import { useStore } from '../../shared/lib/store'

export interface BrandProfileState {
  /** Menigheten profilen gjelder (aktiv menighet, eller den som ble gitt). null = ingen menighet/innlogging. */
  churchId: string | null
  /** Profilen, eller null når menigheten ikke har en (eller den ikke kan hentes). */
  profile: BrandProfile | null
  /** Admin eller Designer i menigheten (kan endre profilen og malprofilen sentralt). */
  canEdit: boolean
  loading: boolean
  service: BrandService
  reload: () => Promise<BrandProfile | null>
}

/**
 * Menighetens merkevareprofil for verktøyene (Photo Design, senere Campaign Studio). Uten backend, innlogging eller
 * menighet: profile = null, og verktøyene oppfører seg som før. Hentingen deles mellom alle komponenter (brandCache).
 */
export function useBrandProfile(churchId?: string | null): BrandProfileState {
  const { churchSettings, auth } = useServices()
  const st = useStore(auth.state)
  const me = st.status === 'ready' ? st.me : null
  const id = churchSettings.available() ? (churchId ?? activeChurch(me)?.id ?? null) : null
  const service = useMemo(() => createBrandService(churchSettings), [churchSettings])
  const entry = useSyncExternalStore(brandCache.subscribe, () => (id ? brandCache.peek(id) : undefined), () => undefined)
  useEffect(() => {
    if (id) void brandCache.load(service, id)
  }, [service, id])
  const reload = useCallback(() => (id ? brandCache.load(service, id, true) : Promise.resolve(null)), [service, id])
  return { churchId: id, profile: entry?.profile ?? null, canEdit: !!entry?.canEdit, loading: !!id && !entry, service, reload }
}
