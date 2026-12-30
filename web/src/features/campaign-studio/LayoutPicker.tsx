'use no memo'
// Leser fra kontrolleren (c.s); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS, type Format, type PdDoc } from '../photo-design/engine/model'
import { choiceFor, choiceKey, fmtByKey, groupFor, ownFits, pickFonts, pickKey, pickOfGroup, tplFormat, type Choice, type TplPick } from './compose'
import type { CampaignController } from './controller'
import { builtinTheme } from './derive-theme'
import { capacity, FNS, LAYOUTS, layoutById, TPL_LAYOUT, type Fn } from './layouts'
import { eventContent, formatOf, groupOf, themeIn, themeOfPage, type Group, type Page } from './model'
import { FN_LABEL, hasFn, layoutName } from './NewPages'
import { identityOpts, pageIdentity } from './identity'
import { remapInto, remapLayout, templateBuilt, type RemapResult } from './remap'
import { TemplateGallery } from './TemplateGallery'
import type { Phrase, Tx } from './texts'
import { DocPreview, Modal, type MediaCache } from './ui'
import s from './CampaignStudio.module.css'

type Tab = 'group' | 'campaign' | 'other' | 'same' | 'custom' | 'blank'
interface Opt { /** data-cs-opt (ellers utledet av valget) */ id?: string; key: string; choice: Choice; name: string; theme: string; desc: string; fit: string; warn: boolean; doc: PdDoc; page?: Page; result?: RemapResult; group?: Group | null }

/** Oppsummering av det som må sees på etter et layoutbytte. */
export function RemapReport({ r, tx }: { r: RemapResult; tx: Tx }) {
  const why: Record<string, Phrase> = { extra: 'fikk ikke egen plass – lagt nederst', shrunk: 'ble mye mindre for å få plass', clamped: 'flyttet inn på flaten', 'kept-decor': 'endret pynt – beholdt' }
  const where: Record<string, Phrase> = { free: 'fikk ikke eget felt – lagt på ledig plass', behind: 'fikk ikke eget felt – lagt bak teksten', bottom: 'fikk ikke egen plass – lagt nederst' }
  return (
    <div className={s.report} data-cs-report="">
      {r.unplaced.length === 0
        ? <p className={s.ok}>{tx('Alt innholdet får plass i den nye layouten.')}</p>
        : <>
          <p className={s.warnText}>{tx('{n} elementer bør justeres for hånd:', { n: r.unplaced.length })}</p>
          <ul data-cs-unplaced="">
            {r.unplaced.map((u) => <li key={u.layerId}><b>{u.kind === 'image' ? tx('Bilde') : u.label}</b> – {tx((u.where ? where[u.where] : why[u.reason]) as Phrase)}</li>)}
          </ul>
        </>}
      {r.empty > 0 && <p className={s.note}>{tx('{n} nye felt står med plassholder.', { n: r.empty })}</p>}
      {r.replaced.length > 0 && <p className={s.note}>{tx('Layoutens pynt erstattes: {list}', { list: r.replaced.map((x) => x.label).join(', ') })}</p>}
    </div>
  )
}

/**
 * Layoutvelgeren (felles for «Legg til side» og «Endre layout»). Standard er gruppens mal: malens egen komposisjon og
 * alle layoutene i malens identitet. Andre maler i kampanjen, «Annen mal» (velg mal i galleriet – siden får den malens
 * identitet og egen gruppe), samme som en annen side og blank. Hvert valg er en ekte forhåndsvisning laget av samme
 * funksjon som lager siden, i målformatet og med sidens eget innhold ved layoutbytte. Ingenting lages før du bekrefter.
 */
export function LayoutPicker({ c, tx, media, dlg }: { c: CampaignController; tx: Tx; media: MediaCache; dlg: { mode: 'add'; groupId: string; at?: number } | { mode: 'change'; pageId: string; quick?: boolean } }) {
  const cur = c.s.cur
  const page = dlg.mode === 'change' ? c.page(dlg.pageId) : null
  const group = dlg.mode === 'add' ? c.group(dlg.groupId) : page && cur ? groupOf(cur, page) : null
  // sidens/gruppens identitet (en side kan ha fått en annen mal enn gruppen)
  const home = useMemo<TplPick | null>(() => {
    if (page?.layout?.theme) return { ref: { kind: 'builtin', id: page.layout.theme.id, name: page.layout.theme.name }, theme: page.layout.theme, doc: null }
    return pickOfGroup(group, builtinTheme)
  }, [page, group])
  const others = useMemo(() => (cur?.groups ?? []).filter((g) => g.id !== group?.id).map((g) => ({ g, p: pickOfGroup(g, builtinTheme) })).filter((x): x is { g: Group; p: TplPick } => !!x.p && x.p.theme.id !== home?.theme.id), [cur, group, home])
  const [tab, setTab] = useState<Tab>(home ? 'group' : 'other')
  const [fn, setFn] = useState<Fn | null>(null)
  const [fmtK, setFmtK] = useState<string>(() => (dlg.mode === 'add' ? c.groupFormat(dlg.groupId).k : ''))
  const [sel, setSel] = useState<string | null>(null)
  const [cmp, setCmp] = useState<string[]>([])
  const [showCmp, setShowCmp] = useState(false)
  const [big, setBig] = useState<string | null>(null)
  const [withContent, setWithContent] = useState(true)
  const [other, setOther] = useState<TplPick | null>(null)
  const [tick, setTick] = useState(0)
  // musepekeren over et alternativ: sidepanelet viser siden med denne layouten (ingenting lagres)
  const [hov, setHov] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const pool = useRef(new Map<string, Opt>())
  const close = () => c.set({ dialog: null })

  // fontene lastes først, så tekstene måles med riktig font (forhåndsvisning = resultat)
  useEffect(() => {
    let live = true
    const ts = [home, other, ...others.map((x) => x.p)].filter((t): t is TplPick => !!t)
    void loadFonts(ts.flatMap(pickFonts)).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [home, other, others])

  const fmt: Format | null = dlg.mode === 'add' ? fmtByKey(fmtK) : page ? { ...(formatOf(page.stored.doc) ?? { k: 'cur', l: '' }), w: page.stored.doc.w, h: page.stored.doc.h } : null

  // F-03: bildene beholder utsnittet i det nye feltet; eldre lag uten srcW/srcH bruker størrelsen på det lastede bildet
  const pageDoc = dlg.mode === 'change' ? (page?.stored.doc ?? null) : null
  useEffect(() => {
    if (pageDoc) media.need([pageDoc])
  }, [pageDoc, media])
  const loaded = useSyncExternalStore(media.subscribe, () => (pageDoc ? pageDoc.layers.map((L) => (L.type === 'image' && L.src && media.media.has(L.src) ? L.src : '')).join('|') : ''))
  const dims = (src: string) => {
    const E = media.media.get(src)
    return E ? { w: E.w, h: E.h } : null
  }

  const opts = useMemo<Opt[]>(() => {
    if (!cur || !fmt || (dlg.mode === 'change' && !page)) return []
    void tick
    void loaded
    // sidens egen grafikk leses én gang for alle layoutene (velgeren måler den da også bare én gang)
    const mine = tab === 'group' && page ? pageIdentity(cur, page, undefined, true) : null
    const make = (choice: Choice, name: string, theme: string, desc: string, g: Group | null, own: TplPick['theme'] | null, cap?: { texts: number; images: number }): Opt | null => {
      const key = `${g?.id ?? ''}|${choiceKey(choice)}`
      if (dlg.mode === 'add') {
        const p = c.makePage(choice, g?.id ?? dlg.groupId, fmt, g)
        if (!p) return null
        const fit = cap ? tx('Plass til {t} tekster og {i} bilder', { t: cap.texts, i: cap.images }) : ''
        return { key, choice, name, theme, desc, fit, warn: false, doc: p.stored.doc, page: p, group: g }
      }
      const pg = page as Page
      const content = eventContent(pg, cur.event)
      let r: RemapResult | null = null
      if (choice.kind === 'theme') r = remapLayout(pg, choice.theme, choice.layoutId, fmt, { dims, content, ident: choice.under ? identityOpts(choice.under, fmt) : mine })
      else if (choice.kind === 'template') {
        r = remapInto(pg.stored.doc, pg.layout, templateBuilt(choice.doc, fmt, choice.key, choice.name), { dims, content })
        r = { ...r, info: { ...r.info, themeId: choice.theme?.id ?? null } }
      } else if (choice.kind === 'copy') {
        const o = cur.pages.find((x) => x.id === choice.pageId)
        if (!o) return null
        const ol = o.layout
        r = ol?.layoutId && layoutById(ol.layoutId) && ol.source !== 'template'
          ? remapLayout(pg, themeOfPage(cur, o), ol.layoutId, fmt, { dims, content, ident: pageIdentity(cur, o, fmt) })
          : remapInto(pg.stored.doc, pg.layout, templateBuilt(o.stored.doc, fmt, `copy:${o.id}`, o.name), { dims, content })
      }
      if (!r) return null
      // en annen mal enn kampanjens: identiteten lagres på siden
      if (own && !themeIn(cur, own.id)) r = { ...r, info: { ...r.info, theme: own } }
      const fit = r.unplaced.length ? tx('{n} må justeres', { n: r.unplaced.length }) : tx('Alt får plass')
      return { key, choice, name, theme, desc, fit, warn: r.unplaced.length > 0, doc: r.doc, result: r }
    }
    /** Alle layoutene i en mals identitet (malens egen komposisjon først), filtrert på funksjon. */
    const forPick = (p: TplPick, g: Group | null) => [...(p.doc ? [TPL_LAYOUT] : []), ...LAYOUTS.map((l) => l.id)]
      .filter((id) => !fn || hasFn(id, fn))
      .map((id) => make(choiceFor(p, id), layoutName(tx, id), p.ref.name, id === TPL_LAYOUT ? tx(ownFits(p, fmt) ? 'Malens egen komposisjon, nøyaktig som malen.' : 'Malens egen komposisjon, tilpasset et annet format enn malens – kontroller resultatet.') : (layoutById(id)?.desc ?? ''), g, p.theme, id === TPL_LAYOUT ? undefined : capacity(layoutById(id) as NonNullable<ReturnType<typeof layoutById>>, fmt)))
    let out: (Opt | null)[] = []
    if (tab === 'group' && home) out = forPick(home, null)
    else if (tab === 'campaign') out = others.flatMap((x) => forPick(x.p, dlg.mode === 'add' ? x.g : null))
    else if (tab === 'other' && other) {
      const existing = cur.groups.find((g) => g.tpl && pickKey({ ref: g.tpl }) === pickKey(other)) ?? null
      out = forPick(other, dlg.mode === 'add' ? (existing ?? groupFor(other, other.ref.name, fmt.k)) : null)
    } else if (tab === 'same') {
      out = cur.pages.filter((p) => p.id !== page?.id).map((p) => make({ kind: 'copy', pageId: p.id, content: dlg.mode === 'add' && withContent }, tx('Som «{name}»', { name: p.name }), themeOfPage(cur, p)?.name ?? tx('Uten mal'), dlg.mode === 'add' ? tx(withContent ? 'Kopi med innhold' : 'Samme layout, tomt innhold') : tx('Samme layout som siden'), null, null))
    } else if (tab === 'custom' && dlg.mode === 'add') {
      // «Egen side»: fri side i kampanjens identitet (bakgrunn og pynt, ingen malinnhold), hvor som helst i kampanjen
      const near = dlg.at != null ? cur.pages[dlg.at - 1] ?? null : cur.pages.at(-1) ?? null
      const r = c.makeCustomPage(fmt, near)
      out = r ? [{ id: 'egen', key: 'custom', choice: { kind: 'blank' }, name: tx('Egen side'), theme: tx('Kampanjens identitet'), desc: tx('Fri side med kampanjens bakgrunn, skrift og pynt – du lager innholdet selv.'), fit: '', warn: false, doc: r.page.stored.doc, page: r.page, group: r.group }] : []
    } else if (tab === 'blank' && dlg.mode === 'add') out = [make({ kind: 'blank' }, tx('Blank side'), tx('Uten mal'), tx('Tom side du fyller selv.'), null, null)]
    const list = out.filter((x): x is Opt => !!x)
    for (const o of list) pool.current.set(o.key, o)
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, fn, fmtK, withContent, tick, loaded, page, cur, home, others, other])

  if (!cur || !fmt || (dlg.mode === 'change' && !page)) return null
  const chosen = sel ? (pool.current.get(sel) ?? null) : null
  const hovOpt = hov ? (pool.current.get(hov) ?? null) : null
  const shown = hovOpt ?? chosen
  // fra høyreklikk / «Layout» i sidelisten: klikk på en layout bruker den straks (kan angres)
  const quick = dlg.mode === 'change' && !!dlg.quick
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const list = words.length ? opts.filter((o) => { const t = `${o.name} ${o.theme} ${o.desc}`.toLowerCase(); return words.every((w) => t.includes(w)) }) : opts
  const cl = page?.layout
  const isActive = (o: Opt) => dlg.mode === 'change' && tab === 'group' && !!cl && ((o.choice.kind === 'theme' && cl.source !== 'template' && o.choice.layoutId === cl.layoutId) || (o.choice.kind === 'template' && cl.source === 'template'))
  const pick = (o: Opt) => {
    if (quick && dlg.mode === 'change' && o.result) c.changeLayout(dlg.pageId, o.result)
    else setSel(o.key)
  }
  const bigOpt = big ? (pool.current.get(big) ?? null) : null
  const cmpOpts = cmp.map((k) => pool.current.get(k)).filter((x): x is Opt => !!x)
  const confirm = () => {
    if (!chosen) return
    if (dlg.mode === 'add' && chosen.page) c.addPage(chosen.page, chosen.group ?? null, dlg.at)
    else if (dlg.mode === 'change' && chosen.result) c.changeLayout(dlg.pageId, chosen.result)
  }
  const tabs: [Tab, Phrase, boolean][] = [
    ['group', 'Gruppens mal', !!home], ['campaign', 'Kampanjens andre maler', others.length > 0], ['other', 'Annen mal', true],
    ['same', 'Samme som side …', true], ['custom', 'Egen side', dlg.mode === 'add'], ['blank', 'Blank', dlg.mode === 'add'],
  ]
  const label = dlg.mode === 'add' ? tx('Legg til side') : tx('Endre layout')
  const phLabel = tx('Bilde')

  return (
    <Modal label={label} onClose={close} xl>
      <p className={s.note}>{dlg.mode === 'add'
        ? tx('Velg layout for den nye siden i «{g}». Forhåndsvisningene er de virkelige sidene i formatet de får. Ingenting lages før du trykker «Legg til side».', { g: group?.name ?? '' })
        : quick
          ? tx('Hold pekeren over en layout for å se «{p}» med ditt eget innhold. Klikk for å bruke den – du kan angre etterpå.', { p: page?.name ?? '' })
          : tx('Velg ny layout for «{p}». Tekster, bilder og egne endringer flyttes med. Du ser resultatet før du bekrefter, og kan angre etterpå.', { p: page?.name ?? '' })}</p>
      <div className={s.tabs} role="tablist" aria-label={tx('Kilde')}>
        {tabs.filter((t) => t[2]).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={s.tab} onClick={() => setTab(k)} data-cs-tab={k} {...(k === 'other' ? { 'data-cs-add-tpl': '' } : {})}>{tx(l)}{k === 'group' && home ? ` · ${home.ref.name}` : ''}</button>)}
      </div>
      <div className={s.rowWrap}>
        {dlg.mode === 'add' && (
          <label className={s.inline}><span>{tx('Format')}</span>
            <select value={fmtK} onChange={(e) => setFmtK(e.target.value)} data-cs-pick-fmt="">
              {FORMATS.map((f) => <option key={f.k} value={f.k}>{tx(f.l as Phrase)} · {f.w} × {f.h}</option>)}
            </select>
          </label>
        )}
        {(tab === 'group' || tab === 'campaign' || (tab === 'other' && other)) && (
          <div className={s.rowWrap} role="group" aria-label={tx('Type side')}>
            <button type="button" className={s.chip} aria-pressed={fn == null} onClick={() => setFn(null)}>{tx('Alle typer')}</button>
            {FNS.map((k) => <button key={k} type="button" className={s.chip} aria-pressed={fn === k} onClick={() => setFn(k)} data-cs-fn={k}>{tx(FN_LABEL[k])}</button>)}
          </div>
        )}
        <input type="search" value={q} placeholder={tx('Søk i layoutene …')} aria-label={tx('Søk i layoutene')} onChange={(e) => setQ(e.target.value)} data-cs-opt-search="" />
      </div>
      {tab === 'other' && (
        <details className={s.eventBox} open={!other} data-cs-other-gallery="">
          <summary>{other ? tx('Mal: {name} (bytt …)', { name: other.ref.name }) : tx('Velg mal')}</summary>
          <TemplateGallery tx={tx} selected={pickKey(other)} onPick={(p) => { setOther(p); setSel(null); const tf = tplFormat(p); if (dlg.mode === 'add' && tf) setFmtK(tf.k) }} />
        </details>
      )}
      {tab === 'same' && dlg.mode === 'add' && (
        <div className={s.rowWrap} role="group">
          <button type="button" className={s.chip} aria-pressed={withContent} onClick={() => setWithContent(true)} data-cs-copy-content="1">{tx('Med innhold')}</button>
          <button type="button" className={s.chip} aria-pressed={!withContent} onClick={() => setWithContent(false)} data-cs-copy-content="0">{tx('Uten innhold')}</button>
        </div>
      )}

      <div className={s.pickBody}>
        <div className={s.optGrid} data-cs-options="" onMouseLeave={() => setHov(null)}>
          {list.length === 0 && <p className={s.note}>{tx('Ingen layouter passer søket.')}</p>}
          {list.map((o) => (
            <div key={o.key} className={s.opt} data-cs-opt={o.id ?? (o.choice.kind === 'theme' ? o.choice.layoutId : o.choice.kind === 'template' ? TPL_LAYOUT : choiceKey(o.choice))} aria-selected={sel === o.key} onMouseEnter={() => setHov(o.key)} {...(hov === o.key ? { 'data-cs-opt-hover': '' } : {})} {...(isActive(o) ? { 'data-cs-opt-active': '' } : {})}>
              {isActive(o) && <span className={s.activeBadge}>{tx('Aktiv nå')}</span>}
              <button type="button" className={s.optPick} aria-pressed={sel === o.key} aria-current={isActive(o) || undefined} onClick={() => pick(o)} onFocus={() => setHov(o.key)} data-cs-opt-pick="">
                <span className={s.optThumb}><DocPreview doc={o.doc} max={150} label={phLabel} media={media} lazy /></span>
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
          {!shown && <p className={s.note}>{tx(quick ? 'Hold pekeren over en layout for å se siden din i den.' : 'Velg et alternativ for å se det stort her.')}</p>}
          {shown && dlg.mode === 'add' && (
            <div className={s.detail}>
              <DocPreview doc={shown.doc} max={300} maxH={360} label={phLabel} media={media} />
              <b>{shown.name}</b><span className={s.note}>{shown.theme} · {shown.desc}</span>
            </div>
          )}
          {shown && dlg.mode === 'change' && page && shown.result && (
            <div className={s.detail} data-cs-live={shown.choice.kind === 'theme' ? shown.choice.layoutId : shown.choice.kind === 'template' ? TPL_LAYOUT : choiceKey(shown.choice)}>
              {hovOpt && <b>{tx('Forhåndsvisning med innholdet ditt')}</b>}
              <div className={s.beforeAfter} data-cs-before-after="">
                <figure><DocPreview doc={page.stored.doc} max={170} maxH={240} label={phLabel} media={media} /><figcaption>{tx('Nå')}</figcaption></figure>
                <figure data-cs-live-doc=""><DocPreview doc={shown.doc} max={170} maxH={240} label={phLabel} media={media} /><figcaption>{tx('Med')}: {shown.name}</figcaption></figure>
              </div>
              <RemapReport r={shown.result} tx={tx} />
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
                <button type="button" className={sel === o.key ? s.primary : s.ghost} onClick={() => { setShowCmp(false); pick(o) }} data-cs-cmp-pick="">{tx('Velg denne')}</button>
              </figure>
            ))}
          </div>
        </div>
      )}
      {bigOpt && (
        <div className={s.overlay} role="dialog" aria-label={tx('Større forhåndsvisning')} data-cs-big="">
          <div className={s.overlayHead}><b>{bigOpt.name} · {bigOpt.theme}</b><button type="button" className={s.ghost} onClick={() => setBig(null)} data-cs-big-close="">{tx('Lukk')}</button></div>
          <div className={s.bigWrap}><DocPreview doc={bigOpt.doc} max={900} maxH={Math.max(300, window.innerHeight - 240)} label={phLabel} media={media} /></div>
          <div className={s.modalFoot}><button type="button" className={s.primary} onClick={() => { setBig(null); pick(bigOpt) }}>{tx('Velg denne')}</button></div>
        </div>
      )}

      <div className={s.modalFoot}>
        <span className={s.note}>{chosen ? tx('Valgt: {name}', { name: chosen.name }) : tx('Ingenting valgt ennå.')}</span>
        <button type="button" className={s.ghost} onClick={close}>{tx('Avbryt')}</button>
        <button type="button" className={s.ghost} disabled={cmpOpts.length < 2} onClick={() => setShowCmp(true)} data-cs-cmp-open="">{tx('Sammenlign ({n})', { n: cmpOpts.length })}</button>
        {!quick && <button type="button" className={s.primary} disabled={!chosen} onClick={confirm} data-cs-pick-ok="">{dlg.mode === 'add' ? tx('Legg til side') : tx('Bruk layout')}</button>}
      </div>
    </Modal>
  )
}
