import { useEffect, useRef, useState } from 'react'
import type { OpenPdf } from '../../shared/file-open/open'
import pick from '../../shared/templates/TemplatePicker.module.css'
import o from './OpenDialog.module.css'
import s from './PhotoDesign.module.css'
import { useTx } from './texts'

/** Spørsmålet når en PDF har flere sider, eller når en Photoshop-fil åpnes mens et prosjekt er åpent. */
export type OpenAsk =
  | { kind: 'pdf'; name: string; pdf: OpenPdf; many: boolean; done: (pages: number[] | null) => void }
  | { kind: 'psd'; name: string; done: (how: 'layers' | 'image' | null) => void }

function Thumb({ pdf, n }: { pdf: OpenPdf; n: number }) {
  const box = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState('')
  useEffect(() => {
    let u = ''
    let on = true
    const io = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return
      io.disconnect()
      pdf.page(n, 240).then((r) => {
        if (!on) return
        u = URL.createObjectURL(r.blob)
        setUrl(u)
      }).catch(() => undefined)
    })
    if (box.current) io.observe(box.current)
    return () => {
      on = false
      io.disconnect()
      if (u) URL.revokeObjectURL(u)
    }
  }, [pdf, n])
  return <span ref={box} className={o.page}>{url && <img src={url} alt="" />}</span>
}

export function OpenDialog({ ask }: { ask: OpenAsk }) {
  const tx = useTx()
  const [sel, setSel] = useState<number[]>([1])
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      ask.done(null)
    }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [ask])
  const title = tx(ask.kind === 'pdf' ? 'Velg side' : 'Åpne Photoshop-fil')
  return (
    <div className={pick.back} onClick={() => ask.done(null)} data-pd-open-dialog={ask.kind} data-ml-popup="">
      <div ref={root} tabIndex={-1} className={`${pick.modal} ${o.box}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className={pick.head}>
          <div>
            <span className={pick.title}>{title}</span>
            <span className={pick.lead}>{ask.kind === 'psd' ? tx('Lagene i «{name}» blir bildelag du kan flytte og endre. Tekst følger med som bilde.', { name: ask.name })
              : tx(ask.many ? 'Velg sidene fra «{name}» som skal settes inn. Hver side blir et bilde.' : 'Velg siden fra «{name}» som skal åpnes. Siden blir et bilde.', { name: ask.name })}</span>
          </div>
        </div>
        {ask.kind === 'pdf' && (
          <div className={o.pages}>
            {Array.from({ length: ask.pdf.pages }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" className={o.pick} aria-pressed={sel.includes(n)} data-pd-pdf-page={n}
                onClick={() => setSel((v) => (!ask.many ? [n] : v.includes(n) ? v.filter((x) => x !== n) : [...v, n].sort((a, b) => a - b)))}>
                <Thumb pdf={ask.pdf} n={n} />
                {tx('Side {n}', { n })}
              </button>
            ))}
          </div>
        )}
        <div className={o.foot}>
          <button type="button" className={pick.cancel} onClick={() => ask.done(null)}>{tx('Avbryt')}</button>
          {ask.kind === 'pdf'
            ? <button type="button" className={s.primary} disabled={!sel.length} data-pd-open-ok="" onClick={() => ask.done(sel)}>{tx(ask.many ? 'Sett inn' : 'Åpne')}</button>
            : <>
                <button type="button" className={s.smallBtn} data-pd-psd-image="" onClick={() => ask.done('image')}>{tx('Sett inn som ett bilde')}</button>
                <button type="button" className={s.primary} data-pd-psd-layers="" onClick={() => ask.done('layers')}>{tx('Åpne med lag i nytt prosjekt')}</button>
              </>}
        </div>
      </div>
    </div>
  )
}
