'use no memo'
import { useEffect, useMemo, useState } from 'react'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS, type PdDoc } from '../photo-design/engine/model'
import { choiceFor, defaultsFor, fmtByKey, makePage, ownFits, pickFonts, pickKey, planPages, tplFormat, type TplPick } from './compose'
import { useBranded } from './BrandCheck'
import type { CampaignController } from './controller'
import { FNS, LAYOUTS, layoutById, TPL_LAYOUT, type Fn } from './layouts'
import { MAX_PAGES, type EventInfo } from './model'
import { TemplateGallery } from './TemplateGallery'
import type { Phrase, Tx } from './texts'
import { DocPreview } from './ui'
import s from './CampaignStudio.module.css'

const COUNTS = [1, 3, 5, 10] as const

export const FN_LABEL: Record<Fn, Phrase> = {
  forside: 'Forside', program: 'Program', info: 'Info', praktisk: 'Praktisk og kontakt', pamelding: 'Påmelding', innhold: 'Bilde og tekst', galleri: 'Galleri', sitat: 'Sitat', avslutning: 'Avslutning',
}

/** Navnet på en layout (eller «Malens egen komposisjon»). */
export const layoutName = (tx: Tx, id: string): string => (id === TPL_LAYOUT ? tx('Malens egen komposisjon') : (layoutById(id)?.name ?? id))

/** Hva layouten er til (malens egen komposisjon regnes som forside). */
export const fnOf = (id: string): Fn | null => (id === TPL_LAYOUT ? 'forside' : (layoutById(id)?.fn[0] ?? null))
export const hasFn = (id: string, f: Fn): boolean => (id === TPL_LAYOUT ? f === 'forside' : !!layoutById(id)?.fn.includes(f))

/**
 * Ny kampanje: velg mal (malen gir identiteten), format og antall sider, og layout for hver side. Hver side får som
 * standard en egen komposisjon (forside, program, info, praktisk, påmelding …) i malens identitet, og kan endres her.
 * Forhåndsvisningene lages av de samme funksjonene som lager sidene; ingenting lages før «Opprett».
 */
export function NewPages({ c, tx, name, event }: { c: CampaignController; tx: Tx; name: () => string; event: EventInfo }) {
  const [picked, setTpl] = useState<TplPick | null>(null)
  const { pick: tpl, box: brandBox } = useBranded(tx, picked)
  const [fmtK, setFmtK] = useState('sq')
  const [total, setTotal] = useState(3)
  const [custom, setCustom] = useState(false)
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [filters, setFilters] = useState<Record<number, Fn | ''>>({})
  const [cmp, setCmp] = useState<string[]>([])
  const [showCmp, setShowCmp] = useState(false)
  const [big, setBig] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!tpl) return
    let live = true
    void loadFonts(pickFonts(tpl)).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [tpl])
  const fmt = fmtByKey(fmtK)
  const defaults = defaultsFor(tpl, total, fmt)
  const layouts = defaults.map((d, i) => picks[i] ?? d)
  const fitsOwn = ownFits(tpl, fmt)
  // malens egen komposisjon kan alltid velges (i malens format er den en nøyaktig kopi)
  const ownFmt = tplFormat(tpl)
  const ids = [...(tpl?.doc ? [TPL_LAYOUT] : []), ...LAYOUTS.map((l) => l.id)]
  // én forhåndsvisning per layout i malens identitet (samme byggefunksjon som sidene som opprettes)
  const docs = useMemo(() => {
    void tick
    const m = new Map<string, PdDoc>()
    if (!tpl) return m
    for (const id of [...(tpl.doc ? [TPL_LAYOUT] : []), ...LAYOUTS.map((l) => l.id)]) {
      const p = makePage(choiceFor(tpl, id), fmt, { groupId: 'plan', event })
      if (p) m.set(id, p.stored.doc)
    }
    return m
  }, [tpl, fmt, event, tick])

  const setCount = (n: number) => {
    setTotal(Math.max(1, Math.min(MAX_PAGES, Math.round(n) || 1)))
    setPicks({})
  }
  const choose = (i: number, id: string) => setPicks((p) => ({ ...p, [i]: id }))
  const toggleCmp = (id: string, on: boolean) => setCmp((x) => (on ? [...x.filter((k) => k !== id), id].slice(-3) : x.filter((k) => k !== id)))
  const phLabel = tx('Bilde')

  return (
    <div className={s.newPages} data-cs-new-pages="">
      <section className={s.step}>
        <h3>{tx('1. Velg mal')}</h3>
        <p className={s.note}>{tx('Malen bestemmer utseendet: farger, skrift, bakgrunn og pynt. Alle sidene får samme identitet, men ulik komposisjon.')}</p>
        <TemplateGallery tx={tx} selected={pickKey(tpl)} onPick={(p) => { setTpl(p); setPicks({}); setCmp([]); const tf = tplFormat(p); if (tf) setFmtK(tf.k) }} />
        {brandBox}
        {tpl && <p className={s.ok} data-cs-chosen-tpl={pickKey(tpl)}>{tx('Valgt mal: {name}', { name: tpl.ref.name })}</p>}
      </section>

      <section className={s.step}>
        <h3>{tx('2. Format og antall sider')}</h3>
        <div className={s.row2}>
          <label className={s.field}><span>{tx('Format')}</span>
            <select value={fmtK} onChange={(e) => setFmtK(e.target.value)} data-cs-new-fmt="">
              {FORMATS.map((f) => <option key={f.k} value={f.k}>{tx(f.l as Phrase)} · {f.w} × {f.h}</option>)}
            </select>
          </label>
          <div className={s.field}><span>{tx('Antall sider')}</span>
            <div className={s.rowWrap} role="group" aria-label={tx('Antall sider')}>
              {COUNTS.map((n) => <button key={n} type="button" className={s.chip} aria-pressed={!custom && total === n} onClick={() => { setCustom(false); setCount(n) }} data-cs-count={n}>{n}</button>)}
              <button type="button" className={s.chip} aria-pressed={custom} onClick={() => setCustom(true)} data-cs-count="custom">{tx('Annet')}</button>
              {custom && <input type="number" min={1} max={MAX_PAGES} className={s.num} value={total} onChange={(e) => setCount(Number(e.target.value))} aria-label={tx('Antall sider')} data-cs-count-input="" />}
            </div>
          </div>
        </div>
        {tpl?.doc && ownFmt && ownFmt.k !== fmt.k && (
          <p className={fitsOwn ? s.note : s.warnText} data-cs-fmt-warn="">
            {tx('Malen er laget for {f}. I et annet format må komposisjonen tilpasses, og den blir ikke helt lik.', { f: `${tx(ownFmt.l as Phrase)} · ${ownFmt.w} × ${ownFmt.h}` })}{' '}
            <button type="button" className={s.mini} onClick={() => setFmtK(ownFmt.k)} data-cs-fmt-own="">{tx('Bruk malens format')}</button>
          </p>
        )}
      </section>

      <section className={s.step}>
        <h3>{tx('3. Layout for hver side')}</h3>
        {!tpl && <p className={s.note}>{tx('Velg en mal først.')}</p>}
        {tpl && (
          <div className={s.planRows} data-cs-plan={layouts.length}>
            {layouts.map((cur, i) => {
              const f = filters[i] ?? ''
              const want = fnOf(defaults[i] as string)
              const list = ids.filter((id) => !f || hasFn(id, f))
                .sort((a, b) => Number(b === cur) - Number(a === cur) || Number(fnOf(b) === want) - Number(fnOf(a) === want))
              const doc = docs.get(cur)
              return (
                <div key={i} className={s.planRow} data-cs-plan-row={i}>
                  <div className={s.planCur}>
                    <b>{tx('Side {n}', { n: i + 1 })}</b>
                    {doc && <DocPreview doc={doc} max={170} label={phLabel} />}
                    <span className={s.note} data-cs-plan-cur={cur}>{layoutName(tx, cur)}</span>
                    <button type="button" className={s.mini} onClick={() => setBig(cur)} data-cs-plan-big="">{tx('Større')}</button>
                  </div>
                  <div className={s.planPick}>
                    <select className={s.num} value={f} onChange={(e) => setFilters((x) => ({ ...x, [i]: e.target.value as Fn | '' }))} aria-label={tx('Type side')} data-cs-row-fn="">
                      <option value="">{tx('Alle typer')}</option>
                      {FNS.map((k) => <option key={k} value={k}>{tx(FN_LABEL[k])}</option>)}
                    </select>
                    <div className={s.strip}>
                      {list.map((id) => {
                        const d = docs.get(id)
                        return (
                          <div key={id} className={s.stripItem} aria-selected={cur === id}>
                            <button type="button" className={s.optPick} aria-pressed={cur === id} onClick={() => choose(i, id)} data-cs-row-opt={id}>
                              <span className={s.stripThumb}>{d && <DocPreview doc={d} max={104} label={phLabel} lazy />}</span>
                              <small>{layoutName(tx, id)}</small>
                            </button>
                            <label className={s.miniCheck}><input type="checkbox" checked={cmp.includes(id)} onChange={(e) => toggleCmp(id, e.target.checked)} data-cs-row-cmp={id} /><span>{tx('Sammenlign')}</span></label>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {showCmp && cmp.length > 0 && (
        <div className={s.overlay} role="dialog" aria-label={tx('Sammenlign')} data-cs-compare="">
          <div className={s.overlayHead}><b>{tx('Sammenlign')}</b><button type="button" className={s.ghost} onClick={() => setShowCmp(false)}>{tx('Lukk')}</button></div>
          <div className={s.compareRow}>
            {cmp.map((id) => docs.get(id) && (
              <figure key={id} className={s.compareItem}>
                <DocPreview doc={docs.get(id) as PdDoc} max={320} maxH={420} label={phLabel} />
                <figcaption><b>{layoutName(tx, id)}</b></figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}
      {big && docs.get(big) && (
        <div className={s.overlay} role="dialog" aria-label={tx('Større forhåndsvisning')} data-cs-big="">
          <div className={s.overlayHead}><b>{layoutName(tx, big)}</b><button type="button" className={s.ghost} onClick={() => setBig(null)} data-cs-big-close="">{tx('Lukk')}</button></div>
          <div className={s.bigWrap}><DocPreview doc={docs.get(big) as PdDoc} max={900} maxH={Math.max(300, window.innerHeight - 200)} label={phLabel} /></div>
        </div>
      )}

      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.ghost} disabled={cmp.length < 2} onClick={() => setShowCmp(true)} data-cs-cmp-open="">{tx('Sammenlign ({n})', { n: cmp.length })}</button>
        <button type="button" className={s.primary} disabled={!tpl} onClick={() => tpl && void c.create(name(), event, [], planPages(tpl, layouts, fmt, event))} data-cs-create-pages="">{tx('Opprett kampanje med {n} sider', { n: total })}</button>
      </div>
    </div>
  )
}
