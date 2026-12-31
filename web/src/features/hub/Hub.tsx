import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from '../../app/Link'
import { useServices } from '../../app/services'
import { preloadTool } from '../../app/tool-loader'
import { toolById } from '../../app/tools'
import { displayName, type Me } from '../../domain/account'
import type { ToolId } from '../../domain/tool'
import { useT } from '../../shared/i18n/i18n'
import { cachedChurchLogo, churchLogo } from '../../shared/media/church-logo'
import { toolTitleKey } from '../../shared/i18n/messages'
import { activeChurch } from '../../services/shared-setup'
import { Button } from '../../shared/ui/Button'
import { Icon } from '../../shared/ui/Icon'
import { useRecent } from '../../shared/recent/recent'
import { LiquidGlass } from './LiquidGlass'
import { ToolGlyph } from './ToolGlyph'
import styles from './Hub.module.css'

type Folder = 'some' | 'tools' | null
/** Verktøyene i hver mappe (samme som kortene under). */
const FOLDER_TOOLS: Record<'some' | 'tools', ToolId[]> = { some: ['motion-design', 'photo-design', 'campaign-studio'], tools: ['isolate-subject', 'mockups'] }

/** `#some` og `#tools` åpner mappene direkte, som på dagens forside (HUB-01). */
function readFolder(): Folder {
  const h = location.hash.replace('#', '')
  return h === 'some' || h === 'tools' ? h : null
}

/** Dashboardet (HUB-01–03), med samme oppsett og uttrykk som dagens forside. */
export function Hub({ me }: { me: Me | null }) {
  const t = useT()
  const { community, files } = useServices()
  const member = !!me && me.churches.length > 0
  // menigheten brukeren arbeider i (bare egne medlemskap finnes i whoami), med logoen hvis den er satt (TB-9AF961)
  const church = activeChurch(me)
  const logoId = church?.logo_file_id ?? null
  const [logo, setLogo] = useState<{ id: string; url: string } | null>(null)
  const uid = me?.id ?? ''
  useEffect(() => {
    if (!logoId || !uid || cachedChurchLogo(uid, logoId)) return
    let live = true
    // fra minnet eller brukerens lagrede, nedskalerte kopi; ellers hentes den én gang (shared/media/church-logo.ts).
    // data:-adresse, siden innholdsreglene ikke tillater lagringens adresser i <img>
    churchLogo(files, uid, logoId).then(
      (url) => { if (live && url) setLogo({ id: logoId, url }) },
      () => {
        // ingen logo ved feil; forbokstavene vises
      },
    )
    return () => {
      live = false
    }
  }, [files, logoId, uid])
  const logoUrl = (logo && logo.id === logoId ? logo.url : null) ?? (logoId && uid ? cachedChurchLogo(uid, logoId) : null)
  const [collab, setCollab] = useState(false)
  const [folder, setFolderState] = useState<Folder>(readFolder)

  useEffect(() => {
    const onHash = () => setFolderState(readFolder())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    if (!member) return
    let live = true
    community.hasActiveCollab().then(
      (v) => live && setCollab(v),
      () => {
        // snarveien vises ikke ved feil; tilgangen kontrolleres uansett av serveren
      },
    )
    return () => {
      live = false
    }
  }, [member, community])

  // verktøyene i en åpen mappe forhåndslastes (de er det neste brukeren trykker på)
  useEffect(() => {
    for (const id of folder ? FOLDER_TOOLS[folder] : []) preloadTool(toolById(id))
  }, [folder])

  function openFolder(f: Folder) {
    // Mappen står i adressen, så tilbake-knappen i nettleseren lukker den. Åpnet fra hovedmenyen merkes oppføringen,
    // så «← Tilbake» vet at forrige oppføring er hovedmenyen.
    if (f) {
      history.pushState({ ...(history.state as object | null), mlFolderFrom: 'hub' }, '', `${location.pathname}${location.search}#${f}`)
      setFolderState(f)
      return
    }
    // «← Tilbake» går alltid til hovedmenyen: kom brukeren derfra, er det ett steg tilbake i historikken; ellers (f.eks.
    // fra «← SoMe-mappen» i et verktøy eller en direkte lenke til #some) ville history.back() gått inn i appen eller
    // ut av Media Lab, så da byttes mappen ut med hovedmenyen.
    if ((history.state as { mlFolderFrom?: string } | null)?.mlFolderFrom === 'hub') history.back()
    else {
      history.replaceState(null, '', `${location.pathname}${location.search}`)
      setFolderState(null)
    }
  }

  const recent = useRecent(4)
  const [greeting] = useState(() => greetingKey(new Date().getHours()))
  const firstName = me ? (displayName(me).split(' ')[0] ?? '') : ''

  const last = recent[0]
  const tools = folder ? FOLDER_TOOLS[folder] : ALL_TOOLS

  return (
    <div className={styles.hub} data-ml-hub="">
      <div className={styles.photo} aria-hidden="true" />
      <header className={styles.top}>
        <span className={styles.logo} aria-hidden="true" />
        <h1 className={styles.brand}>{folder === 'some' ? 'SoMe' : folder === 'tools' ? 'Tools' : t('app.name')}</h1>
      </header>

      {!folder && (
        <nav className={styles.folders} aria-label={t('hub.foldersHeading')}>
          <LiquidGlass />
          {/* uten menighet finnes bare «Dine medier», så da trengs ingen meny */}
          {member ? <FilesMenu collab={collab} /> : <LibraryLink />}
          {member && <Link to={{ name: 'inbox' }} className={styles.folderLink} data-ch-inbox-link="">
            <Icon name="inbox" size={20} /> {me?.parish ? t('inbox.title') : t('send.title')}
          </Link>}
        </nav>
      )}

      <div className={styles.stage}>
        <div className={styles.intro}>
          {!folder && church && (
            <p className={styles.church} data-ch-hub-church={church.id}>
              {logoUrl
                ? <img className={styles.churchLogo} src={logoUrl} alt="" />
                : <span className={styles.churchInitials} aria-hidden="true">{church.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}</span>}
              <span>{church.name}</span>
            </p>
          )}
          <h2 className={styles.title}>{folder ? t(folder === 'some' ? 'folder.some.desc' : 'folder.tools.desc') : firstName ? t(greeting, { name: firstName }) : t('hub.greetingAnon')}</h2>
          {folder
            ? <Button className={styles.back} onClick={() => openFolder(null)}><Icon name="back" size={20} /> {t('nav.back')}</Button>
            : last
              ? <Link to={{ name: 'tool', tool: last.tool, query: last.query }} className={styles.cta} title={last.name} data-hub-continue=""><span>{t('hub.continue')}</span></Link>
              : <Link to={{ name: 'tool', tool: 'motion-design', query: {} }} className={styles.cta} data-hub-start="">{t('hub.start')}</Link>}
        </div>

        {folder === null && recent.length > 0 && (
          <section className={styles.recent} aria-label={t('hub.recent')} data-hub-recent="">
            <LiquidGlass />
            <h2 className={styles.recentHead}>{t('hub.recent')}</h2>
            {recent.map((r) => (
              <Link key={r.id} to={{ name: 'tool', tool: r.tool, query: r.query }} className={styles.recentRow}>
                <img src={r.thumb} alt="" />
                <span><strong>{r.name}</strong><small>{t(toolTitleKey(r.tool))}</small></span>
              </Link>
            ))}
          </section>
        )}
      </div>

      <section className={styles.dock} style={{ '--n': tools.length } as CSSProperties} aria-label={t('hub.tools')}>
        <LiquidGlass />
        {!folder && (
          <div className={styles.filter}>
            <span className={styles.filterOn}>{t('hub.all')}</span>
            <button type="button" onClick={() => openFolder('some')}>SoMe</button>
            <button type="button" onClick={() => openFolder('tools')}>Tools</button>
          </div>
        )}
        <div className={styles.tools}>
          {tools.map((id) => <ToolLink key={id} id={id} />)}
        </div>
      </section>
    </div>
  )
}

function LibraryLink() {
  const t = useT()
  return <Link to={{ name: 'library' }} className={styles.folderLink}><Icon name="library" size={20} /> {t('media.title')}</Link>
}

/** «Filer» samler mappene i toppmenyen. På mobil står de samme lenkene rett i listen (knappen er skjult der). */
function FilesMenu({ collab }: { collab: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div className={styles.files} ref={root}>
      <button type="button" ref={button} className={`${styles.folderLink} ${styles.filesButton}`} aria-expanded={open} aria-controls="hub-files" onClick={() => setOpen(!open)} data-hub-files="">
        {t('hub.files')}
        <svg className={styles.chevron} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5" /></svg>
      </button>
      <div id="hub-files" className={open ? `${styles.filesList} ${styles.filesOpen}` : styles.filesList}>
        <LiquidGlass />
        <LibraryLink />
        <a className={styles.folderLink} href="/fellesmappe"><Icon name="folder" size={20} /> {t('nav.sharedFolder')}</a>
        {collab && <a className={styles.folderLink} href="/samarbeidsmappe"><Icon name="collab" size={20} /> {t('nav.collabFolder')}</a>}
      </div>
    </div>
  )
}

/** Hilsenen følger klokken på brukerens enhet. */
export function greetingKey(hour: number): 'hub.morning' | 'hub.day' | 'hub.evening' {
  return hour >= 5 && hour < 10 ? 'hub.morning' : hour >= 10 && hour < 18 ? 'hub.day' : 'hub.evening'
}

/** Alle verktøyene: de man bruker mest først (video, bilde, ukens program). */
const ALL_TOOLS: readonly ToolId[] = ['motion-design', 'photo-design', 'loop-studio', 'thumbnail-studio', 'campaign-studio', 'isolate-subject', 'mockups']

function ToolLink({ id }: { id: ToolId }) {
  const t = useT()
  const tool = toolById(id)
  return (
    <Link
      to={{ name: 'tool', tool: id, query: {} }}
      className={styles.tool}
      title={t(`hub.do.${id}`)}
      // forhåndslasting: når pekeren kommer inn eller beveger seg over kortet (kortet kan dukke opp under en stillestående
      // peker når en mappe åpnes), ved trykk og ved fokus
      onPointerEnter={() => preloadTool(tool)}
      onPointerMove={() => preloadTool(tool)}
      onPointerDown={() => preloadTool(tool)}
      onFocus={() => preloadTool(tool)}
    >
      <ToolGlyph id={id} />
      <span>{t(toolTitleKey(id))}</span>
      {!tool.load && <small>{t('tool.notBuilt.badge')}</small>}
    </Link>
  )
}
