import { useEffect, useMemo, useRef, useState } from 'react'
import type { BrandProfile } from '../../domain/brand'
import { brandScheme as brandSchemeOf } from './engine/palette'
import { useLang } from '../../shared/i18n/i18n'
import { churchYear } from '../../shared/suggest/church-year'
import { suggest, type ReasonKey, type Scored } from '../../shared/suggest/rank'
import { KINDS, loadPhotoCatalog, OCCASIONS, STYLES, type CatalogEntry, type Kind, type Occasion, type Style } from '../../shared/suggest/tags'
import { useTx, type Phrase, type Tx } from '../../shared/suggest/texts'
import pick from '../../shared/templates/TemplatePicker.module.css'
import { useTemplateProfile } from '../brand/useTemplateProfile'
import { FORMATS, type PdDoc, type Scheme } from './engine/model'
import { docFonts, render } from './engine/render'
import { brandFonts, fontsOf, libTags, suggestionDoc, tplScheme, type FontPair } from './engine/suggest'
import { isPhotoTpl, loadLibrary, type LibPhoto } from './engine/templates'
import { TplThumb } from './TplThumb'
import { tr as photoTr, type Phrase as PhotoPhrase } from './texts'
import s from './SuggestPanel.module.css'

/**
 * «Forslag»: velg innholdstype, anledning, format og stil (faste lister,
 * ingen fritekst), og få 3–5 ferdige maler rangert regelbasert. Anledningen starter på det som er nå i kirkeåret.
 * Med menighetens profil vises forslagene i profilens farger og fonter (kan slås av).
 *
 * mode 'new': «Bruk forslaget» lager et nytt design. mode 'doc' (åpent prosjekt): også «Bare farger» og «Bare fonter»;
 * alt går gjennom editorens vanlige angre.
 */
export interface SuggestProps {
  mode: 'new' | 'doc'
  /** Formatet forslagene starter med (null = alle formater). */
  format?: { w: number; h: number } | null
  onUse: (doc: PdDoc) => void
  onColors?: (s: Scheme) => void
  onFonts?: (f: FontPair) => void
  /** Dagens dato (tester). */
  date?: Date
}

const KIND_L: Record<Kind, Phrase> = { arrangement: 'Arrangement og plakat', program: 'Program og kalender', konsert: 'Konsert og festival', vers: 'Bibelvers og sitat', info: 'Info og sosiale medier' }
export const OCC_L: Record<Occasion, Phrase> = {
  advent: 'Advent', jul: 'Jul', nyttar: 'Nyttår', epifani: 'Epifani', faste: 'Fastetid', paske: 'Påske', pinse: 'Pinse', '17mai': '17. mai', konfirmasjon: 'Konfirmasjon',
  sankthans: 'Sankthans', sommer: 'Sommer', hosttakk: 'Høsttakkefest', allehelgen: 'Allehelgen', gudstjeneste: 'Gudstjeneste', dap: 'Dåp', konsert: 'Konsert', kor: 'Kor',
  barn: 'Barn', ungdom: 'Ungdom', familie: 'Familie', kurs: 'Kurs', bonn: 'Bønn', dugnad: 'Dugnad', innsamling: 'Innsamling', kafe: 'Kafé', nyhetsbrev: 'Nyhetsbrev',
  diplom: 'Diplom', jubileum: 'Jubileum', bryllup: 'Bryllup', gravferd: 'Gravferd og minne', misjon: 'Misjon og diakoni',
}
const STYLE_L: Record<Style, Phrase> = { tradisjonell: 'Tradisjonell', minimalistisk: 'Minimalistisk', moderne: 'Moderne', elegant: 'Elegant', typografisk: 'Typografisk', illustrativ: 'Illustrativ', fotografisk: 'Fotografisk', leken: 'Leken' }
const WHY_L: Partial<Record<ReasonKey, Phrase>> = {
  'occasion': 'anledning', 'occasion-related': 'beslektet anledning', 'kind': 'innholdstype', 'format': 'samme format', 'format-adapt': 'kan tilpasses formatet',
  'format-orient': 'samme retning', 'style': 'stil', 'season': 'kirkeåret nå', 'season-soon': 'kirkeåret snart', 'brand-tone': 'profilens lyshet',
}

/** Profilens farger som Photos fargevalg (samme som «Menighetens profil» i fargevelgeren). */
// skånsomt (palette.ts): malens bakgrunn og nøytrale farger beholdes, de mettede fargene får profilens farger
const brandScheme = (p: BrandProfile): Scheme => brandSchemeOf(p.colors)

function Preview({ doc, label }: { doc: PdDoc; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    let live = true
    const draw = () => {
      if (!live) return
      const z = Math.min(170 / doc.w, 170 / doc.h)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      c.width = Math.max(1, Math.round(doc.w * z * dpr))
      c.height = Math.max(1, Math.round(doc.h * z * dpr))
      c.style.width = `${Math.round(doc.w * z)}px`
      c.style.height = `${Math.round(doc.h * z)}px`
      const g = c.getContext('2d')
      if (g) render(g, doc, z * dpr, { media: new Map(), masks: new Map() }, { phText: label })
    }
    draw()
    // fontene lastes ved bruk: tegnes på nytt når de er klare
    void Promise.all([document.fonts?.ready, docFonts(doc)]).then(draw, () => undefined)
    return () => {
      live = false
    }
  }, [doc, label])
  return <canvas ref={ref} aria-hidden="true" />
}

function Card({ r, t, entry, tx, mode, look, onUse, onColors, onFonts }: {
  r: Scored; t: LibPhoto; entry: CatalogEntry | undefined; tx: Tx; mode: SuggestProps['mode']
  look: { format: { w: number; h: number } | null; scheme: Scheme | null; fonts: FontPair | null }
  onUse: SuggestProps['onUse']; onColors: SuggestProps['onColors']; onFonts: SuggestProps['onFonts']
}) {
  const doc = useMemo(() => suggestionDoc(t, look, 0), [t, look])
  const own = useMemo(() => tplScheme(t, entry), [t, entry])
  const fonts = useMemo(() => fontsOf(t.doc), [t])
  const why = r.reasons.filter((x) => x.pts > 0).map((x) => tx(WHY_L[x.k] ?? 'anledning'))
  return (
    <div className={s.card} data-suggest-card={t.id}>
      <div className={s.thumb}>{isPhotoTpl(t.doc) ? <TplThumb id={t.id} w={t.doc.w} h={t.doc.h} max={166} /> : <Preview doc={doc} label={tx('Bilde')} />}</div>
      <span className={s.name}>{t.name}</span>
      <span className={s.why}>{tx('Hvorfor: {r}', { r: why.length ? why.join(', ') : tx('god allround') })}</span>
      <span className={s.meta} title={tx('Malens farger: {c}', { c: own.c.join(', ') })}>
        {own.c.map((c, i) => <i key={i} style={{ background: c }} />)}
        {fonts && <span>{tx('Fonter: {h} / {b}', { h: fonts.heading.font, b: fonts.body.font })}</span>}
      </span>
      <div className={s.actions}>
        <button type="button" className={s.use} data-suggest-use="" onClick={() => onUse(suggestionDoc(t, look))}>{tx(mode === 'doc' ? 'Bruk hele forslaget' : 'Bruk forslaget')}</button>
        {mode === 'doc' && onColors && <button type="button" className={s.part} data-suggest-colors="" onClick={() => onColors(own)}>{tx('Bare farger')}</button>}
        {mode === 'doc' && onFonts && <button type="button" className={s.part} data-suggest-fonts="" disabled={!fonts} onClick={() => fonts && onFonts(fonts)}>{tx('Bare fonter')}</button>}
      </div>
    </div>
  )
}

export function SuggestPanel({ mode, format = null, onUse, onColors, onFonts, date }: SuggestProps) {
  const tx = useTx()
  const lang = useLang()
  const [today] = useState(() => date ?? new Date())
  const cy = useMemo(() => churchYear(today), [today])
  const [kind, setKind] = useState<Kind | null>(null)
  const [occ, setOcc] = useState<Occasion | null>(() => cy.current[0] ?? cy.upcoming[0]?.season ?? null)
  const [allOcc, setAllOcc] = useState(false)
  // formatet ved åpning (foreldrene sender ofte et nytt objekt ved hver tegning)
  const [cur] = useState(() => (format ? { w: format.w, h: format.h } : null))
  const startFmt = cur ? (FORMATS.find((f) => f.w === cur.w && f.h === cur.h)?.k ?? 'cur') : 'all'
  const [fmt, setFmt] = useState<string>(startFmt)
  const [style, setStyle] = useState<Style | null>(null)
  const [brandOn, setBrandOn] = useState(true)
  // malprofilen (av som standard): forslagene får menighetens farger og fonter bare når den er på
  const { profile } = useTemplateProfile()
  const [data, setData] = useState<{ lib: LibPhoto[]; cat: CatalogEntry[] } | null>(null)
  useEffect(() => {
    let live = true
    Promise.all([loadLibrary(), loadPhotoCatalog()]).then(([lib, cat]) => live && setData({ lib, cat }), () => live && setData({ lib: [], cat: [] }))
    return () => {
      live = false
    }
  }, [])
  const tags = useMemo(() => (data ? libTags(data.lib, data.cat) : []), [data])
  const useBrand = !!profile && brandOn
  const look = useMemo(() => {
    const f = fmt === 'all' ? null : fmt === 'cur' ? cur : (FORMATS.find((x) => x.k === fmt) ?? null)
    return {
    format: f ? { w: f.w, h: f.h } : null,
    scheme: useBrand && profile ? brandScheme(profile) : null,
    fonts: useBrand ? brandFonts(profile?.fonts) : null,
    }
  }, [fmt, cur, useBrand, profile])
  const results = useMemo(() => (tags.length ? suggest(tags, { kind, occasion: occ, format: look.format, style, date: today, brandBg: look.scheme?.c[0] ?? null }) : []), [tags, kind, occ, look, style, today])
  const libById = useMemo(() => new Map((data?.lib ?? []).map((t) => [t.id, t])), [data])
  const catById = useMemo(() => new Map((data?.cat ?? []).map((e) => [e.id, e])), [data])

  // anledningene: kirkeåret nå og snart først; resten bak «Flere …»
  const now = new Set<Occasion>(cy.current)
  const soon = new Set<Occasion>(cy.upcoming.map((u) => u.season))
  const first = [...now, ...soon]
  const occList = allOcc ? [...first, ...OCCASIONS.filter((o) => !first.includes(o))] : [...first, ...(occ && !first.includes(occ) ? [occ] : [])]
  const chip = (on: boolean, label: string, onClick: () => void, attr: Record<string, string>, extra?: string) => (
    <button key={label} type="button" className={s.chip} aria-pressed={on} onClick={onClick} {...attr}>{label}{extra && <small>{extra}</small>}</button>
  )
  return (
    <div className={s.panel} data-suggest="">
      <div className={s.row}>
        <span className={s.label}>{tx('Innholdstype')}</span>
        <div className={s.chips} role="group" aria-label={tx('Innholdstype')}>
          {chip(kind == null, tx('Alle'), () => setKind(null), { 'data-suggest-kind': '' })}
          {KINDS.map((k) => chip(kind === k, tx(KIND_L[k]), () => setKind(k), { 'data-suggest-kind': k }))}
        </div>
      </div>
      <div className={s.row}>
        <span className={s.label}>{tx('Anledning')}</span>
        <div className={s.chips} role="group" aria-label={tx('Anledning')}>
          {chip(occ == null, tx('Ingen'), () => setOcc(null), { 'data-suggest-occ': '' })}
          {occList.map((o) => chip(occ === o, tx(OCC_L[o]), () => setOcc(o), { 'data-suggest-occ': o }, now.has(o) ? tx('nå i kirkeåret') : soon.has(o) ? tx('snart') : undefined))}
          {chip(false, tx(allOcc ? 'Færre' : 'Flere …'), () => setAllOcc(!allOcc), { 'data-suggest-occ-more': '' })}
        </div>
      </div>
      <div className={s.row}>
        <span className={s.label}>{tx('Format')}</span>
        <div className={s.chips} role="group" aria-label={tx('Format')}>
          {chip(fmt === 'all', tx('Alle'), () => setFmt('all'), { 'data-suggest-fmt': 'all' })}
          {startFmt === 'cur' && cur && chip(fmt === 'cur', `${tx('Nåværende format')} · ${cur.w} × ${cur.h}`, () => setFmt('cur'), { 'data-suggest-fmt': 'cur' })}
          {FORMATS.map((f) => chip(fmt === f.k, photoTr(lang, f.l as PhotoPhrase), () => setFmt(f.k), { 'data-suggest-fmt': f.k }))}
        </div>
      </div>
      <div className={s.row}>
        <span className={s.label}>{tx('Stil')}</span>
        <div className={s.chips} role="group" aria-label={tx('Stil')}>
          {chip(style == null, tx('Alle'), () => setStyle(null), { 'data-suggest-style': '' })}
          {STYLES.map((k) => chip(style === k, tx(STYLE_L[k]), () => setStyle(k), { 'data-suggest-style': k }))}
        </div>
      </div>
      {profile && (
        <label className={s.toggle}>
          <input type="checkbox" checked={brandOn} onChange={(e) => setBrandOn(e.target.checked)} data-suggest-brand="" />
          <span>{tx('Vis i menighetens farger')}</span>
        </label>
      )}
      {!data ? <span className={pick.note}>{tx('Laster maler …')}</span> : (
        <div className={s.grid} data-suggest-results="">
          {results.map((r) => {
            const t = libById.get(r.id)
            return t ? <Card key={r.id} r={r} t={t} entry={catById.get(r.id)} tx={tx} mode={mode} look={look} onUse={onUse} onColors={onColors} onFonts={onFonts} /> : null
          })}
        </div>
      )}
      {mode === 'doc' && <span className={pick.note}>{tx('Alt kan angres (Ctrl+Z).')}</span>}
    </div>
  )
}

/** Forslagene i den felles malpopupens ramme (Escape og klikk utenfor lukker). */
export function SuggestDialog({ onClose, ...p }: SuggestProps & { onClose: () => void }) {
  const tx = useTx()
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className={pick.back} onClick={onClose} data-suggest-dialog="">
      <div className={pick.modal} role="dialog" aria-modal="true" aria-label={tx('Designforslag')} onClick={(e) => e.stopPropagation()}>
        <div className={pick.head}>
          <div>
            <span className={pick.title}>{tx('Designforslag')}</span>
            <span className={pick.lead}>{tx('Velg hva du lager, så foreslås 3–5 maler. Forslagene er regelbaserte: de rangeres etter anledning, format, stil og kirkeåret.')}</span>
          </div>
        </div>
        <SuggestPanel {...p} />
        <div className={s.foot}>
          <button type="button" className={pick.cancel} onClick={onClose}>{tx('Lukk')}</button>
        </div>
      </div>
    </div>
  )
}
