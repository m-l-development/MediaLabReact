import { dialogs } from '../../shared/ui/dialogs'
import { use, useRef, useState } from 'react'
import { WorkspaceContext } from '../../app/workspace-factory'
import type { ProjectId } from '../../domain/ids'
import {
  estimatePackage, exportProjectPackage, importProjectPackage, packageErrorText, PACKAGE_EXT, type ImportResult,
} from '../../services/projects/package'
import type { ProjectSchema } from '../../services/projects/project-service'
import { format, useLang, type Lang } from '../../shared/i18n/i18n'

const TEXT = {
  export: { no: 'Eksporter prosjekt (.mlproj)', en: 'Export project (.mlproj)' },
  import: { no: 'Importer prosjekt (.mlproj)', en: 'Import project (.mlproj)' },
  pick: { no: 'Prosjekt som skal eksporteres', en: 'Project to export' },
  busyExport: { no: 'Lager prosjektpakke …', en: 'Creating project package …' },
  busyImport: { no: 'Leser prosjektpakke …', en: 'Reading project package …' },
  done: { no: 'Prosjektpakken er lastet ned.', en: 'The project package has been downloaded.' },
  big: { no: 'Prosjektpakken blir stor (ca. {mb} MB). Vil du fortsette?', en: 'The project package will be large (about {mb} MB). Continue?' },
  imported: { no: 'Importert som nytt prosjekt: «{name}».', en: 'Imported as a new project: “{name}”.' },
  external: { no: '{n} bilde(r) fra Fellesmappe/Dropbox er ikke med i pakken og hentes derfra.', en: '{n} image(s) from the shared folder/Dropbox are not in the package and are loaded from there.' },
  missing: { no: '{n} medium/medier mangler og må legges inn på nytt.', en: '{n} media file(s) are missing and must be added again.' },
  versions: { no: '{n} eldre versjon(er) kunne ikke leses og er ikke med.', en: '{n} older version(s) could not be read and are not included.' },
  unsaved: { no: 'Det siste du gjorde, er ikke lagret ennå, så prosjektfilen er ikke laget. Prøv igjen når alt er lagret.', en: 'Your latest changes are not saved yet, so the project file was not created. Try again when everything is saved.' },
  failExport: { no: 'Kunne ikke lage prosjektpakken.', en: 'Could not create the project package.' },
} as const
const t = (lang: Lang, k: keyof typeof TEXT, v?: Record<string, string | number>) => format(TEXT[k][lang], v)

function download(b: Blob, name: string) {
  const u = URL.createObjectURL(b)
  const a = document.createElement('a')
  a.href = u
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(u), 60000)
}

export interface ProjectPackageButtonsProps<TDoc> {
  schema: ProjectSchema<TDoc>
  /** Prosjektene som kan eksporteres. Ett prosjekt → bare knappen; flere → nedtrekksliste + knapp; tomt → bare import. */
  projects: readonly { id: string; name: string }[]
  /** Etter vellykket import (f.eks. hente listen på nytt). */
  onImported?: (r: ImportResult<TDoc>) => void
  /** Tilpass dokumentet før det lagres (f.eks. kategori som ikke finnes her). */
  adjust?: (doc: TDoc) => TDoc
  /** Melding til brukeren; standard er en liten statuslinje ved knappene. */
  onMessage?: (text: string) => void
  buttonClassName?: string | undefined
  selectClassName?: string | undefined
  /** Lagrer det siste før eksporten; false = noe er fortsatt ulagret, og eksporten stopper. */
  beforeExport?: () => Promise<boolean>
  /** Skjul eksport eller import. */
  hideExport?: boolean
  hideImport?: boolean
}

/**
 * Knappene «Eksporter prosjekt (.mlproj)» og «Importer prosjekt (.mlproj)» for et hvilket som helst verktøy.
 * Bruker arbeidsflaten (WorkspaceContext); uten den tegnes ingenting.
 */
export function ProjectPackageButtons<TDoc>(props: ProjectPackageButtonsProps<TDoc>) {
  const { schema, projects, onImported, adjust, onMessage, buttonClassName, selectClassName, hideExport, hideImport, beforeExport } = props
  const ws = use(WorkspaceContext)
  const lang = useLang()
  const input = useRef<HTMLInputElement>(null)
  const [sel, setSel] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  if (!ws) return null
  const say = (s: string) => (onMessage ? onMessage(s) : setStatus(s))
  const chosen = projects.find((p) => p.id === sel) ?? projects[0]

  async function doExport() {
    if (!ws || !chosen || busy) return
    setBusy(true)
    say(t(lang, 'busyExport'))
    try {
      if (beforeExport && !(await beforeExport())) {
        say(t(lang, 'unsaved'))
        return
      }
      const project = await ws.projects.open(schema, chosen.id as ProjectId)
      const est = await estimatePackage(project, ws.assets, schema)
      if (est.warn && !est.tooLarge && !await dialogs.confirm(t(lang, 'big', { mb: Math.round(est.bytes / 1024 / 1024) }))) {
        say('')
        return
      }
      const r = await exportProjectPackage({ projects: ws.projects, assets: ws.assets }, schema, chosen.id as ProjectId)
      download(r.blob, r.fileName)
      const extra = r.manifest.missing.length ? ' ' + t(lang, 'missing', { n: r.manifest.missing.length }) : ''
      const lost = r.versionsLeftOut ? ' ' + t(lang, 'versions', { n: r.versionsLeftOut }) : ''
      say(t(lang, 'done') + extra + lost)
    } catch (e) {
      const m = packageErrorText(e, lang)
      say(m === packageErrorText(null, lang) ? t(lang, 'failExport') : m)
    } finally {
      setBusy(false)
    }
  }

  async function doImport(f: File) {
    if (!ws || busy) return
    setBusy(true)
    say(t(lang, 'busyImport'))
    try {
      const r = await importProjectPackage({ projects: ws.projects, assets: ws.assets }, schema, f, adjust ? { adjust } : {})
      const parts = [t(lang, 'imported', { name: r.project.name })]
      if (r.external.length) parts.push(t(lang, 'external', { n: r.external.length }))
      if (r.missing.length) parts.push(t(lang, 'missing', { n: r.missing.length }))
      say(parts.join(' '))
      onImported?.(r)
    } catch (e) {
      say(packageErrorText(e, lang))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {!hideExport && projects.length > 1 && (
        <select className={selectClassName ?? buttonClassName} aria-label={t(lang, 'pick')} data-mlproj-pick="" value={chosen?.id ?? ''} onChange={(e) => setSel(e.target.value)}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      {!hideExport && projects.length > 0 && (
        <button type="button" className={buttonClassName} data-mlproj-export="" disabled={busy} onClick={() => void doExport()}>{t(lang, 'export')}</button>
      )}
      {!hideImport && (
        <>
          <button type="button" className={buttonClassName} data-mlproj-import="" disabled={busy} onClick={() => input.current?.click()}>{t(lang, 'import')}</button>
          <input ref={input} type="file" hidden accept={`${PACKAGE_EXT},application/zip,application/x-medialab-project`} onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void doImport(f)
          }} />
        </>
      )}
      {!onMessage && status && <span role="status" data-mlproj-status="">{status}</span>}
    </>
  )
}
