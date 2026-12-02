'use no memo'
// Leser fra kontrolleren (c.s); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useWorkspace } from '../../app/workspace-factory'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS, type Format, type PdDoc } from '../photo-design/engine/model'
import { LIB_CATS, loadLibrary, type LibPhoto } from '../photo-design/engine/templates'
import { PdRepo } from '../photo-design/repo'
import { choiceKey, fmtByKey, type Choice } from './compose'
import type { CampaignController } from './controller'
import { capacity, LAYOUT_KINDS, LAYOUTS, layoutById, themeFonts, type LayoutKind } from './layouts'
import { formatOf, groupOf, type Page } from './model'
import { remapInto, remapLayout, templateBuilt, type RemapResult } from './remap'
import type { Phrase, Tx } from './texts'
import { THEMES, themeById } from './themes'
import { DocPreview, Modal, type MediaCache } from './ui'
import s from './CampaignStudio.module.css'

type Tab = 'campaign' | 'all' | 'tpl' | 'same' | 'blank'
interface Opt { key: string; choice: Choice; name: string; theme: string; desc: string; fit: string; warn: boolean; doc: PdDoc; page?: Page; result?: RemapResult }

const KIND_LABEL: Record<LayoutKind, Phrase> = {
  hovedside: 'Hovedside', 'bilde-tekst': 'Bilde og tekst', tekstside: 'Tekstside', program: 'Program', info: 'Info', galleri: 'Galleri', sitat: 'Sitat', avslutning: 'Avslutning',
}

/** Oppsummering av det som må sees på etter et layoutbytte. */
export function RemapReport({ r, tx }: { r: RemapResult; tx: Tx }) {
  const why: Record<string, Phrase> = { extra: 'fikk ikke egen plass – lagt nederst', shrunk: 'ble mye mindre for å få plass', clamped: 'flyttet inn på flaten', 'kept-decor': 'endret pynt – beholdt' }
  return (
    <div className={s.report} data-cs-report="">
      {r.unplaced.length === 0
        ? <p className={s.ok}>{tx('Alt innholdet får plass i den nye layouten.')}</p>
        : <>
          <p className={s.warnText}>{tx('{n} elementer bør justeres for hånd:', { n: r.unplaced.length })}</p>
          <ul data-cs-unplaced="">
            {r.unplaced.map((u) => <li key={u.layerId}><b>{u.kind === 'image' ? tx('Bilde') : u.label}</b> – {tx(why[u.reason] as Phrase)}</li>)}
          </ul>
        </>}
      {r.empty > 0 && <p className={s.note}>{tx('{n} nye felt står med plassholder.', { n: r.empty })}</p>}
      {r.replaced.length > 0 && <p className={s.note}>{tx('Layoutens pynt erstattes: {list}', { list: r.replaced.map((x) => x.label).join(', ') })}</p>}
    </div>
  )
}

/**
 * Layoutvelgeren (felles for «Legg til side» og «Endre layout»): kampanjens temaer, alle temaer, andre maler, samme som
 * en annen side og blank. Hvert valg vises som en ekte forhåndsvisning – laget av samme funksjon som lager siden, i
 * målformatet og med sidens eget innhold ved layoutbytte. Ingenting lages før du bekrefter.
 */
export function LayoutPicker({ c, tx, media, dlg }: { c: CampaignController; tx: Tx; media: MediaCache; dlg: { mode: 'add'; groupId: string } | { mode: 'change'; pageId: string } }) {
  const { projects } = useWorkspace()
  const cur = c.s.cur
  const page = dlg.mode === 'change' ? c.page(dlg.pageId) : null
  const group = dlg.mode === 'add' ? c.group(dlg.groupId) : page && cur ? groupOf(cur, page) : null
  const used = useMemo(() => [...new Set([group?.themeId, ...(cur?.groups ?? []).map((g) => g.themeId), ...(cur?.pages ?? []).map((p) => p.layout?.themeId)].filter((x): x is string => !!x && !!themeById(x)))], [cur, group])
  const [tab, setTab] = useState<Tab>(used.length ? 'campaign' : 'all')
  const [kind, setKind] = useState<LayoutKind | null>(null)
  const [themeSel, setThemeSel] = useState<string>(group?.themeId ?? page?.layout?.themeId ?? (THEMES[0]?.id as string))
  const [fmtK, setFmtK] = useState<string>(() => (dlg.mode === 'add' ? c.groupFormat(dlg.groupId).k : ''))
  const [sel, setSel] = useState<string | null>(null)
  const [cmp, setCmp] = useState<string[]>([])
  const [showCmp, setShowCmp] = useState(false)
  const [big, setBig] = useState<string | null>(null)
  const [withContent, setWithContent] = useState(true)
  const [lib, setLib] = useState<LibPhoto[] | null>(null)
  const [own, setOwn] = useState<{ id: string; name: string; doc: PdDoc }[] | null>(null)
  const [tplCat, setTplCat] = useState<string>(LIB_CATS[0])
  const [tick, setTick] = useState(0)
  const pool = useRef(new Map<string, Opt>())
  const close = () => c.set({ dialog: null })

  // temafontene lastes først, så tekstene måles med riktig font (forhåndsvisning = resultat)
  useEffect(() => {
    let live = true
    void loadFonts(THEMES.flatMap(themeFonts)).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    if (tab !== 'tpl' || lib) return
    let live = true
    loadLibrary().then((l) => live && setLib(l), () => live && setLib([]))
    const repo = new PdRepo(projects)
    void repo.list().then(async (rows) => {
      const out: { id: string; name: string; doc: PdDoc }[] = []
      for (const r of rows.filter((x) => x.tpl).slice(0, 60)) {
        try {
          out.push({ id: r.id, name: r.name, doc: (await repo.open(r.id)).doc })
        } catch {
          // en mal som ikke kan leses, hoppes over
        }
      }
      if (live) setOwn(out)
    }, () => live && setOwn([]))
    return () => {
      live = false
    }
  }, [tab, lib, projects])

  const fmt: Format | null = dlg.mode === 'add' ? fmtByKey(fmtK) : page ? { ...(formatOf(page.stored.doc) ?? { k: 'cur', l: '' }), w: page.stored.doc.w, h: page.stored.doc.h } : null

  const opts = useMemo<Opt[]>(() => {
    if (!cur || !fmt || (dlg.mode === 'change' && !page)) return []
    void tick
    const make = (choice: Choice, name: string, theme: string, desc: string, cap?: { texts: number; images: number }): Opt | null => {
      const key = choiceKey(choice)
      if (dlg.mode === 'add') {
        const p = c.makePage(choice, dlg.groupId, fmt)
        if (!p) return null
        const fit = cap ? tx('Plass til {t} tekster og {i} bilder', { t: cap.texts, i: cap.images }) : ''
        return { key, choice, name, theme, desc, fit, warn: false, doc: p.stored.doc, page: p }
      }
      const pg = page as Page
      let r: RemapResult | null = null
      if (choice.kind === 'theme') r = remapLayout(pg, themeById(choice.themeId), choice.layoutId, fmt)
      else if (choice.kind === 'template') r = remapInto(pg.stored.doc, pg.layout, templateBuilt(choice.doc, fmt, choice.key, choice.name))
      else if (choice.kind === 'copy') {
        const o = cur.pages.find((x) => x.id === choice.pageId)
        if (!o) return null
        const ol = o.layout
        r = ol?.layoutId && layoutById(ol.layoutId) && ol.source !== 'template'
          ? remapLayout({ stored: pg.stored, layout: pg.layout ?? null }, themeById(ol.themeId), ol.layoutId, fmt)
          : remapInto(pg.stored.doc, pg.layout, templateBuilt(o.stored.doc, fmt, `copy:${o.id}`, o.name))
      }
      if (!r) return null
      const fit = r.unplaced.length ? tx('{n} må justeres', { n: r.unplaced.length }) : tx('Alt får plass')
      return { key, choice, name, theme, desc, fit, warn: r.unplaced.length > 0, doc: r.doc, result: r }
    }
    const lays = LAYOUTS.filter((l) => !kind || l.kind === kind)
    const themed = (tid: string) => lays.map((l) => make({ kind: 'theme', themeId: tid, layoutId: l.id }, l.name, themeById(tid)?.name ?? '', l.desc, capacity(l, fmt)))
    let out: (Opt | null)[] = []
    if (tab === 'campaign') out = used.flatMap(themed)
    else if (tab === 'all') out = themed(themeSel)
    else if (tab === 'tpl') {
      if (tplCat === 'own') out = (own ?? []).map((t) => make({ kind: 'template', key: `own:${t.id}`, name: t.name, doc: t.doc }, t.name, tx('Egen mal'), `${t.doc.w} × ${t.doc.h}`))
      else out = (lib ?? []).filter((t) => t.cat === tplCat).map((t) => make({ kind: 'template', key: `lib:${t.id}`, name: t.name, doc: t.doc }, t.name, tx('Photo-mal'), t.format))
    } else if (tab === 'same') {
      out = cur.pages.filter((p) => p.id !== page?.id).map((p) => make({ kind: 'copy', pageId: p.id, content: dlg.mode === 'add' && withContent }, tx('Som «{name}»', { name: p.name }), themeById(p.layout?.themeId)?.name ?? tx('Uten tema'), dlg.mode === 'add' ? tx(withContent ? 'Kopi med innhold' : 'Samme layout, tomt innhold') : tx('Samme layout som siden')))
    } else if (tab === 'blank' && dlg.mode === 'add') out = [make({ kind: 'blank' }, tx('Blank side'), tx('Uten tema'), tx('Tom side du fyller selv.'))]
    const list = out.filter((x): x is Opt => !!x)
    for (const o of list) pool.current.set(o.key, o)
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, kind, themeSel, fmtK, lib, own, tplCat, withContent, tick, page, cur, used])

  if (!cur || !fmt || (dlg.mode === 'change' && !page)) return null
  const chosen = sel ? (pool.current.get(sel) ?? null) : null
  const bigOpt = big ? (pool.current.get(big) ?? null) : null
  const cmpOpts = cmp.map((k) => pool.current.get(k)).filter((x): x is Opt => !!x)
  const confirm = () => {
    if (!chosen) return
    if (dlg.mode === 'add' && chosen.page) c.addPage(chosen.page)
    else if (dlg.mode === 'change' && chosen.result) c.changeLayout(dlg.pageId, chosen.result)
  }
  const tabs: [Tab, Phrase][] = [['campaign', 'Kampanjens temaer'], ['all', 'Alle temaer'], ['tpl', 'Andre maler'], ['same', 'Samme som side …'], ...(dlg.mode === 'add' ? [['blank', 'Blank']] as [Tab, Phrase][] : [])]
  const label = dlg.mode === 'add' ? tx('Legg til side') : tx('Endre layout')
  const phLabel = tx('Bilde')

  return (
    <Modal label={label} onClose={close} xl>
      <p className={s.note}>{dlg.mode === 'add'
        ? tx('Velg layout for den nye siden i «{g}». Forhåndsvisningene er de virkelige sidene i formatet de får. Ingenting lages før du trykker «Legg til side».', { g: group?.name ?? '' })
        : tx('Velg ny layout for «{p}». Tekster, bilder og egne endringer flyttes med. Du ser resultatet før du bekrefter, og kan angre etterpå.', { p: page?.name ?? '' })}</p>
      <div className={s.tabs} role="tablist" aria-label={tx('Kilde')}>
        {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={s.tab} onClick={() => setTab(k)} data-cs-tab={k} {...(k === 'tpl' ? { 'data-cs-add-tpl': '' } : {})}>{tx(l)}</button>)}
      </div>
      <div className={s.rowWrap}>
        {dlg.mode === 'add' && (
          <label className={s.inline}><span>{tx('Format')}</span>
            <select value={fmtK} onChange={(e) => setFmtK(e.target.value)} data-cs-pick-fmt="">
              {FORMATS.map((f) => <option key={f.k} value={f.k}>{tx(f.l as Phrase)} · {f.w} × {f.h}</option>)}
            </select>
          </label>
        )}
        {(tab === 'campaign' || tab === 'all') && (
          <div className={s.rowWrap} role="group" aria-label={tx('Type side')}>
            <button type="button" className={s.chip} aria-pressed={kind == null} onClick={() => setKind(null)}>{tx('Alle typer')}</button>
            {LAYOUT_KINDS.map((k) => <button key={k} type="button" className={s.chip} aria-pressed={kind === k} onClick={() => setKind(k)} data-cs-kind={k}>{tx(KIND_LABEL[k])}</button>)}
          </div>
        )}
      </div>
      {tab === 'all' && (
        <div className={s.rowWrap} role="group" aria-label={tx('Tema')}>
          {THEMES.map((t) => (
            <button key={t.id} type="button" className={s.chip} aria-pressed={themeSel === t.id} onClick={() => setThemeSel(t.id)} data-cs-theme-chip={t.id}>
              <span className={s.swatch} style={{ background: `linear-gradient(90deg, ${t.colors[0]} 0 50%, ${t.colors[2]} 50% 100%)`, borderColor: t.colors[1] }} />{t.name}
            </button>
          ))}
        </div>
      )}
      {tab === 'tpl' && (
        <div className={s.rowWrap} role="group" aria-label={tx('Kategori')}>
          {LIB_CATS.map((k) => <button key={k} type="button" className={s.chip} aria-pressed={tplCat === k} onClick={() => setTplCat(k)}>{tx(k as Phrase)}</button>)}
          <button type="button" className={s.chip} aria-pressed={tplCat === 'own'} onClick={() => setTplCat('own')} data-cs-own="">{tx('Egne maler')}</button>
        </div>
      )}
      {tab === 'same' && dlg.mode === 'add' && (
        <div className={s.rowWrap} role="group">
          <button type="button" className={s.chip} aria-pressed={withContent} onClick={() => setWithContent(true)} data-cs-copy-content="1">{tx('Med innhold')}</button>
          <button type="button" className={s.chip} aria-pressed={!withContent} onClick={() => setWithContent(false)} data-cs-copy-content="0">{tx('Uten innhold')}</button>
        </div>
      )}
      {tab === 'campaign' && !used.length && <p className={s.note}>{tx('Kampanjen bruker ingen temaer ennå. Se «Alle temaer».')}</p>}
      {tab === 'tpl' && ((tplCat === 'own' && own == null) || (tplCat !== 'own' && lib == null)) && <p className={s.note}>{tx('Laster …')}</p>}
      {tab === 'tpl' && tplCat === 'own' && own?.length === 0 && <p className={s.note}>{tx('Du har ingen egne maler i Photo Design ennå.')}</p>}

      <div className={s.pickBody}>
        <div className={s.optGrid} data-cs-options="">
          {opts.map((o) => (
            <div key={o.key} className={s.opt} data-cs-opt={o.key} aria-selected={sel === o.key}>
              <button type="button" className={s.optPick} aria-pressed={sel === o.key} onClick={() => setSel(o.key)} data-cs-opt-pick="" {...(o.choice.kind === 'template' ? { 'data-cs-tpl': '' } : {})}>
                <span className={s.optThumb}><DocPreview doc={o.doc} max={150} label={phLabel} media={media} /></span>
                <b>{o.name}</b>
                <small>{o.theme}</small>
                <small className={s.optDesc}>{o.desc}</small>
                {o.fit && <small className={o.warn ? s.warnText : s.ok}>{o.fit}</small>}
              </button>
              <div className={s.optTools}>
                <button type="button" className={s.mini} onClick={() => setBig(o.key)} data-cs-opt-big="">{tx('Større')}</button>
                <label className={s.miniCheck}>
                  <input type="checkbox" checked={cmp.includes(o.key)} disabled={!cmp.includes(o.key) && cmp.length >= 3} onChange={(e) => setCmp(e.target.checked ? [...cmp, o.key] : cmp.filter((x) => x !== o.key))} data-cs-opt-cmp="" />
                  <span>{tx('Sammenlign')}</span>
                </label>
              </div>
            </div>
          ))}
        </div>
        <aside className={s.pickSide} data-cs-detail="">
          {!chosen && <p className={s.note}>{tx('Velg et alternativ for å se det stort her.')}</p>}
          {chosen && dlg.mode === 'add' && (
            <div className={s.detail}>
              <DocPreview doc={chosen.doc} max={300} maxH={360} label={phLabel} media={media} />
              <b>{chosen.name}</b><span className={s.note}>{chosen.theme} · {chosen.desc}</span>
            </div>
          )}
          {chosen && dlg.mode === 'change' && page && chosen.result && (
            <div className={s.detail}>
              <div className={s.beforeAfter} data-cs-before-after="">
                <figure><DocPreview doc={page.stored.doc} max={170} maxH={240} label={phLabel} media={media} /><figcaption>{tx('Før')}</figcaption></figure>
                <figure><DocPreview doc={chosen.doc} max={170} maxH={240} label={phLabel} media={media} /><figcaption>{tx('Etter')}: {chosen.name}</figcaption></figure>
              </div>
              <RemapReport r={chosen.result} tx={tx} />
            </div>
          )}
        </aside>
      </div>

      {showCmp && cmpOpts.length > 0 && (
        <div className={s.overlay} role="dialog" aria-label={tx('Sammenlign')} data-cs-compare="">
          <div className={s.overlayHead}><b>{tx('Sammenlign')}</b><button type="button" className={s.ghost} onClick={() => setShowCmp(false)}>{tx('Lukk')}</button></div>
          <div className={s.compareRow}>
            {cmpOpts.map((o) => (
              <figure key={o.key} className={s.compareItem}>
                <DocPreview doc={o.doc} max={320} maxH={420} label={phLabel} media={media} />
                <figcaption><b>{o.name}</b><span>{o.theme}</span>{o.fit && <span className={o.warn ? s.warnText : s.ok}>{o.fit}</span>}</figcaption>
                <button type="button" className={sel === o.key ? s.primary : s.ghost} onClick={() => { setSel(o.key); setShowCmp(false) }} data-cs-cmp-pick="">{tx('Velg denne')}</button>
              </figure>
            ))}
          </div>
        </div>
      )}
      {bigOpt && (
        <div className={s.overlay} role="dialog" aria-label={tx('Større forhåndsvisning')} data-cs-big="">
          <div className={s.overlayHead}><b>{bigOpt.name} · {bigOpt.theme}</b><button type="button" className={s.ghost} onClick={() => setBig(null)} data-cs-big-close="">{tx('Lukk')}</button></div>
          <div className={s.bigWrap}><DocPreview doc={bigOpt.doc} max={900} maxH={Math.max(300, window.innerHeight - 240)} label={phLabel} media={media} /></div>
          <div className={s.modalFoot}><button type="button" className={s.primary} onClick={() => { setSel(bigOpt.key); setBig(null) }}>{tx('Velg denne')}</button></div>
        </div>
      )}

      <div className={s.modalFoot}>
        <span className={s.note}>{chosen ? tx('Valgt: {name}', { name: chosen.name }) : tx('Ingenting valgt ennå.')}</span>
        <button type="button" className={s.ghost} onClick={close}>{tx('Avbryt')}</button>
        <button type="button" className={s.ghost} disabled={cmpOpts.length < 2} onClick={() => setShowCmp(true)} data-cs-cmp-open="">{tx('Sammenlign ({n})', { n: cmpOpts.length })}</button>
        <button type="button" className={s.primary} disabled={!chosen} onClick={confirm} data-cs-pick-ok="">{dlg.mode === 'add' ? tx('Legg til side') : tx('Bruk layout')}</button>
      </div>
    </Modal>
  )
}
