'use no memo'
// Komponentene leser fra kontrolleren (c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import type { MotionController, MState } from './controller'
import { FORMATS, TEMPLATES, TPL_CAT, TPL_CATS } from './engine/model'
import { TemplateLibrary } from '../../shared/templates/TemplateLibrary'
import { ThemePicker } from '../../shared/templates/ThemePicker'
import type { Tx } from './texts'
import { Projects } from './Projects'
import { Icon } from '../../shared/ui/Icon'
import { StartHead } from '../../shared/ui/StartHead'
import st from '../../shared/ui/Start.module.css'
import s from './MotionDesign.module.css'

export function Home({ c, S, tx, folders, onOpenFile, onGrantWaiting }: { c: MotionController; S: MState; tx: Tx; folders: boolean; onOpenFile: () => void; onGrantWaiting: () => void }) {
  if (S.view === 'format') {
    return (
      <div className={st.page}>
        <button type="button" className={`${st.quiet} ${s.stepBack}`} onClick={() => c.goBack()}><Icon name="back" size={20} /><span>{tx('Prosjekter')}</span></button>
        <div className={s.stepHead}>
          <span className={st.meta}>{tx('Steg 1 av 2')}</span>
          <h2 className={st.title}>{tx('Velg format')}</h2>
        </div>
        <div className={st.grid}>
          {FORMATS.map((f) => {
            const r = f.w / f.h
            return (
              <button key={f.k} type="button" className={st.tile} data-format={f.k} onClick={() => c.pickFormat(f)}>
                <span className={st.pic}><span className={st.shape} style={{ width: r >= 1 ? 88 : Math.round(88 * r), height: r >= 1 ? Math.round(88 / r) : 88 }} /></span>
                <span className={st.name}>{tx(f.name)}</span>
                <span className={st.meta}>{f.ratio} · {f.w} × {f.h}</span>
              </button>
            )
          })}
          <div className={s.customCard}>
            <span className={st.name}>{tx('Egendefinert størrelse')}</span>
            <div className={s.customRow}>
              <input className={s.customInput} inputMode="numeric" aria-label={tx('Bredde')} value={S.cw} onChange={(e) => c.set({ cw: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
              <span>×</span>
              <input className={s.customInput} inputMode="numeric" aria-label={tx('Høyde')} value={S.ch} onChange={(e) => c.set({ ch: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
            </div>
            <span className={st.meta}>{tx('240–4096 piksler')}</span>
            <button type="button" className={st.button} onClick={() => c.applyCustom()}>{tx('Bruk størrelsen')}</button>
          </div>
        </div>
      </div>
    )
  }
  if (S.view === 'tpl' && S.fmt) {
    const f = S.fmt
    return (
      <div className={st.page}>
        <button type="button" className={`${st.quiet} ${s.stepBack}`} onClick={() => c.goBack()}><Icon name="back" size={20} /><span>{tx('Format')}</span></button>
        <div className={s.stepHead}>
          <span className={st.meta}>{tx('Steg 2 av 2 · {fmt}', { fmt: `${tx(f.name)} · ${f.ratio}` })}</span>
          <h2 className={st.title}>{tx('Velg mal')}</h2>
        </div>
        {/* «Ny mal»: tomt prosjekt står for seg; alle ferdige maler i biblioteket under */}
        <button type="button" className={st.button} style={{ alignSelf: 'flex-start' }} data-tpl="blank" data-md-blank="" onClick={() => void c.pickTpl('blank')}>+ {tx('Tom')} · {tx('Start med tom tidslinje')}</button>
        {/* det felles malbiblioteket (alle ferdige maler, kategorier, søk, sortering) med felles fargevelger */}
        <TemplateLibrary attr="data-tpl" aspect={`${f.w} / ${f.h}`} minW={f.w / f.h < 0.9 ? 170 : 240}
          items={TEMPLATES.filter((tp) => tp.k !== 'blank').map((tp, i) => ({ id: tp.k, name: tx(tp.name), desc: tx(tp.desc), cat: TPL_CAT[tp.k] ?? 'Tekst og budskap', order: i }))}
          cats={TPL_CATS.filter((k) => k !== 'Start')} catLabel={(k) => tx(k as Parameters<typeof tx>[0])}
          head={<ThemePicker value={S.tplTheme} onChange={(v) => c.setTplTheme(v)} />}
          preview={(x) => S.tplThumbs[x.id] ? <img src={S.tplThumbs[x.id]} alt="" /> : null}
          onPick={(x) => void c.pickTpl(x.id)} />
      </div>
    )
  }
  return (
    <div className={st.page}>
      <StartHead title="Motion design" lead={tx('Lag promovideoer og innhold til Instagram og Facebook med klipp, tekst, musikk og overganger.')}>
        <button type="button" className={st.quiet} onClick={onOpenFile}>{tx('Åpne prosjektfil')}</button>
        {folders && <button type="button" className={st.quiet} title={tx('Åpne et prosjekt fra en mappe på PC-en (også fra en annen PC)')} onClick={() => void c.openFolder()}>{tx('Åpne prosjektmappe')}</button>}
        <button type="button" className={st.primary} data-md-new="" onClick={() => c.newProject()}>{tx('Nytt prosjekt')}</button>
      </StartHead>
      {S.msg && <span className={s.homeMsg} role="status">{tx(S.msg.p, S.msg.v)}</span>}
      {S.waiting.length > 0 && (
        <div className={s.waiting}>
          <span>{tx('{n} prosjekter fra forrige versjon ligger i prosjektmapper. Gi tilgang for å hente dem.', { n: S.waiting.length })}</span>
          <button type="button" className={st.button} onClick={onGrantWaiting}>{tx('Gi tilgang')}</button>
        </div>
      )}
      {S.entries.length > 0 && <Projects c={c} S={S} tx={tx} />}
      <section className={st.section}>
        <h2 className={st.h2}>{tx('Start med et format')}</h2>
        <div className={st.grid}>
          {FORMATS.map((f) => {
            const k = 88 / Math.max(f.w, f.h)
            return (
              <button key={f.k} type="button" className={st.tile} data-start-format={f.k} onClick={() => c.pickFormat(f)}>
                <span className={st.pic}><span className={st.shape} style={{ width: f.w * k, height: f.h * k }} /></span>
                <span className={st.name}>{tx(f.name)}</span>
                <span className={st.meta}>{f.ratio} · {f.w} × {f.h}</span>
              </button>
            )
          })}
        </div>
        {S.ready && !S.entries.length && <p className={st.note}>{tx('Prosjektene lagres i denne nettleseren, eller i en prosjektmappe på PC-en hvis du velger det. Videoer lastes aldri opp.')}</p>}
      </section>
    </div>
  )
}
