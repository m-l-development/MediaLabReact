import type { Me } from '../domain/account'
import type { ToolId } from '../domain/tool'
import { useT } from '../shared/i18n/i18n'
import { toolTitleKey } from '../shared/i18n/messages'
import { Icon } from '../shared/ui/Icon'
import { useHoverMenu } from '../shared/ui/useHoverMenu'
import styles from './AppShell.module.css'
import { Link } from './Link'
import type { Route } from './router'
import { preloadTool } from './tool-loader'
import { FOLDER_TOOLS, toolById } from './tools'

/** «Verktøy» øverst i alle verktøy og på filsidene: rett til et annet verktøy eller filene, uten å gå om forsiden. */
export function ToolMenu({ route, me, compact = false }: { route: Route; me: Me | null; /** Bare ikon, der linjen er full (redigeringen i Loop Studio på mobil). */ compact?: boolean }) {
  const t = useT()
  const { open, close, root, button, hover, toggle } = useHoverMenu()
  const current = route.name === 'tool' ? route.tool : null
  // verktøyet du er i, er merket og ikke en lenke («Media Lab» og verktøyets egen tilbakeknapp står ved siden av)
  const tool = (id: ToolId) => id === current ? <span key={id} className={styles.menuItem} aria-current="page">{t(toolTitleKey(id))}</span> : (
    <Link
      key={id}
      to={{ name: 'tool', tool: id, query: {} }}
      className={styles.menuItem}
      onClick={close}
      onPointerEnter={() => preloadTool(toolById(id))}
      onFocus={() => preloadTool(toolById(id))}
    >
      {t(toolTitleKey(id))}
    </Link>
  )
  return (
    <div className={styles.toolMenu} ref={root} {...hover} data-ml-tools="">
      <button type="button" ref={button} className={compact ? styles.menuIcon : styles.backPill} aria-label={compact ? t('nav.tools') : undefined} aria-expanded={open} aria-controls="ml-tools" onClick={toggle}>
        {compact ? <Icon name="hub" size={20} /> : <span className={styles.pillText}>{t('nav.tools')}</span>}
        {!compact && <svg className={styles.menuChevron} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5" /></svg>}
      </button>
      {open && (
        <nav id="ml-tools" className={styles.toolList} aria-label={t('nav.tools')} data-ml-menu="">
          <div>
            <Link to={{ name: 'hub' }} hash="some" className={styles.menuHead} data-ml-back="some" onClick={close}>{t('nav.someFolder')}</Link>
            {FOLDER_TOOLS.some.map(tool)}
          </div>
          <div>
            {(['loop-studio', 'thumbnail-studio'] as const).map(tool)}
            {FOLDER_TOOLS.tools.map(tool)}
          </div>
          <div className={styles.menuFiles}>
            {compact && <Link to={{ name: 'hub' }} className={styles.menuItem} onClick={close}><Icon name="back" size={16} /> {t('app.name')}</Link>}
            <Link to={{ name: 'library' }} className={styles.menuItem} aria-current={route.name === 'library' ? 'page' : undefined} onClick={close}><Icon name="library" size={16} /> {t('media.title')}</Link>
            {!!me?.churches.length && <a href="/fellesmappe" className={styles.menuItem}><Icon name="folder" size={16} /> {t('nav.sharedFolder')}</a>}
            {!!me?.churches.length && <Link to={{ name: 'inbox' }} className={styles.menuItem} aria-current={route.name === 'inbox' ? 'page' : undefined} onClick={close}><Icon name="inbox" size={16} /> {me.parish ? t('inbox.title') : t('send.title')}</Link>}
          </div>
        </nav>
      )}
    </div>
  )
}
