'use no memo'
// Leser fra kontrolleren (c.s); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useMemo, useState } from 'react'
import { loadFonts } from '../../shared/fonts/loader'
import type { CampaignController } from './controller'
import { pickFonts } from './compose'
import { DEFAULT_THREAD, type Thread } from './model'
import { groupTheme, threadPages } from './thread'
import type { Phrase, Tx } from './texts'
import { DocPreview, Modal, type MediaCache } from './ui'
import s from './CampaignStudio.module.css'

/**
 * «Rød tråd»: én felles visuell identitet for hele kampanjen – skrift, aksentfarge, grafiske detaljer og luft fra én
 * hovedmal – over sider fra ulike maler og egne sider. Hver side beholder sin layout og malens grunnpreg. Forhåndsvisningen
 * er sidene slik de blir (samme funksjon som brukes når du trykker «Bruk»); ingenting endres før det, og alt kan angres.
 */
export function ThreadDialog({ c, tx, media }: { c: CampaignController; tx: Tx; media: MediaCache }) {
  const cur = c.s.cur
  const leads = (cur?.groups ?? []).filter((g) => cur && groupTheme(cur, g.id))
  const [t, setT] = useState<Thread | null>(() => cur?.thread ?? (leads[0] ? DEFAULT_THREAD(leads[0].id) : null))
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    const fonts = leads.flatMap((g) => { const theme = cur && groupTheme(cur, g.id); return theme ? pickFonts({ theme, doc: g.tplDoc ?? null }) : [] })
    void loadFonts(fonts).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [cur, leads.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    void tick
    if (!cur) return []
    const pages = cur.pages.slice(0, 6)
    const after = threadPages({ groups: cur.groups, pages }, t).pages
    return pages.map((p, i) => ({ p, after: after[i] ?? p }))
  }, [cur, t, tick])
  if (!cur) return null
  const close = () => c.set({ dialog: null })
  const set = (x: Partial<Thread>) => setT((v) => (v ? { ...v, ...x } : v))
  const colors: [Thread['colors'], Phrase][] = [['accent', 'Felles aksentfarge'], ['all', 'Alle farger fra hovedmalen'], ['none', 'Sidenes egne farger']]
  return (
    <Modal label={tx('Rød tråd')} onClose={close} xl>
      <p className={s.note}>{tx('En felles visuell identitet for hele kampanjen: skrift, farger, grafiske detaljer og luft fra én hovedmal – over sider fra ulike maler og egne sider. Hver side beholder sin egen layout, og rekkefølgen er fri. Du ser resultatet før du bruker det, og kan angre etterpå.')}</p>
      {!leads.length && <p className={s.warnText}>{tx('Kampanjen har ingen mal å hente identiteten fra ennå.')}</p>}
      {t && leads.length > 0 && (
        <div className={s.rowWrap} data-cs-thread="">
          <label className={s.inline}><span>{tx('Hovedmal')}</span>
            <select value={t.lead} onChange={(e) => set({ lead: e.target.value })} data-cs-thread-lead="">
              {leads.map((g) => <option key={g.id} value={g.id}>{g.name}{groupTheme(cur, g.id)?.name && groupTheme(cur, g.id)?.name !== g.name ? ` · ${groupTheme(cur, g.id)?.name}` : ''}</option>)}
            </select>
          </label>
          <label className={s.check}><input type="checkbox" checked={t.fonts} onChange={(e) => set({ fonts: e.target.checked })} data-cs-thread-fonts="" /><span>{tx('Felles skrift')}</span></label>
          <label className={s.check}><input type="checkbox" checked={t.deco} onChange={(e) => set({ deco: e.target.checked })} data-cs-thread-deco="" /><span>{tx('Felles grafiske detaljer')}</span></label>
          <label className={s.check}><input type="checkbox" checked={t.rhythm} onChange={(e) => set({ rhythm: e.target.checked })} data-cs-thread-rhythm="" /><span>{tx('Felles luft')}</span></label>
          <div className={s.rowWrap} role="radiogroup" aria-label={tx('Farger')}>
            {colors.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={t.colors === k} aria-pressed={t.colors === k} className={s.chip} onClick={() => set({ colors: k })} data-cs-thread-colors={k}>{tx(l)}</button>)}
          </div>
        </div>
      )}
      <div className={s.compareRow} data-cs-thread-preview="">
        {shown.map(({ p, after }) => (
          <figure key={p.id} className={s.compareItem}>
            <DocPreview doc={p.stored.doc} max={130} maxH={170} label={tx('Bilde')} media={media} />
            <DocPreview doc={after.stored.doc} max={130} maxH={170} label={tx('Bilde')} media={media} />
            <figcaption><span>{p.name}</span></figcaption>
          </figure>
        ))}
      </div>
      <p className={s.note}>{tx('Øverst: nå. Under: med den røde tråden.')}</p>
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={close}>{tx('Avbryt')}</button>
        {cur.thread && <button type="button" className={s.ghost} onClick={() => c.setThread(null)} data-cs-thread-off="">{tx('Slå av')}</button>}
        <button type="button" className={s.primary} disabled={!t} onClick={() => t && c.setThread(t)} data-cs-thread-ok="">{tx(cur.thread ? 'Bruk endringene' : 'Slå på rød tråd')}</button>
      </div>
    </Modal>
  )
}
