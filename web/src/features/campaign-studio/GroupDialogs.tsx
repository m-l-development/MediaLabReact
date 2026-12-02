'use no memo'
// Leser fra kontrolleren (c.s); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useMemo, useState } from 'react'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS } from '../photo-design/engine/model'
import type { CampaignController, ThemeScope } from './controller'
import { themeFonts } from './layouts'
import { groupOf } from './model'
import { applyTheme, overridesOf } from './remap'
import type { Phrase, Tx } from './texts'
import { THEMES, themeById } from './themes'
import { DocPreview, Modal, type MediaCache } from './ui'
import s from './CampaignStudio.module.css'

/**
 * Nytt tema med valgt omfang: denne siden, valgte sider, hele gruppen eller hele kampanjen. Forhåndsvisningen er den
 * første berørte siden med temaet brukt (samme funksjon som ved bekreftelse). Egne endringer på sidene beholdes.
 */
export function ThemeDialog({ c, tx, media, pageIds, groupId }: { c: CampaignController; tx: Tx; media: MediaCache; pageIds: string[]; groupId: string | null }) {
  const cur = c.s.cur
  const first = c.page(pageIds[0] ?? null)
  const gid = groupId ?? (first && cur ? groupOf(cur, first).id : null)
  const g = c.group(gid)
  const [scope, setScope] = useState<ThemeScope['kind'] | 'page'>(pageIds.length === 1 ? 'page' : pageIds.length > 1 ? 'pages' : 'group')
  const [themeId, setThemeId] = useState<string>(first?.layout?.themeId ?? g?.themeId ?? (THEMES[0]?.id as string))
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    void loadFonts(THEMES.flatMap(themeFonts)).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [])
  const sc: ThemeScope = scope === 'campaign' ? { kind: 'campaign' } : scope === 'group' && gid ? { kind: 'group', groupId: gid } : { kind: 'pages', ids: scope === 'page' ? pageIds.slice(0, 1) : pageIds }
  const ids = c.scopeIds(sc)
  const sample = c.page(ids[0] ?? null)
  const previews = useMemo(() => {
    void tick
    return sample ? THEMES.map((t) => ({ t, doc: applyTheme(sample.stored.doc, sample.layout, t).doc })) : []
  }, [sample, tick])
  const kept = ids.reduce((n, id) => {
    const p = c.page(id)
    return n + (p ? overridesOf(p.stored.doc, p.layout).length : 0)
  }, 0)
  if (!cur) return null
  const scopes: [ThemeScope['kind'] | 'page', string, boolean][] = [
    ['page', tx('Bare denne siden'), pageIds.length >= 1],
    ['pages', tx('Valgte sider ({n})', { n: pageIds.length }), pageIds.length > 1],
    ['group', tx('Hele gruppen «{g}»', { g: g?.name ?? '' }), !!gid],
    ['campaign', tx('Hele kampanjen ({n} sider)', { n: cur.pages.length }), true],
  ]
  return (
    <Modal label={tx('Endre tema')} onClose={() => c.set({ dialog: null })} xl>
      <div className={s.rowWrap} role="radiogroup" aria-label={tx('Gjelder')}>
        {scopes.filter((x) => x[2]).map(([k, l]) => (
          <label key={k} className={s.radio}><input type="radio" name="cs-scope" checked={scope === k} onChange={() => setScope(k)} data-cs-scope={k} /><span>{l}</span></label>
        ))}
      </div>
      <p className={s.note}>{tx('Temaet endres på {n} sider. Andre sider er urørt. Farger, fonter og størrelser du har endret selv på sidene, beholdes ({k}).', { n: ids.length, k: kept })}</p>
      <div className={s.optGrid} data-cs-themes="">
        {previews.map(({ t, doc }) => (
          <div key={t.id} className={s.opt} aria-selected={themeId === t.id}>
            <button type="button" className={s.optPick} aria-pressed={themeId === t.id} onClick={() => setThemeId(t.id)} data-cs-theme-opt={t.id}>
              <span className={s.optThumb}><DocPreview doc={doc} max={150} label={tx('Bilde')} media={media} /></span>
              <b>{t.name}</b>
              <small className={s.optDesc}>{t.desc}</small>
            </button>
          </div>
        ))}
      </div>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} disabled={!ids.length} onClick={() => c.changeTheme(themeId, sc)} data-cs-theme-ok="">{tx('Bruk «{t}» på {n} sider', { t: themeById(themeId)?.name ?? '', n: ids.length })}</button>
      </div>
    </Modal>
  )
}

/** Flytt sider til en annen gruppe (eller en ny), med valg om sidene skal få gruppens tema. */
export function MoveGroupDialog({ c, tx, pageIds }: { c: CampaignController; tx: Tx; pageIds: string[] }) {
  const cur = c.s.cur
  const first = c.page(pageIds[0] ?? null)
  const from = first && cur ? groupOf(cur, first).id : null
  const others = (cur?.groups ?? []).filter((g) => g.id !== from)
  const [to, setTo] = useState<string>(others[0]?.id ?? '__new')
  const [name, setName] = useState('')
  const [adopt, setAdopt] = useState(true)
  if (!cur) return null
  const target = c.group(to)
  const run = () => {
    const gid = to === '__new' ? c.addGroup(name || tx('Ny gruppe'), null) : to
    c.movePagesToGroup(pageIds, gid, adopt && !!c.group(gid)?.themeId)
  }
  return (
    <Modal label={tx('Flytt til gruppe')} onClose={() => c.set({ dialog: null })} wide>
      <p className={s.note}>{tx('{n} sider flyttes sist i gruppen du velger.', { n: pageIds.length })}</p>
      <div className={s.radioList} role="radiogroup">
        {others.map((g) => (
          <label key={g.id} className={s.radio}><input type="radio" name="cs-to" checked={to === g.id} onChange={() => setTo(g.id)} data-cs-move-to={g.name} /><span>{g.name} <small>{themeById(g.themeId)?.name ?? tx('Uten tema')}</small></span></label>
        ))}
        <label className={s.radio}><input type="radio" name="cs-to" checked={to === '__new'} onChange={() => setTo('__new')} data-cs-move-to="__new" /><span>{tx('Ny gruppe')}</span></label>
        {to === '__new' && <input className={s.grow} value={name} placeholder={tx('Navn på gruppen')} onChange={(e) => setName(e.target.value)} data-cs-move-name="" />}
      </div>
      {target?.themeId && (
        <label className={s.check}><input type="checkbox" checked={adopt} onChange={(e) => setAdopt(e.target.checked)} data-cs-move-adopt="" /><span>{tx('Bruk gruppens tema («{t}») på sidene', { t: themeById(target.themeId)?.name ?? '' })}</span></label>
      )}
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} onClick={run} data-cs-move-ok="">{tx('Flytt')}</button>
      </div>
    </Modal>
  )
}

/** Ny gruppe: navn, tema (eller uten) og format for nye sider. */
export function GroupDialog({ c, tx }: { c: CampaignController; tx: Tx }) {
  const [name, setName] = useState('')
  const [theme, setTheme] = useState<string>('')
  const [fmt, setFmt] = useState<string>('')
  return (
    <Modal label={tx('Ny gruppe')} onClose={() => c.set({ dialog: null })} wide>
      <label className={s.field}><span>{tx('Navn på gruppen')}</span><input value={name} onChange={(e) => setName(e.target.value)} data-cs-group-name="" /></label>
      <label className={s.field}><span>{tx('Tema')}</span>
        <select value={theme} onChange={(e) => setTheme(e.target.value)} data-cs-group-theme="">
          <option value="">{tx('Uten tema')}</option>
          {THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label className={s.field}><span>{tx('Format for nye sider')}</span>
        <select value={fmt} onChange={(e) => setFmt(e.target.value)}>
          <option value="">{tx('Som første side')}</option>
          {FORMATS.map((f) => <option key={f.k} value={f.k}>{tx(f.l as Phrase)} · {f.w} × {f.h}</option>)}
        </select>
      </label>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} onClick={() => c.addGroup(name || themeById(theme)?.name || tx('Ny gruppe'), theme || null, fmt || null)} data-cs-group-ok="">{tx('Opprett gruppe')}</button>
      </div>
    </Modal>
  )
}
