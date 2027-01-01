import { isStaff, parseMe, type Me } from '../../domain/account'
import { createStore, type Store } from '../../shared/lib/store'
import type { MessageKey } from '../../shared/i18n/messages'
import { ServiceError, withTimeout } from '../errors'
import { callAnonymous, callServer } from '../../infrastructure/api/server'
import { claimFileCache, clearFileCache } from '../file-cache'
import { clearMe, readMe, sameMe, writeMe } from './me-cache'
import type { AuthAdapter, AuthState, DataAdapter, Session } from './types'

/** Cookien som sperren på serveren (media-lab/middleware.js) kontrollerer. Samme navn og regler som dagens app. */
export const AUTH_COOKIE = 'ch_at'

export interface AuthServiceDeps {
  /** null = bygget har ingen backend (bare tillatt i lokal utvikling). */
  auth: AuthAdapter | null
  data: DataAdapter | null
  dev: boolean
  writeCookie?: (session: Session | null) => void
  reload?: () => void
  timeoutMs?: number
  /** «Glemt passord» via ConnectHub-serveren (auth.recover); fallback = bruk leverandørens e-post. */
  recover?: (email: string) => Promise<{ fallback: boolean }>
  origin?: string
  /** Menighetsbrukeren (serverens parish.login/parish.rotate); kan byttes ut i tester. */
  parish?: {
    login(username: string, password: string): Promise<{ access_token: string; refresh_token: string }>
    rotate(token: string, password: string): Promise<{ access_token: string; refresh_token: string } | null>
  }
  /** Hvor ofte en innlogget Menighetsbruker kontrolleres på nytt (passordets alder, deaktivering, utlogging). */
  parishRecheckMs?: number
  /** Testrolle (PLT-16): hvordan grensesnittet skal se brukeren. Uten denne er visningen den ekte brukeren. */
  present?: (me: Me) => { me: Me; testRole: string | null }
}

export interface AuthService {
  state: Store<AuthState>
  start(): Promise<void>
  signIn(email: string, password: string): Promise<void>
  verifyMfa(code: string): Promise<void>
  startMfaSetup(): Promise<void>
  signOut(): Promise<void>
  /** Menighetsbruker: innlogging med brukernavn og passord (ingen e-post). */
  signInParish(username: string, password: string): Promise<void>
  /** Det årlige passordbyttet (popupen). Gir en feilkode, eller null når passordet er byttet. */
  rotateParishPassword(password: string): Promise<string | null>
  /** Gjeldende tilgangstoken (for kall til /api/ch). */
  accessToken(): Promise<string | null>
  /**
   * «Glemt passord» (AUTH-04): svarer alltid likt utad, så det ikke avsløres om e-posten finnes. ConnectHub sender selv
   * (lenke som virker i alle nettlesere) når e-postsystemet er satt opp; ellers, eller hvis serveren ikke svarer, brukes
   * leverandørens e-post som før. Lenken går til dagens innloggingsside (RECOVERY_PATH), som er tillatt hos leverandøren.
   */
  requestPasswordReset(email: string): Promise<void>
}

/** Dagens offentlige innloggingsside, der lenkene i e-postene lander (uendret til publiseringstrinnet er godkjent). */
export const RECOVERY_PATH = '/login.dc.html'

const defaultParish = {
  login: async (username: string, password: string) => (await callAnonymous<{ session: { access_token: string; refresh_token: string } }>('parish.login', { username, password })).session,
  rotate: async (token: string, password: string) => (await callServer<{ session?: { access_token: string; refresh_token: string } | null }>(token, 'parish.rotate', { password })).session ?? null,
}

const defaultRecover = async (email: string) => ({ fallback: !!(await callAnonymous<{ fallback?: boolean }>('auth.recover', { email }, fetch, 15000)).fallback })

export function browserCookieWriter(session: Session | null): void {
  const secs = session ? Math.max(0, Math.floor(session.expiresAt - Date.now() / 1000)) : 0
  const secure = location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = secs > 0
    ? `${AUTH_COOKIE}=${session?.accessToken}; Path=/; Max-Age=${secs}; SameSite=Lax${secure}`
    : `${AUTH_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
}

const AUTH_ERRORS: Record<string, MessageKey> = {
  invalid_credentials: 'auth.error.invalid',
  over_request_rate_limit: 'auth.error.rateLimited',
  account_disabled: 'parish.login.disabled',
  network: 'auth.error.network',
  timeout: 'auth.error.network',
  mfa_verification_failed: 'auth.mfa.wrong',
}

/** Oversetter en adapterfeil til en meldingsnøkkel (se shared/i18n/messages.ts). */
export const authErrorKey = (code: string): MessageKey => AUTH_ERRORS[code] ?? 'auth.error.unknown'

/**
 * Innloggingsflyten, lik dagens innloggingsside og port (media-lab/src/pages/login, src/shared/auth-gate.js):
 * økt → (MFA-kode hvis faktor finnes og nivået ikke er aal2) → whoami → (MFA-oppsett for stab uten faktor) → klar.
 */
export function createAuthService(deps: AuthServiceDeps): AuthService {
  const { auth, data, dev } = deps
  const writeCookie = deps.writeCookie ?? browserCookieWriter
  const reload = deps.reload ?? (() => location.reload())
  const timeoutMs = deps.timeoutMs ?? 20000
  const state = createStore<AuthState>({ status: 'checking' })
  // Bilder i hurtigbufferen skal ikke bli liggende på en delt PC, uansett hvordan innloggingen tar slutt
  // (utlogging her eller i en annen fane, utløpt økt, sperret konto, eller ingen økt når appen åpnes). Tar en annen bruker over, tømmer claimFileCache.
  state.subscribe(() => {
    const s = state.get().status
    if (s === 'signed-out' || s === 'parish-blocked' || s === 'not-linked') void clearFileCache()
  })
  const ready = (me: Me) => {
    claimFileCache(me.id)
    const v = deps.present ? deps.present(me) : { me, testRole: null }
    state.set({ status: 'ready', me: v.me, realMe: me, testRole: v.testRole })
    watchParish(me)
  }
  let watching = false
  let parishTimer: ReturnType<typeof setInterval> | null = null
  const parishApi = deps.parish ?? defaultParish

  /** Menighetsbrukeren uten tilgang: passordet må byttes (popup) eller kontoen er sperret. null = ikke Menighetsbruker. */
  async function parishState(): Promise<AuthState | null> {
    if (!data) return null
    const p = await withTimeout(data.rpc<{ church_name: string; username: string; status: string; user_status: string; pw_due: boolean; auth_ok: boolean; session_ok?: boolean } | null>('parish_self'), timeoutMs).catch(() => null)
    if (!p) return null
    if (p.status !== 'active' || p.user_status !== 'active') return { status: 'parish-blocked', churchName: p.church_name }
    // økten er logget ut (Admin logget ut alle innlogginger eller endret passordet): tilbake til innloggingen
    if (p.session_ok === false) {
      if (auth) await auth.signOut().catch(() => undefined)
      writeCookie(null)
      return { status: 'signed-out', error: 'parish.loggedOut' }
    }
    if (p.auth_ok && p.pw_due) return { status: 'parish-password', churchName: p.church_name, username: p.username }
    return { status: 'parish-blocked', churchName: p.church_name }
  }

  /** En Menighetsbruker står innlogget lenge på samme PC: kontroller jevnlig (og når fanen blir synlig) at tilgangen
   *  fortsatt gjelder. Er passordet blitt 12 måneder gammelt, vises popupen; er kontoen deaktivert/utlogget, sperres appen. */
  function watchParish(me: Me) {
    if (!me.parish || parishTimer || typeof window === 'undefined') return
    const check = () => {
      if (state.get().status !== 'ready') return
      whoami().then((fresh) => { if (!fresh) void proceed() }, () => undefined)
    }
    parishTimer = setInterval(check, deps.parishRecheckMs ?? 15 * 60_000)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
  }

  async function whoami(): Promise<Me | null> {
    if (!data) return null
    const raw = await withTimeout(data.rpc('whoami'), timeoutMs)
    const parsed = parseMe(raw)
    if (!parsed.ok) throw new ServiceError('invalid', parsed.errors.join('; '))
    return parsed.value
  }

  async function session(): Promise<Session | null> {
    if (!auth) return null
    if (!watching) {
      watching = true
      auth.onChange((s) => {
        writeCookie(s)
        if (!s && state.get().status === 'ready') state.set({ status: 'signed-out' })
      })
    }
    const s = await withTimeout(auth.getSession(), timeoutMs)
    writeCookie(s)
    return s
  }

  async function proceed(): Promise<void> {
    if (!auth) return
    const mfa = await auth.mfaStatus().catch(() => null)
    const factor = mfa?.factors[0]
    if (mfa && factor && mfa.next === 'aal2' && mfa.current !== 'aal2') {
      state.set({ status: 'mfa-verify', factorId: factor.id })
      return
    }
    let me: Me | null
    try {
      me = await whoami()
    } catch (e) {
      // Økten er avvist av serveren (logget ut på en annen enhet, av Admin eller ved passordbytte – leverandørens klient
      // fjerner den da selv): tilbake til innloggingen. Bare nettfeil gir «kunne ikke kontakte».
      const gone = !(await auth.getSession().catch(() => null)) || (e instanceof ServiceError && (e.code === 'unauthorized' || e.code === 'forbidden'))
      if (gone) {
        clearMe()
        writeCookie(null)
        state.set({ status: 'signed-out' })
        return
      }
      state.set({ status: 'offline' })
      return
    }
    if (!me) {
      clearMe()
      state.set((await parishState()) ?? { status: 'not-linked' })
      return
    }
    writeMe(await session().catch(() => null), me)
    if (isStaff(me) && mfa && mfa.factors.length === 0) {
      state.set({ status: 'mfa-setup' })
      return
    }
    ready(me)
  }

  return {
    state,

    async start() {
      if (!auth || !data) {
        state.set({ status: 'no-backend', dev })
        if (dev) state.set({ status: 'ready', me: null })
        return
      }
      let s: Session | null
      try {
        s = await session()
      } catch {
        state.set({ status: 'offline' })
        return
      }
      if (!s) {
        state.set({ status: 'signed-out' })
        return
      }
      // Kjent innlogging: vis straks med forrige svar, og kontroller mot databasen like etter.
      const cached = readMe(s)
      if (cached) {
        ready(cached)
        whoami().then(
          (fresh) => {
            if (!fresh) {
              clearMe()
              void proceed()
              return
            }
            writeMe(s, fresh)
            if (!sameMe(fresh, cached)) reload()
          },
          () => {
            // nettfeil: appen fortsetter; data og handlinger kontrolleres uansett av databasen
          },
        )
        return
      }
      await proceed()
    },

    async signIn(email, password) {
      if (!auth) return
      const r = await auth.signIn(email.trim(), password)
      if (!r.ok) {
        state.set({ status: 'signed-out', error: authErrorKey(r.error) })
        return
      }
      await proceed()
    },

    async signInParish(username, password) {
      if (!auth?.setSession) return
      let tokens: { access_token: string; refresh_token: string }
      try {
        tokens = await parishApi.login(username.trim().toLowerCase(), password)
      } catch (e) {
        state.set({ status: 'signed-out', error: authErrorKey(e instanceof ServiceError ? e.code : 'unknown') })
        return
      }
      const r = await auth.setSession(tokens)
      if (!r.ok) {
        state.set({ status: 'signed-out', error: authErrorKey(r.error) })
        return
      }
      await proceed()
    },

    async rotateParishPassword(password) {
      const token = (await session().catch(() => null))?.accessToken ?? null
      if (!token) return 'unauthorized'
      let tokens: { access_token: string; refresh_token: string } | null
      try {
        tokens = await parishApi.rotate(token, password)
      } catch (e) {
        return e instanceof ServiceError ? e.code : 'unknown'
      }
      // leverandøren logger ut alle økter ved passordbytte; serveren ga en ny økt med det nye passordet
      if (tokens && auth?.setSession) await auth.setSession(tokens)
      await proceed()
      return null
    },

    async verifyMfa(code) {
      if (!auth) return
      const current = state.get()
      const factorId =
        current.status === 'mfa-verify' ? current.factorId
          : current.status === 'mfa-setup' ? current.enrollment?.factorId
            : undefined
      if (!factorId) return
      const r = await auth.mfaVerify(factorId, code.replace(/\s/g, ''))
      if (!r.ok) {
        const error: MessageKey = r.error === 'invalid_credentials' ? 'auth.mfa.wrong' : authErrorKey(r.error)
        if (current.status === 'mfa-verify' || current.status === 'mfa-setup') state.set({ ...current, error })
        return
      }
      // totrinn var nullstilt av en administrator: den nye appen er nå på plass
      if (current.status === 'mfa-setup') await data?.rpc('mfa_recovery_state').catch(() => undefined)
      await proceed()
    },

    async startMfaSetup() {
      if (!auth) return
      const r = await auth.mfaEnroll()
      if (!r.ok) {
        state.set({ status: 'mfa-setup', error: authErrorKey(r.error) })
        return
      }
      state.set({ status: 'mfa-setup', enrollment: { factorId: r.factorId, qr: r.qr, secret: r.secret } })
    },

    async signOut() {
      clearMe()
      void clearFileCache()
      if (parishTimer) clearInterval(parishTimer)
      parishTimer = null
      if (auth) await auth.signOut()
      writeCookie(null)
      state.set({ status: 'signed-out' })
    },

    async requestPasswordReset(email) {
      const e = email.trim()
      let fallback = true
      try {
        fallback = (await (deps.recover ?? defaultRecover)(e)).fallback
      } catch {
        fallback = true
      }
      if (fallback && auth) await auth.requestPasswordReset(e, (deps.origin ?? location.origin) + RECOVERY_PATH + '?flow=recovery').catch(() => undefined)
    },

    async accessToken() {
      const s = await session().catch(() => null)
      return s?.accessToken ?? null
    },
  }
}
