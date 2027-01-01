'use no memo'
// Komponentene leser fra kontrolleren (c.selL(), c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useRef, useState } from 'react'
import { useDialogKeys } from '../../shared/lib/dialog-keys'
import { StartHead } from '../../shared/ui/StartHead'
import st from '../../shared/ui/Start.module.css'
import type { ThumbController, State } from './controller'
import { BASE_LABELS } from './engine/layouts'
import { MAX_TPL } from './engine/model'
import type { Category, Template } from './engine/backup'
import { ProjectPackageButtons } from '../project-package/ProjectPackageButtons'
import { TEMPLATE_SCHEMA } from './repo'
import type { Phrase, Tx } from './texts'
import s from './ThumbnailStudio.module.css'

/** Mottatte maler fra andre i menigheten (TB-09177E): ✓ godtar (malen legges blant dine), ✕ avslår. */
export function Inbox({ c, S, tx }: { c: ThumbController; S: State; tx: Tx }) {
  if (!S.inbox.length) return null
  return (
    <div className={s.layouts} data-ts-inbox="" role="region" aria-label={tx('Mottatte maler')}>
      <span className={s.eyebrowSm}>{tx('Mottatte maler')}</span>
      {S.inbox.map((it) => (
        <div key={it.id} className={s.layoutRow} data-ts-inbox-item={it.name}>
          <b>{it.name}<span className={s.dimSm}> · {tx('fra {name}', { name: it.from_name })}</span></b>
          <button type="button" className={s.btnOn} data-ts-accept="" title={tx('Godta')} aria-label={tx('Godta «{name}»', { name: it.name })} onClick={() => void c.respondShare(it, true)}>✓</button>
          <button type="button" className={s.textBtnDanger} data-ts-decline="" title={tx('Avslå')} aria-label={tx('Avslå «{name}»', { name: it.name })} onClick={() => void c.respondShare(it, false)}>✕</button>
        </div>
      ))}
    </div>
  )
}

/** «Send»: velg et medlem i menigheten som skal få en kopi av malen. */
export function SendDialog({ c, S, tx }: { c: ThumbController; S: State; tx: Tx }) {
  const sf = S.sendFor
  const ref = useRef<HTMLDivElement>(null)
  useDialogKeys(ref, () => c.closeSend())
  if (!sf) return null
  return (
    <div ref={ref} tabIndex={-1} className={s.modalBack} role="dialog" aria-modal="true" aria-label={tx('Send malen')} data-ts-send="" onClick={(e) => { if (e.target === e.currentTarget) c.closeSend() }}>
      <div className={s.modal} style={{ maxWidth: 420 }}>
        <span className={s.modalTitle}>{tx('Send «{name}»', { name: sf.tpl.name })}</span>
        <span className={s.note}>{tx('Velg hvem i menigheten som skal få en kopi. Mottakeren får et varsel og kan godta eller avslå. Din mal endres ikke.')}</span>
        {sf.peers === null ? <span className={s.dimSm}>{tx('Laster …')}</span>
          : !sf.peers.length ? <span className={s.dimSm}>{tx('Ingen andre medlemmer i menigheten ennå.')}</span>
            : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflow: 'auto' }}>
                {sf.peers.map((p) => <button key={p.id} type="button" className={s.pillSm} data-ts-send-to={p.name} disabled={sf.busy} onClick={() => void c.sendTo(p)}>{p.name}</button>)}
              </div>
            )}
        <div className={s.btns}><button type="button" className={s.textBtn} disabled={sf.busy} onClick={() => c.closeSend()}>{tx(sf.busy ? 'Sender …' : 'Avbryt')}</button></div>
      </div>
    </div>
  )
}

/** Startsiden: kategoriene, «Rediger kategorier» og sikkerhetskopi (TS-01, TS-02, TS-15). */
export function Home({ c, S, tx, onBackup, onRestore }: { c: ThumbController; S: State; tx: Tx; onBackup: () => void; onRestore: () => void }) {
  const recent = S.tpls.filter((t) => S.cats.some((k) => k.id === t.catId)).sort((a, b) => b.updated - a.updated).slice(0, 4)
  return (
    <div className={st.page}>
      <StartHead title="Thumbnail Studio" lead={tx('Miniatyrbilder til YouTube og appen i 16:9. Velg en kategori, bytt person og navn, og last ned i 1080p eller 4K.')}>
        <button type="button" className={S.editCats ? st.primary : st.button} aria-pressed={S.editCats} onClick={() => c.toggleEditCats()}>
          {tx(S.editCats ? 'Ferdig' : 'Rediger kategorier')}
        </button>
      </StartHead>
      <Inbox c={c} S={S} tx={tx} />
      <div className={st.grid} data-size="l">
        {S.cats.map((k) => S.editCats ? (
          <div key={k.id} className={s.catEdit}>
            <div className={s.catEditHead}>
              <input value={k.name} placeholder={tx('Navn på kategori')} aria-label={tx('Navn på kategori')} onChange={(e) => c.setCat(k.id, { name: e.target.value.slice(0, 40) })} />
              <button type="button" className={s.catDel} title={tx('Slett kategori')} aria-label={tx('Slett kategori')} onClick={() => c.delCat(k)}>×</button>
            </div>
            <textarea value={k.desc} rows={3} placeholder={tx('Beskrivelse')} aria-label={tx('Beskrivelse')} onChange={(e) => c.setCat(k.id, { desc: e.target.value.slice(0, 200) })} />
            <label className={s.catBase}>
              <span>{tx('Grunnoppsett')}</span>
              <select value={k.base} onChange={(e) => c.setCatBase(k, e.target.value as typeof k.base)}>
                {c.baseKeys().map((b) => <option key={b} value={b}>{tx(BASE_LABELS[b] as Phrase)}</option>)}
              </select>
            </label>
          </div>
        ) : (
          <div key={k.id} className={s.catTile}>
            <button type="button" className={st.tile} onClick={() => c.openCat(k.id)}>
              <CatPicture c={c} cat={k} />
              <span className={st.name} lang="no" id={`ts-cat-${k.id}`}>{k.name}</span>
              <span className={st.meta}>{k.desc}</span>
              <span className={st.meta}>{tx('{n} av 5 maler', { n: c.tplsOf(k.id).length })}</span>
            </button>
            {/* rett til valg av oppsett, uten å gå om kategorien */}
            <button type="button" className={st.button} data-ts-home-new={k.id} aria-describedby={`ts-cat-${k.id}`} disabled={c.tplsOf(k.id).length >= MAX_TPL} onClick={() => c.fromHome(k.id)}>+ {tx('Ny mal')}</button>
          </div>
        ))}
        {S.editCats && (
          <button type="button" className={s.catAdd} onClick={() => c.addCat()}>
            <span>+</span>
            <span>{tx('Ny kategori')}</span>
          </button>
        )}
      </div>
      {!S.editCats && recent.length > 0 && (
        <section className={st.section} data-ts-recent="">
          <h2 className={st.h2}>{tx('Sist endrede maler')}</h2>
          <div className={st.grid} data-size="l">
            {recent.map((t) => (
              <button key={t.id} type="button" className={st.tile} onClick={() => c.fromHome(t.catId, t)}>
                <span className={st.pic}>{t.thumb && <img src={t.thumb} alt="" />}</span>
                <span className={st.name}>{t.name}</span>
                <span className={st.meta}>{tx('Endret {date}', { date: new Date(t.updated).toLocaleDateString(tx('nb-NO'), { day: 'numeric', month: 'short', year: 'numeric' }) })}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div className={st.foot}>
        <span className={st.note}>{tx('Malene lagres bare i denne nettleseren. Last ned en fil for å ta vare på dem, eller for å flytte dem til en annen maskin.')}</span>
        <div>
          <button type="button" className={st.quiet} onClick={onBackup} disabled={S.backupBusy}>{tx(S.backupBusy ? 'Lager fil …' : 'Last ned sikkerhetskopi')}</button>
          <button type="button" className={st.quiet} onClick={onRestore}>{tx('Gjenopprett fra fil')}</button>
          {/* prosjektpakke .mlproj (L10): én mal med bildene, til flytting mellom PC-er */}
          <ProjectPackageButtons schema={TEMPLATE_SCHEMA} projects={S.tpls} buttonClassName={st.quiet}
            adjust={(d) => ({ ...d, catId: c.packageCat(d.catId) })} onImported={() => void c.reloadTpls()} />
        </div>
      </div>
    </div>
  )
}

/** Kategoriens bilde: den siste malen i kategorien, ellers grunnoppsettet nye maler starter fra. */
function CatPicture({ c, cat }: { c: ThumbController; cat: Category }) {
  const last = c.tplsOf(cat.id).filter((t) => t.thumb).sort((a, b) => b.updated - a.updated)[0]?.thumb
  const [base, setBase] = useState('')
  useEffect(() => {
    if (last) return
    let live = true
    void c.catPicture(cat).then((u) => { if (live) setBase(u) })
    return () => { live = false }
  }, [c, cat, last])
  const src = last || base
  return <span className={st.pic}>{src && <img src={src} alt="" />}</span>
}

/** «Ny versjon finnes» (L6): malen er hentet fra menigheten, og den delte malen har en nyere versjon. Overskriver aldri. */
function NewVer({ c, t, full, tx }: { c: ThumbController; t: Template; full: boolean; tx: Tx }) {
  const e = c.newerOf(t)
  if (!e) return null
  return (
    <div className={s.newVer} data-ts-newver={e.ver ?? 1}>
      <b>{tx('Ny versjon finnes (v{n})', { n: e.ver ?? 1 })}</b>
      <button type="button" className={s.btnSmall} data-ts-newver-update="" disabled={full} title={tx('Henter den nye versjonen som en ny mal. Denne malen beholdes.')} onClick={() => c.updateCopy(t)}>{tx('Oppdater')}</button>
      <button type="button" className={s.textBtn} data-ts-newver-keep="" title={tx('Behold malen som den er og skjul meldingen for denne versjonen.')} onClick={() => c.keepVersion(t)}>{tx('Behold')}</button>
    </div>
  )
}

/** En kategori: grunnoppsettene, fremgangsmåten og malene (maks 5). */
export function CategoryView({ c, tx }: { c: ThumbController; tx: Tx }) {
  const cat = c.cat()
  if (!cat) return null
  const S = c.s
  const shared = c.sharedTplsOn()
  const sharedList = (S.sharedTpls ?? []).filter((e) => e.catId === cat.id)
  const list = c.tplsOf(cat.id)
  const full = list.length >= MAX_TPL
  const def = c.defaultLayoutId(cat)
  const lang = tx('nb-NO')
  return (
    <div className={s.category}>
      <div>
        <button type="button" className={s.pill} onClick={() => c.goHome()}><span aria-hidden="true">←</span> {tx('Kategorier')}</button>
      </div>
      <div className={s.catHead}>
        <span className={s.eyebrow}>{tx('{n} av 5 maler', { n: list.length })}</span>
        <h1 className={s.catTitle} data-ml-title="">{cat.name}</h1>
        <p className={s.catLead}>{cat.desc}</p>
        <Inbox c={c} S={S} tx={tx} />
      </div>
      {/* malene først; grunnoppsettene endres sjelden og står under */}
      <div className={s.tplGrid}>
        <button type="button" className={s.newTpl} data-ts-new="" onClick={() => c.newFromBase()}>
          <span className={s.plus}>+</span>
          <span className={s.newTplLabel}>{tx('Ny mal')}</span>
          <span className={s.dimSm}>{tx(full ? 'Full (5 av 5). Slett en mal først.' : 'Velg grunnoppsett, standard eller blank')}</span>
        </button>
        {list.map((t) => (
          <div key={t.id} className={s.tplCard}>
            <button type="button" className={s.tplThumb} onClick={() => c.openTpl(t)} aria-label={t.name}>{t.thumb && <img src={t.thumb} alt="" />}</button>
            <div className={s.tplBody}>
              <span className={s.tplName}>{t.name}</span>
              <span className={s.dimSm}>{tx('Endret {date}', { date: new Date(t.updated).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' }) })}</span>
              <div className={s.tplActions}>
                <button type="button" className={s.btnOn} onClick={() => c.openTpl(t)}>{tx('Rediger')}</button>
                <button type="button" className={s.btnSmall} disabled={full} onClick={() => c.dupTpl(t)}>{tx('Dupliser')}</button>
                {c.sharesOn() && <button type="button" className={s.btnSmall} data-ts-send-open="" title={tx('Send en kopi til et medlem i menigheten')} onClick={() => void c.openSend(t)}>{tx('Send')}</button>}
                {shared && <button type="button" className={s.btnSmall} data-ts-publish="" title={tx('Del en kopi med menigheten. Din mal forblir privat.')} onClick={() => void c.publishTpl(t)}>{tx('Del med menigheten')}</button>}
                <button type="button" className={s.btnDangerPush} onClick={() => c.delTpl(t)}>{tx('Slett')}</button>
              </div>
              <NewVer c={c} t={t} full={full} tx={tx} />
            </div>
          </div>
        ))}
      </div>
      {full && <span className={s.dimSm}>{tx('Kategorien har 5 maler, som er maks. Slett eller overskriv en for å lagre en ny.')}</span>}
      {shared && (
        <div className={s.layouts} data-ts-shared-tpls="">
          <span className={s.eyebrowSm}>{tx('Menighetens maler · delt av medlemmene')}</span>
          {!sharedList.length && <span className={s.dimSm}>{tx(S.sharedTpls ? 'Ingen delte maler i denne kategorien ennå. Trykk «Del med menigheten» på en av dine maler.' : 'Laster …')}</span>}
          {sharedList.map((e) => (
            <div key={e.id} className={s.layoutRow} data-ts-shared-tpl={e.name}>
              {e.thumb && <img src={e.thumb} alt="" style={{ width: 64, height: 36, objectFit: 'cover', borderRadius: 4 }} />}
              <b>{e.name}<span className={s.dimSm}> · {(e.ver ?? 1) > 1 ? `v${e.ver} · ` : ''}{e.by ?tx('delt av {name}', { name: e.by }) + ' · ' : ''}{new Date(e.updated).toLocaleDateString(lang, { day: 'numeric', month: 'short' })}</span></b>
              <button type="button" className={s.btnSmall} onClick={() => c.openSharedTpl(e)}>{tx('Rediger')}</button>
              <button type="button" className={s.textBtn} disabled={full} onClick={() => c.fetchSharedTpl(e)}>{tx('Hent som egen mal')}</button>
              <button type="button" className={s.textBtnDanger} onClick={() => void c.delSharedTpl(e)}>{tx('Slett')}</button>
            </div>
          ))}
        </div>
      )}
      {!list.length && (
        <ol className={s.steps}>
          <li><span>1</span>{tx('Trykk «Ny mal» og velg et oppsett.')}</li>
          <li><span>2</span>{tx('Bytt person, navn og tema i panelet.')}</li>
          <li><span>3</span>{tx('Lagre malen, og last ned i 1080p eller 4K.')}</li>
        </ol>
      )}
      <div className={s.catHead}>
        <div className={s.catActions}>
          <button type="button" className={s.pillSm} onClick={() => c.editBase('main')}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>
            <span>{tx('Rediger grunnoppsett')}</span>
          </button>
          {cat.baseDoc && <button type="button" className={s.linkBtn} onClick={() => c.resetBase()}>{tx('Tilbakestill til standard')}</button>}
          <span className={s.dim}>{tx('Grunnoppsettene er felles for menigheten. Malene dine er personlige.')}</span>
        </div>
        <div className={s.layouts} data-ch-layouts="1">
          <span className={s.eyebrowSm}>{tx('Grunnoppsett i kategorien · felles for menigheten')}</span>
          {c.layoutsOf(cat).map((l) => (
            <div key={l.id} className={s.layoutRow} data-ch-layout={l.name}>
              <b>{l.name}{l.id === def && <span className={s.defTag} data-ch-layout-default="1">{tx('Standard')}</span>}</b>
              <button type="button" className={s.btnSmall} onClick={() => c.editBase(l.id)}>{tx('Rediger')}</button>
              <button type="button" className={s.textBtn} onClick={() => c.renameLayout(cat, l)}>{tx('Gi nytt navn')}</button>
              {l.id !== def && <button type="button" className={s.textBtn} data-ch-layout-make-default="1" onClick={() => c.setDefaultLayout(cat, l.id)}>{tx('Gjør til standard')}</button>}
              {l.id !== 'main' && <button type="button" className={s.textBtnDanger} onClick={() => c.delLayout(cat, l)}>{tx('Slett')}</button>}
            </div>
          ))}
          <button type="button" className={s.addLayout} data-ch-layout-add="1" onClick={() => c.addLayout()}>+ {tx('Nytt grunnoppsett')}</button>
          {/* versjoner som tapte en konflikt og ikke fikk plass: ligger på enheten til brukeren legger dem inn eller sletter dem */}
          {c.keptOf(cat.id).length > 0 && (
            <div data-ts-kept="">
              <span className={s.eyebrowSm}>{tx('Tatt vare på (fikk ikke plass i kategorien)')}</span>
              {c.keptOf(cat.id).map((k) => (
                <div key={k.id} className={s.layoutRow} data-ts-kept-item={k.name}>
                  <b>{k.name}</b>
                  <button type="button" className={s.btnSmall} onClick={() => c.restoreKept(k)}>{tx('Legg til som grunnoppsett')}</button>
                  <button type="button" className={s.textBtnDanger} onClick={() => c.dropKept(k)}>{tx('Slett')}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
