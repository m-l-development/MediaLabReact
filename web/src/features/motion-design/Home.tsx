'use no memo'
// Komponentene leser fra kontrolleren (c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useState } from 'react'
import type { MotionController, MState } from './controller'
import { fmtD, FORMATS, TEMPLATES, TPL_CAT, TPL_CATS } from './engine/model'
import { TemplateLibrary } from '../../shared/templates/TemplateLibrary'
import { ThemePicker } from '../../shared/templates/ThemePicker'
import type { Tx } from './texts'
import { Icon } from '../../shared/ui/Icon'
import { StartHead } from '../../shared/ui/StartHead'
import st from '../../shared/ui/Start.module.css'
import s from './MotionDesign.module.css'

const css = (u: string) => (u ? `url("${u.replace(/["\\\n]/g, '')}")` : 'none')

/** Er miniatyren (data-URL) nesten helt mørk/ensfarget? Eldre prosjekter kan ha en svart miniatyr (f.eks. lagret på iPhone). */
const darkMemo = new Map<string, boolean>()
function useDarkThumb(u: string): boolean | null {
  const [v, setV] = useState<{ u: string; dark: boolean } | null>(() => (darkMemo.has(u) ? { u, dark: darkMemo.get(u) as boolean } : null))
  useEffect(() => {
    if (!u || darkMemo.has(u)) return
    let live = true
    const im = new Image()
    im.onload = () => {
      const c = document.createElement('canvas')
      c.width = 24
      c.height = 24
      const g = c.getContext('2d', { willReadFrequently: true })
      let dark = false
      if (g) {
        g.drawImage(im, 0, 0, 24, 24)
        const d = g.getImageData(0, 0, 24, 24).data
        let sum = 0, sum2 = 0
        for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * (d[i] ?? 0) + 0.7152 * (d[i + 1] ?? 0) + 0.0722 * (d[i + 2] ?? 0); sum += l; sum2 += l * l }
        const n = d.length / 4, mean = sum / n
        dark = !(mean > 28 || Math.sqrt(Math.max(0, sum2 / n - mean * mean)) > 10)
      }
      darkMemo.set(u, dark)
      if (live) setV({ u, dark })
    }
    im.onerror = () => { darkMemo.set(u, true); if (live) setV({ u, dark: true }) }
    im.src = u
    return () => { live = false }
  }, [u])
  if (!u) return true
  return v && v.u === u ? v.dark : (darkMemo.get(u) ?? null)
}

/** Prosjektkortets bilde: miniatyren, eller en tydelig reserve (format og varighet) når den mangler eller er mørk. */
function CardThumb({ thumb, label, ratio, dur, onOpen }: { thumb: string; label: string; ratio: string; dur: string; onOpen: () => void }) {
  const dark = useDarkThumb(thumb)
  if (dark) {
    return (
      <button type="button" className={`${st.pic} ${s.cardFallback}`} aria-label={label} data-thumb="fallback" onClick={onOpen}>
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="none" /></svg>
        <span>{ratio} · {dur}</span>
      </button>
    )
  }
  return <button type="button" className={st.pic} aria-label={label} data-thumb={dark === false ? 'image' : 'loading'} style={{ backgroundImage: css(thumb) }} onClick={onOpen} />
}

export function Home({ c, S, tx, folders, onOpenFile, onGrantWaiting }: { c: MotionController; S: MState; tx: Tx; folders: boolean; onOpenFile: () => void; onGrantWaiting: () => void }) {
  const lang = tx('nb-NO')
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
      {S.entries.length > 0 && (
        <section className={st.section}>
          <h2 className={st.h2}>{tx('Dine prosjekter')}</h2>
          <div className={st.grid} data-size="l">
            {S.entries.map((p) => {
              const f = FORMATS.find((x) => x.k === p.fmt)
              const meta = `${f ? f.ratio : `${p.w}×${p.h}`} · ${fmtD(p.dur)} · ${new Date(p.updated).toLocaleDateString(lang, { day: 'numeric', month: 'short' })}`
              return (
                <div key={p.id} className={st.tile} data-project={p.id}>
                  <CardThumb thumb={p.thumb} label={tx('Åpne prosjekt')} ratio={f ? f.ratio : `${p.w}×${p.h}`} dur={fmtD(p.dur)} onOpen={() => void c.openEntry(p)} />
                  <div className={st.tileRow}>
                    <div>
                      <span className={st.name}>{p.name}</span>
                      <span className={st.meta}>{meta}</span>
                    </div>
                    <button type="button" className={st.iconBtn} title={tx('Åpne')} aria-label={tx('Åpne')} onClick={() => void c.openEntry(p)}><Icon name="right" size={20} /></button>
                    <button type="button" className={st.iconBtn} title={tx('Slett prosjekt')} aria-label={tx('Slett prosjekt')} onClick={() => void c.delProject(p)}><Icon name="trash" size={20} /></button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}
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
