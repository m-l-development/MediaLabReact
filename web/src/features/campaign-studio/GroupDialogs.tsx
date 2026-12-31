'use no memo'
// Leser fra kontrolleren (c.s); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useMemo, useState } from 'react'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS } from '../photo-design/engine/model'
import { pickFonts, pickKey, type TplPick } from './compose'
import { useBranded } from './BrandCheck'
import type { CampaignController, ThemeScope } from './controller'
import { groupOf, themeIn, themeOfPage, type Group } from './model'
import { applyTheme, overridesOf } from './remap'
import { TemplateGallery } from './TemplateGallery'
import type { Phrase, Tx } from './texts'
import { DocPreview, Modal, type MediaCache } from './ui'
import s from './CampaignStudio.module.css'

/** Malnavnet en gruppe har identiteten fra. */
export const groupTplName = (tx: Tx, g: Group): string => g.tpl?.name ?? g.theme?.name ?? themeIn(null, g.themeId)?.name ?? tx('Uten mal')

/**
 * Bytt mal (identitet) med valgt omfang: denne siden, valgte sider, hele gruppen eller hele kampanjen. Brukeren velger
 * en mal i galleriet; temaet følger malen. Før/etter viser den første berørte siden med malens identitet (samme funksjon
 * som ved bekreftelse). Egne endringer på sidene beholdes.
 */
export function ThemeDialog({ c, tx, media, pageIds, groupId }: { c: CampaignController; tx: Tx; media: MediaCache; pageIds: string[]; groupId: string | null }) {
  const cur = c.s.cur
  const first = c.page(pageIds[0] ?? null)
  const gid = groupId ?? (first && cur ? groupOf(cur, first).id : null)
  const g = c.group(gid)
  const [scope, setScope] = useState<ThemeScope['kind'] | 'page'>(pageIds.length === 1 ? 'page' : pageIds.length > 1 ? 'pages' : 'group')
  const [picked, setPick] = useState<TplPick | null>(null)
  const { pick, box: brandBox } = useBranded(tx, picked)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!pick) return
    let live = true
    void loadFonts(pickFonts(pick)).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [pick])
  const sc: ThemeScope = scope === 'campaign' ? { kind: 'campaign' } : scope === 'group' && gid ? { kind: 'group', groupId: gid } : { kind: 'pages', ids: scope === 'page' ? pageIds.slice(0, 1) : pageIds }
  const ids = c.scopeIds(sc)
  const sample = c.page(ids[0] ?? null)
  const after = useMemo(() => {
    void tick
    return sample && pick ? applyTheme(sample.stored.doc, sample.layout, pick.theme, themeOfPage(cur, sample), { under: pick.doc }).doc : null
  }, [sample, pick, tick, cur])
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
    <Modal label={tx('Bytt mal')} onClose={() => c.set({ dialog: null })} xl>
      <p className={s.note}>{tx('Velg malen sidene skal få utseendet fra. Layoutene beholdes; farger, skrift, bakgrunn og pynt følger malen.')}</p>
      <div className={s.rowWrap} role="radiogroup" aria-label={tx('Gjelder')}>
        {scopes.filter((x) => x[2]).map(([k, l]) => (
          <label key={k} className={s.radio}><input type="radio" name="cs-scope" checked={scope === k} onChange={() => setScope(k)} data-cs-scope={k} /><span>{l}</span></label>
        ))}
      </div>
      <p className={s.note}>{tx('Temaet endres på {n} sider. Andre sider er urørt. Farger, fonter og størrelser du har endret selv på sidene, beholdes ({k}).', { n: ids.length, k: kept })}</p>
      {brandBox}
      <div className={s.pickBody}>
        <TemplateGallery tx={tx} selected={pickKey(pick)} onPick={setPick} />
        <aside className={s.pickSide} data-cs-detail="">
          {sample && (
            <div className={s.beforeAfter}>
              <figure><DocPreview doc={sample.stored.doc} max={150} maxH={220} label={tx('Bilde')} media={media} /><figcaption>{tx('Før')}</figcaption></figure>
              <figure>{after ? <DocPreview doc={after} max={150} maxH={220} label={tx('Bilde')} media={media} /> : <span className={s.note}>{tx('Velg en mal.')}</span>}<figcaption>{tx('Etter')}</figcaption></figure>
            </div>
          )}
        </aside>
      </div>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} disabled={!ids.length || !pick} onClick={() => pick && c.changeIdentity(pick, sc)} data-cs-theme-ok="">{tx('Bruk «{t}» på {n} sider', { t: pick?.ref.name ?? '', n: ids.length })}</button>
      </div>
    </Modal>
  )
}

/** Flytt sider til en annen gruppe (eller en ny), med valg om sidene skal få gruppens identitet. */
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
    c.movePagesToGroup(pageIds, gid, adopt && !!themeIn(c.s.cur, c.group(gid)?.themeId))
  }
  return (
    <Modal label={tx('Flytt til gruppe')} onClose={() => c.set({ dialog: null })} wide>
      <p className={s.note}>{tx('{n} sider flyttes sist i gruppen du velger.', { n: pageIds.length })}</p>
      <div className={s.radioList} role="radiogroup">
        {others.map((g) => (
          <label key={g.id} className={s.radio}><input type="radio" name="cs-to" checked={to === g.id} onChange={() => setTo(g.id)} data-cs-move-to={g.name} /><span>{g.name} <small>{groupTplName(tx, g)}</small></span></label>
        ))}
        <label className={s.radio}><input type="radio" name="cs-to" checked={to === '__new'} onChange={() => setTo('__new')} data-cs-move-to="__new" /><span>{tx('Ny gruppe')}</span></label>
        {to === '__new' && <input className={s.grow} value={name} placeholder={tx('Navn på gruppen')} onChange={(e) => setName(e.target.value)} data-cs-move-name="" />}
      </div>
      {target && themeIn(cur, target.themeId) && (
        <label className={s.check}><input type="checkbox" checked={adopt} onChange={(e) => setAdopt(e.target.checked)} data-cs-move-adopt="" /><span>{tx('Bruk gruppens mal («{t}») på sidene', { t: groupTplName(tx, target) })}</span></label>
      )}
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} onClick={run} data-cs-move-ok="">{tx('Flytt')}</button>
      </div>
    </Modal>
  )
}

/** Ny gruppe: navn, mal (identitet – eller uten) og format for nye sider. */
export function GroupDialog({ c, tx }: { c: CampaignController; tx: Tx }) {
  const [name, setName] = useState('')
  const [picked, setPick] = useState<TplPick | null>(null)
  const { pick, box: brandBox } = useBranded(tx, picked)
  const [fmt, setFmt] = useState<string>('')
  return (
    <Modal label={tx('Ny gruppe')} onClose={() => c.set({ dialog: null })} xl>
      <div className={s.row2}>
        <label className={s.field}><span>{tx('Navn på gruppen')}</span><input value={name} placeholder={pick?.ref.name ?? ''} onChange={(e) => setName(e.target.value)} data-cs-group-name="" /></label>
        <label className={s.field}><span>{tx('Format for nye sider')}</span>
          <select value={fmt} onChange={(e) => setFmt(e.target.value)}>
            <option value="">{tx('Som første side')}</option>
            {FORMATS.map((f) => <option key={f.k} value={f.k}>{tx(f.l as Phrase)} · {f.w} × {f.h}</option>)}
          </select>
        </label>
      </div>
      <p className={s.note}>{tx('Malen gir gruppen utseendet. Uten mal får sidene ingen felles identitet.')}</p>
      {brandBox}
      <TemplateGallery tx={tx} selected={pickKey(pick)} onPick={setPick} />
      <div className={s.modalFoot}>
        {pick && <button type="button" className={s.ghost} onClick={() => setPick(null)}>{tx('Uten mal')}</button>}
        <button type="button" className={s.ghost} onClick={() => c.set({ dialog: null })}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} onClick={() => c.addGroup(name || pick?.ref.name || tx('Ny gruppe'), pick, fmt || null)} data-cs-group-ok="">{tx('Opprett gruppe')}</button>
      </div>
    </Modal>
  )
}
