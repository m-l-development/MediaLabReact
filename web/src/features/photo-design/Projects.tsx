'use no memo'
// Leser fra kontrolleren (c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { dialogs } from '../../shared/ui/dialogs'
import type { ReactNode } from 'react'
import { useWorkspace } from '../../app/workspace-factory'
import type { ProjectId } from '../../domain/ids'
import { exportProjectPackage } from '../../services/projects/package'
import { Icon } from '../../shared/ui/Icon'
import st from '../../shared/ui/Start.module.css'
import { FileBrowser } from '../file-browser/FileBrowser'
import { bundle, download, each } from '../file-browser/ops'
import type { BrowserRow } from '../file-browser/rows'
import { TrashButton, TrashView, useLocalTrash } from '../file-browser/trash'
import { useTx as useFileTx } from '../file-browser/texts'
import { useFileDrop, useRun } from '../file-browser/use-files'
import type { PhotoController, PState } from './controller'
import { uid } from './engine/model'
import { PROJECT_SCHEMA, type PdEntry, type PdStored } from './repo'
import type { Phrase, Tx } from './texts'

interface Row extends BrowserRow { e: PdEntry }

/** «Mine prosjekter» i Photo: den felles filoversikten, med kategoriene som grupper (kategoriene tar imot prosjekter som dras). */
export function Projects({ c, S, tx, entries, below }: { c: PhotoController; S: PState; tx: Tx; entries: readonly PdEntry[]; below: (e: PdEntry) => ReactNode }) {
  const ft = useFileTx()
  const { projects, assets } = useWorkspace()
  const repo = c.store
  const known = (cat: string | null) => (cat && S.cats.includes(cat) ? cat : null)
  const rows: Row[] = entries.map((e) => ({ key: e.id, name: e.name, folder: known(e.cat), updated: e.updated, thumb: e.thumb, e }))
  const flash = (t: string) => c.flash(t as Phrase)
  const { busy, run } = useRun({ flash, after: () => c.refresh() })
  const drop = useFileDrop('photo', rows, busy)
  const trash = useLocalTrash('photo-design')

  /** Leser på nytt og lagrer med revisjonskontroll, så en annen fanes endringer ikke skrives over. */
  const edit = async (id: string, fn: (s: PdStored) => void) => {
    const s = await repo.open(id)
    fn(s)
    await repo.save(id, s)
  }
  const move = (list: readonly Row[], cat: string | null) => void run(() => each(list.filter((r) => r.folder !== cat), (r) => edit(r.key, (s) => {
    if (cat) s.doc.cat = cat
    else delete s.doc.cat
  })), (n) => (cat ? ft('{n} flyttet til «{name}».', { n, name: cat }) : ft('{n} er uten kategori.', { n })))
  const duplicate = (list: readonly Row[], cat?: string | null) => void run(() => each(list, async (r) => {
    const s = await repo.open(r.key)
    const doc = { ...s.doc, id: uid('p'), name: `${r.name} (${tx('kopi')})` }
    if (cat) doc.cat = cat
    else if (cat === null) delete doc.cat
    await repo.save(null, { ...s, doc })
  }), (n) => ft('{n} kopiert.', { n }))
  async function remove(list: readonly Row[]) {
    const [one] = list
    if (!one || !await dialogs.confirm(list.length === 1 ? ft('Slette «{name}»? Du kan hente tilbake fra papirkurven i 30 dager.', { name: one.name }) : ft('Slette {n} prosjekter? De ligger i papirkurven i 30 dager og kan hentes tilbake.', { n: list.length }))) return
    // QL-13: et prosjekt som er lagret på nytt i en annen fane siden listen ble lest, slettes ikke
    void run(() => each(list, async (r) => {
      try {
        await repo.remove(r.key)
      } catch (e) {
        const x = e as { code?: string; current?: unknown } | null
        if (x?.code === 'project_conflict') return !x.current
        throw e
      }
      return true
    }), (n) => ft('{n} slettet.', { n }), (names) => ft('Ikke slettet: {names}. Endret i en annen fane. Se over og slett på nytt om du vil.', { names }))
  }
  const save = (list: readonly Row[]) => void run(async () => {
    const files: { name: string; blob: Blob }[] = []
    const r = await each(list, async (x) => {
      const p = await exportProjectPackage({ projects, assets }, PROJECT_SCHEMA, x.key as ProjectId)
      files.push({ name: p.fileName, blob: p.blob })
    })
    if (files.length) {
      const f = await bundle(files, `${ft('Prosjekter').toLowerCase()}.zip`)
      download(f.blob, f.name)
    }
    return r
  }, (n) => ft('{n} lastet ned som prosjektfil.', { n }), (names) => ft('Ikke lastet ned: {names}.', { names }))

  if (trash.open) return <TrashView trash={trash} id="photo" px="pd" thumb={(p) => (p.doc as Partial<PdStored>).thumb ?? ''} many={(n) => ft('{n} prosjekter', { n })} run={run} busy={busy} flash={flash} restore={(p) => projects.restore(p.id)} />
  if (!rows.length && !trash.items.length) return null

  const loose = rows.some((r) => r.folder === null)
  return (
    <section className={st.section} data-pd-projects="">
      {/* kategorier for prosjektene (TB-8E2793): filter, nye prosjekter havner i valgt kategori, dra et prosjekt hit for å flytte det */}
      <div className={st.sectionHead}>
        <h2 className={st.h2}>{tx('Mine prosjekter')}</h2>
        <div className={st.filter} role="group" aria-label={tx('Kategori')}>
          <button type="button" data-pd-projcat="*" aria-pressed={S.projCat == null} onClick={() => c.setProjCat(null)}>{tx('Alle')} · {rows.length}</button>
          {S.cats.map((cc) => {
            const n = rows.filter((p) => p.folder === cc).length
            return <button key={cc} type="button" data-pd-projcat={cc} aria-pressed={S.projCat === cc} onClick={() => c.setProjCat(cc)} {...drop.target(`c:${cc}`, (l) => move(l, cc))}>{cc}{n ? ` · ${n}` : ''}</button>
          })}
          {loose && <button type="button" data-pd-projcat="" aria-pressed={S.projCat === ''} onClick={() => c.setProjCat('')} {...drop.target('c:', (l) => move(l, null))}>{tx('Uten kategori')}</button>}
          <button type="button" data-pd-projcat-new="" onClick={() => c.newCat('proj')}>{tx('+ Ny kategori')}</button>
        </div>
      </div>
      {known(S.projCat) && <span className={st.note}>{tx('Nye prosjekter lagres i «{name}».', { name: S.projCat ?? '' })}</span>}
      <FileBrowser<Row> id="photo" px="pd" rows={rows} groups={S.cats.map((name) => ({ name }))} folder={S.projCat == null ? undefined : known(S.projCat)}
        words={{ search: ft('Søk i prosjektene'), title: tx('Mine prosjekter'), many: (n) => ft('{n} prosjekter', { n }), move: ft('Flytt til kategori'), outside: tx('Uten kategori') }}
        tools={<TrashButton trash={trash} px="pd" drop={drop} remove={remove} />}
        ready busy={busy} drop={drop} flash={flash} attrs={(r) => ({ 'data-project': r.name })} open={(r) => void c.open(r.key)}
        status={({ e, folder }) => [e.batch != null ? tx('Bildeserie · {n} bilder', { n: e.batch }) : `${e.w} × ${e.h}`, S.projCat == null ? folder : ''].filter(Boolean).join(' · ')}
        preview={(_, view) => <Icon name="photo-design" size={view === 'list' ? 20 : 40} />} below={(r) => below(r.e)}
        move={move} duplicate={duplicate} rename={(r, name) => void run(() => each([r], () => edit(r.key, (s) => { s.doc.name = name })), () => ft('Navnet er endret.'))} save={save} remove={remove}
        empty={(searching) => <span className={st.note} data-pd-projcat-empty="">{searching ? ft('Ingen treff.') : tx('Ingen prosjekter i denne kategorien ennå. Dra et prosjekt til kategorien, eller lag et nytt prosjekt mens kategorien er valgt.')}</span>} />
    </section>
  )
}
