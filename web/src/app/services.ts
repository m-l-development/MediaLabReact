import { createContext, use } from 'react'
import { backend } from '../infrastructure/config'
import { createSupabaseAuthAdapter } from '../infrastructure/supabase/auth-adapter'
import { getClient } from '../infrastructure/supabase/client'
import { createSupabaseDataAdapter } from '../infrastructure/supabase/data-adapter'
import { createAuthService, type AuthService } from '../services/auth/auth-service'
import { createCommunityService, type CommunityService } from '../services/community'
import { createFilesService, type FilesService } from '../services/files'
import { createChurchSettings, type ChurchSettingsService } from '../services/shared-setup'
import { createFeedbackService, type FeedbackService } from '../services/feedback'
import { createSharesService, type SharesService } from '../services/shares'
import { createAccountService, type AccountService } from '../services/account'
import { createRequestInbox, createRequestService, type RequestInbox, type RequestService } from '../services/requests'
import { createAdminService, type AdminService } from '../services/admin'
import { createMailService, type MailService } from '../services/mail'
import { createCollabService, type CollabService } from '../services/collab'
import { createLoopDiskService, type LoopDiskService } from '../services/loop-disk'
import { createParishService, type ParishService } from '../services/parish'
import { createCloudProjectsService, type CloudProjectsService } from '../services/cloud-projects'
import { createDropboxService, type DropboxService } from '../services/dropbox'
import type { Router } from './router'
import { presentTestRole } from './test-role'

/**
 * Sammenkoblingen av tjenester og adaptere (eneste sted som kjenner begge). Verktøy og komponenter får tjenestene
 * via `useServices()` og kjenner aldri leverandøren.
 */
export interface Services {
  auth: AuthService
  community: CommunityService
  files: FilesService
  /** Menighetens felles grunnoppsett (church_settings). */
  churchSettings: ChurchSettingsService
  /** Loop Studio: menighetens delte disk (loop_disk). */
  loopDisk: LoopDiskService
  /** Tilbakemeldinger (PLT-21). */
  feedback: FeedbackService
  /** Send en mal til et annet medlem i menigheten (TB-09177E). Valgfri, så testoppsett uten den virker som før. */
  shares?: SharesService
  /** Kontomenyen: varsler, e-postvarsler, passord, eksport og sletting (AUTH-05, AUTH-08). */
  account: AccountService
  /** Forespørsel om konto før innlogging (AUTH-07). */
  requests: RequestService
  /** Innboksen for forespørsler om konto (ADM-06). */
  requestInbox: RequestInbox
  /** Mail-fanen (ADM-11). */
  mail: MailService
  /** ConnectHub Admin (ADM-*). */
  admin: AdminService
  /** Samarbeidsgrupper, abonnement og menighetens livsløp. */
  collab: CollabService
  /** Menighetsbruker (felleskonto) og menighetens innboks. Valgfri, så testoppsett uten den virker som før. */
  parish?: ParishService
  /** Skyprosjekter og versjonshistorikk (cloud_projects, L7). Valgfri, så testoppsett uten den virker som før. */
  cloudProjects?: CloudProjectsService
  /** Dropbox per bruker (L9). Valgfri, så testoppsett uten den virker som før; skjules når serveren ikke er satt opp. */
  dropbox?: DropboxService
  router: Router
}

export function createServices(router: Router): Services {
  const client = backend ? getClient(backend) : null
  const data = client ? createSupabaseDataAdapter(client) : null
  const authAdapter = client ? createSupabaseAuthAdapter(client) : null
  const auth = createAuthService({
    auth: authAdapter,
    data,
    dev: import.meta.env.DEV,
    present: (me) => presentTestRole(me),
  })
  return { auth, community: createCommunityService(data), files: createFilesService(data, () => auth.accessToken()), churchSettings: createChurchSettings(data), loopDisk: createLoopDiskService(data), feedback: createFeedbackService(data), shares: createSharesService(data), account: createAccountService({ auth: authAdapter, data, token: () => auth.accessToken() }), requests: createRequestService(), requestInbox: createRequestInbox(data, () => auth.accessToken()), mail: createMailService(data, () => auth.accessToken()), admin: createAdminService(data, () => auth.accessToken()), collab: createCollabService(data, () => auth.accessToken()), parish: createParishService(data, () => auth.accessToken()), cloudProjects: createCloudProjectsService(data), router }
  return { auth, community: createCommunityService(data), files: createFilesService(data, () => auth.accessToken()), churchSettings: createChurchSettings(data), loopDisk: createLoopDiskService(data), feedback: createFeedbackService(data), shares: createSharesService(data), account: createAccountService({ auth: authAdapter, data, token: () => auth.accessToken() }), requests: createRequestService(), requestInbox: createRequestInbox(data, () => auth.accessToken()), mail: createMailService(data, () => auth.accessToken()), admin: createAdminService(data, () => auth.accessToken()), collab: createCollabService(data, () => auth.accessToken()), parish: createParishService(data, () => auth.accessToken()), ...(client ? { dropbox: createDropboxService(() => auth.accessToken()) } : {}), router }
}

export const ServicesContext = createContext<Services | null>(null)

export function useServices(): Services {
  const services = use(ServicesContext)
  if (!services) throw new Error('useServices() må brukes inne i <ServicesContext>')
  return services
}
