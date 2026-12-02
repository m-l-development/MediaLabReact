'use no memo'
import { useEffect, useMemo, useState } from 'react'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS, type PdDoc } from '../photo-design/engine/model'
import { fmtByKey, newRow, planPages, rowLayouts, type RowMode, type RowSpec } from './compose'
import type { CampaignController } from './controller'
import { LAYOUTS, layoutById, themeFonts } from './layouts'
import { MAX_PAGES, type EventInfo } from './model'
import type { Phrase, Tx } from './texts'
import { THEMES, themeById } from './themes'
import { DocPreview } from './ui'
import s from './CampaignStudio.module.css'

const COUNTS = [1, 3, 5, 10] as const

/**
 * Ny kampanje med sider: format, antall sider og fordeling på grupper (tema, blank eller en annen mal). Hver gruppe har
 * samme layout på alle sidene, varierte layouter (forside, innhold, avslutning) eller valgt layout per side.
 * Forhåndsvisningen er de sidene som opprettes (samme funksjon, samme objekter).
 */
export function NewPages({ c, tx, name, event, onPickTemplate }: { c: CampaignController; tx: Tx; name: () => string; event: EventInfo; onPickTemplate: (done: (t: { key: string; name: string; doc: PdDoc }) => void) => void }) {
  const [fmtK, setFmtK] = useState('sq')
  const [total, setTotal] = useState(3)
  const [custom, setCustom] = useState(false)
  const [rows, setRows] = useState<RowSpec[]>(() => [newRow('klassisk', 3)])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    void loadFonts(THEMES.flatMap(themeFonts)).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [])
  const sum = rows.reduce((n, r) => n + r.count, 0)
  const fmt = fmtByKey(fmtK)
  const blankName = tx('Blanke sider')
  const tplName = tx('Annen mal')
  const plan = useMemo(() => {
    void tick
    return sum === total ? planPages(rows, fmt, event, { blank: blankName, template: tplName }) : null
  }, [rows, fmt, event, tick, sum, total, blankName, tplName])

  /** Nytt antall sider: forskjellen legges på (eller trekkes fra) den siste gruppen. */
  const setCount = (n: number) => {
    const N = Math.max(1, Math.min(MAX_PAGES, Math.round(n) || 1))
    setTotal(N)
    setRows((rs) => {
      const out = rs.map((r) => ({ ...r }))
      let diff = N - out.reduce((a, r) => a + r.count, 0)
      for (let i = out.length - 1; i >= 0 && diff !== 0; i--) {
        const r = out[i] as RowSpec
        const nc = Math.max(i === 0 ? 1 : 0, r.count + diff)
        diff -= nc - r.count
        r.count = nc
      }
      return out.filter((r, i) => i === 0 || r.count > 0)
    })
  }
  const patch = (id: string, p: Partial<RowSpec>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)))
  const addRow = () => {
    const last = rows[rows.length - 1]
    if (!last) return
    const give = Math.floor(last.count / 2)
    const used = new Set(rows.map((r) => r.themeId))
    const t = THEMES.find((x) => !used.has(x.id)) ?? THEMES[0]
    setRows([...rows.slice(0, -1), { ...last, count: last.count - give }, newRow(t?.id ?? null, give)])
  }
  const srcVal = (r: RowSpec) => (r.kind === 'theme' ? r.themeId ?? '' : r.kind)
  const setSrc = (r: RowSpec, v: string) => {
    if (v === 'blank') patch(r.id, { kind: 'blank', themeId: null })
    else if (v === 'template') onPickTemplate((t) => patch(r.id, { kind: 'template', themeId: null, template: t }))
    else patch(r.id, { kind: 'theme', themeId: v })
  }

  return (
    <div className={s.newPages} data-cs-new-pages="">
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

      <div className={s.rows} data-cs-rows="">
        {rows.map((r, i) => (
          <div key={r.id} className={s.rowBox} data-cs-row={i}>
            <div className={s.rowLine}>
              <label className={s.field}><span>{tx('Gruppe {n}', { n: i + 1 })}</span>
                <select value={srcVal(r)} onChange={(e) => setSrc(r, e.target.value)} data-cs-row-src="">
                  <optgroup label={tx('Temaer')}>{THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
                  <option value="blank">{tx('Blanke sider')}</option>
                  <option value="template">{r.kind === 'template' && r.template ? tx('Mal: {name}', { name: r.template.name }) : tx('Annen mal …')}</option>
                </select>
              </label>
              <label className={s.field}><span>{tx('Sider')}</span>
                <input type="number" min={0} max={MAX_PAGES} className={s.num} value={r.count} onChange={(e) => patch(r.id, { count: Math.max(0, Math.min(MAX_PAGES, Math.round(Number(e.target.value)) || 0)) })} data-cs-row-count="" />
              </label>
              {r.kind === 'theme' && (
                <label className={s.field}><span>{tx('Layouter')}</span>
                  <select value={r.mode} onChange={(e) => patch(r.id, { mode: e.target.value as RowMode })} data-cs-row-mode="">
                    <option value="varied">{tx('Varierte layouter')}</option>
                    <option value="same">{tx('Samme layout')}</option>
                    <option value="choose">{tx('Velg per side')}</option>
                  </select>
                </label>
              )}
              {r.kind === 'theme' && r.mode === 'same' && (
                <label className={s.field}><span>{tx('Layout')}</span>
                  <select value={r.layoutId} onChange={(e) => patch(r.id, { layoutId: e.target.value })} data-cs-row-layout="">
                    {LAYOUTS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </label>
              )}
              {rows.length > 1 && <button type="button" className={s.ghost} onClick={() => setRows(rows.filter((x) => x.id !== r.id))} aria-label={tx('Fjern gruppe {n}', { n: i + 1 })} data-cs-row-del="">×</button>}
            </div>
            {r.kind === 'theme' && r.mode === 'choose' && (
              <div className={s.perPage}>
                {rowLayouts(r).map((lid, k) => (
                  <label key={k} className={s.field}><span>{tx('Side {n}', { n: k + 1 })}</span>
                    <select value={lid} onChange={(e) => { const pp = rowLayouts(r); pp[k] = e.target.value; patch(r.id, { perPage: pp }) }} data-cs-row-page={k}>
                      {LAYOUTS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
            {r.kind === 'theme' && <p className={s.note}>{themeById(r.themeId)?.desc}</p>}
          </div>
        ))}
        <div className={s.rowWrap}>
          <button type="button" className={s.ghost} onClick={addRow} disabled={rows.length >= 6 || (rows[rows.length - 1]?.count ?? 0) < 2} data-cs-row-add="">{tx('+ Del opp i en gruppe til')}</button>
          <span className={sum === total ? s.ok : s.warnText} data-cs-sum={sum}>{tx('Fordelt: {a} av {b} sider', { a: sum, b: total })}</span>
        </div>
      </div>

      {plan && (
        <div className={s.planPreview} data-cs-plan={plan.pages.length}>
          {plan.groups.map((g) => (
            <div key={g.id} className={s.planGroup}>
              <b>{g.name}</b>
              <div className={s.planStrip}>
                {plan.pages.filter((p) => p.groupId === g.id).map((p) => (
                  <figure key={p.id} className={s.planItem}>
                    <DocPreview doc={p.stored.doc} max={110} label={tx('Bilde')} />
                    <figcaption>{layoutById(p.layout?.layoutId)?.name ?? p.name}</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} disabled={!plan || !plan.pages.length} onClick={() => plan && void c.create(name(), event, [], plan)} data-cs-create-pages="">{tx('Opprett kampanje med {n} sider', { n: plan?.pages.length ?? total })}</button>
      </div>
    </div>
  )
}
