'use no memo'
// Komponentene leser fra kontrollerne (c.s, photo.s); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { dialogs } from '../../shared/ui/dialogs'
import { downloadBlob } from '../../shared/export/download'
import { PHOTO_FAVS } from '../../shared/templates/favorites'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import type { ToolProps } from '../../app/tools'
import { useWorkspace } from '../../app/workspace-factory'
import { useServices } from '../../app/services'
import { createStore, subscribeSettled, useStore, type Store } from '../../shared/lib/store'
import { ZipWriter } from '../../shared/lib/zip'
import { MissingNotice } from '../../shared/export/MissingNotice'
import type { AssetService } from '../../services/assets/asset-service'
import { exportMissing, pageUses, useLostSrcs } from './export-missing'
import { errorMessage, extOf } from '../../shared/export'
import { MissingMedia } from '../missing-media/MissingMedia'
import { ProjectPackageButtons } from '../project-package/ProjectPackageButtons'
import { CAMPAIGN_SCHEMA } from './model'
import { TemplatePicker } from '../../shared/templates/TemplatePicker'
import { FORMATS, mmOf, type Format, type PdDoc } from '../photo-design/engine/model'
import { TplThumb } from '../photo-design/TplThumb'
import { LIB_CATS, loadLibrary, type LibPhoto } from '../photo-design/engine/templates'
import type { PhotoController } from '../photo-design/controller'
import PhotoWorkspace from '../photo-design/PhotoWorkspace'
import { CampaignController, type CState } from './controller'
import type { Conflict } from './merge'
import { ConflictDialog as SharedConflictDialog } from '../cloud-projects/ConflictDialog'
import { GroupDialog, MoveGroupDialog, ThemeDialog } from './GroupDialogs'
import { LayoutPicker } from './LayoutPicker'
import { layoutById } from './layouts'
import { defaultGroup, EMPTY_EVENT, EVENT_KEYS, formatOf, groupOf, MAX_SAVED, savedOverLimit, themeOfPage, versionSize, type Campaign, type EventInfo, type EventKey, type Page, type Version } from './model'
import { NewPages } from './NewPages'
import { ThreadDialog } from './ThreadDialog'
import { EN, useTx, type Phrase, type Tx, type Vars } from './texts'
import { groupTplName } from './GroupDialogs'
import { formatKeys, osKeys } from '../../shared/ui/shortcuts'
import { ContextMenu, type MenuItem } from '../../shared/ui/ContextMenu'
import { pasteStamp, readPaste } from '../../shared/lib/app-clipboard'
import { useMockupPopup } from '../mockups/useMockupPopup'
import { SuggestDialog } from '../photo-design/SuggestPanel'
import { popupOpen } from '../../shared/lib/popup'
import type { AssetId } from '../../domain/ids'
import type { ToolId } from '../../domain/tool'
import { sendTargets } from '../../app/send-targets'
import { toolTitleKey } from '../../shared/i18n/messages'
import { useT } from '../../shared/i18n/i18n'
import { AskDialog, DocPreview, Modal, useMediaCache, type Ask, type MediaCache } from './ui'
import { exportBase } from './export-names'
import { fitUpload } from '../../shared/media/upload-fit'
import { CloudSync } from '../../services/projects/cloud-sync'
import { CAMPAIGN_CLOUD } from './cloud-codec'
import { CampaignCloud, type CloudState } from './cloud'
import { dragBadge } from '../file-browser/drag-badge'
import { CampaignFiles } from './CampaignFiles'
import type { Place } from './files'
import { CloudButton, CloudDialog, CloudNotices } from './CloudUi'
import { MakeSlides } from './MakeSlides'
import { bookletPages } from './make-pages'
import { Presenter, type Slide } from './Presenter'
import { imposition, pagesPdf, sheetsOf, type PageImage } from '../../shared/export/pages-pdf'
import { pptx } from '../../shared/export/pptx'
import { fileSlug } from '../../shared/export/filename'
import { Icon } from '../../shared/ui/Icon'
import s from './CampaignStudio.module.css'

/** Sider som dras i forløpet (ikke filer utenfra). */
const PAGE_DRAG = 'application/x-medialab-pages'
const KEY_LABEL: Record<EventKey, Phrase> = { title: 'Tittel', when: 'Dato og klokkeslett', date: 'Dato', time: 'Klokkeslett', place: 'Sted', desc: 'Beskrivelse', contact: 'Kontakt' }

const download = (b: Blob, name: string) => downloadBlob(b, name, 4000)

function Thumb({ p, tx, max = 180, media }: { p: Page; tx: Tx; max?: number; media?: MediaCache | null }) {
  if (p.stored.thumb) return <img src={p.stored.thumb} alt="" style={{ maxWidth: max, maxHeight: max }} />
  return <DocPreview doc={p.stored.doc} max={max} label={tx('Bilde')} media={media ?? null} />
}

type ExpFmt = 'png' | 'jpg' | 'webp' | 'tiff' | 'pdf'
const EXP_FMTS: readonly ExpFmt[] = ['png', 'jpg', 'webp', 'tiff', 'pdf']
/** Alle de valgte sidene i én fil: PDF, hefte (to sider per ark, klart til å brettes) eller PowerPoint. */
type JoinFmt = 'pdf1' | 'booklet' | 'pptx'
const JOIN: readonly (readonly [JoinFmt, Phrase])[] = [['pdf1', 'Samlet PDF'], ['booklet', 'Hefte til bretting (PDF)'], ['pptx', 'PowerPoint']]
const isJoin = (f: ExpFmt | JoinFmt): f is JoinFmt => JOIN.some(([k]) => k === f)

/** Hva siden er laget av: tema og layout, annen mal, blank eller kopi. */
function pageKind(tx: Tx, c: Campaign, p: Page): string {
  const l = p.layout
  const th = themeOfPage(c, p)
  // med rød tråd: malens navn + «rød tråd» (identiteten er malens med kampanjens felles skrift/farger/pynt)
  const t = th ? (th.of ? `${th.name} · ${tx('rød tråd')}` : th.name) : tx('Uten mal')
  const lay = l?.layoutId === 'egen' ? tx('Egen side') : layoutById(l?.layoutId)?.name ?? (l?.source === 'template' ? tx('Malens egen komposisjon') : l?.source === 'copy' ? tx('Kopi') : tx('Fri layout'))
  return `${t} · ${lay}`
}

const fmtLabel = (tx: Tx, d: Pick<PdDoc, 'w' | 'h'>) => {
  const f = formatOf(d)
  return f ? `${tx(f.l as Phrase)} · ${d.w} × ${d.h}` : `${d.w} × ${d.h}`
}

// ---------- dialoger ----------

function EventFields({ value, onChange, tx }: { value: EventInfo; onChange: (e: EventInfo) => void; tx: Tx }) {
  const f = (k: keyof EventInfo, label: Phrase, ph: Phrase, area = false) => (
    <label className={s.field}>
      <span>{tx(label)}</span>
      {area
        ? <textarea rows={3} value={value[k]} placeholder={tx(ph)} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
        : <input value={value[k]} placeholder={tx(ph)} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />}
    </label>
  )
  return (
    <div className={s.fields} data-cs-event="">
      {f('title', 'Arrangement', 'F.eks. Påskekonsert')}
      <div className={s.row2}>{f('date', 'Dato', 'F.eks. Søndag 12. april')}{f('time', 'Klokkeslett', 'F.eks. 19:00')}</div>
      {f('place', 'Sted', 'F.eks. Kirken')}
      {f('desc', 'Beskrivelse', 'Kort om arrangementet', true)}
      {f('contact', 'Kontakt', 'Telefon, e-post eller nettside')}
    </div>
  )
}

function FormatChecks({ value, onChange, tx }: { value: string[]; onChange: (v: string[]) => void; tx: Tx }) {
  return (
    <div className={s.formats} role="group" aria-label={tx('Formater')}>
      {FORMATS.map((f) => (
        <label key={f.k} className={s.check}>
          <input type="checkbox" checked={value.includes(f.k)} onChange={(e) => onChange(e.target.checked ? [...value, f.k] : value.filter((x) => x !== f.k))} data-cs-fmt={f.k} />
          <span>{tx(f.l as Phrase)} <small>{f.w} × {f.h}</small></span>
        </label>
      ))}
    </div>
  )
}

type LibItem = { id: string; name: string; desc: string; cat: string; order: number; t: LibPhoto }

/** Velg en ferdig Photo-mal (samme bibliotek og forhåndsvisning som i Photo Design). */
function TplPick({ tx, onPick, onClose }: { tx: Tx; onPick: (t: LibPhoto) => void; onClose: () => void }) {
  const [lib, setLib] = useState<LibPhoto[] | null>(null)
  useEffect(() => {
    let live = true
    loadLibrary().then((l) => live && setLib(l), () => live && setLib([]))
    return () => {
      live = false
    }
  }, [])
  const items = useMemo<LibItem[]>(() => (lib ?? []).map((t, i) => ({ id: t.id, name: t.name, desc: t.format, cat: t.cat, order: i, t })), [lib])
  return (
    <TemplatePicker title={tx('Velg mal')} lead={tx('Malen blir første side. Flere formater legger du til etterpå.')} onClose={onClose}
      libLabel={tx('Ferdige maler')} cancelLabel={tx('Avbryt')}
      lib={{ items, cats: LIB_CATS, catLabel: (k) => tx(k as Phrase), loading: lib == null, aspect: '1 / 1', attr: 'data-cs-tpl', favKey: PHOTO_FAVS, preview: (x) => <TplThumb id={x.id} w={x.t.doc.w} h={x.t.doc.h} />, onPick: (x) => onPick(x.t) }} />
  )
}

function NewDialog({ c, tx }: { c: CampaignController; tx: Tx }) {
  const [mode, setMode] = useState<'pages' | 'tpl' | 'blank' | 'event' | 'slides' | 'booklet'>('pages')
  const [name, setName] = useState('')
  const [ev, setEv] = useState<EventInfo>({ ...EMPTY_EVENT })
  const [fmts, setFmts] = useState<string[]>(['sq', 'story'])
  const [pick, setPick] = useState(false)
  const [sug, setSug] = useState(false)
  const [count, setCount] = useState(8)
  const [making, setMaking] = useState(false)
  const close = () => c.set({ dialog: null })
  const nm = () => name.trim() || ev.title.trim() || tx('Ny kampanje')
  const blankDocs = () => FORMATS.filter((f) => fmts.includes(f.k)).map((f) => ({ doc: { ...blankDoc(f), name: f.l }, name: tx(f.l as Phrase) }))
  // ferdige sider (lysbilder, hefte) legges i kampanjen akkurat slik de er laget
  const createWith = async (pages: Page[]) => {
    if (!pages.length) return false
    await c.create(nm(), ev, [], { groups: [defaultGroup()], pages })
    return true
  }
  const makeBooklet = async () => {
    setMaking(true)
    try {
      await createWith(await bookletPages(count, nm(), { cover: tx('Forside'), page: (n) => tx('Side {n}', { n }), back: tx('Bakside'), head: tx('Overskrift'), body: tx('Skriv teksten her. Teksten brytes automatisk til bredden på siden.') }, defaultGroup().id))
    } catch (e) {
      console.warn(e)
      c.flash('Noe gikk galt. Prøv igjen.')
    } finally {
      setMaking(false)
    }
  }
  return (
    <Modal label={tx('Ny kampanje')} onClose={close} wide={mode !== 'pages'} xl={mode === 'pages'}>
      <div className={s.tabs} role="tablist">
        {([['pages', 'Sider og temaer'], ['tpl', 'Fra mal'], ['blank', 'Tomt prosjekt'], ['event', 'Fra arrangement'], ['slides', 'Lysbilder fra tekst'], ['booklet', 'Hefte']] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={mode === k} className={s.tab} onClick={() => setMode(k)} data-cs-mode={k}>{tx(l)}</button>
        ))}
      </div>
      <label className={s.field}><span>{tx('Navn på kampanjen')}</span><input value={name} placeholder={tx('F.eks. Påskekonsert 2027')} onChange={(e) => setName(e.target.value)} data-cs-name="" /></label>
      {mode === 'event' && <EventFields value={ev} onChange={setEv} tx={tx} />}
      {mode === 'blank' && <FormatChecks value={fmts} onChange={setFmts} tx={tx} />}
      {mode === 'pages' && <>
        <details className={s.eventBox} data-cs-event-box="">
          <summary>{tx('Arrangementsinformasjon (valgfritt) – fylles inn i sidene')}</summary>
          <EventFields value={ev} onChange={setEv} tx={tx} />
        </details>
        <NewPages c={c} tx={tx} name={nm} event={ev} />
      </>}
      {mode === 'slides' && <MakeSlides tx={tx} pages={[]} title={name} onCancel={close} onMake={createWith} groupId={defaultGroup().id} />}
      {mode === 'booklet' && <>
        <div className={s.rowWrap} role="group" aria-label={tx('Antall sider')}>
          <span className={s.note}>{tx('Antall sider')}</span>
          {[4, 8, 12, 16, 20, 24].map((n) => <button key={n} type="button" className={s.chip} aria-pressed={count === n} onClick={() => setCount(n)} data-cs-booklet-n={n}>{n}</button>)}
        </div>
        <p className={s.note}>{tx('Sider i A5 med forside, overskrifter, tekst og sidetall. Når heftet er ferdig, velger du «Hefte til bretting» i eksporten og skriver ut på vanlige A4-ark.')}</p>
        <div className={s.modalFoot}>
          <button type="button" className={s.ghost} onClick={close}>{tx('Avbryt')}</button>
          <button type="button" className={s.primary} disabled={making} onClick={() => void makeBooklet()} data-cs-booklet-make="">{tx('Lag hefte')}</button>
        </div>
      </>}
      {mode !== 'pages' && mode !== 'slides' && mode !== 'booklet' && <><p className={s.note}>{tx(mode === 'tpl' ? 'Velg en ferdig mal. Alt er vanlige lag som kan endres.' : mode === 'blank' ? 'Én tom side per format. Du kan legge til flere sider og formater senere.' : 'Informasjonen fylles inn i sidene, og kan oppdateres senere for alle eller utvalgte sider.')}</p>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={close}>{tx('Avbryt')}</button>
        {mode === 'blank'
          ? <button type="button" className={s.primary} disabled={!fmts.length} onClick={() => void c.create(nm(), ev, blankDocs())} data-cs-create="">{tx('Opprett kampanje')}</button>
          : <button type="button" className={s.primary} onClick={() => setPick(true)} data-cs-choose-tpl="">{tx('Velg mal …')}</button>}
        {mode !== 'blank' && <button type="button" className={s.ghost} onClick={() => setSug(true)} data-cs-suggest="">{tx('Designforslag …')}</button>}
        {mode === 'event' && <button type="button" className={s.ghost} onClick={() => void c.create(nm(), ev, [])} data-cs-create-empty="">{tx('Opprett uten mal')}</button>}
      </div></>}
      {sug && <SuggestDialog mode="new" onClose={() => setSug(false)} onUse={(d) => { setSug(false); void c.create(nm(), ev, [{ doc: d, name: d.name }]) }} />}
      {pick && <TplPick tx={tx} onClose={() => setPick(false)} onPick={(t) => {
        setPick(false)
        void c.create(nm(), ev, [{ doc: structuredClone(t.doc), name: t.name }])
      }} />}
    </Modal>
  )
}

function blankDoc(f: Format): PdDoc {
  const now = Date.now()
  return { id: 'p' + Math.random().toString(36).slice(2, 10), name: f.l, w: f.w, h: f.h, bg: '#ffffff', layers: [], created: now, updated: now }
}

function FormatDialog({ c, tx, pageId, media }: { c: CampaignController; tx: Tx; pageId: string; media: MediaCache }) {
  const p = c.page(pageId)
  if (!p) return null
  const d = p.stored.doc
  // F-03: størrelsen på sidens lastede bilder (eldre lag uten srcW/srcH), så motivpunktet følger med til det nye formatet
  const dims = (src: string) => {
    const E = media.media.get(src)
    return E ? { w: E.w, h: E.h } : null
  }
  return (
    <Modal label={tx('Nytt format')} onClose={() => c.set({ dialog: null })} wide>
      <p className={s.note}>{tx('Designet tilpasses det nye formatet (plassering, tekststørrelse og marger) som en ny side. Originalsiden endres ikke, og den nye siden kan redigeres fritt.')}</p>
      <div className={s.fmtGrid}>
        {FORMATS.filter((f) => !(f.w === d.w && f.h === d.h)).map((f) => (
          <button key={f.k} type="button" className={s.fmtBtn} onClick={() => c.addFormat(pageId, f, dims)} data-cs-to={f.k}>
            <span className={s.fmtBox} style={{ aspectRatio: `${f.w} / ${f.h}` }} />
            <span>{tx(f.l as Phrase)}</span><small>{f.w} × {f.h}</small>
          </button>
        ))}
      </div>
    </Modal>
  )
}

function EventDialog({ c, tx }: { c: CampaignController; tx: Tx }) {
  const [ev, setEv] = useState<EventInfo>(() => ({ ...(c.s.cur?.event ?? EMPTY_EVENT) }))
  return (
    <Modal label={tx('Arrangementsinformasjon')} onClose={() => c.set({ dialog: null })} wide>
      <EventFields value={ev} onChange={setEv} tx={tx} />
      <p className={s.note}>{tx('Når du lagrer, ser du hvilke sider som påvirkes og velger selv hva som oppdateres. Tekst du har endret for hånd, er merket.')}</p>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} onClick={() => c.setEvent(ev)} data-cs-event-save="">{tx('Lagre')}</button>
      </div>
    </Modal>
  )
}

function UpdateDialog({ c, tx, S }: { c: CampaignController; tx: Tx; S: CState }) {
  const d = S.dialog
  const items = d?.kind === 'update' ? d.items : []
  const [pick, setPick] = useState<Set<string>>(() => new Set(items.filter((x) => !x.edited).map((x) => `${x.pageId}:${x.layerId}`)))
  return (
    <Modal label={tx('Oppdatere sidene?')} onClose={() => c.applyUpdate(new Set())} wide>
      <p className={s.note}>{tx('Velg hvilke tekster som skal få den nye informasjonen. Tekster du har endret for hånd, er ikke valgt.')}</p>
      <ul className={s.updList} data-cs-updates="">
        {items.map((x) => {
          const k = `${x.pageId}:${x.layerId}`
          return (
            <li key={k}>
              <label className={s.check}>
                <input type="checkbox" checked={pick.has(k)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(k); else n.delete(k); setPick(n) }} data-cs-upd={x.pageName} />
                <span><b>{x.pageName}</b> · {tx(KEY_LABEL[x.key])}{x.edited && <em className={s.edited}> · {tx('endret for hånd')}</em>}<br /><s>{x.now}</s> → {x.next}</span>
              </label>
            </li>
          )
        })}
      </ul>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.applyUpdate(new Set())} data-cs-upd-none="">{tx('Ikke oppdater')}</button>
        <button type="button" className={s.primary} onClick={() => c.applyUpdate(pick)} data-cs-upd-apply="">{tx('Oppdater valgte ({n})', { n: pick.size })}</button>
      </div>
    </Modal>
  )
}

function VersionsDialog({ c, tx, S }: { c: CampaignController; tx: Tx; S: CState }) {
  const [name, setName] = useState('')
  const vs = [...(S.cur?.versions ?? [])].reverse()
  const over = S.cur ? savedOverLimit(S.cur) : 0
  const label = (v: Version) => v.name ?? tx(v.kind === 'auto' ? 'Automatisk' : 'Manuell')
  return (
    <Modal label={tx('Versjoner')} onClose={() => c.set({ dialog: null })} wide>
      <div className={s.rowEnd}>
        <input className={s.grow} value={name} placeholder={tx('Navn på versjonen (valgfritt)')} onChange={(e) => setName(e.target.value)} data-cs-ver-name="" />
        <button type="button" className={s.primary} onClick={() => { c.saveVersion(name); setName('') }} data-cs-ver-save="">{tx('Lagre versjon nå')}</button>
      </div>
      <p className={s.note}>{tx('Automatiske versjoner lagres første gang du endrer noe og jevnlig mens du arbeider; de nyeste beholdes, og eldre tynnes ut til én per dag og uke. Versjoner du lagrer selv, og beskyttede versjoner (tilstanden før en gjenoppretting og det som ble valgt bort i en konflikt), slettes bare når du velger det.')}</p>
      {over > 0 && <p className={s.note} role="status" data-cs-ver-over={over}>{tx('Du har {n} flere lagrede og beskyttede versjoner enn anbefalt ({max}). Ingenting slettes automatisk – slett de du ikke trenger.', { n: over, max: MAX_SAVED })}</p>}
      <ul className={s.verList} data-cs-versions="">
        {vs.map((v) => (
          <li key={v.id} data-cs-ver={label(v)}>
            <span><b>{label(v)}</b> · {new Date(v.at).toLocaleString('nb-NO')} · {tx('{n} sider', { n: versionSize(v) })}{v.keep && <em data-cs-ver-keep=""> · {tx('beskyttet')}</em>}{v.draft && <em> · {tx('uløst konflikt')}</em>}</span>
            <span className={s.rowWrap}>
              {v.draft && <button type="button" className={s.ghost} onClick={() => void c.offerDraft(v.id)} data-cs-ver-draft="">{tx('Ta inn …')}</button>}
              <button type="button" className={s.ghost} onClick={() => void c.restore(v.id)} data-cs-ver-restore={v.name ?? v.id}>{tx('Gjenopprett')}</button>
              <button type="button" className={s.ghost} onClick={async () => { if (await dialogs.confirm(tx('Slette versjonen «{name}»? Dette kan ikke angres.', { name: label(v) }))) c.deleteVersion(v.id) }} data-cs-ver-del={v.name ?? v.id}>{tx('Slett')}</button>
            </span>
          </li>
        ))}
        {!vs.length && <li className={s.note}>{tx('Ingen versjoner ennå.')}</li>}
      </ul>
    </Modal>
  )
}

/**
 * Q-02/F-08: en fane ble lukket mens konfliktdialogen sto. Mine endringer ligger i en beskyttet versjon. Dialogen viser
 * hva «Ta inn endringene mine» vil gjøre, og sider den andre fanen slettet, tas bare med hvis brukeren lar dem stå valgt.
 */
function DraftDialog({ c, tx, S }: { c: CampaignController; tx: Tx; S: CState }) {
  const d = S.dialog?.kind === 'draft' ? S.dialog : null
  const [revive, setRevive] = useState<Set<string>>(() => new Set(d?.revived.map((x) => x.id) ?? []))
  if (!d) return null
  return (
    <Modal label={tx('Uløst konflikt fra forrige gang')} onClose={() => c.set({ dialog: null })} wide>
      <p className={s.note} data-cs-draft="">{tx('En fane ble lukket før du valgte i konfliktdialogen. Endringene dine fra {when} ({n} sider) er tatt vare på som en beskyttet versjon.', { when: new Date(d.at).toLocaleString('nb-NO'), n: d.pages })}</p>
      {d.missing
        ? <p className={s.note}>{tx('Versjonens innhold finnes ikke i denne nettleseren.')}</p>
        : <>
          <p className={s.note}>{tx('«Ta inn endringene mine» fjerner ingenting fra kampanjen:')}</p>
          <ul className={s.updList} data-cs-draft-plan="">
            {d.added.length > 0 && <li data-cs-draft-added={d.added.length}>{tx('Nye sider fra deg: {names}', { names: d.added.join(', ') })}</li>}
            {d.copies.length > 0 && <li data-cs-draft-copies={d.copies.length}>{tx('Endret begge steder – din versjon legges rett etter: {names}', { names: d.copies.join(', ') })}</li>}
            {!d.added.length && !d.copies.length && !d.revived.length && <li>{tx('Endringene dine finnes allerede i kampanjen.')}</li>}
          </ul>
          {d.revived.length > 0 && <>
            <p className={s.note}><b>{tx(d.ambiguous ? 'Disse sidene finnes ikke i kampanjen nå (de kan være nye her, eller slettet i den andre fanen). Velg hvilke som skal tas med:' : 'Disse sidene ble slettet i den andre fanen, men du hadde endret dem. Velg hvilke som skal tas med igjen:')}</b></p>
            <ul className={s.updList} data-cs-draft-revived="">
              {d.revived.map((x) => (
                <li key={x.id}>
                  <label className={s.check}>
                    <input type="checkbox" checked={revive.has(x.id)} onChange={(e) => { const n = new Set(revive); if (e.target.checked) n.add(x.id); else n.delete(x.id); setRevive(n) }} data-cs-draft-revive={x.name} />
                    <span>{x.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>}
        </>}
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })} data-cs-draft-pick="later">{tx('Senere')}</button>
        <button type="button" className={s.ghost} onClick={() => c.settleDraft(d.versionId, false)} data-cs-draft-pick="keep">{tx('Behold bare som versjon')}</button>
        <button type="button" className={s.primary} autoFocus disabled={d.missing} onClick={() => c.settleDraft(d.versionId, true, revive)} data-cs-draft-pick="restore">{tx('Ta inn endringene mine')}</button>
      </div>
    </Modal>
  )
}

/** Hva et felt i en konflikt heter (navn, mappe, arrangementsfelt, gruppe …). */
function conflictLabel(tx: Tx, x: Extract<Conflict, { kind: 'field' }>): string {
  if (x.key.startsWith('event.')) return tx(KEY_LABEL[x.key.slice(6) as EventKey] ?? 'Arrangementsinformasjon')
  if (x.key.startsWith('group:')) return tx('Gruppe: {name}', { name: x.label })
  return x.label in EN ? tx(x.label as Phrase) : x.label
}

/**
 * F-07: samme side (eller felt) er endret både her og i en annen fane. Alt annet er slått sammen automatisk; her velger
 * brukeren for resten. Kan ikke lukkes uten valg, og ingenting lagres før valget er gjort.
 */
function ConflictDialog({ c, tx, S, media, cloud }: { c: CampaignController; tx: Tx; S: CState; media: MediaCache | null; /** konflikt med skyen i stedet for en annen fane */ cloud?: { items: Conflict[]; by: string | null; pick(ch: 'both' | 'mine' | 'theirs'): void } }) {
  const items = cloud ? cloud.items : S.dialog?.kind === 'conflict' ? S.dialog.items : []
  return (
    <SharedConflictDialog
      title={cloud ? tx('Endret av {name} samtidig', { name: cloud.by ?? tx('en annen') }) : tx('Endret både her og i en annen fane')}
      intro={tx(cloud ? 'Kampanjen er endret både her og i skyen. Det andre er tatt med automatisk; disse må du velge for. Endringene dine ligger trygt på denne enheten til du har valgt.' : 'Kampanjen er endret både her og i en annen fane (eller på en annen enhet). Det andre er tatt med automatisk; disse må du velge for. Endringene dine er allerede tatt vare på som en beskyttet versjon, så ingenting går tapt om fanen lukkes før du har valgt.')}
      note={tx('«Behold begge»: deres side beholdes, og din legges inn rett etter som «(min versjon)». For felt som navn og arrangementsinformasjon brukes dine. Det som velges bort, lagres alltid som en versjon.')}
      items={items.map((x) => (x.kind === 'page'
        ? { key: x.id, tag: x.mine.name, label: x.theirs.name + (x.mine.name !== x.theirs.name ? ` · ${x.mine.name}` : ''), mine: <Thumb p={x.mine} tx={tx} max={120} media={media} />, theirs: <Thumb p={x.theirs} tx={tx} max={120} media={media} /> }
        : { key: x.key, label: `${conflictLabel(tx, x)} · ${tx('Endret her')} / ${tx('Endret der')}` }))}
      labels={{ both: tx('Behold begge'), mine: tx('Bruk mine'), theirs: tx('Bruk deres'), here: tx('Endret her'), there: tx('Endret der') }}
      attr="cs"
      onPick={(ch) => (cloud ? cloud.pick(ch) : c.resolveConflict(ch))}
    />
  )
}

function ExportDialog({ c, tx, S, media, assets, run }: { c: CampaignController; tx: Tx; S: CState; media: MediaCache; assets: AssetService; run: (ids: string[], fmt: ExpFmt | JoinFmt, scale: 1 | 2, to?: ToolId | 'media') => void }) {
  const t = useT()
  const pages = S.cur?.pages ?? []
  const [ids, setIds] = useState<string[]>(() => (S.sel.length ? S.sel : pages.map((p) => p.id)))
  // et hefte (fire eller flere stående A5-sider, delelig med fire) foreslår «Hefte til bretting» med en gang
  const [fmt, setFmt] = useState<ExpFmt | JoinFmt>(() => (pages.length >= 4 && pages.length % 4 === 0 && !S.sel.length && pages.every((p) => p.stored.doc.w === 1748 && p.stored.doc.h === 2480) ? 'booklet' : 'png'))
  const [scale, setScale] = useState<1 | 2>(1)
  // F-10: varsel om det som mangler på de valgte sidene (stopper ikke eksporten)
  const chosen = pages.filter((p) => ids.includes(p.id))
  // prosjektfilen leses fra det lagrede prosjektet, så det siste lagres først
  const saveFirst = async () => {
    await c.flush()
    return !c.unsaved
  }
  const lost = useLostSrcs(pages, media, assets)
  const miss = exportMissing(chosen, fmt === 'pdf', lost, tx('Bilde'))
  const go = (to?: ToolId | 'media') => run(chosen.map((p) => p.id), fmt, scale, to)
  const join = isJoin(fmt)
  const mixed = join && new Set(chosen.map((p) => `${p.stored.doc.w}x${p.stored.doc.h}`)).size > 1
  const backs = chosen.filter((p) => join && p.stored.doc.back)
  const blanks = fmt === 'booklet' && chosen.length ? imposition(chosen.length).flat().filter((x) => x === null).length : 0
  const byFmt = (() => {
    const m = new Map<string, string[]>()
    for (const p of pages) {
      const k = fmtLabel(tx, p.stored.doc)
      m.set(k, [...(m.get(k) ?? []), p.id])
    }
    return [...m.entries()]
  })()
  return (
    <Modal label={tx('Eksporter kampanjen')} onClose={() => c.set({ dialog: null })} wide>
      <div className={s.rowWrap}>
        <button type="button" className={s.chip} onClick={() => setIds(pages.map((p) => p.id))}>{tx('Alle sider')}</button>
        {byFmt.map(([k, v]) => <button key={k} type="button" className={s.chip} onClick={() => setIds(v)} data-cs-exp-fmt={k}>{tx('Alle i {f}', { f: k })}</button>)}
      </div>
      <ul className={s.updList}>
        {pages.map((p) => (
          <li key={p.id}><label className={s.check}><input type="checkbox" checked={ids.includes(p.id)} onChange={(e) => setIds(e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id))} /><span>{p.name} <small>{fmtLabel(tx, p.stored.doc)}</small></span></label></li>
        ))}
      </ul>
      <div className={s.rowWrap}>
        {EXP_FMTS.map((f) => <button key={f} type="button" className={s.chip} aria-pressed={fmt === f} onClick={() => setFmt(f)} data-cs-exp={f}>{f.toUpperCase()}</button>)}
        {JOIN.map(([k, l]) => <button key={k} type="button" className={s.chip} aria-pressed={fmt === k} onClick={() => setFmt(k)} data-cs-exp={k}>{tx(l)}</button>)}
        {fmt !== 'pdf' && !join && ([1, 2] as const).map((k) => <button key={k} type="button" className={s.chip} aria-pressed={scale === k} onClick={() => setScale(k)}>{k}×</button>)}
      </div>
      <p className={s.note}>{tx(fmt === 'pdf1' ? 'Alle de valgte sidene i én PDF, til deling og vanlig skriver.' : fmt === 'booklet' ? 'To sider på hvert ark, i riktig rekkefølge for bretting på midten. Skriv ut på begge sider av arket og velg «vend på kortsiden».' : fmt === 'pptx' ? 'Hver side blir et lysbilde som ser likt ut på alle maskiner. Teksten kan ikke redigeres i PowerPoint, men ligger som notat.' : 'Én side lastes ned som fil; flere sider samles i en ZIP-fil. PDF er til trykk (CMYK, 300 dpi).')}</p>
      {blanks > 0 && <p className={s.note} data-cs-exp-blanks="">{tx('Et hefte trenger et sidetall som går opp i fire. Blanke sider som legges til bakerst: {n}.', { n: blanks })}</p>}
      {mixed && <p className={s.note} role="status" data-cs-exp-mixed="">{tx('De valgte sidene har ulike formater. Alle får målene til den første, med luft rundt der formen ikke passer.')}</p>}
      {backs.length > 0 && <p className={s.note} role="status">{tx('Baksiden er ikke med her: {names}. Velg PDF for å få begge sider.', { names: backs.map((p) => p.name).join(', ') })}</p>}
      <MissingNotice {...miss} />
      {/* «Bruk i …» (SHR-02): sidene lagres i Dine medier, og én side kan åpnes rett i et annet studio (nettleseren kan ikke vise TIFF) */}
      {fmt !== 'pdf' && fmt !== 'tiff' && !join && (
        <>
          <div className={s.rowWrap} data-cs-send="">
            <button type="button" className={s.ghost} disabled={!ids.length || !!S.busy} onClick={() => go('media')} data-cs-send-to="media">{tx('Lagre i Dine medier')}</button>
            {ids.length === 1 && sendTargets('campaign-studio', 'image').map((x) => (
              <button key={x.id} type="button" className={s.ghost} disabled={!!S.busy} onClick={() => go(x.id)} data-cs-send-to={x.id}>{t('share.useIn', { tool: t(toolTitleKey(x.id)) })}</button>
            ))}
          </div>
          {ids.length !== 1 && <p className={s.note}>{tx('Velg én side for å åpne den rett i et annet studio.')}</p>}
        </>
      )}
      <div className={s.rowWrap} data-cs-exp-project="">
        <span className={s.note}>{tx('Prosjektfil')}</span>
        <ProjectPackageButtons schema={CAMPAIGN_SCHEMA} projects={c.openId ? [{ id: c.openId, name: S.cur?.name ?? '' }] : []} buttonClassName={s.chip} hideImport beforeExport={saveFirst} />
      </div>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} disabled={!ids.length || !!S.busy} onClick={() => go()} data-cs-exp-run="">{tx('Eksporter ({n})', { n: ids.length })}</button>
      </div>
    </Modal>
  )
}

/** Sidene som ikke kom med i eksporten, og hva som kan gjøres. */
function ExportFailedDialog({ c, tx, dlg }: { c: CampaignController; tx: Tx; dlg: Extract<NonNullable<CState['dialog']>, { kind: 'exportFailed' }> }) {
  return (
    <Modal label={tx('Noen sider ble ikke eksportert')} onClose={() => c.set({ dialog: null })}>
      <p className={s.note}>{dlg.done ? tx(dlg.to ? '{n} sider er lagret i Dine medier. Disse kom ikke med:' : '{n} sider er lastet ned. Disse kom ikke med:', { n: dlg.done }) : tx('Ingen fil er lastet ned. Kampanjen er ikke endret.')}</p>
      <ul className={s.updList} data-cs-exp-failed="">
        {dlg.pages.map((p, i) => <li key={i}><span><b>{p.name}</b> <small>{tx(p.why)}</small></span></li>)}
      </ul>
      <p className={s.note}>{tx('Prøv igjen med 1× eller JPG, og lukk andre faner hvis enheten har lite minne.')}</p>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Lukk')}</button>
        <button type="button" className={s.primary} onClick={() => c.set({ sel: dlg.ids.filter((id) => c.page(id)), dialog: { kind: 'export' } })} data-cs-exp-again="">{tx('Prøv disse igjen …')}</button>
      </div>
    </Modal>
  )
}

/** Kobling av valgt tekstlag i editoren til et felt i arrangementsinformasjonen. */
function BindBox({ c, photo, tx, page }: { c: CampaignController; photo: PhotoController; tx: Tx; page: Page }) {
  const P = useStore(photo.state)
  const L = P.doc?.layers.find((x) => x.id === P.sel)
  if (!L || L.type !== 'text') return <p className={s.note}>{tx('Velg en tekst i bildet for å koble den til arrangementsinformasjonen.')}</p>
  const cur = page.binds[L.id] ?? ''
  return (
    <label className={s.field}>
      <span>{tx('Valgt tekst henter')}</span>
      <select value={cur} onChange={(e) => c.bind(page.id, L.id, (e.target.value || null) as EventKey | null)} data-cs-bind="">
        <option value="">{tx('Ingenting (fri tekst)')}</option>
        {EVENT_KEYS.map((k) => <option key={k} value={k}>{tx(KEY_LABEL[k])}</option>)}
      </select>
    </label>
  )
}

/** Lukker «Mer»-menyen på kortet (details) etter et valg. */
function closeMenu(e: React.MouseEvent): void {
  const d = (e.currentTarget as HTMLElement).closest('details')
  if (d) d.open = false
}

/** Tekstverdier i en melding som selv er faste tekster (f.eks. hva som ble angret), oversettes også. */
function trVars(tx: Tx, v: Vars | undefined): Vars | undefined {
  if (!v) return v
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' && x in EN ? tx(x as Phrase) : x]))
}

// ---------- verktøyet ----------

const noCloud = createStore<CloudState | null>(null)
/** Tilstanden til skyen, eller null når den ikke er i bruk. */
function useCloudState(cloud: CampaignCloud | null): CloudState | null {
  return useStore((cloud?.state ?? noCloud) as Store<CloudState | null>)
}
const useCloudFlag = (cloud: CampaignCloud | null): boolean => !!useCloudState(cloud)?.on

/** Spør før sletting (kan angres, men sidene forsvinner fra oversikten). */
async function confirmDelete(c: CampaignController, tx: Tx, ids: readonly string[]): Promise<boolean> {
  if (c.denied()) return false
  const one = ids.length === 1 ? c.page(ids[0] ?? null) : null
  return ids.length > 0 && await dialogs.confirm(one ? tx('Slette «{name}»?', { name: one.name }) : tx('Slette {n} sider?', { n: ids.length }))
}

export default function CampaignStudio({ query, registerLifecycle }: ToolProps) {
  const tx = useTx()
  const { projects, assets, settings } = useWorkspace()
  const { cloudProjects, files, router } = useServices()
  const [c] = useState(() => new CampaignController(projects))
  // skyprosjekter: for alle, men vises bare når databasen har dem (probe)
  const [cloud] = useState(() => (cloudProjects
    ? new CampaignCloud(c, cloudProjects, new CloudSync({
      cloud: cloudProjects, projects, assets, store: settings, adapter: CAMPAIGN_CLOUD,
      upload: async (b, name, churchId) => (await files.upload(await fitUpload(b, name, { keepAlpha: true }), { churchId, folder: 'bilder' })).id,
      download: (id) => files.blob(id),
    }))
    : null))
  const S = useStore(c.state)
  // bildene i forhåndsvisningene: ett lager per åpen kampanje, frigjøres når kampanjen lukkes
  const cid = S.cur?.id ?? null
  const media = useMediaCache(assets, cid)
  useEffect(() => {
    if (!cloud) return
    void cloud.start()
    return () => cloud.dispose()
  }, [cloud])
  useEffect(() => {
    if (!cloud) return
    cloud.setMediaListener(() => media.retry())
    void cloud.attach(cid ? c.openId : null)
  }, [cloud, c, cid, media])
  // varsel om en delt kampanje: ?cloud=<id>
  const cloudOn = useCloudFlag(cloud)
  const asked = useRef(false)
  useEffect(() => {
    const id = query.cloud
    if (!cloud || !cloudOn || asked.current || !id || !/^[0-9a-f-]{36}$/i.test(id)) return
    asked.current = true
    void cloud.open(id)
  }, [cloud, cloudOn, query.cloud, c])
  const [ask, setAsk] = useState<Ask | null>(null)
  const [place, setPlace] = useState<Place>('all')
  // dra og slipp av sider: hvor de havner
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null)
  // ST-03: et bilde som manglet, kan være lagt inn igjen (også fra editoren eller en annen fane)
  useEffect(() => subscribeSettled(assets.revision, () => { if (media.lost) media.retry() }), [assets, media])

  // tastene i sideoversikten: angre/gjør om, og de vanlige for det som er valgt (editoren har sine egne)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (c.s.view !== 'campaign' || c.s.dialog || c.s.busy || e.altKey || popupOpen() || document.querySelector('[data-ctx-menu]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        // kampanjen lagres av seg selv; Ctrl+S lagrer med en gang og sier fra (ellers åpner nettleseren «Lagre siden»)
        e.preventDefault()
        void c.flush().then(() => { if (!c.dirty) c.flash('Kampanjen er lagret.') })
        return
      }
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox'))) return
      const key = e.key.toLowerCase()
      // de valgte sidene, ellers siden som har fokus
      const at = document.activeElement?.closest<HTMLElement>('[data-cs-id]')?.dataset.csId
      const ids = c.s.sel.length ? c.s.sel : at ? [at] : []
      if (!(e.ctrlKey || e.metaKey)) {
        if ((key === 'delete' || key === 'backspace') && ids.length) {
          e.preventDefault()
          void confirmDelete(c, tx, ids).then((yes) => { if (yes) c.removePages(ids) })
        } else if (key === 'escape' && c.s.sel.length) c.selectAll(false)
        return
      }
      if (key === 'c' || key === 'x') {
        // markert tekst kopieres som vanlig
        if (!ids.length || String(window.getSelection?.() ?? '')) return
        e.preventDefault()
        if (key === 'c') c.copyPages(ids)
        else c.cutPages(ids)
      } else if (key === 'd' && ids.length) {
        e.preventDefault()
        c.duplicatePages(ids)
      } else if (key === 'a') {
        e.preventDefault()
        c.selectAll(true)
      } else if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        c.undo()
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault()
        c.redo()
      }
    }
    const paste = (e: ClipboardEvent) => {
      if (c.s.dialog || c.s.busy || popupOpen() || document.querySelector('[data-ctx-menu]')) return
      // i editoren gjelder innlimingen lagene, bortsett fra når en side var det siste som ble kopiert
      const edit = c.s.view === 'edit'
      if (c.s.view !== 'campaign' && !(edit && c.hasPageClip() && pasteStamp(e) === c.pageStamp())) return
      const got = readPaste(e, c.pageStamp())
      if (!got) return
      e.preventDefault()
      if (got === 'own') c.pastePages(edit ? c.s.active : null)
      else c.flash('Åpne siden du vil ha bildet på, og lim inn der.')
    }
    window.addEventListener('keydown', k)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', k)
      window.removeEventListener('paste', paste)
    }
  }, [c, tx])
  // høyreklikkmenyen for en side (oversikten og sidelisten i editoren)
  const [ctx, setCtx] = useState<{ x: number; y: number; id: string } | null>(null)
  const [photo, setPhoto] = useState<PhotoController | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const photoRef = useRef<PhotoController | null>(null)
  /** Bildet som venter på at en side åpnes (?asset=…). */
  const asset = useRef<AssetId | null>(null)
  useEffect(() => {
    photoRef.current = photo
  }, [photo])
  // oversikten: kampanjens forløp (rekkefølgen) eller sidene etter mal
  const [ov, setOv] = useState<'seq' | 'groups'>('seq')
  const mock = useMockupPopup()
  const [show, setShow] = useState<Slide[] | null>(null)
  const pending = useRef<((p: PhotoController) => void) | null>(null)

  useEffect(() => {
    void c.refresh()
  }, [c])
  useEffect(() => {
    // S-P-04: navigering bort (router-vakten) lagrer også den innebygde editorens ulagrede endringer, ikke bare kampanjen
    const saveAll = async () => {
      const p = photoRef.current
      if (p && c.s.view === 'edit' && p.s.view === 'edit' && p.dirty) await p.saveNow().catch(() => undefined)
      await c.flush()
    }
    registerLifecycle({
      save: async () => {
        await saveAll()
        if (c.failed) throw new Error('unsaved')
      }, isBusy: () => !!c.s.busy,
      // QL-07: lukkes verktøyet uten at vakten har lagret (f.eks. annen vei ut), tas editorens og kampanjens ulagrede
      // endringer vare på i nødlageret før opprydding
      dispose: () => {
        const p = photoRef.current
        const st = p && c.s.view === 'edit' && p.s.view === 'edit' && p.dirty && p.s.projectId ? p.currentStored() : null
        // siden innholdet hører til, også når en annen side er valgt og på vei inn
        c.rescueNow(st && p?.s.projectId ? { pageId: p.s.projectId, stored: st } : null)
        c.dispose()
      },
    })
    // lukking av fanen/omlasting (pagehide): endringene skrives først synkront til nødlageret (tilbys ved neste
    // åpning), deretter lagres de vanlig så langt nettleseren rekker
    const hide = () => {
      const p = photoRef.current
      const st = p && c.s.view === 'edit' && p.s.view === 'edit' && p.dirty && p.s.projectId ? p.currentStored() : null
      c.rescueNow(st && p?.s.projectId ? { pageId: p.s.projectId, stored: st } : null)
      void saveAll()
    }
    window.addEventListener('pagehide', hide)
    return () => window.removeEventListener('pagehide', hide)
  }, [registerLifecycle, c])

  // editoren åpner siden som er valgt (og bytter side uten å montere editoren på nytt)
  useEffect(() => {
    if (!photo || !S.active || S.view !== 'edit') return
    if (photo.s.projectId === S.active && photo.s.view === 'edit') return
    void (async () => {
      if (photo.s.view === 'edit' && photo.dirty) await photo.saveNow()
      await photo.open(S.active as string)
      // «Åpne i Campaign» fra Dine medier: bildet legges på siden som ble åpnet
      const id = asset.current
      if (!id || photo.s.view !== 'edit' || c.s.busy) return
      asset.current = null
      try {
        const [a, b] = await Promise.all([assets.get(id), assets.open(id)])
        photo.receive(b, a?.name ?? 'bilde')
        // bildet er tatt imot: adressen skal ikke legge det inn en gang til ved omlasting
        const r = router.route.get()
        if (r.name === 'tool' && r.tool === 'campaign-studio' && r.query.asset === id) {
          const { asset: _a, ...rest } = r.query
          router.navigate({ ...r, query: rest }, { replace: true })
        }
      } catch {
        c.flash('Bildet kunne ikke åpnes.')
      }
    })()
  }, [photo, S.active, S.view, assets, c, router])

  // «Åpne i Campaign» (?asset=…): det finnes ingen side å legge bildet på ennå, så brukeren velger den først
  const assetParam = query?.asset
  useEffect(() => {
    if (!assetParam) return
    asset.current = assetParam as AssetId
    c.flash('Åpne en kampanje og en side, så legges bildet inn.')
  }, [assetParam, c])

  // «Fortsett» på forsiden (?p=…): kampanjen åpnes, og adressen ryddes så omlasting ikke åpner den en gang til
  const projectParam = query?.p
  useEffect(() => {
    if (!projectParam) return
    const r = router.route.get()
    if (r.name !== 'tool' || r.query.p !== projectParam) return
    const { p: _p, ...rest } = r.query
    router.navigate({ ...r, query: rest }, { replace: true })
    if (!c.s.cur) void c.open(projectParam)
  }, [projectParam, router, c])

  // et layoutbytte, malbytte eller angre/gjør om som endret den åpne siden: editoren leser siden på nytt
  const seen = useRef(0)
  useEffect(() => {
    if (!photo || S.reload === seen.current || S.view !== 'edit' || !S.active) return
    seen.current = S.reload
    void photo.open(S.active)
  }, [photo, S.reload, S.view, S.active])

  // F-07: før sammenslåing eller omlasting fra en annen fane lagres editorens endringer inn i kampanjen
  useEffect(() => {
    c.setEditorSync(async () => {
      if (photo && c.s.view === 'edit' && photo.s.view === 'edit' && photo.dirty) await photo.saveNow()
    })
    return () => c.setEditorSync(null)
  }, [c, photo])

  /** Endringer i editoren lagres før en strukturell endring, så velgeren og angre ser det siste innholdet. */
  async function saveEditor() {
    if (photo && S.view === 'edit' && photo.s.view === 'edit' && photo.dirty) await photo.saveNow()
  }
  /** «Bytt layout» for en side (høyreklikk, layoutknappen i sidelisten): klikk på en layout bruker den straks. */
  async function openLayout(pageId: string) {
    await saveEditor()
    c.set({ dialog: { kind: 'picker', mode: 'change', pageId, quick: true } })
  }
  async function openAdd(groupId: string) {
    await saveEditor()
    c.set({ dialog: { kind: 'picker', mode: 'add', groupId } })
  }

  /** Fjerner sider (slett eller klipp ut). Er siden åpen i editoren, åpnes nabosiden først. */
  async function dropPages(ids: readonly string[], drop: (ids: readonly string[]) => void) {
    await saveEditor()
    const act = c.s.active
    if (c.s.view === 'edit' && act && ids.includes(act)) {
      const all = c.s.cur?.pages ?? []
      const i = all.findIndex((p) => p.id === act)
      const next = all.slice(i + 1).find((p) => !ids.includes(p.id)) ?? all.slice(0, i).reverse().find((p) => !ids.includes(p.id))
      if (next) c.set({ active: next.id })
      else c.backToPages()
    }
    drop(ids)
  }

  /** Vanlig høyreklikkmeny for en side. Høyreklikk på en av flere valgte sider gjelder alle de valgte. */
  function pageMenu(id: string): MenuItem[] {
    const edit = S.view === 'edit'
    const ids = !edit && S.sel.includes(id) ? S.sel : [id]
    const one = ids.length === 1
    // «Kan se»: bare kopiering, alt som endrer kampanjen er av
    const ro = S.readOnly
    return [
      ...(one ? [{ label: tx('Rediger'), disabled: ro || S.active === id, onSelect: () => void saveEditor().then(() => c.edit(id)) }] : []),
      { label: tx('Kopier'), keys: edit ? '' : formatKeys('Mod+C'), separator: true, onSelect: () => (edit ? void saveEditor().then(() => c.copyPages(ids)) : c.copyPages(ids)) },
      { label: tx('Klipp ut'), disabled: ro, keys: edit ? '' : formatKeys('Mod+X'), onSelect: () => (edit ? void dropPages(ids, (x) => c.cutPages(x)) : c.cutPages(ids)) },
      { label: tx('Lim inn etter'), keys: edit ? '' : formatKeys('Mod+V'), disabled: ro || !c.hasPageClip(), onSelect: () => void saveEditor().then(() => c.pastePages(id)) },
      { label: tx('Dupliser'), disabled: ro, keys: edit ? '' : formatKeys('Mod+D'), onSelect: () => void saveEditor().then(() => c.duplicatePages(ids)) },
      ...(one ? [
        { label: tx('Bytt layout …'), disabled: ro, separator: true, onSelect: () => void openLayout(id) },
        { label: tx('Gi nytt navn'), disabled: ro, onSelect: () => renamePage(id) },
        { label: tx('Vis i mockup …'), disabled: !!S.busy, onSelect: () => void showMockup(id) },
      ] : []),
      { label: tx('Slett'), disabled: ro, keys: edit ? '' : 'Delete', separator: true, onSelect: () => { void confirmDelete(c, tx, ids).then((yes) => { if (yes) void dropPages(ids, (x) => c.removePages(x)) }) } },
    ]
  }
  function renamePage(id: string) {
    setAsk({ title: tx('Gi nytt navn'), label: tx('Navn på siden'), value: c.page(id)?.name ?? '', save: (v) => c.renamePage(id, v) })
  }

  /** Photo-editoren til eksport: den som er åpen (med endringene lagret), ellers åpnes den med siden `id`. */
  async function exportEditor(id: string | null): Promise<PhotoController> {
    const p = photo && S.view === 'edit' ? photo : await new Promise<PhotoController>((res) => {
      pending.current = res
      c.set({ view: 'edit', active: id })
    })
    if (p.s.view === 'edit' && p.dirty) await p.saveNow()
    return p
  }

  /** Brukeren gikk ut av editoren eller verktøyet (eller åpnet siden på nytt i en ny editor) mens eksporten gikk. */
  const leftEditor = (p: PhotoController | null) => !mounted.current || c.s.view !== 'edit' || !!p?.closed

  /** Åpner en side i editoren. Det brukeren har rukket å endre på siden som står der (editoren kan brukes under eksporten), lagres først; lar det seg ikke lagre, blir siden stående (`false`). Er siden slettet, finnes det ingenting å lagre til. */
  async function openSaved(p: PhotoController, id: string): Promise<boolean> {
    if (p.s.view === 'edit' && p.dirty) await p.saveNow()
    if (p.s.view === 'edit' && p.dirty && p.s.busy !== 'load' && p.s.projectId && c.page(p.s.projectId)) return false
    await p.open(id)
    return true
  }

  /**
   * Tegner én side med Photo Designs egen eksport. Åpnes en annen side i editoren imens, eller lastes siden på nytt,
   * gjelder ikke bildet denne siden: prøv igjen, og gi aldri feil bilde. `null` = brukeren gikk ut.
   */
  async function renderPage(p: PhotoController, id: string, fmt: ExpFmt, scale: 1 | 2): Promise<{ b: Blob | null; why: Phrase } | null> {
    try {
      for (let i = 0; i < 3; i++) {
        // åpnes siden en gang til samtidig (editoren og eksporten hver for seg), tømmes bildene under tegningen
        const n = p.opens + 1
        const ok = await openSaved(p, id)
        if (leftEditor(p)) return null
        if (!ok && i === 2) return { b: null, why: 'Siden som er åpen i editoren, kunne ikke lagres.' }
        if (p.s.projectId !== id || p.opens !== n) continue
        p.set({ exp: { fmt: fmt === 'pdf' ? 'png' : fmt, scale, t: false }, toast: null })
        const b = fmt === 'pdf' ? await p.printPdf() : await p.outBlob()
        if (leftEditor(p)) return null
        if (p.s.projectId !== id || p.s.busy === 'load' || p.opens !== n) continue
        // Photo-editoren forklarer selv hvorfor det ikke ble noen fil (for stort, avbrutt)
        return { b, why: !b && p.s.toast ? p.s.toast.p as Phrase : 'Noe gikk galt under eksporten.' }
      }
    } catch (e) {
      if (leftEditor(p)) return null
      console.warn(e)
      return { b: null, why: errorMessage(e) as Phrase }
    }
    return { b: null, why: 'Noe gikk galt under eksporten.' }
  }

  /** «Vis i mockup …» på en side: siden tegnes med Photo Designs egen eksport og vises i Mockups. */
  async function showMockup(id: string) {
    if (c.s.busy) return
    const back = S.view === 'edit' ? S.active : null
    c.set({ busy: 'exp' })
    let p: PhotoController | null = null
    try {
      p = await exportEditor(id)
      const exp = p.s.exp
      const r = await renderPage(p, id, 'png', 1)
      if (!r) return
      p.set({ exp })
      if (back) await openSaved(p, c.s.active ?? back)
      else c.backToPages()
      if (r.b) mock.open(r.b, c.page(id)?.name ?? 'side')
      else c.flash(r.why)
    } catch (e) {
      console.warn(e)
      if (leftEditor(p)) return
      if (!back) c.backToPages()
      c.flash('Noe gikk galt under eksporten.')
    } finally {
      c.set({ busy: '' })
    }
  }

  /** De tegnede sidene i én fil. */
  async function joinPages(out: { id: string; blob: Blob }[], join: JoinFmt): Promise<Blob> {
    const pages: (PageImage & { name: string; text: string })[] = []
    for (const o of out) {
      const pg = c.page(o.id)
      if (!pg) throw new Error('page_gone')
      const { w, h, layers } = pg.stored.doc
      const text = layers.flatMap((l) => (l.type === 'text' && !l.hidden ? [l.text] : [])).join('\n')
      pages.push({ jpeg: new Uint8Array(await o.blob.arrayBuffer()), w, h, name: pg.name, text })
    }
    const first = pages[0]!
    return join === 'pptx' ? pptx(pages, first) : pagesPdf(pages, sheetsOf(pages, mmOf(first), join === 'booklet'))
  }

  /** «Vis lysbilder»: alle sidene (eller de valgte) tegnes ferdig først, så visningen ikke er avhengig av nettet. */
  async function startShow() {
    if (c.s.busy) return
    const all = c.s.cur?.pages ?? []
    const ids = (S.sel.length ? all.filter((p) => S.sel.includes(p.id)) : all).map((p) => p.id)
    c.set({ busy: 'show' })
    const made: Slide[] = []
    let p: PhotoController | null = null
    let ok = false
    try {
      p = await exportEditor(ids[0] ?? null)
      const bad: string[] = []
      for (const id of ids) {
        const r = await renderPage(p, id, 'jpg', 1)
        if (!r) return c.flash('Visningen ble avbrutt.')
        const name = c.page(id)?.name ?? ''
        if (r.b) made.push({ id, name, url: URL.createObjectURL(r.b) })
        else bad.push(name)
      }
      c.backToPages()
      if (bad.length) return c.flash('Kunne ikke vise disse sidene: {names}', { names: bad.join(', ') })
      ok = made.length > 0
      if (ok) setShow(made)
    } catch (e) {
      console.warn(e)
      if (leftEditor(p)) return
      c.backToPages()
      c.flash('Noe gikk galt. Prøv igjen.')
    } finally {
      if (!ok) for (const x of made) URL.revokeObjectURL(x.url)
      c.set({ busy: '' })
    }
  }
  const endShow = () => {
    for (const x of show ?? []) URL.revokeObjectURL(x.url)
    setShow(null)
  }

  // eksport: sidene åpnes i den samme editoren og eksporteres med Photo Designs egen eksport (masker, effekter, PDF)
  // `to`: til Dine medier i stedet for nedlasting, og én side kan åpnes rett i et annet studio
  async function runExport(ids: string[], want: ExpFmt | JoinFmt, scale: 1 | 2, to?: ToolId | 'media') {
    const join = isJoin(want) ? want : null
    const fmt: ExpFmt = isJoin(want) ? 'jpg' : want
    let open: { tool: ToolId; id: AssetId } | null = null
    const back = S.view === 'edit' ? S.active : null
    c.set({ dialog: null, busy: 'exp' })
    let p: PhotoController | null = null
    const left = () => leftEditor(p)
    try {
      p = await exportEditor(ids[0] ?? null)
      const out: { id: string; name: string; blob: Blob }[] = []
      const bad: { id: string; name: string; why: Phrase }[] = []
      for (const id of ids) {
        const pg = c.page(id)
        if (!pg) continue
        // en side som feiler, stopper ikke de andre: den meldes med årsaken etterpå
        const r = await renderPage(p, id, fmt, scale)
        if (!r) return c.flash('Eksporten ble avbrutt.')
        const { b, why } = r
        if (!b) bad.push({ id, name: pg.name, why })
        // samme navn som eksport fra editoren (exportBases: unikt i kampanjen; PDF som editorens «-trykk.pdf»)
        const base = exportBase(c.s.cur?.pages ?? [], id) ?? 'side'
        if (b) out.push({ id, name: fmt === 'pdf' ? `${base}-trykk.pdf` : `${base}.${extOf(b, fmt)}`, blob: b })
      }
      let done = out.length
      // én samlet fil lages bare når alle sidene er med: et hefte eller en visning med hull oppdages ofte for sent
      if (join) {
        if (bad.length || !out.length) done = 0
        else download(await joinPages(out, join), `${fileSlug(c.s.cur?.name ?? 'kampanje')}${join === 'booklet' ? '-hefte' : ''}.${join === 'pptx' ? 'pptx' : 'pdf'}`)
      }
      else if (to && out.length) {
        const saved: AssetId[] = []
        for (const f of out) {
          const a = await assets.register(f.blob, { name: f.name, origin: { type: 'generated', tool: 'campaign-studio' } }).catch(() => null)
          if (!a) break
          saved.push(a.id)
        }
        for (const f of out.slice(saved.length)) bad.push({ id: f.id, name: c.page(f.id)?.name ?? f.name, why: 'Kunne ikke lagre i Dine medier.' })
        done = saved.length
        const id = saved[0]
        // sidene som ikke kom med, står i dialogen under
        if (id && saved.length === ids.length) {
          if (to !== 'media') open = { tool: to, id }
          else c.flash('Lagret i Dine medier: {n} sider.', { n: saved.length })
        }
      }
      else if (out.length === 1) download((out[0] as { blob: Blob }).blob, (out[0] as { name: string }).name)
      else if (out.length) {
        const z = new ZipWriter()
        for (const f of out) await z.add(f.name, f.blob)
        download(z.blob(), `${S.cur?.name ?? 'kampanje'}.zip`)
      }
      if (done && !to) c.flash('Eksportert: {n} sider.', { n: out.length })
      const gone = left()
      if (gone) open = null
      else if (back) await openSaved(p, c.s.active ?? back)
      else c.backToPages()
      if (bad.length && !gone) c.set({ dialog: { kind: 'exportFailed', ids: bad.map((x) => x.id), pages: bad.map(({ name, why }) => ({ name, why })), done, ...(to ? { to: true } : {}) } })
    } catch (e) {
      if (left()) return c.flash('Eksporten ble avbrutt.')
      console.warn(e)
      c.set({ dialog: { kind: 'exportFailed', ids, pages: ids.map((id) => ({ name: c.page(id)?.name ?? '', why: errorMessage(e) as Phrase })), done: 0 } })
    } finally {
      c.set({ busy: '' })
    }
    if (open && mounted.current) router.navigate({ name: 'tool', tool: open.tool, query: { asset: open.id } })
  }

  /** Tilbake til sideoversikten: endringer i editoren lagres først (oversikten og layoutvelgeren viser dem straks). */
  async function leaveEditor() {
    if (photo && photo.s.view === 'edit' && photo.dirty) await photo.saveNow()
    c.backToPages()
  }

  const C = useCloudState(cloud)
  const cur = S.cur
  const lastGroupId = (cur?.groups.filter((g) => !g.custom).at(-1) ?? cur?.groups[0])?.id ?? 'g0'

  /** Sidene kan dras til en ny plass i forløpet (de valgte sammen). Pilene gjør det samme uten mus. */
  const dragPage = (id: string) => {
    const side = (e: DragEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect()
      return e.clientX > r.left + r.width / 2
    }
    const ours = (e: DragEvent) => e.dataTransfer.types.includes(PAGE_DRAG)
    return {
      draggable: !S.readOnly,
      'data-drop': dropAt?.id === id ? (dropAt.after ? 'after' : 'before') : undefined,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        const ids = S.sel.includes(id) ? S.sel : [id]
        e.dataTransfer.setData(PAGE_DRAG, ids.join(','))
        e.dataTransfer.effectAllowed = 'move'
        if (ids.length > 1) dragBadge(e, tx('{n} sider', { n: ids.length }))
      },
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!ours(e)) return
        e.preventDefault()
        const after = side(e)
        if (dropAt?.id !== id || dropAt.after !== after) setDropAt({ id, after })
      },
      onDragEnd: () => setDropAt(null),
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!ours(e)) return
        e.preventDefault()
        setDropAt(null)
        c.placePages(e.dataTransfer.getData(PAGE_DRAG).split(','), id, side(e))
      },
    }
  }

  /** Et sidekort (samme i forløpet og etter mal). `at` = plassen en ny side settes inn på (etter denne). */
  const card = (p: Page, o: { up: boolean; down: boolean; at: number; seq: boolean }) => {
    const cc = cur as Campaign
    const i = o.at - 1
    return (
      <li key={p.id} className={s.page} data-cs-page={p.name} data-cs-id={p.id} {...(o.seq ? dragPage(p.id) : {})} aria-selected={S.sel.includes(p.id)} onContextMenu={(e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, id: p.id }) }}>
        <label className={s.pageSel}><input type="checkbox" checked={S.sel.includes(p.id)} onChange={() => c.toggleSel(p.id)} aria-label={tx('Velg «{name}»', { name: p.name })} /></label>
        <button type="button" className={s.pageThumb} onClick={(e) => (e.ctrlKey || e.metaKey || e.shiftKey ? c.toggleSel(p.id) : c.edit(p.id))} aria-label={tx('Rediger «{name}»', { name: p.name })}><Thumb p={p} tx={tx} media={media} /></button>
        <div className={s.cardText}>
          <b title={p.name}>{i + 1}. {p.name}</b>
          <span data-cs-page-kind="" title={pageKind(tx, cc, p)}>{pageKind(tx, cc, p)}</span>
          <span>{fmtLabel(tx, p.stored.doc)}{Object.keys(p.binds).length ? ` · ${tx('{n} koblet', { n: Object.keys(p.binds).length })}` : ''}</span>
        </div>
        <div className={s.cardActions}>
          <button type="button" className={s.ghost} onClick={() => c.edit(p.id)} data-cs-edit="">{tx('Rediger')}</button>
          <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'picker', mode: 'change', pageId: p.id } })} data-cs-layout="">{tx('Endre layout …')}</button>
          {o.seq && <>
            <button type="button" className={s.mini} disabled={!o.up} onClick={() => c.movePages([p.id], -1)} aria-label={tx('Flytt «{name}» fram', { name: p.name })} data-cs-up="">←</button>
            <button type="button" className={s.mini} disabled={!o.down} onClick={() => c.movePages([p.id], 1)} aria-label={tx('Flytt «{name}» bak', { name: p.name })} data-cs-down="">→</button>
            <button type="button" className={s.mini} onClick={() => c.set({ dialog: { kind: 'picker', mode: 'add', groupId: groupOf(cc, p).id, at: o.at } })} title={tx('Sett inn en side etter denne')} data-cs-insert={o.at}>{tx('+ Side etter')}</button>
          </>}
          <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'format', pageId: p.id } })} data-cs-format="">{tx('Nytt format …')}</button>
          <details className={s.more}>
            <summary className={s.ghost} data-cs-more="">{tx('Mer')}</summary>
            <div className={s.menu} role="menu">
              <button type="button" role="menuitem" onClick={(e) => { closeMenu(e); c.set({ dialog: { kind: 'theme', pageIds: [p.id], groupId: null } }) }} data-cs-theme="">{tx('Bytt mal …')}</button>
              <button type="button" role="menuitem" onClick={(e) => { closeMenu(e); c.set({ dialog: { kind: 'moveGroup', pageIds: [p.id] } }) }} data-cs-movegroup="">{tx('Flytt til gruppe …')}</button>
              <button type="button" role="menuitem" onClick={(e) => { closeMenu(e); renamePage(p.id) }}>{tx('Gi nytt navn')}</button>
              <button type="button" role="menuitem" onClick={(e) => { closeMenu(e); c.copyPages([p.id]) }} data-cs-copy1="">{tx('Kopier')}</button>
              <button type="button" role="menuitem" onClick={(e) => { closeMenu(e); c.cutPages([p.id]) }} data-cs-cut1="">{tx('Klipp ut')}</button>
              <button type="button" role="menuitem" disabled={!c.hasPageClip()} onClick={(e) => { closeMenu(e); c.pastePages(p.id) }} data-cs-paste1="">{tx('Lim inn etter')}</button>
              <button type="button" role="menuitem" onClick={(e) => { closeMenu(e); c.duplicatePages([p.id]) }} data-cs-dup1="">{tx('Dupliser')}</button>
              <button type="button" role="menuitem" disabled={!o.up} onClick={(e) => { closeMenu(e); c.movePages([p.id], -1) }}>↑ {tx('Flytt opp')}</button>
              <button type="button" role="menuitem" disabled={!o.down} onClick={(e) => { closeMenu(e); c.movePages([p.id], 1) }}>↓ {tx('Flytt ned')}</button>
              <button type="button" role="menuitem" className={s.menuDanger} onClick={(e) => { closeMenu(e); void confirmDelete(c, tx, [p.id]).then((yes) => { if (yes) c.removePages([p.id]) }) }} data-cs-del="">{tx('Slett')}</button>
            </div>
          </details>
        </div>
      </li>
    )
  }
  const active = c.page(S.active)

  return (
    <div className={s.tool} data-cs-view={S.ready ? S.view : 'loading'}>
      {S.view === 'home' && (
        <CampaignFiles c={c} cloud={cloud} C={C} tx={tx} S={S} place={place} setPlace={setPlace} />
      )}

      {S.view === 'campaign' && cur && (
        <div className={s.home}>
          <header className={s.head}>
            <div>
              <button type="button" className={s.back} onClick={() => void c.close()} data-cs-back=""><Icon name="back" size={16} /> {tx('Alle kampanjer')}</button>
              <h1 data-cs-title="">{cur.name}</h1>
              <p className={s.lead}>{cur.event.title ? [cur.event.title, cur.event.date, cur.event.time, cur.event.place].filter(Boolean).join(' · ') : tx('Ingen arrangementsinformasjon ennå.')}</p>
            </div>
            {/* «Eksporter» står øverst til høyre, som i de andre verktøyene; uten sider er «Legg til side» hovedknappen */}
            <div className={s.headBtns}>
              <button type="button" className={cur.pages.length ? s.ghost : s.primary} onClick={() => c.set({ dialog: { kind: 'picker', mode: 'add', groupId: lastGroupId } })} data-cs-add="">{tx('+ Legg til side')}</button>
              <button type="button" className={cur.pages.length ? s.primary : s.ghost} disabled={!cur.pages.length} onClick={() => c.set({ dialog: { kind: 'export' } })} data-cs-export="">{tx('Eksporter …')}</button>
            </div>
          </header>
          <div className={`${s.rowWrap} ${s.tools}`}>
            <button type="button" className={s.ghost} disabled={!S.hist.undo} onClick={() => c.undo()} title={osKeys(tx('Angre (Ctrl+Z)'))} data-cs-undo=""><Icon name="undo" size={16} /> {tx('Angre')}</button>
            <button type="button" className={s.ghost} disabled={!S.hist.redo} onClick={() => c.redo()} title={osKeys(tx('Gjør om (Ctrl+Shift+Z)'))} data-cs-redo=""><Icon name="redo" size={16} /> {tx('Gjør om')}</button>
            {cloud && <CloudButton c={c} cloud={cloud} tx={tx} />}
            <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'suggest' } })} data-cs-suggest-open="">{tx('Designforslag …')}</button>
            <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'event' } })} data-cs-event-open="">{tx('Arrangement …')}</button>
            <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'versions' } })} data-cs-versions-open="">{tx('Versjoner …')}</button>
            <button type="button" className={s.ghost} disabled={!cur.pages.length || !!S.busy} onClick={() => void startShow()} title={tx('Vis sidene på storskjerm under møtet')} data-cs-show-open="">{tx('Vis lysbilder')}</button>
            <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'slides' } })} data-cs-slides-open="">{tx('Lysbilder fra tekst …')}</button>
            <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'group', groupId: null } })} data-cs-group-new="">{tx('+ Ny gruppe')}</button>
            <button type="button" className={s.ghost} aria-pressed={!!cur.thread} onClick={() => c.set({ dialog: { kind: 'thread' } })} title={tx('Felles skrift, farger og detaljer for hele kampanjen')} data-cs-thread-open={cur.thread ? 'on' : 'off'}>{tx(cur.thread ? 'Rød tråd: på …' : 'Rød tråd …')}</button>
          </div>
          {cloud && <CloudNotices c={c} cloud={cloud} tx={tx} readOnly={S.readOnly} />}
          {!C?.missing.length && <MissingMedia uses={pageUses(cur.pages, tx('Bilde'))} onFound={() => media.retry()} />}
          {(cur.pages.length > 0 || c.hasPageClip()) && (
            <div className={s.bulk} role="toolbar" aria-label={tx('Valgte sider')}>
              {cur.pages.length > 0 && <label className={s.check}><input type="checkbox" checked={S.sel.length === cur.pages.length} onChange={(e) => c.selectAll(e.target.checked)} data-cs-all="" /><span>{tx('Velg alle')}</span></label>}
              {c.hasPageClip() && <button type="button" className={s.ghost} disabled={S.readOnly} onClick={() => c.pastePages()} title={formatKeys('Mod+V')} data-cs-paste="">{tx('Lim inn')}</button>}
              {S.sel.length > 0 && <>
                <span className={s.note}>{tx('{n} valgt', { n: S.sel.length })}</span>
                <button type="button" className={s.ghost} onClick={() => c.movePages(S.sel, -1)}>↑ {tx('Flytt opp')}</button>
                <button type="button" className={s.ghost} onClick={() => c.movePages(S.sel, 1)}>↓ {tx('Flytt ned')}</button>
                <button type="button" className={s.ghost} onClick={() => c.copyPages(S.sel)} title={formatKeys('Mod+C')} data-cs-bulk-copy="">{tx('Kopier')}</button>
                <button type="button" className={s.ghost} disabled={S.readOnly} onClick={() => c.cutPages(S.sel)} title={formatKeys('Mod+X')} data-cs-bulk-cut="">{tx('Klipp ut')}</button>
                <button type="button" className={s.ghost} disabled={S.readOnly} onClick={() => c.duplicatePages(S.sel)} title={formatKeys('Mod+D')} data-cs-bulk-dup="">{tx('Dupliser')}</button>
                <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'theme', pageIds: S.sel, groupId: null } })} data-cs-bulk-theme="">{tx('Bytt mal …')}</button>
                <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'moveGroup', pageIds: S.sel } })} data-cs-bulk-move="">{tx('Flytt til gruppe …')}</button>
                <button type="button" className={s.danger} disabled={S.readOnly} onClick={() => { void confirmDelete(c, tx, S.sel).then((yes) => { if (yes) c.removePages(S.sel) }) }} data-cs-bulk-del="">{tx('Slett')}</button>
              </>}
            </div>
          )}
          {!cur.pages.length && <p className={s.note}>{tx('Kampanjen har ingen sider ennå. Trykk «Legg til side».')}</p>}
          <div className={s.rowWrap} role="group" aria-label={tx('Visning')}>
            <button type="button" className={s.chip} aria-pressed={ov === 'seq'} onClick={() => setOv('seq')} data-cs-view-seq="">{tx('Forløp')}</button>
            <button type="button" className={s.chip} aria-pressed={ov === 'groups'} onClick={() => setOv('groups')} data-cs-view-groups="">{tx('Etter mal')}</button>
            <span className={s.note}>{tx(ov === 'seq' ? 'Sidene i kampanjens rekkefølge – sider fra ulike maler og egne sider kan stå om hverandre.' : 'Sidene samlet etter malen de har identiteten fra.')}</span>
          </div>
          {ov === 'seq' && (
            <ol className={s.pages} data-cs-seq="">
              {cur.pages.map((p, i) => card(p, { up: i > 0, down: i < cur.pages.length - 1, at: i + 1, seq: true }))}
              <li className={`${s.page} ${s.plus}`} data-cs-seq-plus="">
                <button type="button" className={s.plusBtn} onClick={() => c.set({ dialog: { kind: 'picker', mode: 'add', groupId: lastGroupId } })} aria-label={tx('Legg til side')}>
                  <span className={s.plusIcon} aria-hidden="true">+</span>
                  <span>{tx('Legg til side')}</span>
                </button>
              </li>
            </ol>
          )}
          {ov === 'groups' && cur.groups.map((g, gi) => {
            const gp = cur.pages.filter((p) => groupOf(cur, p).id === g.id)
            return (
              <section key={g.id} className={s.group} data-cs-group={g.name} aria-label={g.name}>
                <header className={s.groupHead}>
                  <h2>{g.name}</h2>
                  <span className={s.note} data-cs-group-info="">{groupTplName(tx, g)} · {tx('{n} sider', { n: gp.length })}</span>
                  <span className={s.groupTools}>
                    <button type="button" className={s.mini} onClick={() => setAsk({ title: tx('Gi nytt navn'), label: tx('Navn på gruppen'), value: g.name, save: (v) => c.renameGroup(g.id, v) })} data-cs-group-rename="">{tx('Gi nytt navn')}</button>
                    <button type="button" className={s.mini} disabled={!gp.length} onClick={() => c.set({ dialog: { kind: 'theme', pageIds: [], groupId: g.id } })} data-cs-group-theme-open="">{tx('Bytt mal …')}</button>
                    {cur.groups.length > 1 && <>
                      <button type="button" className={s.mini} disabled={gi === 0} onClick={() => c.moveGroup(g.id, -1)} aria-label={tx('Flytt gruppen opp')}>↑</button>
                      <button type="button" className={s.mini} disabled={gi === cur.groups.length - 1} onClick={() => c.moveGroup(g.id, 1)} aria-label={tx('Flytt gruppen ned')}>↓</button>
                      {!gp.length && <button type="button" className={s.mini} onClick={() => c.removeGroup(g.id)} data-cs-group-del="">{tx('Slett gruppe')}</button>}
                    </>}
                  </span>
                </header>
                <ol className={s.pages}>
                  {gp.map((p) => {
                    const i = cur.pages.indexOf(p)
                    return card(p, { up: i > 0, down: i < cur.pages.length - 1, at: i + 1, seq: false })
                  })}
                  <li className={`${s.page} ${s.plus}`} data-cs-plus={g.name}>
                    <button type="button" className={s.plusBtn} onClick={() => c.set({ dialog: { kind: 'picker', mode: 'add', groupId: g.id } })} aria-label={tx('Legg til side i «{g}»', { g: g.name })}>
                      <span className={s.plusIcon} aria-hidden="true">+</span>
                      <span>{tx('Legg til side')}</span>
                    </button>
                  </li>
                </ol>
              </section>
            )
          })}
        </div>
      )}

      {S.view === 'edit' && cur && (
        <div className={s.editWrap}>
          <aside className={s.rail} aria-label={tx('Sider')}>
            <button type="button" className={s.back} onClick={() => void leaveEditor()} data-cs-pages=""><Icon name="back" size={16} /> {tx('Alle sider')}</button>
            <ol className={s.railList}>
              {cur.pages.map((p) => (
                <li key={p.id} className={s.railLi} onContextMenu={(e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, id: p.id }) }}>
                  <button type="button" className={s.railItem} aria-current={p.id === S.active} onClick={() => void saveEditor().then(() => c.set({ active: p.id }))} title={tx('Høyreklikk for flere valg')} data-cs-rail={p.name}>
                    <Thumb p={p} tx={tx} max={96} media={media} /><span>{p.name}</span>
                  </button>
                  <button type="button" className={s.railLay} onClick={() => void openLayout(p.id)} aria-label={tx('Bytt layout for «{name}»', { name: p.name })} title={tx('Bytt layout …')} data-cs-rail-layout={p.name}>{tx('Layout')}</button>
                </li>
              ))}
              <li className={s.railLi}>
                <button type="button" className={s.railPlus} onClick={() => { const ref = active ?? cur.pages[cur.pages.length - 1]; void openAdd(ref ? groupOf(cur, ref).id : (cur.groups[cur.groups.length - 1]?.id ?? 'g0')) }} aria-label={tx('Legg til side')} title={tx('Legg til side')} data-cs-rail-plus="">
                  <span className={s.railPlusIcon} aria-hidden="true">+</span>
                </button>
              </li>
            </ol>
            <div className={s.rowWrap}>
              <button type="button" className={s.mini} disabled={!S.hist.undo} onClick={() => void saveEditor().then(() => c.undo())} title={osKeys(tx('Angre (Ctrl+Z)'))} aria-label={tx('Angre i kampanjen')} data-cs-rail-undo=""><Icon name="undo" size={16} /> {tx('Angre')}</button>
              <button type="button" className={s.mini} disabled={!S.hist.redo} onClick={() => void saveEditor().then(() => c.redo())} title={osKeys(tx('Gjør om (Ctrl+Shift+Z)'))} aria-label={tx('Gjør om i kampanjen')} data-cs-rail-redo=""><Icon name="redo" size={16} /> {tx('Gjør om')}</button>
            </div>
            {photo && active && <BindBox c={c} photo={photo} tx={tx} page={active} />}
          </aside>
          <div className={s.editor}>
            <PhotoWorkspace key={cur.id} repo={() => c.pageStore()} embedded={{
              onReady: (p) => {
                setPhoto(p)
                const r = pending.current
                pending.current = null
                if (r) r(p)
              },
              onHome: () => void leaveEditor(),
              // N-01: eksport fra editoren heter som siden (unikt i kampanjen, samme navn som i kampanjeeksporten)
              fileBase: (id) => exportBase(c.s.cur?.pages ?? [], id),
            }} />
          </div>
        </div>
      )}

      {ctx && c.page(ctx.id) && <ContextMenu x={ctx.x} y={ctx.y} label={tx('Sidemeny')} items={() => pageMenu(ctx.id)} onClose={() => setCtx(null)} />}
      {S.dialog?.kind === 'new' && <NewDialog c={c} tx={tx} />}
      {S.dialog?.kind === 'picker' && <LayoutPicker key={S.dialog.mode === 'add' ? `a${S.dialog.groupId}` : `c${S.dialog.pageId}`} c={c} tx={tx} media={media} dlg={S.dialog.mode === 'add' ? { mode: 'add', groupId: S.dialog.groupId, ...(S.dialog.at != null ? { at: S.dialog.at } : {}) } : { mode: 'change', pageId: S.dialog.pageId, quick: !!S.dialog.quick }} />}
      {S.dialog?.kind === 'theme' && <ThemeDialog c={c} tx={tx} media={media} pageIds={S.dialog.pageIds} groupId={S.dialog.groupId} />}
      {S.dialog?.kind === 'moveGroup' && <MoveGroupDialog c={c} tx={tx} pageIds={S.dialog.pageIds} />}
      {S.dialog?.kind === 'group' && <GroupDialog c={c} tx={tx} />}
      {S.dialog?.kind === 'format' && <FormatDialog c={c} tx={tx} pageId={S.dialog.pageId} media={media} />}
      {S.dialog?.kind === 'suggest' && <SuggestDialog mode="new" format={cur?.pages[0]?.stored.doc ?? null} onClose={() => c.set({ dialog: null })} onUse={(d) => c.addPages([{ doc: d, name: d.name }])} />}
      {S.dialog?.kind === 'slides' && cur && (
        <Modal label={tx('Lysbilder fra tekst')} onClose={() => c.set({ dialog: null })} wide>
          <MakeSlides tx={tx} pages={cur.pages} title="" groupId={lastGroupId} onCancel={() => c.set({ dialog: null })} onMake={(p) => c.addReady(p)} />
        </Modal>
      )}
      {S.dialog?.kind === 'event' && <EventDialog c={c} tx={tx} />}
      {S.dialog?.kind === 'update' && <UpdateDialog c={c} tx={tx} S={S} />}
      {S.dialog?.kind === 'versions' && <VersionsDialog c={c} tx={tx} S={S} />}
      {S.dialog?.kind === 'thread' && <ThreadDialog c={c} tx={tx} media={media} />}
      {S.dialog?.kind === 'conflict' && <ConflictDialog c={c} tx={tx} S={S} media={media} />}
      {S.dialog?.kind === 'draft' && <DraftDialog key={S.dialog.versionId} c={c} tx={tx} S={S} />}
      {S.dialog?.kind === 'deleted' && (
        <Modal label={tx('Kampanjen ble slettet i en annen fane')} onClose={() => void c.answerDeleted(true)}>
          <p className={s.note} data-cs-deleted="">{tx('Du hadde endringer som ikke var lagret, så kampanjen er lagret på nytt her. Vil du beholde den, eller slette den igjen?')}</p>
          <div className={s.modalFoot}>
            <button type="button" className={s.danger} onClick={() => void c.answerDeleted(false)} data-cs-deleted-pick="delete">{tx('Slett den igjen')}</button>
            <button type="button" className={s.primary} autoFocus onClick={() => void c.answerDeleted(true)} data-cs-deleted-pick="keep">{tx('Behold kampanjen')}</button>
          </div>
        </Modal>
      )}
      {S.dialog?.kind === 'cloud' && cloud && <CloudDialog c={c} cloud={cloud} tx={tx} />}
      {C?.status === 'conflict' && cloud && cur && <ConflictDialog c={c} tx={tx} S={S} media={media} cloud={{ items: C.conflicts, by: C.by, pick: (ch) => void cloud.run(ch) }} />}
      {S.dialog?.kind === 'export' && <ExportDialog c={c} tx={tx} S={S} media={media} assets={assets} run={(ids, f, k, to) => void runExport(ids, f, k, to)} />}
      {S.dialog?.kind === 'exportFailed' && <ExportFailedDialog c={c} tx={tx} dlg={S.dialog} />}
      {ask && <AskDialog ask={ask} ok={tx('Lagre')} cancel={tx('Avbryt')} onClose={() => setAsk(null)} />}
      {mock.popup}
      {show && <Presenter slides={show} tx={tx} onClose={endShow} />}
      {S.busy === 'show' && <div className={s.busy} role="status" data-ml-solid="">{tx('Gjør klar lysbildene …')}</div>}
      {S.busy === 'exp' && <div className={s.busy} role="status" data-ml-solid="">{tx('Eksporterer …')}</div>}
      {S.toast && <div className={s.toast} role="status" data-ml-solid="" data-cs-toast="">{tx(S.toast.p, trVars(tx, S.toast.v))}</div>}
    </div>
  )
}
