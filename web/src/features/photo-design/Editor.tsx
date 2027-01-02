'use no memo'
// Komponentene leser fra kontrolleren (c.selL(), c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { dialogs } from '../../shared/ui/dialogs'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPE } from 'react'
import { inView } from '../../shared/lib/in-view'
import { setSnap, snapPref } from '../../shared/lib/snap'
import { useStageNav } from '../../shared/lib/useStageNav'
import { NumField } from '../../shared/ui/NumField'
import { ColorSpectrum } from '../../shared/ui/ColorSpectrum'
import { formatKeys, osKeys } from '../../shared/ui/shortcuts'
import { MoreButton } from '../../shared/ui/MoreButton'
import { useKeyboardArea } from '../../shared/ui/useKeyboardArea'
import { DockIcon, MobileDock } from '../../shared/ui/MobileDock'
import { ContextMenu, type MenuItem } from '../../shared/ui/ContextMenu'
import { ExportQueuePanel } from '../../shared/export/ExportQueuePanel'
import { MissingNotice } from '../../shared/export/MissingNotice'
import { useStore } from '../../shared/lib/store'
import { MissingMedia } from '../missing-media/MissingMedia'
import { pdUses } from './engine/missing'
import type { ToolId } from '../../domain/tool'
import { FillEditor } from '../../shared/fill/FillEditor'
import { MaskEditor } from '../../shared/mask/MaskEditor'
import * as FX from '../../shared/fx/fx'
import { ColorBar } from './Colors'
import { SuggestDialog } from './SuggestPanel'
import { useServices } from '../../app/services'
import { brandLogoId, brandTextFont } from '../../domain/brand'
import { useBrandProfile } from '../brand/useBrandProfile'
import { useTemplateProfile } from '../brand/useTemplateProfile'
import { PAL, type Interaction, type PhotoController, type PState, type Pt } from './controller'
import { isEdited } from './engine/batch'
import { BLEED, dims, LOOKS, SHAPES, type PdDoc, type PdLayer } from './engine/model'
import { applyScheme, liveScheme } from './engine/palette'
import { isFront } from './engine/front'
import { docFonts, hit, pdStyled, render, shapePath } from './engine/render'
import { Props } from './Props'
import InlineTextEditor from '../../components/text/InlineTextEditor'
import { typoOf } from '../../components/text/typo'
import { pdFace, fixedW, textBox } from './engine/model'
import { layerAction, layerExportIds } from './layer-menu'
import { Range } from './Ui'
import type { Phrase, Tx } from './texts'
import { LiquidGlass } from '../../shared/ui/LiquidGlass'
import { Icon } from '../../shared/ui/Icon'
import s from './PhotoDesign.module.css'

interface EditorProps {
  /** Hvor tilbakeknappen går, når det ikke er «Prosjekter» (Campaign: «Alle sider»). */
  home?: Phrase
  c: PhotoController
  S: PState
  tx: Tx
  pickFile: (replace?: string) => void
  onExport: (kind: 'download' | 'copy' | 'media', to?: ToolId) => void
  /** «Vis i mockup …» (Mockups i en popup). */
  onMockup?: () => void
  /** «Bruk i …» (SHR-02): verktøy som kan ta imot bildet. */
  sendTo?: { id: ToolId; label: string }[]
  /** Bildeserie: ZIP-filen er klar til nedlasting. */
  onZip?: (zip: Blob) => void
}

/** Følger én peker til den slippes (flytt, ramme, håndtak, pensel). */
/**
 * Følger en draing til pekeren slippes. Escape underveis avbryter: draingen avsluttes og dokumentet går tilbake til
 * slik det var før (som i Photoshop, Figma og Premiere), uten at noe havner i angrehistorikken.
 */
function track(id: number, toPt: (e: PointerEvent) => Pt, it: Interaction | null, c?: PhotoController) {
  if (!it) return
  const g = c?.beginGesture()
  const m = (ev: PointerEvent) => {
    if (ev.pointerId === id) it.move(toPt(ev), ev)
  }
  const off = () => {
    window.removeEventListener('pointermove', m)
    window.removeEventListener('pointerup', u)
    window.removeEventListener('pointercancel', u)
    window.removeEventListener('keydown', k, true)
  }
  const end = () => {
    off()
    it.up()
  }
  const u = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return
    if (ev.type !== 'pointercancel') return end()
    // avbrutt (nettleseren tok over, eller et knip med to fingre startet): ingenting fullføres, alt går tilbake
    off()
    if (it.cancel) it.cancel()
    else it.up()
    if (c && g) c.cancelGesture(g)
  }
  const k = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !c || !g) return
    ev.preventDefault()
    ev.stopPropagation()
    end()
    c.cancelGesture(g)
  }
  window.addEventListener('pointermove', m)
  window.addEventListener('pointerup', u)
  window.addEventListener('pointercancel', u)
  window.addEventListener('keydown', k, true)
}

const shapeIcons = new Map<string, string>()
const SHAPE_AR: Record<string, number> = { rect: 0.625, rounded: 0.625, arrow: 0.625, parallelogram: 0.6, trapezoid: 0.65, bubble: 0.8, half: 0.5 }

/** Forhåndsvisning av formene i «Former», tegnet med samme motor som lerretet. */
function shapeIcon(kind: string): string {
  const have = shapeIcons.get(kind)
  if (have) return have
  const c = document.createElement('canvas')
  const S = 96
  c.width = S
  c.height = S
  const g = c.getContext('2d')
  if (!g) return ''
  const ar = kind === 'line' ? 0.08 : (SHAPE_AR[kind] ?? 1)
  const w = S * 0.72
  const h = w * ar
  g.translate(S / 2, S / 2)
  shapePath(g, kind === 'rounded' ? 'rect' : kind, w, h, kind === 'rounded' ? S * 0.12 : 0)
  g.fillStyle = '#e9e7e2'
  g.fill(kind === 'ring' ? 'evenodd' : 'nonzero')
  const u = c.toDataURL('image/png')
  shapeIcons.set(kind, u)
  return u
}

function Toggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={s.toggle} onClick={onClick}>
      <span>{label}</span>
      <i aria-hidden="true" />
    </button>
  )
}

export function Editor(p: EditorProps) {
  const root = useRef<HTMLDivElement>(null)
  const { c, S, tx, onExport } = p
  const snapOn = useStore(snapPref)
  // mobil: hvilket panel som er åpent over ikonlinjen (null = bare arbeidsflaten)
  const [mtab, setMtab] = useState<string | null>(null)
  // nytt lag (fra «Legg til», «Dupliser» …): rett til «Rediger», så det kan endres med én gang
  const nLayers = S.doc?.layers.length ?? 0
  const prevN = useRef(nLayers)
  useEffect(() => {
    if (S.narrow && nLayers > prevN.current && mtab !== 'edit') setMtab('edit')
    prevN.current = nLayers
  }, [nLayers, S.narrow, mtab])
  // eksportmenyen holder seg innenfor vinduet over linjen nederst på siden, uansett hvor høyt den starter og hvor mye den viser; resten rulles i menyen
  const menuRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!S.expOpen) return
    const fit = () => {
      const el = menuRef.current
      if (el) el.style.maxHeight = `${Math.max(120, window.innerHeight - el.getBoundingClientRect().top - 56)}px`
    }
    fit()
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, { passive: true })
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit)
    }
  }, [S.expOpen, S.narrow])
  useKeyboardArea(root, S.narrow)
  const d = S.doc
  if (!d) return null
  const mobile = S.narrow && !d.batch
  const L0 = c.selL()
  // bildeserie uten bilder: bare flaten der bildene legges til, uten lerret, sidepaneler og knapper som ikke kan brukes ennå
  const emptyBatch = !!d.batch && !d.batch.items.length
  // bilder som må forstørres mye i eksporten (bare et varsel, stopper ikke eksporten)
  const low = S.expOpen && S.exp.fmt !== 'pdf' ? c.lowRes() : []
  const saved =S.saved?.kind === 'unsaved' ? tx('Ikke lagret') : S.saved?.kind === 'saved' ? `${tx('Lagret')} ${new Date(S.saved.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''
  const expMenu = S.expOpen && (
    <div className={s.expMenu} ref={menuRef}>
      <div className={`${s.seg} ${s.segFmt}`}>
        {([['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WebP'], ['tiff', 'TIFF'], ['pdf', 'PDF trykk']] as const).map(([k, l]) => <button key={k} type="button" data-pd-exp-fmt={k} aria-pressed={S.exp.fmt === k} onClick={() => c.ui({ exp: { ...S.exp, fmt: k } })}>{tx(l)}</button>)}
      </div>
      {S.exp.fmt === 'pdf' ? (
        <>
          <span className={s.expNote}>{tx(d.bleed ? 'CMYK · 300 dpi · 3 mm utfallende' : 'CMYK · 300 dpi · uten utfallende')}{d.back ? ` · ${tx('2 sider')}` : ''}</span>
          <span className={s.note}>{tx('Fil klar for trykkeriet. Utfallende slås av og på under Dokument.')}</span>
        </>
      ) : (
        <div className={s.seg}>
          {([1, 2] as const).map((k) => <button key={k} type="button" aria-pressed={S.exp.scale === k} onClick={() => c.ui({ exp: { ...S.exp, scale: k } })}>{k}× · {d.w * k} × {d.h * k}</button>)}
        </div>
      )}
      {(S.exp.fmt === 'png' || S.exp.fmt === 'webp' || S.exp.fmt === 'tiff') && <Toggle label={tx('Gjennomsiktig bakgrunn')} on={S.exp.t} onClick={() => c.ui({ exp: { ...S.exp, t: !S.exp.t } })} />}
      {S.exp.fmt === 'tiff' && <span className={s.note}>{tx('TIFF har full kvalitet til trykk og videre redigering, men er en stor fil. Den kan bare lastes ned.')}</span>}
      <MissingNotice {...c.missing()} />
      {low.length > 0 && <span className={s.note} data-pd-lowres="">{tx('Lav oppløsning: {names} må forstørres til {pct} % i {res}. Det gir mykere kanter, ikke flere detaljer. Bruk gjerne et større bilde. Eksporten fungerer likevel.', { names: low.map((x) => x.name).join(', '), pct: Math.round((low[0]?.factor ?? 1) * 100), res: `${S.exp.scale}×` })}</span>}
      <button type="button" className={s.primary} disabled={S.busy === 'exp'} onClick={() => onExport('download')}>{tx(S.busy === 'exp' ? 'Lager …' : 'Last ned')}</button>
      {S.exp.fmt !== 'pdf' && S.exp.fmt !== 'tiff' && (
        <div className={s.row2}>
          <button type="button" className={s.pillDark} onClick={() => onExport('copy')}>{tx('Kopier bilde')}</button>
          <button type="button" className={s.pillDark} onClick={() => onExport('media')}>{tx('Lagre i Dine medier')}</button>
        </div>
      )}
      {p.onMockup && !d.batch && <button type="button" className={s.pillDark} disabled={!!S.busy} onClick={p.onMockup} data-pd-mockup="">{tx('Vis i mockup …')}</button>}
      {S.exp.fmt !== 'pdf' && S.exp.fmt !== 'tiff' && !!p.sendTo?.length && (
        <div className={s.row2}>
          {p.sendTo.map((x) => <button key={x.id} type="button" className={s.pillDark} disabled={S.busy === 'exp'} onClick={() => onExport('media', x.id)}>{x.label}</button>)}
        </div>
      )}
    </div>
  )
  const zoom = (
    <div className={s.zoom}>
          <button type="button" aria-label={tx('Zoom ut')} onClick={() => c.ui({ zoom: Math.max(0.1, S.zoom / 1.25) })}>−</button>
          {/* zoom i prosent kan skrives inn; «Tilpass» ved siden av (også 0 / Shift+1) */}
          <NumField className={s.zoomLabel} value={S.zoom} min={0.1} max={8} step={0.01} scale={S.fit * 100} decimals={0} unit=" %" label={tx('Zoom')} onCommit={(z) => c.ui({ zoom: z })} />
          <button type="button" className={s.zoomFit} title={tx('Tilpass til vinduet')} aria-label={tx('Tilpass til vinduet')} data-pd-zoom-fit="" onClick={() => c.ui({ zoom: 1 })}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg></button>
          <button type="button" className={s.zoom100} title={tx('100 % (Shift+0)')} aria-label={tx('Vis i 100 %')} aria-pressed={Math.round(c.sc() * 100) === 100} data-pd-zoom-100="" onClick={() => c.ui({ zoom: Math.min(8, Math.max(0.1, 1 / (S.fit || 1))) })}>100%</button>
          <button type="button" aria-label={tx('Zoom inn')} onClick={() => c.ui({ zoom: Math.min(8, S.zoom * 1.25) })}>+</button>
        </div>
  )
  const toggles = (
    <span data-autosave-row="" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'nowrap' }}>
          <button type="button" role="switch" aria-checked={S.autosave} className={s.autoBtn} title={tx('Lagre endringer automatisk i nettleseren')} onClick={() => c.toggleAutosave()}>
            <i aria-hidden="true" /><span>{tx('Autolagring')}</span>
          </button>
          <button type="button" role="switch" aria-checked={S.adv} className={s.autoBtn} data-adv-toggle="" title={tx('Lås opp avanserte kreative pensler, filmatisk lys, bildemanipulasjon og profesjonell komposisjon.')} onClick={() => c.toggleAdv()}>
            <i aria-hidden="true" /><span>{tx('Avansert modus')}</span>
          </button>
        </span>
  )
  return (
    <div ref={root} className={s.editor} data-ml-workspace="pro" data-ml-onebar={S.narrow ? undefined : ''} data-narrow={S.narrow ? '1' : undefined}>
      {!S.narrow && <ExportQueuePanel />}
      <header className={s.bar}>
        <button type="button" className={s.barBtn} onClick={() => void c.leave()}><Icon name="back" size={16} /> {tx(p.home ?? 'Prosjekter')}</button>
        <input className={s.docName} value={d.name} aria-label={tx('Prosjektnavn')} onChange={(e) => c.setDocName(e.target.value)} />
        <div className={s.barGroup}>
          <button type="button" className={s.barRound} disabled={!c.canUndo} title={osKeys(tx('Angre (Ctrl+Z)'))} aria-label={tx('Angre')} onClick={() => c.undo()}><Icon name="undo" size={16} /></button>
          <button type="button" className={s.barRound} disabled={!c.canRedo} title={osKeys(tx('Gjør om (Ctrl+Shift+Z)'))} aria-label={tx('Gjør om')} onClick={() => c.redo()}><Icon name="redo" size={16} /></button>
          <button type="button" className={s.barRound} data-snap-toggle="" aria-pressed={snapOn} aria-label={tx('Fest til kanter')} style={{ opacity: snapOn ? 1 : 0.45 }}
            title={tx(snapOn ? 'Fest til kanter er på: lag fester seg til kanter og midtlinjer. Trykk for fri plassering (Alt snur valget mens du drar).' : 'Fest til kanter er av: fri plassering. Trykk for å slå på hjelpelinjer (Alt snur valget mens du drar).')}
            onClick={() => setSnap(!snapOn)}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 5v8a6 6 0 0 0 12 0V5M6 9h4M14 9h4" /></svg></button>
        </div>
        {S.narrow && zoom}
        {d.back && (
          <div className={s.seg}>
            {(['front', 'back'] as const).map((k) => <button key={k} type="button" aria-pressed={(d.side ?? 'front') === k} onClick={() => c.showSide(k)}>{tx(k === 'front' ? 'Forside' : 'Bakside')}</button>)}
          </div>
        )}
        <span className={s.flex} />
        <span className={S.saved?.kind === 'unsaved' ? s.savedWarn : s.saved}>{saved}</span>
        {!S.autosave && <button type="button" className={s.barBtn} data-bar-save="" title={tx('Lagre i nettleseren (Ctrl+S)')} onClick={() => void c.saveNow().then(() => !c.dirty && c.flash('Prosjektet er lagret.'))}>{tx('Lagre')}</button>}
        {S.narrow && toggles}
        {!(emptyBatch && S.narrow) && <button type="button" className={s.exportBtn} data-quiet={d.batch ? '1' : undefined} disabled={emptyBatch} aria-expanded={S.expOpen} onClick={() => c.ui({ expOpen: !S.expOpen })}>{tx('Eksporter')}</button>}
        {!S.narrow && expMenu}
      </header>
      {/* mobil: verktøylinjen kan sveipes og klipper det som står i den, så eksportmenyen ligger under den */}
      {S.narrow && expMenu && <div className={s.expHost}>{expMenu}</div>}
      {S.doc && <MissingMedia uses={pdUses(S.doc, tx('Bilde'))} onFound={() => void c.retryMedia()} />}
      {mobile ? (
        // Mobil: arbeidsflaten øverst (hele tiden synlig), paneler som glir opp over ikonlinjen nederst
        <div className={s.work} data-narrow="1" data-mobile="1">
          <Stage {...p} />
          {S.maskEdit && <MaskDialog {...p} />}
          <ExportQueuePanel flow />
          <MobileDock label={tx('Verktøy')} open={mtab} onOpen={(k) => { if (S.expOpen) c.ui({ expOpen: false }); setMtab(k) }}
            bar={L0 ? (
              <>
                <button type="button" className={s.smallBtn} onClick={() => setMtab('edit')}>{tx('Rediger')}</button>
                <button type="button" className={s.smallBtn} disabled={!!L0.locked} onClick={() => c.dup()}>{tx('Dupliser')}</button>
                <button type="button" className={s.smallBtn} onClick={() => setMtab('layers')}>{tx('Lag')}</button>
                <button type="button" className={s.smallBtnDanger} disabled={!!L0.locked} onClick={() => c.del()}>{tx('Slett')}</button>
                <button type="button" className={s.smallBtn} aria-label={tx('Flere handlinger')} onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  c.ui({ ctx: { x: r.left, y: r.top, id: L0.id } })
                }}>⋯</button>
              </>
            ) : undefined}
            tabs={[
              { key: 'add', label: tx('Legg til'), icon: <DockIcon d="add" />, content: () => <AddPanel {...p} /> },
              { key: 'layers', label: tx('Lag'), icon: <DockIcon d="layers" />, content: () => <LayerList {...p} /> },
              { key: 'edit', label: tx('Rediger'), icon: <DockIcon d="edit" />, content: () => <Props c={c} S={S} tx={tx} pickFile={p.pickFile} /> },
              { key: 'style', label: tx('Stil'), icon: <DockIcon d="style" />, content: () => <StylePanel {...p} /> },
              { key: 'fx', label: tx('Effekter'), icon: <DockIcon d="fx" />, content: () => <><FxPanel {...p} />{S.fxOpen && S.adv && <FxPicker {...p} />}</> },
              { key: 'more', label: tx('Mer'), icon: <DockIcon d="more" />, content: () => (
                <div className={s.props}>
                  <label className={s.field}><span>{tx('Prosjektnavn')}</span><input value={d.name} onChange={(e) => c.setDocName(e.target.value)} /></label>
                  <Toggle label={tx('Autolagring')} on={S.autosave} onClick={() => c.toggleAutosave()} />
                  <Toggle label={tx('Avansert modus')} on={S.adv} onClick={() => c.toggleAdv()} />
                  <div className={s.row2}>
                    <button type="button" className={s.smallBtn} onClick={() => c.ui({ zoom: 1 })}>{tx('Tilpass til vinduet')}</button>
                    <button type="button" className={s.smallBtn} onClick={() => c.ui({ zoom: Math.min(8, Math.max(0.1, 1 / (S.fit || 1))) })}>100 %</button>
                  </div>
                  {d.back && (
                    <div className={s.seg}>
                      {(['front', 'back'] as const).map((k) => <button key={k} type="button" aria-pressed={(d.side ?? 'front') === k} onClick={() => c.showSide(k)}>{tx(k === 'front' ? 'Forside' : 'Bakside')}</button>)}
                    </div>
                  )}
                </div>
              ) },
            ]} />
        </div>
      ) : (
      emptyBatch ? <BatchEmpty {...p} /> : <div className={s.work} data-narrow={S.narrow ? '1' : undefined} data-batch={d.batch ? '1' : undefined}>
        {!S.narrow && <><span className={s.pane}><LiquidGlass /></span><span className={s.pane}><LiquidGlass /></span></>}
        {d.batch ? (
          <aside className={s.left}>
            <div className={s.leftScroll}><BatchPanel {...p} /></div>
          </aside>
        ) : (
        <aside className={s.left}>
          <div className={s.leftTabs}><div className={s.seg}>
              {([['lag', 'Lag'], ['stil', 'Stil'], ['fx', 'Effekter']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={S.ltab === k} onClick={() => c.ui({ ltab: k })}>{tx(l)}</button>)}
          </div></div>
          <div className={s.leftScroll}>
            {S.ltab === 'lag' && <AddPanel {...p} />}
            {S.ltab === 'stil' && <StylePanel {...p} />}
            {S.ltab === 'fx' && <FxPanel {...p} />}
            {S.fxOpen && S.adv && <FxPicker {...p} />}
            {S.maskEdit && <MaskDialog {...p} />}
          </div>
          <LayerList {...p} />
        </aside>
        )}
        <Stage {...p} />
        {/* smal skjerm: filmstripen rett under lerretet, i det rullbare området */}
        {d.batch && S.narrow && <BatchStrip {...p} />}
        <aside className={s.right}>
          <Props c={c} S={S} tx={tx} pickFile={p.pickFile} />
        </aside>
      </div>
      )}
      {d.batch && S.narrow && <ExportQueuePanel flow />}
      {d.batch && !emptyBatch && !S.narrow && <BatchStrip {...p} />}
      {/* PC: bryterne og zoomen står på statuslinjen nederst, så menylinjen øverst bare har det man bruker hele tiden */}
      {!S.narrow && <footer className={s.status}>{toggles}<span className={s.flex} />{!emptyBatch && zoom}</footer>}
    </div>
  )
}

/** Fremdrift og feil når bilder legges til i serien. */
function BatchImport({ S, tx }: Pick<EditorProps, 'S' | 'tx'>) {
  const j = S.bx
  if (j?.kind !== 'import') return null
  if (!j.end) return (
    <div className={s.stack} role="status">
      <progress className={s.bProg} max={j.total} value={j.done} />
      <span className={s.dimSm}>{tx('Legger til {i} av {n} …', { i: Math.min(j.total, j.done + 1), n: j.total })}</span>
    </div>
  )
  if (!j.failed.length) return null
  return (
    <div className={s.warnNote} data-pd-batch-failed="">
      {tx('Kunne ikke legges til ({f}):', { f: j.failed.length })}
      <ul className={s.bFail}>{j.failed.slice(0, 20).map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  )
}

/** Tom bildeserie: ett tydelig sted å legge til bilder. Resten kommer når det finnes bilder å bruke det på. */
function BatchEmpty({ S, tx, pickFile }: EditorProps) {
  const busy = S.bx?.kind === 'import' && !S.bx.end
  return (
    <section className={s.bEmpty} data-pd-batch-empty="" data-over={S.dragOver ? '1' : undefined} aria-label={tx('Bildeserie')}>
      <div className={s.bEmptyIn}>
        <h2>{tx('Rediger mange bilder samlet')}</h2>
        <p>{tx('Dra bildene hit, eller velg dem fra enheten. Hvert bilde får egne justeringer, og du laster ned alle i én fil.')}</p>
        <button type="button" className={s.bigBtn} data-pd-batch-add="" disabled={busy} onClick={() => pickFile()}>{tx('Legg til bilder …')}</button>
        <BatchImport S={S} tx={tx} />
      </div>
      {/* den tomme filmstripen viser hvor bildene kommer */}
      <div className={s.bEmptyFilm} aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <i key={i} />)}</div>
    </section>
  )
}

/** Bildeserie: legg til bilder, velg bilder, bruk forhåndsvalg eller innstillinger på de valgte, og eksporter alle som ZIP. */
function BatchPanel({ c, S, tx, pickFile, onZip }: EditorProps) {
  const [look, setLook] = useState('warm')
  const b = S.doc?.batch
  if (!b) return null
  const items = c.batchItems()
  const n = items.length
  const edited = items.filter((it) => isEdited(it)).length
  const nSel = b.sel.length
  const j = S.bx
  const busy = S.busy === 'exp'
  return (
    <div className={s.stack} data-pd-batch-panel="">
      <span className={s.eyebrowSm}>{tx('Bildeserie')}</span>
      <button type="button" className={s.pillDark} data-pd-batch-add="" onClick={() => pickFile()}>{tx('Legg til bilder …')}</button>
      <span className={s.note} data-pd-batch-count="">{tx('{n} bilder · {e} redigert · {u} uendret', { n, e: edited, u: n - edited })}</span>
      <BatchImport S={S} tx={tx} />
      <span className={s.addHead}>{tx('Valgte bilder')}</span>
      <span className={s.dimSm} data-pd-batch-selcount="">{tx('{k} av {n} valgt', { k: nSel, n })}</span>
      <div className={s.row2}>
        <button type="button" className={s.smallBtn} data-pd-batch-all="" disabled={!n} onClick={() => c.batchSelAll(true)}>{tx('Velg alle')}</button>
        <button type="button" className={s.smallBtn} data-pd-batch-none="" disabled={!nSel} onClick={() => c.batchSelAll(false)}>{tx('Velg ingen')}</button>
      </div>
      {!nSel && <span className={s.dimSm}>{tx('Huk av bildene du vil endre samtidig. Da kan du gi dem samme forhåndsvalg eller innstillinger, nullstille eller slette dem.')}</span>}
      {nSel > 0 && <>
      <label className={s.field}>
        <span>{tx('Forhåndsvalg')}</span>
        <select value={look} data-pd-batch-look="" onChange={(e) => setLook(e.target.value)}>
          {LOOKS.map(([k, l]) => <option key={k} value={k}>{tx(l as Phrase)}</option>)}
        </select>
      </label>
      <button type="button" className={s.smallBtn} data-pd-batch-apply="" disabled={!nSel} onClick={() => c.batchApplyLook(look)}>{tx('Bruk på valgte')}</button>
      <button type="button" className={s.smallBtn} data-pd-batch-copy="" disabled={!nSel || !n} title={tx('Justeringer, forhåndsvalg, kurver og framkalling fra bildet som er åpent')} onClick={() => c.batchCopyToSel()}>{tx('Kopier innstillingene fra dette bildet til valgte')}</button>
      <button type="button" className={s.smallBtn} data-pd-batch-reset="" disabled={!nSel} onClick={() => c.batchResetSel()}>{tx('Nullstill valgte')}</button>
      <button type="button" className={s.smallBtnDanger} data-pd-batch-del="" disabled={!nSel || busy} onClick={() => c.batchDelSel()}>{nSel ? tx('Slett valgte ({n})', { n: nSel }) : tx('Slett valgte')}</button>
      <span className={s.dimSm}>{tx('Handlingene gjelder bare de valgte bildene.')}</span>
      </>}
      <span className={s.addHead}>{tx('Eksport')}</span>
      <div className={s.seg}>
        {([['jpg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP'], ['tiff', 'TIFF']] as const).map(([k, l]) => <button key={k} type="button" data-pd-batch-fmt={k} aria-pressed={S.bfmt === k} onClick={() => c.ui({ bfmt: k })}>{tx(l)}</button>)}
      </div>
      <button type="button" className={s.primary} data-pd-batch-zip="" disabled={busy} onClick={() => void c.batchZip().then((z) => z && onZip?.(z))}>{tx(busy ? 'Eksporterer …' : 'Eksporter alle som ZIP')}</button>
      {j?.kind === 'export' && (
        <div className={s.stack} role="status" data-pd-batch-job={j.end ? 'done' : 'run'}>
          <progress className={s.bProg} max={j.total} value={j.done} />
          <span className={s.dimSm}>{j.end ? tx('{ok} av {n} bilder eksportert.', { ok: j.done - j.failed.length, n: j.total }) : tx('Eksporterer {i} av {n} …', { i: Math.min(j.total, j.done + 1), n: j.total })}</span>
          {j.failed.length > 0 && (
            <div className={s.warnNote} data-pd-batch-failed="">
              {tx('Feilet ({f}):', { f: j.failed.length })}
              <ul className={s.bFail}>{j.failed.slice(0, 20).map((x, i) => <li key={i}>{x}</li>)}</ul>
              {j.failed.length > 20 && tx('… og {n} til', { n: j.failed.length - 20 })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Filmstripen: miniatyrer med filnavn, markering av bildet som er åpent og av redigerte bilder; forrige/neste. */
function BatchStrip({ c, S, tx }: EditorProps) {
  const film = useRef<HTMLDivElement>(null)
  const b = S.doc?.batch
  const active = b?.active ?? 0
  useEffect(() => {
    film.current?.children[active]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])
  if (!b) return null
  const items = c.batchItems()
  const n = items.length
  const sel = new Set(b.sel)
  return (
    <div className={s.bStrip} data-pd-batch-strip="">
      {!S.narrow && <LiquidGlass />}
      <div className={s.bNav}>
        <button type="button" className={s.smallBtn} data-pd-batch-prev="" disabled={active <= 0} onClick={() => c.batchStep(-1)}>← {tx('Forrige bilde')}</button>
        <span data-pd-batch-pos="">{tx('Bilde {i} av {n}', { i: active + 1, n })}</span>
        <button type="button" className={s.smallBtn} data-pd-batch-next="" disabled={active >= n - 1} onClick={() => c.batchStep(1)}>{tx('Neste bilde')} →</button>
        <span className={s.dimSm}>{tx('Piltastene ← → bytter bilde.')}</span>
      </div>
      <div ref={film} className={s.bFilm} role="list" aria-label={tx('Bildene i serien')}>
        {items.map((it, i) => {
          const on = i === active
          const edit = isEdited(it)
          return (
            <div key={it.id} role="listitem" className={s.bItem} data-pd-batch-item={it.name} data-active={on ? '1' : undefined} data-edited={edit ? '1' : undefined}>
              <button type="button" className={s.bThumb} aria-current={on ? 'true' : undefined} title={it.name} aria-label={tx('Åpne {name}', { name: it.name })} onClick={() => void c.batchGo(i)}>
                {it.thumb ? <img src={c.batchThumb(it)} alt="" decoding="async" loading="lazy" /> : <span />}
                {edit && <i className={s.bBadge} title={tx('Redigert')} aria-label={tx('Redigert')} />}
              </button>
              <label className={s.bName} title={it.name}>
                <input type="checkbox" checked={sel.has(it.id)} aria-label={tx('Velg {name}', { name: it.name })} onChange={() => c.batchSel(it.id)} />
                <span>{it.name}</span>
              </label>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** «Legg til»: elementer i fire grupper (Innhold, Former og grafikk, Lys og effekter, Medier) – ingen duplikater. */
function AddPanel({ c, S, tx, pickFile }: EditorProps) {
  // menighetens merkevareprofil (L3): font for nye tekstlag og «Sett inn logo». Uten profil: som før.
  const { files } = useServices()
  const { profile } = useBrandProfile()
  const brandLogo = brandLogoId(profile)
  // fonten nye tekster får fra profilen: bare når malprofilen er på (logoen settes inn bare når du ber om det)
  const tplProfile = useTemplateProfile().profile
  const insertBrandLogo = async () => {
    if (!brandLogo) return
    const b = await files.blob(brandLogo).catch(() => null)
    if (!b) return c.flash('Logoen kunne ikke hentes.')
    c.ui({ logoOpen: false })
    await c.addBlob(b.type ? b : new Blob([b], { type: 'image/png' }), tx('Logo'), null, undefined, undefined, { logo: true })
  }
  const group = (label: Phrase, btns: [Phrase, () => void, string, (boolean | undefined)?, Phrase?][]) => (
    <div className={s.addGroup} role="group" aria-label={tx(label)}>
      <span className={s.addHead}>{tx(label)}</span>
      <div className={s.addGrid}>
        {btns.map(([l, on, icon, active, tip]) => (
          <button key={l} type="button" aria-pressed={active == null ? undefined : !!active} title={tip ? tx(tip) : undefined} onClick={on}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
            {tx(l)}
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <>
      <span className={s.eyebrowSm}>{tx('Legg til')}</span>
      {group('Innhold', [
        ['Bilde', () => pickFile(), 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5h.01', undefined, 'Velg et bilde fra enheten'],
        ['Tekst', () => c.addText({ font: brandTextFont(tplProfile) }), 'M5 6h14M12 6v13M9 19h6', undefined, 'Legg til en tekst du kan skrive i'],
        ['QR-kode', () => c.addQr(), 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z', undefined, 'QR-kode til en nettside, e-post, telefon, SMS eller tekst'],
        ['Logo', () => c.ui({ logoOpen: !S.logoOpen }), 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z', S.logoOpen, 'Velg menighetens logo'],
      ])}
      {S.logoOpen && (
        <div className={s.logoBox}>
          {brandLogo && (
            <button type="button" className={s.pillDark} data-pd-brand-logo="" title={tx('Setter inn logoen fra menighetens merkevareprofil')} onClick={() => void insertBrandLogo()}>
              {tx('Sett inn logo')}
            </button>
          )}
          <button type="button" className={s.pillDark} data-ch-felles-logo="1" onClick={() => c.openPicker('cloud', { logo: true }, 'ressurser')}>
            {tx('Fellesmappe')}
          </button>
        </div>
      )}
      <div className={s.addGroup} role="group" aria-label={tx('Former og grafikk')}>
        <span className={s.addHead}>{tx('Former og grafikk')}</span>
        <div className={s.shapeGrid} data-pd-shapes="">
          {['rect', 'rounded', ...SHAPES.map((x) => x[0]).filter((k) => k !== 'rect')].map((k) => {
            const name = tx((k === 'rounded' ? 'Avrundet rektangel' : (SHAPES.find((x) => x[0] === k)?.[1] ?? k)) as Phrase)
            return <button key={k} type="button" title={name} aria-label={name} data-shape={k} style={{ backgroundImage: `url("${shapeIcon(k)}")` }} onClick={() => c.addShape(k)} />
          })}
        </div>
      </div>
      {group('Lys og effekter', [
        ['Korn', () => c.addGrain(), 'M5 5h.01M9 7h.01M14 5h.01M18 8h.01M6 11h.01M11 12h.01M16 12h.01M7 16h.01M12 17h.01M17 16h.01M9 20h.01M15 20h.01', undefined, 'Korn over hele bildet (styrke: gjennomsiktighet)'],
        ['Lys', () => c.addGlow(), 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', undefined, 'Et mykt lys over bildet'],
        ['Toning', () => c.addGrad(), 'M4 4h16v16H4zM4 20 20 4', undefined, 'En fargeovergang over hele bildet'],
        ...(S.adv ? [['Effekt …', () => c.openFx(), 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z', S.fxOpen, 'Velg en effekt, se den på bildet og legg den til som et eget lag'] as [Phrase, () => void, string, (boolean | undefined)?, Phrase?]] : []),
      ])}
      {group('Medier', [
        ['Dine medier', () => c.openPicker('media'), 'M4 7h6l2 2h8v10H4z', undefined, 'Bilder du har lagret i Media Lab'],
        ['Fellesmappe', () => c.openPicker('cloud', {}, 'ressurser'), 'M3 7h7l2 2h9v10H3zM12 13h6', undefined, 'Felles ressurser for menigheten'],
        ['Panorama …', () => c.openPano(), 'M2 7c7 2 13 2 20 0v10c-7-2-13-2-20 0zM6 15l4-4 3 3 2-2 4 4', undefined, 'Sett sammen flere bilder til ett panorama'],
      ])}
    </>
  )
}

/** «Forslag …» (L8): designforslag for det åpne prosjektet – hele forslaget, bare farger eller bare fonter (kan angres). */
function SuggestButton({ c, d, tx }: { c: EditorProps['c']; d: PdDoc; tx: EditorProps['tx'] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={s.pillDark} data-pd-suggest-open="" title={tx('Få 3–5 forslag til maler ut fra anledning, format og stil')} onClick={() => setOpen(true)}>{tx('Forslag …')}</button>
      {open && (
        <SuggestDialog mode="doc" format={{ w: d.w, h: d.h }} onClose={() => setOpen(false)}
          onUse={(n) => { setOpen(false); c.applySuggestion(n) }}
          onColors={(sc) => c.setDocScheme(sc)}
          onFonts={(f) => c.applySuggestedFonts(f)} />
      )}
    </>
  )
}

function StylePanel({ c, S, tx }: EditorProps) {
  const d = S.doc
  if (!d) return null
  const v = { on: false, amt: 0.6, size: 0.55, color: '#000000', top: false, ...(d.vig ?? {}) }
  const fill = c.fillOf(d)
  return (
    <div className={s.stack}>
      <span className={s.eyebrowSm}>{tx('Malfarger')}</span>
      <ColorBar value={d.scheme ?? null} onChange={(sc) => c.setDocScheme(sc)} tx={tx} scope="doc" />
      <SuggestButton c={c} d={d} tx={tx} />
      <div className={s.hr} />
      <span className={s.eyebrowSm}>{tx('Farge på nye elementer')}</span>
      <div className={s.swatches}>
        <button type="button" className={s.autoChip} aria-pressed={!S.newCol} onClick={() => c.setNewCol(null)}>{tx('Auto')}</button>
        {PAL.slice(0, 11).map((v2) => <button key={v2} type="button" className={s.sw22} style={{ background: v2 }} aria-label={v2} aria-pressed={(S.newCol ?? '') === v2} onClick={() => c.setNewCol(v2)} />)}
      </div>
      <Toggle label={tx('Koblede farger')} on={S.linkCol} onClick={() => c.ui({ linkCol: !S.linkCol })} />
      <span className={s.note}>{tx('Når koblede farger er på, endres alle lag med samme farge samtidig.')}</span>
      <div className={s.hr} />
      <span className={s.eyebrowSm}>{tx('Bakgrunn og vignett')}</span>
      <FillEditor fill={fill} open={S.fillOpen} onToggle={() => c.ui({ fillOpen: !S.fillOpen })} onChange={(p) => c.putFill(p)} tx={tx} />
      <Toggle label={tx('Vignett')} on={v.on} onClick={() => c.setVig({ on: !v.on })} />
      {v.on && <Toggle label={tx('Over tekst')} on={v.top} onClick={() => c.setVig({ top: !v.top })} />}
      {v.on && (
        <>
          <label className={s.colorRow}><span>{tx('Vignettfarge')}</span><input type="color" value={v.color} onChange={(e) => c.setVig({ color: e.target.value }, 'vigc')} /></label>
          <ColorSpectrum value={v.color} onChange={(x) => c.setVig({ color: x }, 'vigc')} />
          <Range label={tx('Styrke')} min={0} max={1} step={0.01} val={v.amt} def={0.6} show={`${Math.round(v.amt * 100)} %`} on={(x) => c.setVig({ amt: x }, 'viga')} />
          <Range label={tx('Størrelse')} min={0} max={1} step={0.01} val={v.size} def={0.55} show={`${Math.round(v.size * 100)} %`} on={(x) => c.setVig({ size: x }, 'vigs')} />
        </>
      )}
      <div className={s.hr} />
      <span className={s.eyebrowSm}>{tx('Prosjektets kategori')}</span>
      <div className={s.catRow}>
        <select value={S.doc?.cat && S.cats.includes(S.doc.cat) ? S.doc.cat : ''} aria-label={tx('Prosjektets kategori')} data-pd-doc-cat="" onChange={(e) => c.setDocCat(e.target.value || null)}>
          <option value="">{tx('Uten kategori')}</option>
          {S.cats.map((cc) => <option key={cc} value={cc}>{cc}</option>)}
        </select>
        <button type="button" title={tx('Ny kategori')} aria-label={tx('Ny kategori for prosjektet')} onClick={() => {
          void c.newCat('doc').then((nc) => { if (nc) c.setDocCat(nc) })
        }}>+</button>
      </div>
      <span className={s.note}>{tx('Prosjektet vises under denne kategorien i «Mine prosjekter» på startsiden.')}</span>
      <div className={s.hr} />
      <span className={s.eyebrowSm}>{tx('Maler')}</span>
      <div className={s.catRow}>
        <select value={c.catNow()} aria-label={tx('Kategori')} onChange={(e) => c.setTplCat(e.target.value)}>
          {S.cats.map((cc) => <option key={cc} value={cc}>{cc}</option>)}
        </select>
        <button type="button" title={tx('Ny kategori')} aria-label={tx('Ny kategori')} onClick={() => c.newCat()}>+</button>
      </div>
      <button type="button" className={s.primary} onClick={() => void c.saveTpl()}>{tx('Lagre som mal')}</button>
      {S.sharedFrom && <button type="button" className={s.primary} data-pd-update-shared="" disabled={S.busy === 'share'} title={tx('Endringene blir synlige for alle medlemmer')} onClick={() => void c.updateSharedTpl()}>{tx('Oppdater delt mal «{name}»', { name: S.sharedFrom.name })}</button>}
      <span className={s.note}>{tx('Maks 5 maler per kategori. Malene finner du på startsiden.')}</span>
    </div>
  )
}


/** Effekter-fanen (kompakt): åpner effektvelgeren. Utforskingen skjer i popupen, ikke i sidepanelet. */
function FxPanel({ c, S, tx }: EditorProps) {
  if (!S.adv) return (
    <div className={s.stack}>
      <span className={s.note}>{tx('Sol, lyskastere, røyk, ild og lyslekkasjer ligger i «Avansert modus». Den viser flere verktøy og endrer ikke bildet ditt.')}</span>
      <button type="button" className={s.bigBtn} data-pd-adv-on="" onClick={() => c.toggleAdv()}>{tx('Slå på Avansert modus')}</button>
    </div>
  )
  return (
    <div className={s.stack}>
      <button type="button" className={s.bigBtn} data-pd-fx-open="" onClick={() => c.openFx()}>{tx('Legg til effekt …')}</button>
      <span className={s.note}>{tx('Velg en effekt, se den på bildet, og legg den til som et eget lag. Effektlag redigeres i høyrepanelet.')}</span>
    </div>
  )
}

/** «Finjuster masken»: den felles maskeredigeringen på bildelagets maske; «Bruk» skriver den tilbake med angre. */
function MaskDialog({ c, S, tx }: EditorProps) {
  const e = S.maskEdit
  if (!e) return null
  // «Fjern objekt» og lokal maske: det som merkes rødt (Fjern) er det som fjernes / justeres; bildet vises som original
  const mark = e.purpose !== 'cut'
  const title = e.purpose === 'behind' ? 'Velg objektet teksten skal stå bak' : e.purpose === 'remove' ? 'Fjern objekt' : e.purpose === 'local' ? 'Maske for lokal justering' : 'Finjuster masken'
  const lead = e.purpose === 'behind'
    ? 'Trykk på objektet, så blir det merket rødt. Trykk på flere om du vil, og rett kanten med penselen.'
    : e.purpose === 'remove'
    ? 'Merk det som skal fjernes (rødt) med pensel, former eller «Velg objekt». «Fyll med AI» tegner det som var bak; «Gjør uskarp» gjør bare området uskarpt.'
    : e.purpose === 'local'
      ? 'Mal over området justeringen skal gjelde (rødt) med pensel, former eller «Velg objekt». Justeringene stilles inn etterpå.'
      : 'Behold eller fjern deler av bildet med pensel, former eller «Velg objekt». Endringen kan angres i editoren.'
  const fb = S.fillBusy
  return (
    <div className={s.maskBack} role="dialog" aria-modal="true" aria-label={tx(title)} data-pd-mask={e.purpose}>
      <div className={s.maskHead}>
        <strong>{tx(title)}</strong>
        <span>{tx(lead)}</span>
      </div>
      <div className={s.maskBody}>
        <MaskEditor image={e.image} mask={e.mask} onChange={() => undefined} selectObject={(x, y) => c.selectInMask(x, y)} {...(mark ? { startKeep: false, startView: 'original' as const } : {})} {...(e.purpose === 'behind' ? { startTool: 'select' as const, labels: { keep: tx('Ta bort merking'), remove: tx('Merk') } } : {})} />
      </div>
      {fb && <span className={s.dimSm} data-pd-fill-busy="" role="status">{tx(fb.phase === 'model' && !fb.pct ? 'Starter AI-modellen …' : fb.phase === 'model' ? 'Laster ned AI-modellen … {pct} %' : 'Fyller inn … {pct} %', { pct: Math.round(fb.pct) })}</span>}
      <div className={s.row2}>
        <button type="button" className={s.smallBtn} data-pd-mask-cancel="" onClick={() => c.closeMaskEdit()}>{tx('Avbryt')}</button>
        {e.purpose === 'remove'
          ? (
            <>
              <button type="button" className={s.smallBtn} data-pd-remove-blur="" disabled={!!fb} onClick={() => void c.runRemove('blur')}>{tx('Gjør uskarp')}</button>
              <button type="button" className={s.primary} data-pd-remove-ai="" disabled={!!fb} onClick={() => void c.runRemove('ai')}>{tx('Fyll med AI')}</button>
            </>
          )
          : <button type="button" className={s.primary} data-pd-mask-apply="" onClick={() => c.applyMaskEdit()}>{tx('Bruk')}</button>}
      </div>
    </div>
  )
}

/** Effektvelgeren (popup): søk, kategorier, favoritter, nylig brukt, egne; forhåndsvisning på bildet før «Legg til effekt». */
/** Effektbiblioteket (Avansert modus): 1920 forhåndsvalg, favoritter, nylig brukt og egne. */
/** Posisjonen til «Legg til effekt» (huskes i økten); null = standard ved siden av bildet. */
let fxPopAt: { x: number; y: number; w: number } | null = null

/**
 * Standardplassering for effektpanelet: ved siden av bildet på lerretet (siden med mest plass), ikke over det. Panelet
 * smalnes inn til 320 px for å få plass; er det for trangt likevel, legges det mot høyre kant.
 */
function fxPopDefault(w: number): { x: number; y: number; w: number } {
  const r = document.querySelector('[data-pd-wrap] canvas')?.getBoundingClientRect()
  const top = 132
  if (!r) return { x: 16, y: top, w }
  const left = r.left - 32
  const right = innerWidth - r.right - 32
  const room = Math.max(left, right)
  const ww = Math.max(320, Math.min(w, room))
  if (left >= right) return { x: Math.max(16, r.left - 16 - ww), y: top, w: ww }
  return { x: Math.min(r.right + 16, innerWidth - 16 - ww), y: top, w: ww }
}

function FxPicker({ c, S, tx }: EditorProps) {
  const [, setTick] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  // flyttbart panel (dra i overskriften), bare på PC; på mobil ligger det i panelet over ikonlinjen
  const popRef = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ x: number; y: number; w: number } | null>(() => (S.narrow ? null : fxPopAt))
  useLayoutEffect(() => {
    if (S.narrow || at) return
    const w = popRef.current?.offsetWidth ?? 460
    setAt(fxPopDefault(w))
  }, [S.narrow, at])
  const dragHead = (e: RPE<HTMLDivElement>) => {
    if (S.narrow || e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    const el = popRef.current
    if (!el || !at) return
    e.preventDefault()
    const x0 = e.clientX - at.x
    const y0 = e.clientY - at.y
    const w = el.offsetWidth
    const head = 48
    const move = (ev: PointerEvent) => {
      const p = { x: Math.max(8 - w + 80, Math.min(innerWidth - 80, ev.clientX - x0)), y: Math.max(8, Math.min(innerHeight - head, ev.clientY - y0)), w: at.w }
      fxPopAt = p
      setAt(p)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
  const on = S.adv
  const cat = S.fxCat || 'all'
  const q = S.fxQ.trim().toLowerCase()
  const favs = new Set(on ? FX.favs() : [])
  const nm = (pr: FX.Preset) => (pr.custom ? pr.name : cat === 'fav' || cat === 'recent' ? `${tx(pr.look as Phrase)} · ${tx(pr.pal as Phrase)} · ${tx(pr.str as Phrase)}` : tx(pr.look as Phrase))
  let list: FX.Preset[] = []
  if (on) {
    if (cat === 'fav') list = FX.favs().map((id) => FX.byId(id)).filter((x): x is FX.Preset => !!x)
    else if (cat === 'recent') list = FX.recent().map((id) => FX.byId(id)).filter((x): x is FX.Preset => !!x)
    else if (cat === 'custom') list = FX.custom()
    else {
      const sfx = `-${S.fxPal}-${S.fxStr}`
      const base = FX.presets().filter((pr) => pr.id.endsWith(sfx))
      list = cat === 'all' ? [...FX.custom(), ...base] : base.filter((pr) => pr.fx === cat)
    }
    if (q) list = list.filter((pr) => `${nm(pr)} ${pr.name} ${tx((FX.KINDS[pr.fx]?.l ?? '') as Phrase)} ${FX.KINDS[pr.fx]?.l ?? ''}`.toLowerCase().includes(q))
  }
  const shown = list.slice(0, S.fxN)
  const keyOf = (pr: FX.Preset) => pr.id + (pr.custom ? JSON.stringify(pr.p) + pr.seed : '')

  const cats: [string, string][] = [['all', 'Alle'], ['fav', 'Favoritter'], ['recent', 'Nylig brukt'], ['custom', 'Egne'], ...Object.keys(FX.KINDS).map((k) => [k, FX.KINDS[k]?.l ?? k] as [string, string])]
  const vis = cat !== 'fav' && cat !== 'recent' && cat !== 'custom'
  const pick = S.fxPick
  return (
    <div ref={popRef} className={s.fxPop} role="dialog" aria-modal="false" aria-label={tx('Legg til effekt')} data-pd-fxpicker=""
      style={at && !S.narrow ? { left: at.x, top: at.y, width: at.w, bottom: 'auto', height: `min(calc(100vh - ${Math.round(at.y) + 16}px), 900px)` } : undefined}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); c.cancelFx() } }}>
      <div className={s.fxPopHead} data-pd-fxpicker-head="" title={S.narrow ? undefined : tx('Dra for å flytte panelet')} style={S.narrow ? undefined : { cursor: 'move', touchAction: 'none' }} onPointerDown={dragHead}>
        <strong>{tx('Legg til effekt')}</strong>
        <button type="button" className={s.resetBtn} onClick={() => c.cancelFx()}>{tx('Lukk')}</button>
      </div>
      <div className={s.fxPopBody}>
      {on && (
        <>
          <input autoFocus className={s.search} value={S.fxQ} placeholder={tx('Søk i effekter …')} aria-label={tx('Søk i effekter')} onChange={(e) => c.ui({ fxQ: e.target.value.slice(0, 60), fxN: 24 })} />
          <div className={s.fxCats}>
            {cats.map(([k, l]) => <button key={k} type="button" aria-pressed={cat === k} onClick={() => c.ui({ fxCat: k, fxN: 24 })}>{tx(l as Phrase)}</button>)}
          </div>
          {vis && (
            <>
              <div className={s.swatches}>
                {FX.PAL.map((pl, i) => <button key={pl[0]} type="button" className={s.palDot} title={tx(pl[0] as Phrase)} aria-label={tx(pl[0] as Phrase)} aria-pressed={i === S.fxPal} style={{ background: `linear-gradient(135deg,${pl[1]} 50%,${pl[2]} 50%)` }} onClick={() => c.ui({ fxPal: i })} />)}
              </div>
              <div className={s.fxStr}>
                {FX.STR.map((st, i) => <button key={st[0]} type="button" aria-pressed={i === S.fxStr} onClick={() => c.ui({ fxStr: i })}>{tx(st[0] as Phrase)}</button>)}
              </div>
            </>
          )}
          <span className={s.dimSm}>{list.length.toLocaleString()} {tx('forhåndsvalg')}</span>
          {!list.length && <span className={s.note}>{tx('Ingen effekter her ennå.')}</span>}
          <div className={s.fxGrid}>
            {shown.map((pr) => {
              return (
                <div key={keyOf(pr)} className={s.fxItem}>
                  <button type="button" title={nm(pr)} data-fx={pr.id} aria-pressed={S.fxPick?.preset === pr.id} onClick={() => c.previewFx(pr)}
                    onContextMenu={async (e) => {
                      if (!pr.custom) return
                      e.preventDefault()
                      if (await dialogs.confirm(tx('Slette forhåndsvalget?'))) {
                        FX.delCustom(pr.id)
                        setTick((n) => n + 1)
                      }
                    }}
                    onDoubleClick={async (e) => {
                      if (!pr.custom) return
                      e.preventDefault()
                      const v = await dialogs.text(tx('Nytt navn'), pr.name)
                      if (v) {
                        FX.renameCustom(pr.id, v)
                        setTick((n) => n + 1)
                      }
                    }}>
                    <FxThumb pr={pr} k={keyOf(pr)} />
                  </button>
                  <button type="button" className={s.fav} aria-label={tx('Favoritt')} title={tx('Favoritt')} style={{ color: favs.has(pr.id) ? '#f5b82c' : '#8a867e' }} onClick={(e) => {
                    e.stopPropagation()
                    FX.toggleFav(pr.id)
                    setTick((n) => n + 1)
                  }}>★</button>
                  <span>{nm(pr)}</span>
                </div>
              )
            })}
          </div>
          {list.length > S.fxN && <button type="button" className={s.pillDark} onClick={() => c.ui({ fxN: S.fxN + 24 })}>{tx('Vis flere')}</button>}
          <div className={s.row2}>
            <button type="button" className={s.smallBtn} title={tx('Importer egne forhåndsvalg (JSON)')} onClick={() => fileRef.current?.click()}>{tx('Importer')}</button>
            <button type="button" className={s.smallBtn} title={tx('Eksporter egne forhåndsvalg (JSON)')} onClick={() => {
              if (!FX.custom().length) {
                c.flash('Du har ingen egne forhåndsvalg ennå.')
                return
              }
              const a = document.createElement('a')
              a.href = URL.createObjectURL(new Blob([FX.exportJSON()], { type: 'application/json' }))
              a.download = 'medialab-effekter.json'
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 2000)
            }}>{tx('Eksporter egne')}</button>
          </div>
          <input ref={fileRef} type="file" hidden accept=".json,application/json" onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            if (f.size > 1e6 || !/\.json$/i.test(f.name)) {
              c.flash('Velg en JSON-fil under 1 MB.')
              return
            }
            try {
              const n = FX.importJSON(await f.text())
              c.flash(n ? 'Forhåndsvalgene er importert.' : 'Fant ingen gyldige forhåndsvalg.')
              c.ui({ fxCat: 'custom', fxN: 24 })
            } catch {
              c.flash('Kunne ikke lese filen.')
            }
          }} />
          <span className={s.note}>{tx('Hver effekt blir et eget lag som kan flyttes, skaleres og endres senere. Høyreklikk på egne forhåndsvalg for å slette, dobbeltklikk for å gi nytt navn. Bakgrunn, retusj og fargegradering finner du under Motiv og Farge på et bildelag.')}</span>
        </>
      )}
      </div>
      <div className={s.fxPopFoot}>
        {pick ? (
          <label className={s.fxPopOp}>
            <span>{tx('Synlighet')} {Math.round(pick.op * 100)} %</span>
            <input type="range" min={0} max={100} step={1} value={Math.round(pick.op * 100)} aria-label={tx('Synlighet')} onChange={(e) => c.setFxPickOp(Number(e.target.value) / 100)} />
          </label>
        ) : <span className={s.dimSm}>{tx('Velg en effekt for å se den på bildet.')}</span>}
        <div className={s.row2}>
          <button type="button" className={s.smallBtn} data-pd-fx-cancel="" onClick={() => c.cancelFx()}>{tx('Avbryt')}</button>
          <button type="button" className={s.bigBtn} data-pd-fx-add="" disabled={!pick} onClick={() => c.confirmFx()}>{tx('Legg til effekt')}</button>
        </div>
      </div>
    </div>
  )
}

/** Miniatyrene lages én om gangen i en felles kø, så panelet ikke henger. */
const fxThumbs = new Map<string, string>()
const fxQueue: { k: string; pr: FX.Preset; w: number; done: (src: string) => void }[] = []
let fxRaf = 0
function runFxQueue() {
  fxRaf = 0
  const t0 = performance.now()
  while (fxQueue.length && performance.now() - t0 < 28) {
    const job = fxQueue.shift() as (typeof fxQueue)[number]
    let src = fxThumbs.get(job.k)
    if (src === undefined) {
      try {
        src = FX.thumb(job.pr, job.w, Math.round((job.w * 2) / 3))
      } catch {
        src = ''
      }
      fxThumbs.set(job.k, src)
    }
    job.done(src)
  }
  if (fxQueue.length) fxRaf = requestAnimationFrame(runFxQueue)
}

/**
 * Miniatyren tegnes i kortets faktiske størrelse × devicePixelRatio (rundet opp til 32 px, maks 768), så den vises uten
 * oppskalering. Før: fast 132 × 88 JPEG, strukket ca. 3× i kortene på Retina – uskarp og pikselert.
 */
function FxThumb({ pr, k }: { pr: FX.Preset; k: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const card = box.current?.parentElement
    if (!card) return
    const measure = () => {
      const px = card.clientWidth * (window.devicePixelRatio || 1)
      if (px > 0) setW(Math.min(768, Math.max(132, Math.ceil(px / 32) * 32)))
    }
    measure()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    ro?.observe(card)
    return () => ro?.disconnect()
  }, [])
  const key = `${k}@${w}`
  const [src, setSrc] = useState<{ key: string; url: string } | null>(null)
  useEffect(() => {
    if (!w || fxThumbs.has(key)) return
    let live = true
    fxQueue.push({ k: key, pr, w, done: (url) => live && setSrc({ key, url }) })
    if (!fxRaf) fxRaf = requestAnimationFrame(runFxQueue)
    return () => {
      live = false
    }
  }, [key, pr, w])
  const shown = fxThumbs.get(key) ?? (src?.key === key ? src.url : undefined)
  return <span ref={box} style={{ display: 'contents' }}>{shown ? <img src={shown} alt="" /> : null}</span>
}

/** Bare under et drag i laglisten. */
let lagDrag: string | null = null

function LayerList({ c, S, tx }: EditorProps) {
  // «Velg flere»: trykk legger til/fjerner lag i valget (for berøring, der Shift-klikk ikke finnes) – TB-7204A6
  const [pick, setPick] = useState(false)
  const d = S.doc
  if (!d) return null
  const ids = new Set(c.selIds())
  return (
    <div className={s.layers}>
      <div className={s.layersHead}><span className={s.eyebrowSm}>{tx('Lag')}</span><span className={s.dimSm}>{d.layers.filter((q) => !(isFront(q) && q.behind)).length || ''}</span></div>
      {d.layers.length > 0 && (
        <div className={s.layersTools} data-pd-layer-tools="">
          <button type="button" className={s.layerTool} aria-pressed={pick} data-pd-pick-many="" title={tx('Trykk på lagene for å velge flere (som Shift-klikk)')} onClick={() => setPick((v) => !v)}>{tx('Velg flere')}</button>
          {d.layers.length > 1 && <button type="button" className={s.layerTool} data-pd-sel-all="" onClick={() => c.selAll()}>{tx('Velg alle')}</button>}
          {ids.size > 0 && <button type="button" className={`${s.layerTool} ${s.layerToolDanger}`} data-pd-del-sel="" onClick={() => c.del()}>{ids.size > 1 ? tx('Slett valgte ({n})', { n: ids.size }) : tx('Slett valgt')}</button>}
          <button type="button" className={`${s.layerTool} ${s.layerToolDanger}`} data-pd-del-all="" onClick={() => c.delAll()}>{tx('Slett alle')}</button>
        </div>
      )}
      <div className={s.layersList}>
        {!d.layers.length && <span className={s.note}>{tx('Ingen lag ennå. Legg til et bilde, en tekst eller en form.')}</span>}
        {/* motivet som skjuler en tekst, styres fra teksten og har ingen egen rad */}
        {d.layers.filter((q) => !(isFront(q) && q.behind)).reverse().map((q) => {
          const txt = q.type === 'text' ? String(q.upper ? q.text.toUpperCase() : q.text).replace(/\s+/g, ' ').trim().slice(0, 40) : ''
          const label = txt && txt.toLowerCase() !== String(q.name || '').toLowerCase() ? `${q.name || tx('Tekst')} – ${txt}` : q.name
          const grpC = q.grp ? `hsl(${[...q.grp].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 360, 7)},70%,60%)` : 'transparent'
          return (
            <div key={q.id} data-layer={q.id} className={[s.layerRow, ids.has(q.id) ? s.layerOn : '', q.hidden ? s.layerHidden : ''].join(' ')} title={tx('Dra for å endre rekkefølge')} draggable
              onClick={(e) => c.clickLayer(q.id, pick || e.shiftKey || e.ctrlKey || e.metaKey)}
              onContextMenu={(e) => {
                // samme lagmeny som på lerretet, for laget i raden (velges hvis det ikke er med i markeringen)
                e.preventDefault()
                if (!c.selIds().includes(q.id)) c.clickLayer(q.id, false)
                c.ui({ ctx: { x: e.clientX, y: e.clientY, id: q.id } })
              }}
              onDragStart={(e) => {
                lagDrag = q.id
                try {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', q.id)
                } catch {
                  // eldre nettlesere
                }
              }}
              onDragOver={(e) => lagDrag && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const from = lagDrag
                lagDrag = null
                if (from) c.reorder(from, q.id)
              }}>
              <span className={s.layerIcon}><Icon name={q.type === 'image' ? 'photo-design' : q.type === 'text' ? 'text' : q.type === 'fx' ? 'star' : q.type === 'glow' ? 'sun' : 'shapes'} size={16} /></span>
              {q.grp && <span className={s.grpDot} title={tx('Gruppe')} aria-label={tx('Gruppe')} style={{ background: grpC }} />}
              <LayerName value={q.name} display={label} tx={tx} onRename={(v) => v && c.patchL(q.id, { name: v })} />
              {q.type === 'text' && c.depth(q.id) !== 'front' && <span className={s.depthTag} data-pd-depth-tag={c.depth(q.id)}>{tx(c.depth(q.id) === 'behind' ? 'Bak objekt' : 'Av')}</span>}
              <button type="button" className={s.layerBtn} data-on={q.hidden ? '1' : undefined} title={tx(q.hidden ? 'Vis' : 'Skjul')} aria-label={tx(q.hidden ? 'Vis' : 'Skjul')} onClick={(e) => {
                e.stopPropagation()
                c.patchL(q.id, { hidden: !q.hidden })
              }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={q.hidden ? 'M3 3l18 18M10 6.200A9 9 0 0 1 12 6c6.500 0 10 6 10 6a17 17 0 0 1-3 3.600M6 8a16 16 0 0 0-4 4s3.500 6 10 6a10 10 0 0 0 4-.8' : 'M2 12s3.500-6 10-6 10 6 10 6-3.500 6-10 6-10-6-10-6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'} /></svg></button>
              <button type="button" className={s.layerBtn} data-on={q.locked ? '1' : undefined} title={tx(q.locked ? 'Lås opp' : 'Lås')} aria-label={tx(q.locked ? 'Lås opp' : 'Lås')} onClick={(e) => {
                e.stopPropagation()
                c.patchL(q.id, { locked: !q.locked })
              }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
              </button>
              <button type="button" className={s.layerDel} title={tx('Slett lag')} aria-label={tx('Slett lag')} onClick={(e) => {
                e.stopPropagation()
                c.delLayer(q.id)
              }}><Icon name="close" size={14} /></button>
              <MoreButton className={s.rowMore} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Lagnavn: dobbeltklikk for å gi nytt navn (Enter lagrer, Esc avbryter). */
function LayerName({ value, display, onRename, tx }: { value: string; display: string; onRename: (v: string) => void; tx: Tx }) {
  const [edit, setEdit] = useState(false)
  if (edit) {
    return (
      <input className={s.layerNameInput} autoFocus defaultValue={value} maxLength={60} aria-label={tx('Lagnavn')}
        onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') {
            e.currentTarget.value = value
            e.currentTarget.blur()
          }
        }}
        onBlur={(e) => {
          setEdit(false)
          const v = e.currentTarget.value.trim().slice(0, 60)
          if (v !== value) onRename(v)
        }} />
    )
  }
  return <span className={s.layerName} title={tx('Dobbeltklikk for å gi nytt navn')} onDoubleClick={(e) => {
    e.stopPropagation()
    setEdit(true)
  }}>{display}</span>
}

const H = (kind: 'corner' | 'edgeX' | 'edgeY' | 'rot', sx: number, sy: number, left: string, top: string, cursor: string, label: Phrase) => ({ kind, sx, sy, left, top, cursor, label })

function Stage({ c, S, tx, pickFile }: EditorProps) {
  const stage = useRef<HTMLElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const d = S.doc as NonNullable<PState['doc']>
  const sc = c.sc()
  // direkte tekstredigering på lerretet (dobbeltklikk)
  const [inline, setInline] = useState<{ id: string; left: number; top: number; fresh?: boolean } | null>(null)
  useEffect(() => {
    return c.listenNewText((id) => {
      const wr = wrap.current?.getBoundingClientRect()
      // zoomet inn et annet sted: teksten legges midt i bildet, så skrivefeltet ville havnet utenfor det som vises
      if (wr && inView(stage.current, wr.left + wr.width / 2, wr.top + wr.height / 2)) setInline({ id, left: wr.left, top: wr.top, fresh: true })
    })
  }, [c])
  const il = inline ? d.layers.find((q) => q.id === inline.id) : null
  const inlineEd = il?.type === 'text' && inline ? (() => {
    const r = { left: inline.left, top: inline.top }
    const b = textBox(il)
    return (
      <InlineTextEditor box={{ cx: r.left + il.x * sc, cy: r.top + il.y * sc, w: b.w * sc, h: b.h * sc, rot: il.rot }} typo={typoOf({ font: il.font, stretch: il.stretch, size: il.size, color: il.color, boxWidth: textBox(il).w / (il.tsx || 1), upper: il.upper, textStyle: il.textStyle, legacy: { align: il.align, lh: il.lh, ls: (il.ls || 0) / Math.max(1, il.size), ...pdFace(il) } })}
        scale={sc * (il.tsy || 1)} value={il.text} onChange={(v) => c.patchL(il.id, { text: v.slice(0, 2000) }, 'text')} fresh={!!inline.fresh} nowrap={fixedW(il) === null && (il.tsx || 1) >= (il.tsy || 1)} onDone={() => setInline(null)} />
    )
  })() : null

  // hjelpelinjen under arbeidsflaten (bare PC); høyden trekkes fra når bildet tilpasses vinduet
  const tips = useRef<HTMLDivElement>(null)
  // Tilpass til vinduet
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const measure = () => {
      const th = tips.current ? tips.current.offsetHeight + 10 : 0
      c.setFit(Math.max(0.02, Math.min((el.clientWidth - 60) / d.w, (el.clientHeight - 60 - th) / d.h)))
    }
    measure()
    let raf = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    })
    ro.observe(el)
    if (tips.current && !S.narrow) ro.observe(tips.current)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [c, d.w, d.h, S.narrow])

  // Tegn lerretet (også når bare en maske er endret: hist)
  const hist = S.hist
  useEffect(() => {
    const cv = canvas.current
    if (!cv || hist < 0) return
    // Én tegning som alltid setter lerretets størrelse først. Før satte bare den første tegningen størrelsen; når
    // skriftene allerede var lastet (fonts.ready løst med en gang, f.eks. ved mal nummer to), ble den avbrutt av
    // tegningen etter fonts.ready, og lerretet ble stående på 10 × 10 – malen så tom ut (bare bakgrunnsfargen).
    // `doc`: mens du drar i fargevelgeren tegnes lerretet direkte med de foreløpige fargene (liveScheme), uten setDoc
    const draw = (doc: PdDoc = d) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const k = Math.min(dpr * sc, 3200 / Math.max(doc.w, doc.h))
      const W = Math.max(1, Math.round(doc.w * k))
      const Hh = Math.max(1, Math.round(doc.h * k))
      if (cv.width !== W || cv.height !== Hh) {
        cv.width = W
        cv.height = Hh
      }
      const g = cv.getContext('2d')
      try {
        const pick = c.s.fxPick // effektvelgerens forhåndsvisning (ikke i prosjektet)
        if (g) render(g, pick ? { ...doc, layers: [...doc.layers, pick] } : doc, k, c.M, { preview: 2000, phText: tx('Dra inn et bilde'), fontPreview: c.s.fontPreview })
      } catch (e) {
        console.warn(e)
      }
    }
    let raf = requestAnimationFrame(() => draw())
    let live = true
    // fonter fra biblioteket lastes ved bruk: tegnes på nytt når dokumentets fonter er klare
    void Promise.all([document.fonts?.ready, docFonts(d)]).then(() => {
      if (!live) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => draw())
    })
    const off = liveScheme.sub((scope, scheme) => {
      if (scope !== 'doc' || scheme === undefined) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => draw(applyScheme(d, scheme)))
    })
    // tekst med fontpopupens stil: tegnes på nytt når tekstbildet er ferdig
    const offStyled = pdStyled.onLoad(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => draw())
    })
    return () => {
      live = false
      off()
      offStyled()
      cancelAnimationFrame(raf)
    }
  }, [c, d, sc, hist, tx, S.fontPreview])

  const pt = (e: { clientX: number; clientY: number }): Pt => {
    const r = (wrap.current as HTMLDivElement).getBoundingClientRect()
    return [(e.clientX - r.left) / sc, (e.clientY - r.top) / sc]
  }
  // arbeidsflaten: rulling/knip zoomer rundt pekeren, mellomrom/midtknapp panorerer (shared/lib/useStageNav)
  const nav = useStageNav({
    stage, content: wrap, zoom: S.zoom, setZoom: (z) => c.ui({ zoom: z }), min: 0.1, max: 8, enabled: !S.maskEdit && !S.clone,
    // Shift+F10 / menytasten: menyen for det valgte laget, midt på laget
    menuPoint: () => {
      const q = c.selL()
      const r = wrap.current?.getBoundingClientRect()
      return q && r ? { x: r.left + q.x * c.sc(), y: r.top + q.y * c.sc() } : null
    },
    // Shift+2: zoom til markeringen (ett eller flere lag)
    selRect: () => {
      const ids = c.selIds()
      const r = wrap.current?.getBoundingClientRect()
      if (!ids.length || !r) return null
      const b = c.boundsOf(ids)
      const k = c.sc()
      return { left: r.left + b.x0 * k, top: r.top + b.y0 * k, width: (b.x1 - b.x0) * k, height: (b.y1 - b.y0) * k }
    },
  })
  const menu = S.ctx
  const setMenu = (m: PState['ctx']) => c.ui({ ctx: m })
  // høyreklikkmeny: bare handlinger som passer det som er under pekeren (lag eller tom flate), med tastene ved siden av
  const menuItems = (id: string | null): MenuItem[] => {
    const batch = !!d.batch
    const K = (k: string) => formatKeys(k)
    const view: MenuItem[] = [
      { label: tx('Tilpass visning'), keys: '0 · ' + K('Shift+1'), separator: true, onSelect: () => c.ui({ zoom: 1 }) },
      { label: '100 %', keys: K('Shift+0'), onSelect: () => c.ui({ zoom: Math.min(8, Math.max(0.1, 1 / (c.s.fit || 1))) }) },
      { label: tx('Zoom inn'), keys: '+', onSelect: () => c.ui({ zoom: Math.min(8, c.s.zoom * 1.25) }) },
      { label: tx('Zoom ut'), keys: '−', onSelect: () => c.ui({ zoom: Math.max(0.1, c.s.zoom / 1.25) }) },
      { label: tx('Zoom til markering'), keys: K('Shift+2'), disabled: !c.selIds().length, onSelect: () => nav.toSelection() },
      { label: tx('Forrige visning'), keys: K('Alt+0'), onSelect: () => nav.back() },
    ]
    const edit: MenuItem[] = [
      { label: tx('Angre'), keys: K('Mod+Z'), disabled: !c.canUndo, separator: true, onSelect: () => c.undo() },
      { label: tx('Gjør om'), keys: K('Mod+Shift+Z'), disabled: !c.canRedo, onSelect: () => c.redo() },
    ]
    const paste: MenuItem = { label: tx('Lim inn'), keys: K('Mod+V'), disabled: !c.hasClip(), onSelect: () => c.pasteLayers() }
    if (!id || batch) return [paste, { label: tx('Velg alle'), keys: K('Mod+A'), disabled: batch, onSelect: () => c.selectAll() }, ...edit, ...view]
    const Lm = d.layers.find((q) => q.id === id)
    const many = c.selIds().length > 1
    // laget (gruppen/markeringen) som bilde: tegnet med Photo-motoren fra en kopi, dokumentet røres ikke (layer-menu.ts)
    const canImg = layerExportIds(c, id).length > 0
    const asImage: MenuItem[] = [
      { label: tx('Kopier som bilde'), separator: true, disabled: !canImg, onSelect: () => void layerAction(c, 'copy', id) },
      { label: tx('Last ned som PNG'), disabled: !canImg, onSelect: () => void layerAction(c, 'png', id) },
      { label: tx('Last ned som WebP'), disabled: !canImg, onSelect: () => void layerAction(c, 'webp', id) },
    ]
    // låst lag: bare det som ikke endrer laget (kopier, dupliser, skjul) og «Lås opp»
    if (Lm?.locked && !many) {
      return [
        { label: tx('Lås opp'), onSelect: () => c.patchL(id, { locked: false }) },
        { label: tx('Kopier'), keys: K('Mod+C'), separator: true, onSelect: () => c.copyLayers(false) },
        { label: tx('Dupliser'), keys: K('Mod+D'), onSelect: () => c.dup() },
        ...asImage,
        { label: Lm.hidden ? tx('Vis') : tx('Skjul'), separator: true, onSelect: () => c.patchL(id, { hidden: !Lm.hidden }) },
        ...edit,
        ...view,
      ]
    }
    return [
      { label: tx('Kopier'), keys: K('Mod+C'), onSelect: () => c.copyLayers(false) },
      { label: tx('Klipp ut'), keys: K('Mod+X'), onSelect: () => c.copyLayers(true) },
      paste,
      { label: tx('Dupliser'), keys: K('Mod+D'), onSelect: () => c.dup() },
      ...asImage,
      ...(many ? [{ label: tx('Grupper'), keys: K('Mod+G'), separator: true, onSelect: () => c.group() }] : Lm?.grp ? [{ label: tx('Del opp gruppen'), keys: K('Mod+Shift+G'), separator: true, onSelect: () => c.ungroup() }] : []),
      { label: tx('Flytt fram'), separator: !many && !Lm?.grp, onSelect: () => c.move(id, 1) },
      { label: tx('Flytt bak'), onSelect: () => c.move(id, -1) },
      ...(!many ? [{ label: tx('Til fremst'), onSelect: () => c.moveToEnd(id, 'front') }, { label: tx('Til bakerst'), onSelect: () => c.moveToEnd(id, 'back') }] : []),
      // bildelag: de vanligste bildehandlingene (som i Photoshops lagmeny)
      ...(Lm?.type === 'image' && !many ? [
        { label: tx('Bytt bilde'), separator: true, disabled: !!Lm.locked, onSelect: () => pickFile(id) },
        ...(Lm.src ? [
          { label: tx('Beskjær'), keys: 'C', disabled: !!Lm.locked, onSelect: () => c.ui({ tool: 'crop', tab: 'layer' }) },
          { label: tx('Speil'), disabled: !!Lm.locked, onSelect: () => c.patchL(id, { flipX: !Lm.flipX }) },
          { label: tx('Finjuster masken …'), disabled: !!Lm.locked, onSelect: () => c.openMaskEdit() },
        ] : []),
      ] : []),
      ...(Lm && !many ? [
        { label: Lm.hidden ? tx('Vis') : tx('Skjul'), onSelect: () => c.patchL(id, { hidden: !Lm.hidden }) },
        { label: Lm.locked ? tx('Lås opp') : tx('Lås'), onSelect: () => c.patchL(id, { locked: !Lm.locked }) },
      ] : []),
      { label: tx('Slett'), keys: 'Delete', onSelect: () => c.del() },
      ...edit,
      ...view,
    ]
  }
  const L = c.selL()
  const dm = L ? dims(L) : null
  const ids = c.selIds()
  const isMulti = !L && ids.length > 1
  const mLs = isMulti ? d.layers.filter((q) => ids.includes(q.id)) : []
  const mGrp = isMulti && !!mLs[0]?.grp && mLs.every((q) => q.grp === mLs[0]?.grp)
  let box: { left: number; top: number; w: number; h: number; rot: number; col: string; line: string } | null = null
  if (L && dm && !L.hidden) box = { left: (L.x - dm.w / 2) * sc, top: (L.y - dm.h / 2) * sc, w: dm.w * sc, h: dm.h * sc, rot: L.rot || 0, col: S.tool === 'crop' ? '#f5b82c' : S.tool === 'brush' ? '#ff5a36' : '#3d8bff', line: S.tool === 'crop' ? 'dashed' : 'solid' }
  if (isMulti) {
    const b = c.boundsOf(ids)
    box = { left: b.x0 * sc, top: b.y0 * sc, w: (b.x1 - b.x0) * sc, h: (b.y1 - b.y0) * sc, rot: 0, col: '#3d8bff', line: mGrp ? 'solid' : 'dashed' }
  }
  // berøringsskjerm: på et lite lag (under 72 px på skjermen) dekker sidehåndtakene nesten hele laget, så fingeren ikke
  // får tak i selve laget for å flytte det – da vises bare hjørnene (endrer størrelse) langs den korte siden. PC er uendret.
  const coarse = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches
  const singleHandles = !L || L.locked || S.tool === 'brush' ? [] : [
    H('corner', -1, -1, '0%', '0%', 'nwse-resize', 'Skaler'), H('corner', 1, -1, '100%', '0%', 'nesw-resize', 'Skaler'), H('corner', 1, 1, '100%', '100%', 'nwse-resize', 'Skaler'), H('corner', -1, 1, '0%', '100%', 'nesw-resize', 'Skaler'),
    H('edgeX', -1, 0, '0%', '50%', 'ew-resize', 'Bredde'), H('edgeX', 1, 0, '100%', '50%', 'ew-resize', 'Bredde'), H('edgeY', 0, -1, '50%', '0%', 'ns-resize', 'Høyde'), H('edgeY', 0, 1, '50%', '100%', 'ns-resize', 'Høyde'),
    ...(S.tool === 'crop' ? [] : [H('rot', 0, 0, '50%', '-26px', 'grab', 'Roter')]),
  ].filter((h) => !coarse || !box || (h.kind === 'edgeY' ? box.h >= 72 : h.kind === 'edgeX' ? box.w >= 72 : true))
  const multiHandles: [number, number, string, string, string][] = isMulti ? [[-1, -1, '0%', '0%', 'nwse-resize'], [1, -1, '100%', '0%', 'nesw-resize'], [1, 1, '100%', '100%', 'nwse-resize'], [-1, 1, '0%', '100%', 'nesw-resize'], [0, -1, '50%', '0%', 'ns-resize'], [1, 0, '100%', '50%', 'ew-resize'], [0, 1, '50%', '100%', 'ns-resize'], [-1, 0, '0%', '50%', 'ew-resize']] : []
  const down = (e: RPE, it: Interaction | null) => {
    if (!it) return
    e.preventDefault()
    track(e.pointerId, pt, it, c)
  }
  return (
    <section ref={stage} className={s.stage} tabIndex={0} aria-label={tx('Arbeidsflate')} data-focus-region=""
      onContextMenu={(e) => {
        // tom flate rundt bildet: samme meny som for et tomt område
        if (e.target !== stage.current) return
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY, id: null })
      }}
      onPointerDown={(e) => {
        if (e.target !== stage.current || e.button !== 0) return
        if (e.pointerType !== 'touch') e.preventDefault()
        const it = c.stageDown(pt(e), e.shiftKey || e.ctrlKey || e.metaKey, e.pointerType === 'touch')
        if (it) track(e.pointerId, pt, it, c)
      }}>
      <div ref={wrap} className={s.wrap} data-pd-wrap="1" style={{ width: d.w * sc, height: d.h * sc, cursor: nav.panning ? 'grabbing' : nav.space ? 'grab' : S.tool === 'brush' ? 'none' : S.tool === 'crop' ? 'move' : 'default' }}
        onContextMenu={(e) => {
          // høyreklikk: handlingene for laget under pekeren (velges), eller for arbeidsflaten
          e.preventDefault()
          const p = pt(e)
          // fra «⋯» på det valgte laget: menyen gjelder det valgte (ikke laget som tilfeldigvis ligger øverst der)
          const fromSel = (e.target as Element).closest?.('[data-pd-selbox]') && c.selL()
          // Shift+F10 / menytasten sender en hendelse midt på det valgte laget (useStageNav): menyen gjelder da det valgte,
          // også når et annet lag ligger over midtpunktet. Ekte høyreklikk bruker treffsjekken som før.
          const sel0 = e.nativeEvent.isTrusted ? null : c.selL()
          const fromKey = sel0 && hit({ layers: [sel0] }, p[0], p[1]) ? sel0 : null
          const hitL = fromSel ? c.selL() : fromKey ?? (c.s.doc && !c.s.doc.batch ? hit(c.s.doc, p[0], p[1]) : null)
          // høyreklikk på ett av flere valgte lag: menyen gjelder alle (Kopier, Grupper, Slett …)
          if (hitL && !(c.s.multi.length > 1 && c.s.multi.includes(hitL.id))) c.ui({ sel: hitL.id, multi: [] })
          setMenu({ x: e.clientX, y: e.clientY, id: hitL?.id ?? null })
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.preventDefault()
          down(e, c.wrapDown(pt(e), e.shiftKey || e.ctrlKey || e.metaKey, e.altKey))
        }}
        onPointerMove={(e) => S.tool === 'brush' && c.ui({ brushXY: pt(e) })}
        onPointerLeave={() => S.brushXY && c.ui({ brushXY: null })}
        onDoubleClick={(e) => {
          const p = pt(e)
          const hitL = c.s.doc ? hit(c.s.doc, p[0], p[1]) : null
          if (!hitL) return
          if (hitL.type === 'text') {
            // tekst: redigeres direkte der den står (panelet er fortsatt et alternativ)
            c.ui({ sel: hitL.id, multi: [] })
            const wr = wrap.current?.getBoundingClientRect()
            if (wr) setInline({ id: hitL.id, left: wr.left, top: wr.top })
          } else if (hitL.type === 'image') c.ui({ sel: hitL.id, multi: [], tool: S.tool === 'crop' ? 'move' : 'crop', tab: 'layer' })
        }}>
        <canvas ref={canvas} width={10} height={10} className={s.canvas} data-ml-artboard="" />
        {inlineEd}
        {d.bleed && <div className={s.safe} style={{ inset: BLEED * sc }} />}
        {S.guides?.lines.map(([x1, y1, x2, y2], i) => (
          <div key={`gl${i}`} className={s.guide} style={{ left: Math.min(x1, x2) * sc, top: Math.min(y1, y2) * sc, width: x1 === x2 ? 1 : Math.abs(x2 - x1) * sc, height: y1 === y2 ? 1 : Math.abs(y2 - y1) * sc }} />
        ))}
        {S.guides?.marks.map(([x1, y1, x2, y2, g], i) => {
          const v = x1 === x2
          return (
            <div key={`gm${i}`}>
              <div className={s.guide} style={{ left: Math.min(x1, x2) * sc, top: Math.min(y1, y2) * sc, width: v ? 1 : Math.abs(x2 - x1) * sc, height: v ? Math.abs(y2 - y1) * sc : 1 }} />
              <span className={s.guideLabel} style={{ left: ((x1 + x2) / 2) * sc, top: ((y1 + y2) / 2) * sc }}>{g}</span>
            </div>
          )
        })}
        {box && (
          <div className={s.selBox} data-pd-selbox="" style={{ left: box.left, top: box.top, width: box.w, height: box.h, transform: `rotate(${box.rot}deg)`, outline: `1.5px ${box.line} ${box.col}` }}>
            {/* berøringsskjerm: handlingene for det valgte laget (samme meny som høyreklikk) */}
            <MoreButton at="center" className={s.selMore} />
            {singleHandles.map((h) => (
              <button key={`${h.kind}${h.left}${h.top}`} type="button" data-pd-handle={`${h.kind}${h.sx}${h.sy}`} aria-label={tx(h.label)} className={h.kind === 'rot' ? s.handleRot : s.handle} style={{ left: h.left, top: h.top, cursor: h.cursor, borderColor: box?.col }}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  down(e, c.handleDown(h.kind, h.sx, h.sy))
                }} />
            ))}
            {multiHandles.map(([sx, sy, left, top, cur]) => (
              <button key={`${left}${top}`} type="button" aria-label={tx(sx && sy ? 'Skaler alle' : 'Strekk')} className={s.handle} style={{ left, top, cursor: cur, borderColor: box?.col }}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  down(e, c.groupScaleDown(sx, sy))
                }} />
            ))}
          </div>
        )}
        {d.layers.filter((q): q is Extract<PdLayer, { type: 'fx' }> => q.type === 'fx' && !q.hidden && !q.locked).map((q) => {
          const on = q.id === S.sel
          return (
            <div key={`pin${q.id}`} className={s.pin} style={{ left: `${(q.x / d.w) * 100}%`, top: `${(q.y / d.h) * 100}%` }}>
              <button type="button" className={on ? s.pinOn : s.pinBtn} title={tx('Dra for å flytte effekten')} aria-label={tx('Flytt effekt')} onPointerDown={(e) => {
                if (e.button !== 0) return
                e.stopPropagation()
                down(e, c.fxPinDown(q.id, pt(e)))
              }}>✦</button>
              {on && <button type="button" className={s.pinDel} title={tx('Fjern effekt')} aria-label={tx('Fjern effekt')} onPointerDown={(e) => {
                e.preventDefault()
                e.stopPropagation()
                c.delLayer(q.id)
              }}>×</button>}
            </div>
          )
        })}
        {/* midtpunktet i bakgrunnsgradienten: dra for å flytte (samme posisjon som «Midtstill» nullstiller) */}
        {(() => {
          const f = c.fillOf(d)
          if (S.tool === 'brush' || f.mode === 'none' || f.mode === 'solid' || f.off) return null
          const fx = f.x ?? 0.5
          const fy = f.y ?? 0.5
          // hjørnetypene: håndtaket sitter på hjørnepunktet (vinkelen), og posisjonen flytter det
          const cn = f.mode === 'corner' || f.mode === 'conicCorner'
          const ar = ((f.angle ?? 135) * Math.PI) / 180
          const hx = fx + (cn ? 0.5 * Math.sin(ar) : 0)
          const hy = fy - (cn ? 0.5 * Math.cos(ar) : 0)
          return (
            <div className={s.pin} style={{ left: `${Math.max(0, Math.min(1, hx)) * 100}%`, top: `${Math.max(0, Math.min(1, hy)) * 100}%` }}>
              <button type="button" className={s.pinBtn} data-pd-fillpin="" title={tx('Dra for å flytte bakgrunnsgradienten')} aria-label={tx('Flytt bakgrunnsgradienten')} onPointerDown={(e) => {
                if (e.button !== 0) return
                e.preventDefault()
                e.stopPropagation()
                const p0 = pt(e)
                const move = (ev: PointerEvent) => {
                  const p = pt(ev)
                  const r = (v: number) => Math.round(Math.max(-0.5, Math.min(1.5, v)) * 1000) / 1000
                  c.putFill({ x: r(fx + (p[0] - p0[0]) / d.w), y: r(fy + (p[1] - p0[1]) / d.h) })
                }
                const up = () => {
                  window.removeEventListener('pointermove', move)
                  window.removeEventListener('pointerup', up)
                  window.removeEventListener('pointercancel', up)
                }
                window.addEventListener('pointermove', move)
                window.addEventListener('pointerup', up)
                window.addEventListener('pointercancel', up)
              }}>◎</button>
            </div>
          )
        })()}
        {S.tool === 'brush' && S.brushXY && <div className={s.brush} style={{ left: S.brushXY[0] * sc, top: S.brushXY[1] * sc, width: S.brush.size * sc, height: S.brush.size * sc }} />}
        {mLs.map((q) => {
          const m = dims(q)
          return <div key={`mb${q.id}`} className={s.multiBox} style={{ left: (q.x - m.w / 2) * sc, top: (q.y - m.h / 2) * sc, width: m.w * sc, height: m.h * sc, transform: `rotate(${q.rot || 0}deg)` }} />
        })}
        {S.marq && <div className={s.marq} style={{ left: Math.min(S.marq[0], S.marq[2]) * sc, top: Math.min(S.marq[1], S.marq[3]) * sc, width: Math.abs(S.marq[2] - S.marq[0]) * sc, height: Math.abs(S.marq[3] - S.marq[1]) * sc }} />}
      </div>
      {!S.narrow && (
        <div ref={tips} className={s.tips} data-pd-tips="">
          {(['Klikk: velg et lag', 'Dobbeltklikk på et bilde: beskjær', 'Shift-klikk: velg flere lag, og flytt eller skaler dem sammen', 'Dra: flytt (Alt + dra: lag en kopi)', 'Hjørner: endre størrelse (Shift endrer forholdet)', 'Piltaster: finjuster (Shift = 10 px)', 'Delete: slett · ⌘D: dupliser · ⌘Z: angre', 'Slipp et bilde her for å legge det til', '◎: dra for å flytte bakgrunnsgradienten'] as const).map((x) => <span key={x}>{osKeys(tx(x))}</span>)}
        </div>
      )}
      {S.dragOver && <div className={s.dropOv}>{tx('Slipp bildet her')}</div>}
      {S.busy && S.busy !== 'exp' && (
        <div className={s.busy} role="status">
          <span>{tx(S.busy === 'model' ? (S.pct > 0 ? 'Laster ned AI-modell …' : 'Starter AI-modellen …') : S.busy === 'run' ? 'Klipper ut motivet …' : 'Åpner …')}</span>
          {S.busy === 'model' && S.pct > 0 && <span className={s.dimSm}>{S.pct} %</span>}
          {(S.busy === 'model' || S.busy === 'run') && <button type="button" className={s.smallBtn} data-pd-ai-cancel="" onClick={() => c.cancelAi()}>{tx('Avbryt')}</button>}
        </div>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} label={tx('Lagmeny')} onClose={() => setMenu(null)} items={menuItems(menu.id)} />}
    </section>
  )
}

