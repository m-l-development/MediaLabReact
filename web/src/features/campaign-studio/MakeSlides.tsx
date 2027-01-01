'use no memo'
import { useMemo, useState } from 'react'
import { mainText, slidePages, splitSlides } from './make-pages'
import { MAX_PAGES, type Page } from './model'
import type { Tx } from './texts'
import s from './CampaignStudio.module.css'

/** Teksten beholdes om dialogen lukkes ved et uhell (bare i minnet), til lysbildene er laget. */
let draft = ''
const keepDraft = (t: string) => { draft = t }

/** Sangtekst (eller annen tekst) til lysbilder: lim inn, velg utseende, få ett lysbilde per vers. */
export function MakeSlides({ tx, pages, title: title0, groupId, onCancel, onMake }: { tx: Tx; pages: readonly Page[]; title: string; groupId: string; onCancel: () => void; /** `false` = sidene ble ikke laget */ onMake: (p: Page[]) => boolean | Promise<boolean> }) {
  const [own, setOwn] = useState<string | null>(null)
  const title = own ?? title0
  const [text, setText] = useState(() => draft)
  const [max, setMax] = useState(6)
  const [look, setLook] = useState('dark')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  const slides = useMemo(() => splitSlides(text, max, title.trim()), [text, max, title])
  // sider det kan lages lysbilder av: de må ha en tekst som kan byttes ut
  const from = pages.filter((p) => mainText(p.stored.doc))
  const many = slides.length > MAX_PAGES
  const make = async () => {
    setBusy(true)
    setErr(false)
    try {
      const page = from.find((p) => p.id === look)
      const ok = await onMake(await slidePages(slides, page ? { page } : look === 'light' ? 'light' : 'dark', groupId))
      if (ok) keepDraft('')
    } catch (e) {
      console.warn(e)
      setErr(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <label className={s.field}><span>{tx('Tittel på sangen eller teksten (valgfritt)')}</span><input value={title} onChange={(e) => setOwn(e.target.value)} data-cs-slides-title="" /></label>
      <label className={s.field}><span>{tx('Lim inn teksten. En tom linje gir nytt lysbilde.')}</span>
        <textarea rows={10} value={text} onChange={(e) => { keepDraft(e.target.value); setText(e.target.value) }} data-cs-slides-text="" />
      </label>
      <p className={s.note}>{tx('Skriv «Vers 1» eller «Refreng» på en egen linje for å gi lysbildene navn. «Refreng» alene setter inn refrenget på nytt.')}</p>
      <div className={s.row2}>
        <label className={s.field}><span>{tx('Linjer per lysbilde, høyst')}</span>
          <select value={max} onChange={(e) => setMax(Number(e.target.value))} data-cs-slides-max="">{[2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <label className={s.field}><span>{tx('Utseende')}</span>
          <select value={look} onChange={(e) => setLook(e.target.value)} data-cs-slides-look="">
            <option value="dark">{tx('Hvit tekst på svart')}</option>
            <option value="light">{tx('Svart tekst på hvitt')}</option>
            {from.map((p) => <option key={p.id} value={p.id}>{tx('Som siden «{name}»', { name: p.name })}</option>)}
          </select>
        </label>
      </div>
      {many && <p className={s.note} role="alert">{tx('Høyst {n} sider i en kampanje.', { n: MAX_PAGES })}</p>}
      {err && <p className={s.note} role="alert">{tx('Noe gikk galt. Prøv igjen.')}</p>}
      <div className={s.modalFoot}>
        <button type="button" className={s.ghost} onClick={onCancel}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} disabled={!slides.length || many || busy} onClick={() => void make()} data-cs-slides-make="">{tx('Lag lysbilder ({n})', { n: slides.length })}</button>
      </div>
    </>
  )
}
