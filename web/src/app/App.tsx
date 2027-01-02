import { dialogs } from '../shared/ui/dialogs'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Spinner } from '../shared/ui/Spinner'
import { Hub } from '../features/hub/Hub'
import { useT } from '../shared/i18n/i18n'
import { toolTitleKey } from '../shared/i18n/messages'
import { useStore } from '../shared/lib/store'
import { Button } from '../shared/ui/Button'
import { AppShell } from './AppShell'
import { AuthGate } from './AuthGate'
import { InstallPrompt } from './InstallPrompt'
import { preview } from './preview'
import { ErrorBoundary, type FallbackProps } from './ErrorBoundary'
import { Link } from './Link'
import { hrefFor } from './router'
import { ServicesContext, useServices, type Services } from './services'
import { ToolHost } from './ToolHost'
import { testRoleAllowed } from './test-role'
import { UpdateNotice } from './UpdateNotice'
import styles from './App.module.css'
import { toolById, type ToolLifecycle } from './tools'
import { WorkspaceProvider } from './workspace'
import { MediaLibrary } from '../features/media-library/MediaLibrary'
import { InboxPage } from '../features/parish/InboxPage'
import { DropboxCallback } from '../features/dropbox/DropboxCallback'

/** ConnectHub Admin lastes som egen del (bare for dem som åpner den). */
const AdminRoute = lazy(() => import('../features/admin/AdminRoute'))

export function App({ services }: { services: Services }) {
  // Ruteren lever like lenge som siden (main.tsx); den skal ikke fjernes når komponenten avmonteres (StrictMode).
  useEffect(() => {
    void services.auth.start()
  }, [services])

  return (
    <ServicesContext value={services}>
      <AuthGate>
        {(me) => (
          <WorkspaceProvider me={me}>
            <Routes me={me} />
          </WorkspaceProvider>
        )}
      </AuthGate>
      {!preview && <InstallPrompt />}
    </ServicesContext>
  )
}

/** Hovedsiden med innloggingen (media-lab/src/pages/login). Den hører til det samlede bygget, så utviklingsserveren har den ikke. */
const openFrontPage = (signedIn: boolean) => { if (!import.meta.env.DEV) location.assign(signedIn ? '/login?forside' : '/login') }

/** Lagrer det åpne verktøyets arbeid. → false når det ikke gikk (feil, eller lagringen svarer ikke). */
async function saveBeforeLeaving(l: ToolLifecycle | null): Promise<boolean> {
  if (!l?.save) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([l.save().then(() => true), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), 15_000) })])
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

function Routes({ me }: { me: Parameters<typeof Hub>[0]['me'] }) {
  const t = useT()
  const { router, auth } = useServices()
  const route = useStore(router.route)
  const authState = useStore(auth.state)
  const ready = authState.status === 'ready' ? authState : null
  const [lifecycle, setLifecycle] = useState<ToolLifecycle | null>(null)

  // Før et verktøy lukkes (navigering), lagres arbeidet. Er verktøyet opptatt (eksport, AI), venter vi ikke på det,
  // men lar verktøyet selv avgjøre i save().
  useEffect(() => {
    router.setGuard(async () => {
      // feiler lagringen, avgjør brukeren om de vil gå ut likevel (før forsvant arbeidet uten et ord)
      return (await saveBeforeLeaving(lifecycle)) || await dialogs.confirm(t('leave.unsaved'))
    })
    return () => router.setGuard(null)
  }, [router, lifecycle, t])

  useEffect(() => {
    const title = route.name === 'tool' ? `${t(toolTitleKey(route.tool))} · ${t('app.name')}`
      : route.name === 'library' ? `${t('media.title')} · ${t('app.name')}` : route.name === 'admin' ? 'ConnectHub Admin' : route.name === 'inbox' ? `${t('inbox.title')} · ${t('app.name')}` : t('app.name')
    document.title = title
  }, [route, t])

  /** Lagrer først. Går det ikke, velger brukeren om de vil gå likevel. */
  const canLeave = async () => (await saveBeforeLeaving(lifecycle)) || await dialogs.confirm(t('leave.unsaved'))
  const signOut = async () => { await auth.signOut(); openFrontPage(false) }

  return (
    <AppShell route={route} me={me} onSignOut={me ? () => void canLeave().then((ok) => (ok ? signOut() : undefined)) : null} onSignOutNow={signOut} onFrontPage={me ? () => void canLeave().then((ok) => { if (ok) openFrontPage(true) }) : null} realMe={ready?.realMe ?? me} testRole={ready?.testRole ?? null} testAllowed={testRoleAllowed}>
      <ErrorBoundary resetKey={hrefFor(route)} fallback={RouteErrorFallback}>
        {route.name === 'hub' && <Hub me={me} />}
        {route.name === 'library' && <MediaLibrary />}
        {route.name === 'inbox' && <InboxPage me={me} />}
        {route.name === 'dropbox' && <DropboxCallback query={route.query} />}
        {route.name === 'admin' && me && (
          <Suspense fallback={<Spinner label={t('app.loading')} />}>
            <AdminRoute me={me} testRole={ready?.testRole ?? null} />
          </Suspense>
        )}
        {route.name === 'admin' && !me && <section className={styles.message}><h1>{t('auth.notConfigured')}</h1></section>}
        {route.name === 'tool' && (
          <ToolHost key={route.tool} tool={toolById(route.tool)} query={route.query} onLifecycle={setLifecycle} />
        )}
        {route.name === 'not-found' && (
          <section className={styles.message}>
            <h1>{t('notFound.title')}</h1>
            <p>{t('notFound.body')}</p>
            <Link to={{ name: 'hub' }}>{t('notFound.home')}</Link>
          </section>
        )}
      </ErrorBoundary>
      {!preview && <UpdateNotice lifecycle={route.name === 'tool' ? lifecycle : null} hub={route.name === 'hub'} />}
    </AppShell>
  )
}

function RouteErrorFallback({ reset }: FallbackProps) {
  const t = useT()
  return (
    <section className={styles.message} role="alert">
      <h1>{t('error.title')}</h1>
      <p>{t('error.body')}</p>
      <Button variant="primary" onClick={reset}>{t('error.retry')}</Button>
    </section>
  )
}
