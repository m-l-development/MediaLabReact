import { dialogs } from '../../shared/ui/dialogs'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useWorkspace } from '../../app/workspace-factory'
import type { ProjectEnvelope } from '../../domain/project'
import type { ToolId } from '../../domain/tool'
import { purgeAt, TRASH_DAYS } from '../../services/projects/project-service'
import { useLang } from '../../shared/i18n/i18n'
import { useStore } from '../../shared/lib/store'
import { Icon } from '../../shared/ui/Icon'
import st from '../../shared/ui/Start.module.css'
import { FileBrowser } from './FileBrowser'
import { each } from './ops'
import type { BrowserRow } from './rows'
import { useTx } from './texts'
import { useFileDrop, type FileDrop, type useRun } from './use-files'

export type Trashed = ProjectEnvelope
export interface LocalTrash {
  items: readonly Trashed[]
  open: boolean
  setOpen: (v: boolean) => void
  /** Sletter for godt (og rydder det verktøyet har ved siden av prosjektet). */
  purge: (p: Trashed) => Promise<void>
}

/** Papirkurven på enheten for ett verktøy. Det som har ligget der i mer enn 30 dager, slettes når oversikten åpnes. */
export function useLocalTrash(tool: ToolId, cleanup?: (p: Trashed) => Promise<void>): LocalTrash {
  const { projects } = useWorkspace()
  const rev = useStore(projects.revision)
  const [items, setItems] = useState<readonly Trashed[]>([])
  const [open, setOpen] = useState(false)
  const clean = useRef(cleanup)
  useEffect(() => { clean.current = cleanup })
  const purge = useCallback(async (p: Trashed) => {
    await projects.purge(p.id)
    // det ved siden av er bare opprydding: prosjektet er borte uansett
    await clean.current?.(p).catch(() => undefined)
  }, [projects])
  useEffect(() => {
    let live = true
    const load = async () => {
      const all = await projects.listTrash(tool)
      if (!live) return
      setItems(all.filter((p) => purgeAt(p) > Date.now()))
      for (const p of all) if (purgeAt(p) <= Date.now()) await purge(p)
    }
    const read = () => void load().catch(() => undefined)
    read()
    window.addEventListener('focus', read)
    return () => {
      live = false
      window.removeEventListener('focus', read)
    }
  }, [projects, tool, rev, purge])
  return { items, open, setOpen, purge }
}

export function usePurgeDate(): (p: Trashed) => string {
  const tx = useTx()
  const lang = useLang()
  return (p) => tx('Slettes {date}', { date: new Date(purgeAt(p)).toLocaleDateString(lang === 'en' ? 'en-GB' : 'nb-NO') })
}

/** «Papirkurv» i verktøylinjen; prosjekter kan dras hit for å slettes. */
export function TrashButton<R extends BrowserRow>({ trash, px, drop, remove }: { trash: LocalTrash; px: string; drop: FileDrop<R>; remove: (l: R[]) => void }) {
  const tx = useTx()
  return <button type="button" className={st.button} onClick={() => trash.setOpen(true)} {...{ [`data-${px}-trash`]: trash.items.length }} {...drop.target('trash', remove)}>
    <Icon name="trash" size={16} /> {tx('Papirkurv')}{trash.items.length ? ` · ${trash.items.length}` : ''}
  </button>
}

interface Row extends BrowserRow { p: Trashed }

/** Papirkurven i Photo, Thumbnail og Motion (Campaign viser den sammen med papirkurven i skyen). */
export function TrashView({ trash, id, px, thumb, many, run, busy, flash, restore }: {
  trash: LocalTrash; id: string; px: string; thumb: (p: Trashed) => string; many: (n: number) => string
  run: ReturnType<typeof useRun>['run']; busy: boolean; flash: (t: string) => void
  /** → false når prosjektet må bli liggende (ikke plass i kategorien). */
  restore: (p: Trashed) => Promise<boolean>
}) {
  const tx = useTx()
  const date = usePurgeDate()
  const rows: Row[] = trash.items.map((p) => ({ key: p.id, name: p.name, folder: null, updated: p.trashedAt ?? 0, thumb: thumb(p), p }))
  const drop = useFileDrop(`${id}-trash`, rows, busy)
  const back = (l: readonly Row[]) => void run(() => each(l, (r) => restore(r.p)), (n) => tx('{n} hentet tilbake.', { n }), (names) => tx('Ikke hentet tilbake: {names}. Kategoriene er fulle.', { names }))
  async function purge(l: readonly Row[]) {
    const [one] = l
    if (!one || !await dialogs.confirm(l.length === 1 ? tx('Slette «{name}» for godt? Dette kan ikke angres.', { name: one.name }) : tx('Slette {n} for godt? Dette kan ikke angres.', { n: l.length }))) return
    void run(() => each(l, (r) => trash.purge(r.p)), (n) => tx('{n} slettet for godt.', { n }))
  }
  return (
    <section className={st.section} {...{ [`data-${px}-trash-view`]: '' }}>
      <h2 className={st.h2}>{tx('Papirkurv')}</h2>
      <span className={st.note}>{tx('Det du sletter, ligger her i {n} dager og kan hentes tilbake. Bildene og videoene ligger i Dine medier hele tiden.', { n: TRASH_DAYS })}</span>
      <FileBrowser<Row> id={id} px={px} rows={rows} groups={[]} folder={undefined} words={{ search: tx('Søk i papirkurven'), title: tx('Papirkurv'), many }}
        ready busy={busy} drop={drop} flash={flash} attrs={(r) => ({ 'data-trashed': r.name })} open={() => undefined} status={(r) => date(r.p)}
        preview={(_, view) => <Icon name="trash" size={view === 'list' ? 20 : 40} />} remove={purge}
        trash={{
          bar: (l) => <>
            <button type="button" className={st.button} disabled={busy} onClick={() => back(l)} {...{ [`data-${px}-restore`]: '' }}><Icon name="undo" size={16} /> {tx('Hent tilbake')}</button>
            <button type="button" className={st.button} disabled={busy} onClick={() => purge(l)} {...{ [`data-${px}-purge`]: '' }}><Icon name="trash" size={16} /> {tx('Slett for godt')}</button>
          </>,
          menu: (l) => [{ label: tx('Hent tilbake'), onSelect: () => back(l) }, { label: tx('Slett for godt') + ' …', keys: 'Delete', separator: true, onSelect: () => purge(l) }],
          idle: () => null,
        }}
        tools={<>
          <button type="button" className={st.button} onClick={() => trash.setOpen(false)} {...{ [`data-${px}-trash-back`]: '' }}><Icon name="back" size={16} /> {tx('Tilbake')}</button>
          {rows.length > 0 && <button type="button" className={st.button} disabled={busy} onClick={() => purge(rows)} {...{ [`data-${px}-empty-trash`]: '' }}>{tx('Tøm papirkurven')}</button>}
        </>}
        empty={(searching) => <p className={st.note}>{tx(searching ? 'Ingen treff.' : 'Papirkurven er tom.')}</p>} />
    </section>
  )
}

