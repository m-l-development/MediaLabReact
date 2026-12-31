import { useEffect, useRef, useState, type ReactNode } from 'react'
import { canAdmin, type Me } from '../domain/account'
import { setLang, useLang, useT } from '../shared/i18n/i18n'
import { setTheme, useTheme } from '../shared/theme/theme'
import { Backdrop } from '../shared/ui/Backdrop'
import { Icon } from '../shared/ui/Icon'
import { ShortcutsButton } from '../shared/ui/ShortcutsPanel'
import styles from './AppShell.module.css'
import { FeedbackButton } from './Feedback'
import { Link } from './Link'
import { AdoptPrompt } from './LocalData'
import { stickyTitle } from './sticky-title'
import { TestBanner } from './TestRole'
import { AccountMenu } from './AccountMenu'
import { hrefFor, type Route } from './router'
import { TOOL_GROUP } from '../domain/tool'

interface AppShellProps {
  route: Route
  me: Me | null
  onSignOut: (() => void) | null
  /** Logger ut uten å lagre det åpne verktøyet (etter at lokale data eller kontoen er slettet). */
  onSignOutNow?: () => Promise<void> | void
  children: ReactNode
  /** Testrolle (PLT-16): den ekte innloggingen, valgt visning og om rollebytteren er med i bygget. */
  realMe?: Me | null
  testRole?: string | null
  testAllowed?: boolean
}


/**
 * Rammen rundt alle sider, som i dagens Media Lab: ingen sidelinje, «← Media Lab» øverst til venstre på undersider,
 * språkvalg øverst til høyre på forsiden, admin-skjold nede til venstre og knappefelt (konto, lys/mørk) nede til høyre.
 */
export function AppShell({ route, me, onSignOut, onSignOutNow, children, realMe = me, testRole = null, testAllowed = false }: AppShellProps) {
  const t = useT()
  const isHub = route.name === 'hub'
  // knappefeltet (PLT-03): bare ett panel åpent om gangen
  const [panel, setPanel] = useState<'feedback' | 'account' | null>(null)
  // fast topplinje med liten tittel ved rulling (PLT-09), i verktøyene som i dagens app
  const isTool = route.name === 'tool'
  // Loop Studio har sin egen topplinje med «← Media Lab» (portert fra dagens app)
  const loop = route.name === 'tool' && route.tool === 'loop-studio'
  const ownBar = route.name === 'admin'
  // admin har egen ramme (topplinje, sidemeny og bakgrunn) som i dagens app; knappefeltet beholdes
  const bare = route.name === 'admin'
  const shell = useRef<HTMLDivElement>(null)
  useEffect(() => (isTool && shell.current ? stickyTitle(shell.current) : undefined), [isTool])

  return (
    <div className={bare || isHub ? styles.shell : `${styles.shell} ${styles.start}`} data-ml-start={bare || isHub ? undefined : ''} ref={shell}>
      {!bare && <Backdrop variant="static" />}
      <a className={styles.skip} href="#main">{t('app.skipToContent')}</a>

      {/* Loop Studio viser linjen bare over editoren på PC; startsiden og mobilen har sin egen */}
      {!ownBar && (
        <header className={isTool ? `${styles.bar} ${styles.barFixed}${loop ? ` ${styles.barLoop}` : ''}` : styles.bar} data-ml-bar={isTool ? '' : undefined}>
          {!isHub && (
            <span className={styles.backGroup}>
              <BackPill />
              {/* verktøyene i SoMe-mappen (Photo Design, Motion Design): tilbake til mappen på forsiden */}
              {route.name === 'tool' && TOOL_GROUP[route.tool] === 'some' && <SomePill />}
            </span>
          )}
        </header>
      )}

      {bare ? children : (
        <main id="main" className={styles.main} tabIndex={-1}>
          {children}
          <footer className={styles.credit}>{t('footer.credit')}</footer>
        </main>
      )}

      {canAdmin(me) && !bare && !isHub && (
        <a className={`${styles.fab} ${styles.adminFab}`} href={hrefFor({ name: 'admin' })} title={t('nav.admin')}>
          <Icon name="shield" size={16} />
          <span className="visually-hidden">{t('nav.admin')}</span>
        </a>
      )}

      <div className={styles.dock}>
        {isHub && <LangToggle />}
        {/* forsiden: Admin, konto og lys/mørk står i toppmenyen, bare rapportknappen nederst */}
        {isHub && canAdmin(me) && <a className={styles.fab} href={hrefFor({ name: 'admin' })} title={t('nav.admin')} aria-label={t('nav.admin')}><Icon name="shield" size={16} /></a>}
        {me && <FeedbackButton me={me} fabClass={styles.fab} open={panel === 'feedback'} onOpen={(v) => setPanel(v ? 'feedback' : null)} />}
        {me && <AccountMenu me={me} realMe={realMe ?? me} testRole={testRole} testAllowed={testAllowed} onSignOut={onSignOut} {...(onSignOutNow ? { onSignOutNow } : {})} open={panel === 'account'} setOpen={(v) => setPanel(v ? 'account' : null)} fabClass={styles.fab} adminHref={canAdmin(me) ? hrefFor({ name: 'admin' }) : undefined} />}
        {route.name === 'tool' && route.tool && <ShortcutsButton tool={route.tool} fabClass={styles.fab ?? ''} />}
        <ThemeButton />
      </div>
      {me && <AdoptPrompt userId={me.id} />}
      {testRole && realMe && <TestBanner realMe={realMe} testRole={testRole} />}
    </div>
  )
}

function LangToggle() {
  const t = useT()
  const lang = useLang()
  return (
    <div className={styles.lang} role="group" aria-label={t('lang.label')}>
      <button type="button" aria-pressed={lang === 'no'} title={t('lang.no')} onClick={() => setLang('no')}>NO</button>
      <button type="button" aria-pressed={lang === 'en'} title={t('lang.en')} onClick={() => setLang('en')}>EN</button>
    </div>
  )
}

function ThemeButton() {
  const t = useT()
  const theme = useTheme()
  return (
    <button
      type="button"
      className={styles.fab}
      onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      title={t('theme.toggle')}
      aria-label={t('theme.toggle')}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
      </svg>
    </button>
  )
}

/** «← Media Lab»: går alltid til forsiden (ikke til en mappe eller appen man sist var i). */
function SomePill() {
  const t = useT()
  return (
    <Link to={{ name: 'hub' }} hash="some" className={styles.backPill} data-ml-back="some" aria-label={t('nav.someFolder')}>
      <Icon name="back" size={16} /> <span className={styles.pillText}>{t('nav.someFolder')}</span>
    </Link>
  )
}

function BackPill() {
  const t = useT()
  return (
    <Link to={{ name: 'hub' }} className={styles.backPill} aria-label={t('app.name')}>
      <Icon name="back" size={16} /> <span className={styles.pillText}>{t('app.name')}</span>
    </Link>
  )
}
