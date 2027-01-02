'use no memo'
// Leser fra kontrolleren (c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { dialogs } from '../../shared/ui/dialogs'
import { useWorkspace } from '../../app/workspace-factory'
import type { ProjectId } from '../../domain/ids'
import { exportProjectPackage } from '../../services/projects/package'
import st from '../../shared/ui/Start.module.css'
import { FileBrowser } from '../file-browser/FileBrowser'
import { bundle, download, each, type OpResult } from '../file-browser/ops'
import type { BrowserRow } from '../file-browser/rows'
import { TrashButton, TrashView, useLocalTrash, type Trashed } from '../file-browser/trash'
import { useTx as useFileTx } from '../file-browser/texts'
import { useFileDrop, useRun, type FileDrop } from '../file-browser/use-files'
import type { State, ThumbController } from './controller'
import type { Template } from './engine/backup'
import { clone, MAX_TPL, uid } from './engine/model'
import { TEMPLATE_SCHEMA, type TplDoc } from './repo'
import type { Phrase, Tx } from './texts'

export interface TplRow extends BrowserRow { t: Template }
export interface TplFiles { rows: TplRow[]; busy: boolean; drop: FileDrop<TplRow>; move: (l: readonly TplRow[], cat: string | null) => void; run: ReturnType<typeof useRun>['run'] }

/** Radene og flyttingen ligger hos startsiden, så kategoriene øverst også kan ta imot maler som dras. */
export function useTplFiles(c: ThumbController, S: State): TplFiles {
  const ft = useFileTx()
  const name = new Map(S.cats.map((k) => [k.id, k.name]))
  const rows: TplRow[] = S.tpls.filter((t) => name.has(t.catId)).map((t) => ({ key: t.id, name: t.name, folder: t.catId, folderLabel: name.get(t.catId) ?? '', updated: t.updated, thumb: t.thumb, t }))
  const { busy, run } = useRun({ flash: (t) => c.flash(t as Phrase), after: () => Promise.resolve() })
  const drop = useFileDrop('thumbnail', rows, busy)
  const move = (l: readonly TplRow[], cat: string | null) => {
    if (cat === null) return
    const list = l.filter((r) => r.folder !== cat)
    if (!list.length) return
    // en kategori har plass til høyst fem maler: de som får plass, flyttes, og resten meldes
    const fit = list.slice(0, Math.max(0, MAX_TPL - c.tplsOf(cat).length))
    const ids = new Set(fit.map((r) => r.key))
    void run(async () => done(!fit.length || (await c.editTpls((all) => [...all.filter((t) => !ids.has(t.id)), ...all.filter((t) => ids.has(t.id)).map((t) => ({ ...t, catId: cat }))])), fit, list),
      (n) => ft('{n} flyttet til «{name}».', { n, name: name.get(cat) ?? '' }), (names) => ft('Ikke gjort for {names}: en kategori har plass til høyst {max} maler.', { names, max: MAX_TPL }))
  }
  return { rows, busy, drop, move, run }
}
function done(ok: boolean, fit: readonly TplRow[], list: readonly TplRow[]): OpResult {
  if (!ok) throw new Error('save')
  return { ok: fit.length, kept: list.slice(fit.length).map((r) => r.name), error: null }
}

/** «Alle maler»: den felles filoversikten på tvers av kategoriene. */
export function AllTemplates({ c, S, tx, files }: { c: ThumbController; S: State; tx: Tx; files: TplFiles }) {
  const ft = useFileTx()
  const { projects, assets } = useWorkspace()
  const { rows, busy, drop, move, run } = files
  const trash = useLocalTrash('thumbnail-studio')
  const docOf = (p: Trashed) => p.doc as Partial<TplDoc>
  /** Tilbake i kategorien sin; er den full eller borte, i den første med plass. Er alle fulle, blir malen liggende. */
  async function restore(p: Trashed): Promise<boolean> {
    const cat = c.packageCat(docOf(p).catId ?? '')
    if (c.tplsOf(cat).length >= MAX_TPL || !(await projects.restore(p.id))) return false
    await c.reloadTpls()
    if (docOf(p).catId !== cat) await c.editTpls((all) => all.map((t) => (t.id === p.id ? { ...t, catId: cat } : t)))
    return true
  }

  const duplicate = (list: TplRow[]) => {
    const room = new Map(S.cats.map((k) => [k.id, MAX_TPL - c.tplsOf(k.id).length]))
    const fit = list.filter((r) => {
      const n = room.get(r.t.catId) ?? 0
      room.set(r.t.catId, n - 1)
      return n > 0
    })
    const ids = new Set(fit.map((r) => r.key))
    void run(async () => done(!fit.length || (await c.editTpls((all) => all.flatMap((t) => (ids.has(t.id) ? [t, { ...clone(t), id: 'new-' + uid(), name: `${t.name} (${tx('kopi')})`, updated: Date.now() }] : [t])))), fit, [...fit, ...list.filter((r) => !ids.has(r.key))]),
      (n) => ft('{n} kopiert.', { n }), (names) => ft('Ikke gjort for {names}: en kategori har plass til høyst {max} maler.', { names, max: MAX_TPL }))
  }
  async function remove(list: TplRow[]) {
    const [one] = list
    if (!one || !await dialogs.confirm(list.length === 1 ? ft('Slette «{name}»? Du kan hente tilbake fra papirkurven i 30 dager.', { name: one.name }) : ft('Slette {n} maler? De ligger i papirkurven i 30 dager og kan hentes tilbake.', { n: list.length }))) return
    const ids = new Set(list.map((r) => r.key))
    void run(async () => {
      if (!(await c.editTpls((all) => all.filter((t) => !ids.has(t.id))))) throw new Error('save')
      // en mal som er endret i en annen fane, slettes ikke (repo.saveTpls)
      const left = new Set(c.s.tpls.map((t) => t.id))
      const kept = list.filter((r) => left.has(r.key)).map((r) => r.name)
      return { ok: list.length - kept.length, kept, error: null }
    }, (n) => ft('{n} slettet.', { n }), (names) => ft('Ikke slettet: {names}. Endret i en annen fane. Se over og slett på nytt om du vil.', { names }))
  }
  const rename = (r: TplRow, name: string) => void run(async () => done(await c.editTpls((all) => all.map((t) => (t.id === r.key ? { ...t, name: name.slice(0, 60), updated: Date.now() } : t))), [r], [r]), () => ft('Navnet er endret.'))
  const save = (list: TplRow[]) => void run(async () => {
    const out: { name: string; blob: Blob }[] = []
    const r = await each(list, async (x) => {
      const p = await exportProjectPackage({ projects, assets }, TEMPLATE_SCHEMA, x.key as ProjectId)
      out.push({ name: p.fileName, blob: p.blob })
    })
    if (out.length) {
      const f = await bundle(out, 'thumbnails.zip')
      download(f.blob, f.name)
    }
    return r
  }, (n) => ft('{n} lastet ned som prosjektfil.', { n }), (names) => ft('Ikke lastet ned: {names}.', { names }))

  const flash = (t: string) => c.flash(t as Phrase)
  if (trash.open) return <TrashView trash={trash} id="thumbnail" px="ts" thumb={(p) => docOf(p).thumb ?? ''} many={(n) => ft('{n} maler', { n })} run={run} busy={busy} flash={flash} restore={restore} />
  if (!rows.length && !trash.items.length) return null
  return (
    <section className={st.section} data-ts-all="">
      <h2 className={st.h2}>{ft('Alle maler')}</h2>
      <FileBrowser<TplRow> id="thumbnail" px="ts" rows={rows} groups={S.cats.map((k) => ({ name: k.id, label: k.name, full: c.tplsOf(k.id).length >= MAX_TPL }))} folder={undefined}
        words={{ search: ft('Søk i malene'), title: ft('Alle maler'), many: (n) => ft('{n} maler', { n }), move: ft('Flytt til kategori'), outside: null }}
        ready busy={busy} drop={drop} flash={flash} attrs={(r) => ({ 'data-ts-file': r.name })} open={(r) => c.fromHome(r.t.catId, r.t)}
        status={(r) => r.folderLabel ?? ''} move={move} duplicate={duplicate} rename={rename} save={save} remove={remove} tools={<TrashButton trash={trash} px="ts" drop={drop} remove={remove} />}
        empty={(searching) => searching && <span className={st.note}>{ft('Ingen treff.')}</span>} />
    </section>
  )
}
