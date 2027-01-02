import { dialogs } from '../../shared/ui/dialogs'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useWorkspace } from '../../app/workspace-factory'
import { packageErrorText } from '../../services/projects/package'
import { useLang } from '../../shared/i18n/i18n'
import { Icon, type IconName } from '../../shared/ui/Icon'
import { StartHead } from '../../shared/ui/StartHead'
import st from '../../shared/ui/Start.module.css'
import type { Ask } from '../file-browser/Dialogs'
import { FileBrowser } from '../file-browser/FileBrowser'
import { download, type OpResult } from '../file-browser/ops'
import { folderList } from '../file-browser/rows'
import { useLocalTrash, usePurgeDate } from '../file-browser/trash'
import { useFileDrop, useRun } from '../file-browser/use-files'
import { sameFolder } from '../media-library/folders'
import { ProjectPackageButtons } from '../project-package/ProjectPackageButtons'
import type { CampaignCloud, CloudState } from './cloud'
import { mb, useChurch } from './CloudUi'
import type { CampaignController, CState } from './controller'
import { CampaignFileOps, opError } from './file-ops'
import { CAMPAIGN_FOLDERS_KEY, deletePlan, fileRows, inPlace, nowInCloud, trashRows, unsure, type FileRow, type Place } from './files'
import { CAMPAIGN_SCHEMA, type Campaign } from './model'
import type { Phrase, Tx } from './texts'
import { DocPreview, useMediaCache } from './ui'
import base from './CampaignStudio.module.css'

const PLACES: [Place, Phrase, IconName][] = [['all', 'Alle', 'hub'], ['device', 'På denne enheten', 'folder'], ['cloud', 'I skyen', 'cloud'], ['shared', 'Delt med meg', 'collab'], ['trash', 'Papirkurv', 'trash']]
const EMPTY: Record<Place, Phrase> = {
  all: 'Ingen kampanjer her. Dra en kampanje hit, eller trykk «Ny kampanje».', device: 'Ingen kampanjer er lagret på denne enheten.',
  cloud: 'Ingen kampanjer i skyen ennå. Velg en kampanje og trykk «Lagre i skyen», eller dra den hit.', shared: 'Ingen har delt en kampanje med deg ennå.', trash: 'Papirkurven er tom.',
}
/** Filoversikten: kampanjene på enheten og i skyen samlet, med mapper, søk, utvalg, høyreklikk, taster og dra og slipp. */
export function CampaignFiles({ c, cloud, C, tx, S, place: wanted, setPlace }: { c: CampaignController; cloud: CampaignCloud | null; C: CloudState | null; tx: Tx; S: CState; place: Place; setPlace: (p: Place) => void }) {
  const lang = useLang()
  const church = useChurch()
  const churchId = church?.id ?? null
  const { projects, assets, settings } = useWorkspace()
  const media = useMediaCache(assets, 'files')
  const [ops] = useState(() => new CampaignFileOps(c, cloud))
  const trash = useLocalTrash('campaign-studio', (p) => ops.cleanup(p))
  const purgeDate = usePurgeDate()
  const [stored, setStored] = useState<string[]>([])
  const on = !!C?.on
  const place: Place = on || wanted === 'trash' ? wanted : 'all'
  const folder = place === 'trash' || place === 'shared' ? null : S.folder
  const all = useMemo(() => fileRows(S.list, on ? (C?.list ?? null) : null, C?.asked), [S.list, C?.list, C?.asked, on])
  const trashed = useMemo(() => trashRows(on ? (C?.trash ?? null) : null, trash.items), [on, C?.trash, trash.items])
  const rows = useMemo(() => (place === 'trash' ? trashed : inPlace(all, place)), [all, place, trashed])
  const rowsInTrash = trashed.length
  const folders = useMemo(() => folderList(stored, all), [stored, all])
  const loadFolders = useCallback(() => settings.get<string[]>(CAMPAIGN_FOLDERS_KEY).then((f) => setStored(Array.isArray(f) ? f : []), () => undefined), [settings])
  useEffect(() => void loadFolders(), [loadFolders])
  const reload = useCallback(async () => {
    if (on) await cloud?.refresh(churchId)
  }, [on, cloud, churchId])
  useEffect(() => {
    void reload()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])

  const { busy, setBusy, run: runAll } = useRun({
    flash: (t) => c.flash(t as Phrase), errorText: (e) => tx(opError(e) as Phrase),
    after: async () => {
      await c.refresh()
      await reload()
    },
  })
  const drop = useFileDrop('campaigns', rows, busy)
  const go = (p: Place, f: string | null = null) => {
    setPlace(p)
    c.set({ folder: f })
  }

  // ---------- handlinger ----------

  const run = (fn: () => Promise<OpResult>, done: Phrase, kept: Phrase = 'Disse ble ikke endret: {names}.', vars: Record<string, string | number> = {}) => runAll(fn, (n) => tx(done, { n, ...vars }), (names) => tx(kept, { names }))
  function open(r: FileRow) {
    if (r.local) void c.open(r.local.id)
    else if (r.cloud) void cloud?.open(r.cloud.id)
  }
  const move = (list: readonly FileRow[], f: string | null) => void run(() => ops.organize(list.filter((r) => (r.folder ?? null) !== f || r.shared), { folder: f }),
    f === null ? '{n} flyttet ut av mappen.' : '{n} flyttet til «{folder}».', 'Ikke flyttet: {names}. Delte kampanjer kan bare eieren flytte.', { folder: f ?? '' })
  const duplicate = (list: readonly FileRow[], f?: string | null) => void run(() => ops.duplicate(list, f), '{n} kopiert.')
  const upload = (list: readonly FileRow[]) => void run(() => ops.upload(list, churchId), '{n} lagret i skyen.', 'Ikke lagret i skyen: {names}.')
  const restore = (list: readonly FileRow[]) => void run(() => ops.restore(list), '{n} hentet tilbake.')
  async function purge(list: readonly FileRow[]) {
    const [one] = list
    if (!one || !await dialogs.confirm(list.length === 1 ? tx('Slette «{name}» for godt? Dette kan ikke angres.', { name: one.name }) : tx('Slette {n} kampanjer for godt? Dette kan ikke angres.', { n: list.length }))) return
    void run(() => ops.purge(list, trash.purge), '{n} slettet for godt.')
  }
  /** Versjonene finnes bare på enheten: kopien her går i papirkurven, og følger med når kampanjen åpnes igjen. */
  const kept = (list: readonly FileRow[]) => (list.some((r) => r.local?.versions) ? tx('Versjoner som bare er lagret her, blir med til papirkurven på denne enheten i 30 dager. Åpner du kampanjen her igjen, følger de med.') : '')
  async function remove(picked: readonly FileRow[]) {
    if (!picked.length || busy) return
    if (place === 'trash') return purge(picked)
    // skylisten kan mangle eller være gammel: spør skyen først, så teksten under og slettingen blir riktig
    let list = picked
    if (cloud && picked.some((r) => r.cloud || r.local?.cloud)) {
      setBusy(true)
      const now = await cloud.fresh(churchId).finally(() => setBusy(false))
      if (now) list = nowInCloud(picked, now.list, now.asked)
      if (!list.length) return c.flash('Kampanjen er allerede slettet.')
    }
    const p = deletePlan(list, on)
    const doing = [...p.trash, ...p.gone, ...p.here]
    const [one] = doing
    const maybe = p.gone.filter(unsure).length, gone = p.gone.length - maybe
    if (!one) return c.flash('Delte kampanjer kan bare eieren slette.')
    const lines = [
      doing.length === 1 ? tx('Slette «{name}»?', { name: one.name }) : tx('Slette {n} kampanjer?', { n: doing.length }),
      p.trash.length ? tx('{n} flyttes til papirkurven i skyen og kan hentes tilbake i 30 dager. Den som en kampanje er delt med, mister den også.', { n: p.trash.length }) : '',
      gone ? tx('{n} flyttes til papirkurven på denne enheten og kan hentes tilbake i 30 dager.', { n: gone }) : '',
      maybe ? tx('Skyen svarer ikke nå. {n} flyttes bare til papirkurven på denne enheten, og blir liggende i skyen og hos dem den er delt med.', { n: maybe }) : '',
      p.here.length ? tx('{n} er delt med deg og fjernes bare fra denne enheten.', { n: p.here.length }) : '',
      kept(p.here),
      p.skip.length ? tx('{n} kan bare eieren slette, og blir stående.', { n: p.skip.length }) : '',
    ]
    if (!await dialogs.confirm(lines.filter(Boolean).join('\n\n'))) return
    void run(() => ops.remove(doing), maybe ? '{n} slettet fra denne enheten.' : '{n} slettet.', 'Ikke slettet: {names}. Skyen har ikke bekreftet at alt er lastet opp.')
  }
  /** Frigjør plass her; kampanjen blir liggende i skyen. */
  async function dropHere(list: readonly FileRow[]) {
    const mine = list.filter((r) => r.local && r.cloud)
    if (!mine.length || !await dialogs.confirm([tx('Fjerne {n} fra denne enheten? De ligger fortsatt i skyen.', { n: mine.length }), kept(mine)].filter(Boolean).join('\n\n'))) return
    void run(() => ops.dropLocal(mine), '{n} fjernet fra denne enheten.', 'Ikke fjernet: {names}. Skyen har ikke bekreftet at alt er lastet opp.')
  }
  const save = (list: readonly FileRow[]) => void run(async () => {
    const p = await ops.pack(list, { projects, assets })
    if (p.r.ok) download(p.blob, p.name)
    return p.r
  }, '{n} lastet ned som prosjektfil.', 'Ikke lastet ned: {names}.')
  async function take(files: File[]) {
    if (!files.length || busy) return
    setBusy(true)
    const r = await ops.importFiles(files, folder, { projects, assets }).finally(() => setBusy(false))
    const bad = r.kept.length ? `${r.kept.join(', ')}: ${packageErrorText(r.error, lang === 'en' ? 'en' : 'no')}` : ''
    const other = r.other ? tx('Her kan du slippe prosjektfiler (.mlproj). Bilder legger du inn når kampanjen er åpen.') : ''
    c.flash([r.ok ? tx('{n} hentet inn.', { n: r.ok }) : '', bad, other].filter(Boolean).join(' ') as Phrase)
  }

  const category = (list: readonly FileRow[], ask: (a: Ask) => void) => ask({ title: tx('Kategori'), label: tx('Kategori (tomt = ingen)'), value: list.length === 1 ? list[0]?.cat ?? '' : '', optional: true, hints: c.cats(), save: (v) => void run(() => ops.organize(list, { cat: v }), 'Kategorien er endret.') })

  async function saveFolders(fn: (list: string[]) => string[]) {
    await settings.update<string[]>(CAMPAIGN_FOLDERS_KEY, (l) => fn(Array.isArray(l) ? l : []))
    await loadFolders()
  }
  const newFolder = (n: string, list: readonly FileRow[]) => void saveFolders((l) => [...l, n]).then(() => { if (list.length) move(list, n) }, () => c.flash('Kunne ikke lagre. Prøv igjen.'))
  // det nye navnet først: stopper flyttingen midtveis, finnes begge mappene
  const renameFolder = (f: string, n: string) => void run(async () => {
    await saveFolders((l) => [...l, n])
    const r = await ops.organize(all.filter((x) => x.folder !== null && sameFolder(x.folder, f)), { folder: n })
    await saveFolders((l) => l.filter((x) => !sameFolder(x, f) || x === n))
    if (S.folder !== null && !r.kept.length) c.set({ folder: n })
    return r.kept.length ? r : { ...r, ok: 1 }
  }, 'Mappen har fått nytt navn.')
  async function removeFolder(f: string) {
    const inside = all.filter((x) => x.folder !== null && sameFolder(x.folder, f))
    if (!await dialogs.confirm(tx('Fjerne mappen «{name}»? Kampanjene i den slettes ikke, men legges utenfor mappen.', { name: f }))) return
    void run(async () => {
      const r = await ops.organize(inside, { folder: null })
      if (!r.kept.length) await saveFolders((l) => l.filter((x) => !sameFolder(x, f)))
      if (S.folder !== null) c.set({ folder: null })
      return r.kept.length ? r : { ...r, ok: 1 }
    }, 'Mappen er fjernet.')
  }

  /** Delingen ligger i kampanjen: åpne den og vis «Kampanjen i skyen». */
  async function share(r: FileRow) {
    if (r.local) await c.open(r.local.id)
    else if (r.cloud) await cloud?.open(r.cloud.id)
    if (c.s.view === 'campaign') c.set({ dialog: { kind: 'cloud' } })
  }
  const local = (l: readonly FileRow[]) => l.filter((x) => !x.cloud && (!x.local?.cloud || x.lost))
  const cloudPlace = on && place !== 'all' && place !== 'device'
  const placeDrop: Partial<Record<Place, (l: FileRow[]) => void>> = place === 'trash'
    ? { all: restore, cloud: restore }
    : { cloud: (l) => upload(local(l)), trash: remove }

  const versions = (r: FileRow) => (r.here?.doc as Partial<Campaign> | undefined)?.versions?.length ?? 0
  const status = (r: FileRow): string => [
    r.size === null ? '' : tx(r.size === 1 ? '{n} side' : '{n} sider', { n: r.size }),
    folder === null ? r.folder ?? '' : '', r.cat ?? '',
    r.shared ? tx('Delt av {name}', { name: r.cloud?.owner_name ?? tx('en annen') }) : on && r.lost ? tx('Ikke lenger i skyen, bare på denne enheten') : on && !r.here && (r.cloud || r.local?.cloud) ? tx(r.local ? 'I skyen' : 'Bare i skyen') : '',
    r.cloud?.mine && (r.cloud.shared || r.cloud.member_count > 0) ? tx('Delt') : '',
    r.here && on ? (versions(r) ? tx(versions(r) === 1 ? '{n} versjon på denne enheten' : '{n} versjoner på denne enheten', { n: versions(r) }) : tx('På denne enheten')) : '', r.here && !r.cloud ? purgeDate(r.here) : '',
    place === 'trash' && r.cloud?.purge_at ? tx('Slettes {date}', { date: new Date(r.cloud.purge_at).toLocaleDateString(lang === 'en' ? 'en-GB' : 'nb-NO') }) : '',
  ].filter(Boolean).join(' · ')

  return (
    <FileBrowser<FileRow> id="campaign" px="cs" rows={rows} all={all} groups={folders.map((name) => ({ name }))} folder={place === 'trash' || place === 'shared' ? undefined : folder}
      words={{ search: tx('Søk i kampanjene'), title: tx('Kampanjer'), many: (n) => tx('{n} kampanjer', { n }), size: tx('Antall sider'), move: tx('Flytt til mappe'), outside: tx('Utenfor mapper') }}
      ready={S.ready} loading={cloudPlace && !rows.length && !C?.list && !C?.listError} busy={busy} blocked={!!S.dialog} drop={drop} flash={(t) => c.flash(t as Phrase)}
      attrs={(r) => ({ 'data-cs-campaign': r.name })} open={open} status={status}
      preview={(r, view) => (r.local?.doc ? <DocPreview doc={r.local.doc} max={300} label={tx('Bilde')} media={media} lazy /> : <Icon name={r.cloud ? 'cloud' : 'campaign-studio'} size={view === 'list' ? 20 : 40} />)}
      move={move} duplicate={duplicate} save={save} remove={remove}
      rename={(r, name) => void run(() => ops.organize([r], { name }), 'Navnet er endret.')}
      extraMenu={(list, ask) => {
        const [r] = list
        return [
          ...(on && local(list).length ? [{ label: tx('Lagre i skyen'), onSelect: () => upload(local(list)) }] : []),
          ...(on && r?.cloud && list.length === 1 ? [{ label: tx('Del …'), onSelect: () => void share(r) }] : []),
          ...(on && list.some((x) => x.local && x.cloud) ? [{ label: tx('Fjern fra denne enheten …'), onSelect: () => dropHere(list) }] : []),
          { label: tx('Kategori') + ' …', disabled: list.every((x) => x.readOnly), onSelect: () => category(list, ask) },
        ]
      }}
      extraBar={(list) => on && local(list).length > 0 && <button type="button" className={st.button} disabled={busy} onClick={() => upload(local(list))} data-cs-pick-upload=""><Icon name="cloud" size={16} /> {tx('Lagre i skyen')}</button>}
      trash={place !== 'trash' ? undefined : {
        bar: (l) => <>
          <button type="button" className={st.button} disabled={busy} onClick={() => restore(l)} data-cs-restore=""><Icon name="undo" size={16} /> {tx('Hent tilbake')}</button>
          <button type="button" className={st.button} disabled={busy} onClick={() => purge(l)} data-cs-purge=""><Icon name="trash" size={16} /> {tx('Slett for godt')}</button>
        </>,
        menu: (l) => [{ label: tx('Hent tilbake'), onSelect: () => restore(l) }, { label: tx('Slett for godt') + ' …', keys: 'Delete', separator: true, onSelect: () => purge(l) }],
        idle: (l) => <button type="button" className={st.button} disabled={busy} onClick={() => purge(l)} data-cs-empty-trash="">{tx('Tøm papirkurven')}</button>,
      }}
      folders={{ shown: place !== 'trash' && place !== 'shared', go: (f) => go(place, f), create: newFolder, rename: renameFolder, remove: removeFolder }}
      newItem={{ label: tx('Ny kampanje'), onSelect: () => c.set({ dialog: { kind: 'new' } }) }} onFiles={(f) => void take(f)}
      tools={(on || all.length > 0 || trash.items.length > 0 || place === 'trash') && <div className={st.filter} role="group" aria-label={tx('Sted')}>
        {PLACES.filter(([k]) => on || k === 'all' || k === 'trash').map(([k, l, icon]) => <button key={k} type="button" aria-pressed={place === k} onClick={() => go(k)} data-cs-place={k} {...(placeDrop[k] ? drop.target(`place:${k}`, placeDrop[k]) : {})}><Icon name={icon} size={16} /> {tx(l)}{k === 'trash' && rowsInTrash ? ` · ${rowsInTrash}` : ''}</button>)}
      </div>}
      notice={C?.listError && <div className={base.bulk} role="alert" data-cs-cloud-msg=""><span className={base.fill}>{tx(C.listError as Phrase)}</span><button type="button" className={base.ghost} onClick={() => void reload()}>{tx('Prøv igjen')}</button></div>}
      empty={(searching) => (place === 'all' && folder === null && !searching
        ? <div className={st.empty}>
          <svg width="200" height="112" viewBox="0 0 200 112" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="2" width="108" height="62" rx="4" /><path d="M14 38h52M14 50h30" /><rect x="122" y="2" width="34" height="62" rx="4" /><path d="M130 44h18M130 52h10" /><rect x="168" y="22" width="30" height="42" rx="4" /><path d="M175 48h16M175 55h9M56 64v14h127V64M139 64v14M120 78v10" /><path d="M96 88h48v22H96zM106 99h28" /></svg>
          <h2 className={st.h2}>{tx('Lag ett budskap i alle formater')}</h2>
          <p>{tx('Ingen kampanjer ennå. Trykk «Ny kampanje» for å starte fra en mal, et tomt prosjekt eller et arrangement.')}</p>
        </div>
        : (!cloudPlace || C?.list) && <div className={st.empty}><Icon name={place === 'trash' ? 'trash' : place === 'shared' ? 'collab' : place === 'cloud' ? 'cloud' : 'folder'} size={48} /><p>{tx(searching ? 'Ingen treff.' : EMPTY[place])}</p></div>)}
      foot={on && C?.usage && cloudPlace && <p className={st.note} data-cs-cloud-usage="">
        {tx('Du bruker {a} av {b} MB i skyen.', { a: mb(C.usage.user_bytes), b: mb(C.usage.user_limit) })}
        {C.usage.church_bytes != null && C.usage.church_limit != null && ` ${tx('Menighetens delte kampanjer bruker {a} av {b} MB.', { a: mb(C.usage.church_bytes), b: mb(C.usage.church_limit) })}`}
      </p>}>
      <StartHead title={tx('Campaign Studio')} lead={tx('Hele kampanjen samlet: flere sider og formater med felles arrangementsinformasjon.')}>
        <ProjectPackageButtons schema={CAMPAIGN_SCHEMA} projects={[]} buttonClassName={st.button} adjust={(d) => ({ ...d, folder })} onImported={() => void c.refresh()} />
        <button type="button" className={st.primary} onClick={() => c.set({ dialog: { kind: 'new' } })} data-cs-new="">{tx('+ Ny kampanje')}</button>
      </StartHead>
    </FileBrowser>
  )
}
