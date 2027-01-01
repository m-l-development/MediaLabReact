'use no memo'
// Komponentene leser fra kontrolleren (c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import InlineTextEditor from '../../components/text/InlineTextEditor'
import { typoOf } from '../../components/text/typo'
import { TRSTD, type ExpState, type Insp, type MotionController, type MState, type PauseState, realFullscreen } from './controller'
import { audioDur, contentDur, exportSize, fmtT, layout, totalDur, type Project } from './engine/model'
import { pauseSum } from './engine/pauses'
import { FullBar } from './FullBar'
import { MoreButton } from '../../shared/ui/MoreButton'
import { clipFields, collapse, musicFields, ovFields, projectFields, subFields, textFields, type Field } from './fields'
import { AdvEffects, AdvExport, AdvKeys, AdvNote, AdvSpeed, AdvText, AdvTiming, ExpRange } from './Advanced'
import { LeftPanel } from './Panels'
import { useEffect, useRef, type ReactNode } from 'react'
import { Fields } from './Props'
import type { Phrase, Tx } from './texts'
import type { ToolId } from '../../domain/tool'

export type SendTo = { image: { id: ToolId; label: string }[]; video: { id: ToolId; label: string }[]; audio: { id: ToolId; label: string }[] }
import { Timeline } from './Timeline'
import { WorkspaceBackdrop } from '../../shared/ui/WorkspaceBackdrop'
import { Icon, type IconName } from '../../shared/ui/Icon'
import s from './MotionDesign.module.css'

interface Act { l: Phrase; click: () => void; danger?: boolean }

function propsOf(c: MotionController, S: MState, p: Project): { title: Phrase; tv?: Record<string, number>; note: Phrase; raw?: boolean; fields: Field[]; actions: Act[] } {
  const T = totalDur(p)
  const sel = c.selItem()
  const look: Act[] = [{ l: 'Kopier farge og lyd', click: () => c.copyLook() }]
  if (S.hasLook) look.push({ l: 'Lim inn farge', click: () => c.pasteLook('col') })
  if (S.hasLook?.aud) look.push({ l: 'Lim inn lyd', click: () => c.pasteLook('aud') })
  let r: { title: Phrase; tv?: Record<string, number>; note: Phrase; raw?: boolean; fields: Field[]; actions: Act[] }
  if (S.multi.length > 1) {
    const a: Act[] = [{ l: 'Kopier', click: () => c.copySel() }]
    if (S.hasLook) a.push({ l: 'Lim inn farge', click: () => c.pasteLook('col') })
    if (S.hasLook?.aud) a.push({ l: 'Lim inn lyd', click: () => c.pasteLook('aud') })
    a.push({ l: 'Slett alle', click: () => c.delSel(), danger: true }, { l: 'Fjern valg', click: () => c.set({ sel: null, multi: [] }) })
    r = { title: '{n} valgt', tv: { n: S.multi.length }, note: 'Shift-klikk for å legge til eller fjerne fra utvalget.', fields: [], actions: a }
  } else if (sel?.type === 'clip') {
    const it = sel.it as Project['clips'][number]
    const idx = p.clips.findIndex((x) => x.id === it.id)
    r = {
      title: it.kind === 'video' ? 'Videoklipp' : it.kind === 'image' ? 'Bilde' : 'Fargeflate', note: '', fields: clipFields(c, p, it, layout(p)[idx], idx),
      actions: [{ l: 'Del ved spillehodet', click: () => c.split() }, ...(it.kind === 'video' ? [{ l: 'Frys bilde', click: () => void c.freeze() }] : []), { l: 'Bytt media', click: () => c.set({ tab: 'media', replaceFor: it.id }) }, ...(it.kind === 'image' && it.media && c.canIsolate ? [{ l: 'Isoler motiv …' as const, click: () => void c.isolateItem(it.id, it.media as string) }] : []), ...look, { l: 'Dupliser', click: () => c.dupSel() }, { l: '← Flytt', click: () => c.moveClip(-1) }, { l: 'Flytt →', click: () => c.moveClip(1) }, { l: 'Slett', click: () => c.delSel(), danger: true }],
    }
  } else if (sel?.type === 'text') {
    const it = sel.it as Project['texts'][number]
    r = {
      title: 'Tekst', note: '', fields: textFields(c, it),
      actions: [{ l: 'Flytt til spillehodet', click: () => c.patch('text', it.id, { start: c.t }) }, { l: 'Del ved spillehodet', click: () => c.split() }, { l: 'Dupliser', click: () => c.dupSel() }, { l: 'Legg øverst', click: () => c.setProj((q) => ({ ...q, texts: [...q.texts.filter((x) => x.id !== it.id), it] })) }, { l: 'Slett', click: () => c.delSel(), danger: true }],
    }
  } else if (sel?.type === 'ov') {
    const it = sel.it as Project['ov'][number]
    const PO = (o: Partial<Project['ov'][number]>) => c.patch('ov', it.id, o)
    r = {
      title: it.kind === 'video' ? 'Overlegg · video' : 'Overlegg · bilde', note: '', fields: ovFields(c, p, it),
      actions: [...(it.kind === 'image' && it.media && c.canIsolate ? [{ l: 'Isoler motiv …' as const, click: () => void c.isolateItem(it.id, it.media as string) }] : []), { l: 'Midtstill', click: () => PO({ x: 0.5, y: 0.5 }) }, { l: 'Fyll bildet', click: () => PO({ x: 0.5, y: 0.5, scale: 1, radius: 0, shadow: false, rot: 0 }) }, { l: 'Flytt til spillehodet', click: () => PO({ start: c.t }) }, ...look, { l: 'Dupliser', click: () => c.dupSel() }, { l: 'Slett', click: () => c.delSel(), danger: true }],
    }
  } else if (sel?.type === 'music') {
    const it = sel.it as Project['music'][number]
    r = {
      title: 'Musikk', note: it.name, raw: true, fields: musicFields(c, it),
      actions: [{ l: 'Flytt til spillehodet', click: () => c.patch('music', it.id, { start: c.t }) }, { l: 'Del ved spillehodet', click: () => c.split() }, { l: 'Markører på takten', click: () => void c.beatMarkers(it) }, { l: 'Slett', click: () => c.delSel(), danger: true }],
    }
  } else if (sel?.type === 'sub') {
    r = { title: 'Undertekst', note: '', fields: subFields(c, sel.it as Project['subs'][number]), actions: [{ l: 'Dupliser', click: () => c.dupSel() }, { l: 'Slett', click: () => c.delSel(), danger: true }] }
  } else {
    r = { title: 'Prosjekt', note: 'Velg et klipp, en tekst eller et lydspor for å endre det. Dra filer rett inn i vinduet for å legge dem til.', fields: projectFields(c, p, T), actions: [{ l: 'Legg til markør', click: () => c.addMarker() }] }
  }
  const sl = c.selList()
  const linked = sl.some((x) => {
    const arr = p[({ clip: 'clips', text: 'texts', sub: 'subs', music: 'music', ov: 'ov' } as const)[x.type]] as { id: string; link?: string }[]
    return !!arr.find((y) => y.id === x.id)?.link
  })
  if (sl.length > 1) r.actions.splice(1, 0, { l: 'Koble sammen', click: () => c.linkSel() })
  if (linked) r.actions.splice(Math.max(0, r.actions.length - 1), 0, { l: 'Koble fra', click: () => c.unlinkSel() })
  return r
}

/** Handlinger med pil i teksten: pilen er ikonet, og teksten sier hva som skjer. */
const ACT_TEXT: Record<string, Phrase | undefined> = { '← Flytt': 'Tidligere', 'Flytt →': 'Senere' }

/** Ikon foran handlingene i inspektøren (samme strekfamilie som resten av appen). */
const ACT_ICON: Record<string, IconName | undefined> = {
  'Del ved spillehodet': 'cut', Slett: 'trash', Dupliser: 'duplicate', 'Bytt media': 'swap', 'Isoler motiv …': 'subject', 'Kopier farge og lyd': 'copy',
  '← Flytt': 'left', 'Flytt →': 'right', 'Legg til markør': 'marker', 'Koble sammen': 'link', 'Koble fra': 'unlink', 'Flytt til spillehodet': 'playhead', 'Markører på takten': 'marker',
}

/* ---------- Avansert: kategorier i inspektøren ---------- */

const INSP: Record<Insp, Phrase> = { clip: 'Klipp', fx: 'Effekter', anim: 'Animasjon', speed: 'Hastighet', audio: 'Lyd' }
/** Seksjoner i feltlisten som hører til Effekter og Lyd; resten er Klipp. «Hastighet» har eget panel i Avansert. */
const FX_HEADS = new Set<string>(['Farge og lys', 'Farge', 'RGB-kurver', 'Grønnskjerm', 'Beskjær'])
const AUDIO_HEADS = new Set<string>(['Lyd', 'Lydtoning'])
/** Felt som tidsinspektøren i Avansert alt viser (start og varighet på tidslinjen). */
const TIME_DUPS = new Set<string>(['Varighet (s)', 'Start på tidslinjen (s)', 'Start (s)', 'Slutt (s)'])
/** Handlinger som tidsinspektøren i Avansert alt har. */
const ACT_DUPS = new Set<string>(['Del ved spillehodet', 'Slett', '← Flytt', 'Flytt →'])

/** Kategoriene for valgt element i Avansert (tom liste = ingen faner: musikk, undertekst, flere valgt, prosjekt). */
function inspTabs(S: MState, p: Project): Insp[] {
  const sel = S.sel
  if (!S.adv || !sel || S.multi.length > 1) return []
  if (sel.type === 'text') return p.texts.some((x) => x.id === sel.id) ? ['clip', 'anim'] : []
  if (sel.type !== 'clip' && sel.type !== 'ov') return []
  const it = (sel.type === 'clip' ? p.clips : p.ov).find((x) => x.id === sel.id)
  if (!it) return []
  return it.kind === 'video' ? ['clip', 'fx', 'anim', 'speed', 'audio'] : ['clip', 'fx', 'anim']
}

/** Feltene fordelt på kategori (Avansert): uten duplikater av tidsinspektøren og hastighetspanelet. */
function fieldsByCat(fields: Field[], adv: boolean): { f: Field; cat: Insp | null }[] {
  const out: { f: Field; cat: Insp | null }[] = []
  let cat: Insp | null = 'clip'
  for (const f of fields) {
    if (f.k === 'head') cat = adv && f.label === 'Hastighet' ? null : FX_HEADS.has(f.label) ? 'fx' : AUDIO_HEADS.has(f.label) ? 'audio' : 'clip'
    if (!adv) {
      out.push({ f, cat: 'clip' })
      continue
    }
    if (cat === null || (f.k === 'num' && TIME_DUPS.has(f.label))) continue
    out.push({ f, cat })
  }
  return out
}

/** Fokus inn i dialogen, Tab holdes inne, Escape lukker (når det er lov), og fokus tilbake dit det var ved lukking. */
function Modal({ label, onEsc, onBack, wide, z, children, data }: { label: string; onEsc: () => void; onBack?: () => void; wide?: boolean; z?: number; children: ReactNode; data?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const esc = useRef(onEsc)
  useEffect(() => {
    esc.current = onEsc
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null
    el.focus()
    const list = () => [...el.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')]
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        esc.current()
      } else if (e.key === 'Tab') {
        const f = list()
        if (!f.length) return
        const a = f[0] as HTMLElement
        const b = f[f.length - 1] as HTMLElement
        const at = document.activeElement
        if (e.shiftKey && (at === a || at === el)) {
          e.preventDefault()
          b.focus()
        } else if (!e.shiftKey && (at === b || !el.contains(at))) {
          e.preventDefault()
          a.focus()
        }
      }
    }
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      if (prev?.isConnected) prev.focus()
    }
  }, [])
  return (
    <div className={s.modalBack} style={z ? { zIndex: z } : undefined} onClick={onBack ? (e) => e.target === e.currentTarget && onBack() : undefined}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`${s.modal} ${wide ? s.modalWide : ''}`} data-md-dialog={data}>
        {children}
      </div>
    </div>
  )
}

/** Høyreklikkmenyen: første valg får fokus, piltastene flytter, Escape og Tab lukker. */
function CtxMenu({ c, S, tx }: { c: MotionController; S: MState; tx: Tx }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [])
  const m = S.menu
  if (!m) return null
  const close = () => c.set({ menu: null })
  return (
    <>
      <div className={s.menuBack} onPointerDown={(e) => {
        e.preventDefault()
        close()
      }} onContextMenu={(e) => {
        e.preventDefault()
        close()
      }} />
      <div ref={ref} role="menu" className={s.ctxMenu} style={{ left: m.x, top: m.y }}
        onKeyDown={(e) => {
          const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
          const i = items.indexOf(document.activeElement as HTMLElement)
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            e.stopPropagation()
            const n = items.length
            items[(i + (e.key === 'ArrowDown' ? 1 : n - 1) + n) % n]?.focus()
          } else if (e.key === 'Escape' || e.key === 'Tab') {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
        }}>
        {m.items.map((it, i) => (it === 'sep'
          ? <div key={i} className={s.menuSep} role="separator" />
          : <button key={i} type="button" role="menuitem" className={s.menuItem} style={{ color: it.danger ? 'var(--color-danger)' : undefined }} onClick={it.click}><span>{tx(it.l)}</span><span className={s.menuKey}>{it.k}</span></button>))}
      </div>
    </>
  )
}

const EXP: [ExpState['q'], Phrase, '1080' | '4k'][] =[['1080-30', '1080p · 30 fps', '1080'], ['1080-60', '1080p · 60 fps', '1080'], ['4k-30', '4K · 30 fps', '4k'], ['4k-60', '4K · 60 fps', '4k']]
/** Lengden på alt innholdet, uten prosjektvarigheten: for lydfilen teller også lydspor som er lengre enn bildene. */
const fullLen = (p: Project, kind: ExpState['kind']) => (kind === 'audio' ? audioDur({ ...p, dur: null }) : contentDur(p))
const AUD: [ExpState['af'], Phrase, Phrase][] = [['speech', 'Tale (M4A)', 'mono, liten fil'], ['music', 'Musikk (M4A)', 'stereo, bedre kvalitet'], ['wav', 'WAV', 'ukomprimert, stor fil']]

export function Editor({ c, S, p, tx, onShared, onLogoCloud, folders, sendTo }: { c: MotionController; S: MState; p: Project; tx: Tx; onShared: () => void; onLogoCloud: () => void; folders: boolean ; sendTo?: SendTo }) {
  const T = totalDur(p)
  const narrow = S.narrow
  const wide = !narrow && S.vw >= 1280
  // smal skjerm: «Legg til» lukket (bare fanene), så videoen får plassen
  const shut = narrow && S.panelShut && S.drawer !== 'r'
  const port = p.h > p.w * 1.05
  const pr = propsOf(c, S, p)
  // Avansert: kategorier for valgt element; feltene og handlingene uten det tidsinspektøren og panelene alt viser
  const tabs = inspTabs(S, p)
  const cur: Insp | null = tabs.length ? (tabs.includes(S.insp) ? S.insp : 'clip') : null
  const timing = S.adv && !!S.sel && S.multi.length <= 1
  const byCat = fieldsByCat(pr.fields, S.adv)
  const fields = collapse(byCat.filter((x) => (cur ? x.cat === cur : true)).map((x) => x.f), cur === 'audio' ? { Lyd: true, Lydtoning: true, ...S.secOpen } : S.secOpen)
  const actions = timing ? pr.actions.filter((a) => !ACT_DUPS.has(a.l)) : pr.actions
  const E = S.exp
  const F = S.folder
  const ghost = S.trDrag ?? S.medDrag
  const ghostSub: Record<string, Phrase> = { clip: 'Sett inn i videosporet', ov: 'Overlegg', stage: 'Overlegg ved spillehodet', music: 'Lydspor' }
  const tabKey = (e: React.KeyboardEvent) => {
    if (!cur || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const i = tabs.indexOf(cur)
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length
    const k = tabs[n] as Insp
    c.set({ insp: k })
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-md-insp-tab="${k}"]`)?.focus())
  }
  return (
    <div ref={c.bind('root')} className={`${s.editor} ${narrow ? s.editorNarrow : ''}`} data-md-editor="1" data-ml-workspace="pro"
      onDragOver={(e) => {
        if (![...(e.dataTransfer.types || [])].includes('Files')) return
        e.preventDefault()
        if (!S.dragOver) c.set({ dragOver: true })
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        c.set({ dragOver: false })
      }}
      onDrop={(e) => {
        e.preventDefault()
        c.set({ dragOver: false })
        const fs = [...(e.dataTransfer.files || [])]
        if (fs.length) void c.addFiles(fs, 'drop')
      }}>
      <WorkspaceBackdrop of={p.id} />
      <header className={s.bar}>
        <button type="button" className={`${s.barBtn} ${s.back}`} onClick={() => void c.leave()}><Icon name="back" size={16} /><span>{tx('Prosjekter')}</span></button>
        <input className={s.name} value={p.name} aria-label={tx('Prosjektnavn')} onChange={(e) => {
          const v = e.target.value.slice(0, 120)
          c.setProj((q) => ({ ...q, name: v }), true, 'name')
        }} />
        <span className={s.dim}>{p.w} × {p.h}</span>
        <span className={s.flex} />
        <span className={`${s.saved} ${S.saved === 'Ikke lagret' ? s.savedWarn : ''}`} role="status">{S.saved ? tx(S.saved) : ''}</span>
        {!S.autosave && <button type="button" className={s.barBtn} data-bar-save="" title={tx('Lagre i nettleseren (Ctrl+S)')} onClick={() => void c.saveBrowser()}>{tx('Lagre')}</button>}
        <span data-autosave-row="" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'nowrap' }}>
          <button type="button" className={s.auto} role="switch" aria-checked={S.autosave} title={tx('Lagre endringer automatisk i nettleseren')} onClick={() => c.toggleAutosave()}>
            <span className={s.autoTrack}><span className={s.autoKnob} /></span><span>{tx('Autolagring')}</span>
          </button>
          <button type="button" className={s.auto} role="switch" aria-checked={S.adv} data-adv-toggle="" title={tx('Avanserte verktøy for klipp: fargekorrigering og mer. Standardvisningen er uendret når dette er av.')} onClick={() => c.toggleAdv()}>
            <span className={s.autoTrack}><span className={s.autoKnob} /></span><span>{tx('Avansert modus')}</span>
          </button>
        </span>
        <span style={{ display: 'flex', gap: 4 }}>
          <button type="button" className={s.barRound} title={tx('Angre (Ctrl+Z)')} aria-label={tx('Angre')} disabled={!c.canUndo} onClick={() => c.undo()}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
          </button>
          <button type="button" className={s.barRound} title={tx('Gjør om (Ctrl+Shift+Z)')} aria-label={tx('Gjør om')} disabled={!c.canRedo} onClick={() => c.redo()}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
          </button>
        </span>
        <button type="button" className={`${s.barBtn} ${s.folderBtn}`} title={tx('Prosjektmappe på PC-en: videoer og filer lagres der, ikke i nettleseren')} onClick={() => c.openFolderDlg()}>{F?.folder && <Icon name="folder" size={16} />}{F?.folder || tx('Prosjektmappe')}</button>
        <button type="button" className={s.barBtn} title={tx('Last ned hele prosjektet med filer (Ctrl+Shift+S)')} disabled={S.packing} onClick={() => void c.saveFile()}>{tx(S.packing ? 'Lager fil …' : 'Lagre prosjektfil')}</button>
        <button type="button" className={s.exportBtn} onClick={() => c.openExport()}>{tx('Eksporter')}</button>
      </header>

      <div className={s.grid} style={{ gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'clamp(190px, 21vw, 290px) minmax(0, 1fr) clamp(210px, 23vw, 310px)', gridTemplateRows: !narrow ? 'minmax(0, 1fr)' : shut ? 'minmax(0, 1fr) auto' : 'minmax(150px, 30dvh) minmax(0, 1fr)' }} data-md-shut={shut ? '' : undefined}>
        <aside className={`${s.aside} ${s.asideL}`} style={{ order: narrow ? 2 : 1, display: !narrow || S.drawer !== 'r' ? 'flex' : 'none' }}>
          <LeftPanel c={c} S={S} p={p} tx={tx} onShared={onShared} onLogoCloud={onLogoCloud} />
        </aside>
        <section className={s.center} style={{ order: narrow ? 1 : 2 }}>
          <div ref={c.bind('stage')} className={s.stage} style={{ padding: S.full ? 0 : port ? 8 : 16 }} data-md-full={S.full ? '' : undefined} data-md-immersive={S.immersive ? '' : undefined} tabIndex={0} aria-label={tx('Forhåndsvisning')} data-focus-region="" onKeyDown={(e) => c.menuKey(e, 'preview')}>
            <canvas ref={c.bind('canvas')} className={s.canvas} data-md-canvas="1" data-ml-artboard="" width={S.pv.cw} height={S.pv.ch} style={{ width: S.pv.w, height: S.pv.h }}
              onPointerDown={(e) => (S.full ? e.button === 0 && c.togglePlay() : c.canvasDown(e))} onContextMenu={(e) => (S.full ? e.preventDefault() : c.canvasCtx(e))} onDoubleClick={(e) => (S.full ? c.toggleFull() : c.canvasDbl(e))} onPointerMove={(e) => !S.full && c.canvasMove(e)} />
            {S.inlineText && !S.full ? <MotionInline c={c} id={S.inlineText} /> : null}
            {S.dragOver && <div className={s.drop}>{tx('Slipp filene for å legge dem til')}</div>}
            {S.full && <FullBar c={c} T={T} playing={S.playing} tx={tx} />}
            {!S.full && <MoreButton className={s.pvMore} label={tx('Handlinger for forhåndsvisningen')} onOpen={() => c.touchMenu('preview')} />}
          </div>
          <div className={s.transport}>
            <button type="button" className={s.barRound} title={tx('Til start (Home)')} aria-label={tx('Til start')} onClick={() => c.seek(0)}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="3" height="16" /><path d="M20 4v16L8 12z" /></svg>
            </button>
            <button type="button" className={s.play} title={tx('Spill av / pause (mellomrom)')} aria-label={tx(S.playing ? 'Pause' : 'Spill av')} onClick={() => c.togglePlay()}>
              {S.playing
                ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
                : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z" /></svg>}
            </button>
            <span ref={c.bind('time')} className={s.time} data-md-time="1">{fmtT(S.t)} / {fmtT(T)}</span>
            {/* berøringsskjerm: handlingene for valgt klipp (eller tidslinjen), samme meny som høyreklikk i tidslinjen */}
            <MoreButton label={tx('Handlinger for tidslinjen')} onOpen={() => c.touchMenu('timeline')} />
            <button type="button" className={s.barRound} data-md-fullscreen="" title={tx(realFullscreen() ? 'Fullskjerm (F) – Escape avslutter' : 'Fyll skjermen (Safari på iPhone har ikke ekte fullskjerm for nettsider)')} aria-label={tx(realFullscreen() ? 'Fullskjerm' : 'Fyll skjermen')} onClick={() => c.toggleFull()}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
            </button>
            {narrow && (
              <>
                <button type="button" className={`${s.barBtn} ${s.tBtn} ${s.drawer}`} aria-pressed={S.drawer !== 'r' && !shut} onClick={() => c.set(S.drawer !== 'r' && !shut ? { panelShut: true } : { drawer: 'l' })}>{tx('Legg til')}</button>
                <button type="button" className={`${s.barBtn} ${s.tBtn} ${s.drawer}`} aria-pressed={S.drawer === 'r'} onClick={() => c.set({ drawer: 'r' })}>{tx('Egenskaper')}</button>
              </>
            )}
            <button type="button" className={`${s.barBtn} ${s.tBtn}`} title={tx('Del ved spillehodet (S)')} aria-label={tx('Del ved spillehodet')} onClick={() => c.split()}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12" /></svg>
              {wide && <span>{tx('Del')}</span>}
            </button>
            <button type="button" className={`${s.barBtn} ${s.tBtn}`} title={tx('Markør ved spillehodet (M). Dobbeltklikk på en markør for å fjerne den.')} aria-label={tx(c.markerAt(S.t) ? 'Fjern markør' : 'Markør')} onClick={() => c.toggleMarker()}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="M12 2l10 10-10 10L2 12z" /></svg>
              {wide && <span>{tx(c.markerAt(S.t) ? 'Fjern markør' : 'Markør')}</span>}
            </button>
            <span className={s.flex} />
            {wide && <span className={s.keys}>{tx('Mellomrom: spill av · S: del · M: markør · Ctrl+C/V: kopier/lim inn · Delete: slett')}</span>}
          </div>
        </section>
        <aside className={`${s.aside} ${s.asideR}`} data-md-props="1" style={{ order: 3, display: !narrow || S.drawer === 'r' ? 'flex' : 'none' }}>
          <div className={s.propHead}>
            <span className={s.propTitle}>{tx(pr.title, pr.tv)}</span>
            {S.sel && <button type="button" className={s.linkBtn} onClick={() => c.set({ sel: null, replaceFor: null })}>{tx('Fjern valg')}</button>}
          </div>
          {cur && (
            <div className={s.inspTabs} role="tablist" aria-label={tx('Kategori')} data-md-insp="" onKeyDown={tabKey}>
              {tabs.map((k) => (
                <button key={k} type="button" role="tab" id={`md-insp-${k}`} aria-controls="md-insp-panel" aria-selected={cur === k} tabIndex={cur === k ? 0 : -1}
                  className={s.inspTab} data-md-insp-tab={k} onClick={() => c.set({ insp: k })}>{tx(k === 'clip' && S.sel?.type === 'text' ? 'Tekst' : INSP[k])}</button>
              ))}
            </div>
          )}
          <div className={s.inspPanel} id={cur ? 'md-insp-panel' : undefined} role={cur ? 'tabpanel' : undefined} aria-labelledby={cur ? `md-insp-${cur}` : undefined} data-md-insp-panel={cur ?? ''}>
            {(!cur || cur === 'clip') && (
              <>
                {timing && <AdvTiming c={c} S={S} p={p} tx={tx} />}
                <AdvText c={c} S={S} p={p} tx={tx} />
                <AdvNote S={S} p={p} tx={tx} />
                {actions.length > 0 && (
                  <div className={s.acts}>
                    {actions.map((a) => <button key={a.l} type="button" className={`${s.act} ${a.danger ? s.danger : ''}`} aria-label={ACT_TEXT[a.l] ? tx(a.l) : undefined} onClick={a.click}>{ACT_ICON[a.l] && <Icon name={ACT_ICON[a.l] as IconName} size={16} />}{tx(ACT_TEXT[a.l] ?? a.l)}</button>)}
                  </div>
                )}
                {pr.note && <span className={s.note} style={{ fontSize: 12, lineHeight: 1.55 }}>{pr.raw ? pr.note : tx(pr.note)}</span>}
              </>
            )}
            {cur === 'fx' && <AdvEffects c={c} S={S} p={p} tx={tx} />}
            {cur === 'anim' && <AdvKeys c={c} S={S} p={p} tx={tx} />}
            {cur === 'speed' && <AdvSpeed c={c} S={S} p={p} tx={tx} />}
            {cur === 'fx' && fields.length > 0 && <span className={s.binHead}>{tx('Fargekorrigering')}</span>}
            {cur === 'audio' && <span className={s.hint}>{tx('Lyden i dette klippet. Lydsporene (A1, A2 …) demper du med høyttalerknappen foran sporet i tidslinjen.')}</span>}
            {(cur !== 'anim' && cur !== 'speed') && <Fields fields={fields} c={c} tx={tx} />}
          </div>
        </aside>
      </div>

      {/* skillet over tidslinjen: dra (eller piltastene) for å endre høyden; dobbeltklikk = standard */}
      {!narrow && <div className={s.tlResize} role="separator" aria-orientation="horizontal" aria-label={tx('Tidslinjens høyde')} title={tx('Dra for å endre tidslinjens høyde. Dobbeltklikk for standard.')} tabIndex={0} data-md-tl-resize=""
        onDoubleClick={() => c.setTlH(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          e.stopPropagation()
          const h = (e.currentTarget.nextElementSibling as HTMLElement | null)?.getBoundingClientRect().height ?? 240
          c.setTlH(h + (e.key === 'ArrowUp' ? 24 : -24))
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.preventDefault()
          const y0 = e.clientY
          const h0 = (e.currentTarget.nextElementSibling as HTMLElement | null)?.getBoundingClientRect().height ?? 240
          const mv = (ev: PointerEvent) => c.setTlH(h0 + (y0 - ev.clientY))
          const up = () => window.removeEventListener('pointermove', mv)
          window.addEventListener('pointermove', mv)
          window.addEventListener('pointerup', up, { once: true })
        }} />}
      <Timeline c={c} S={S} p={p} tx={tx} maxH={S.tlH ? `${S.tlH}px` : narrow ? '28dvh' : 'min(38dvh, 320px)'} fixH={S.tlH ?? undefined} />

      {S.menu && <CtxMenu c={c} S={S} tx={tx} />}
      {ghost && (
        <div className={s.ghost} style={{ left: ghost.x, top: ghost.y }}>
          <span>{S.trDrag ? tx(TRSTD.find((x) => x[0] === S.trDrag?.type)?.[1] ?? '') : S.medDrag?.name}</span>
          {S.medDrag?.hit && <span className={s.ghostSub}>{tx(ghostSub[S.medDrag.hit.kind] ?? '')}</span>}
        </div>
      )}
      {/* eksport: lukkes med «Lukk» eller Escape (ikke mens videoen lages); klikk utenfor lukker ikke (innstillingene skal ikke forsvinne) */}
      {E && (
        <Modal label={tx('Eksporter video')} data="export" onEsc={() => !c.s.exp?.busy && c.closeExport()}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <h2 className={s.modalTitle}>{tx(E.kind === 'audio' ? 'Eksporter lyd' : 'Eksporter video')}</h2>
              <p className={s.modalLead}>{tx(E.kind === 'audio' ? 'Lyden i prosjektet som egen fil, for eksempel talen som podkast. Volum, toning og støyfjerning følger med.' : 'MP4 med H.264 og lyd. Hold fanen åpen mens videoen lages. Lange videoer og 4K tar lengre tid.')}</p>
            </div>
            <div className={s.segRow} role="group" aria-label={tx('Hva vil du eksportere?')}>
              {([['video', 'Video'], ['audio', 'Bare lyden']] as const).map(([k, l]) => <button key={k} type="button" className={s.mini} aria-pressed={E.kind === k} disabled={E.busy} data-md-exp-kind={k} onClick={() => c.pickExport({ kind: k })}>{tx(l)}</button>)}
            </div>
            {E.kind === 'audio' ? (
              <>
                <div className={s.opts}>
                  {AUD.map(([k, l, d]) => (
                    <button key={k} type="button" className={s.opt} aria-pressed={E.af === k} disabled={E.busy} data-md-exp-af={k} onClick={() => c.pickExport({ af: k })}>
                      <span className={s.radio} />
                      <span className={s.optL}>{tx(l)}</span>
                      <span className={s.dim}>{tx(d)}</span>
                    </button>
                  ))}
                </div>
                <div className={s.expAdv}><ExpRange c={c} S={S} p={p} tx={tx} /></div>
              </>
            ) : S.adv && E.adv ? <AdvExport c={c} S={S} p={p} tx={tx} /> : (
            <div className={s.opts}>
              {EXP.map(([k, l, q]) => {
                const z = exportSize(p, q)
                return (
                  <button key={k} type="button" className={s.opt} aria-pressed={E.q === k} onClick={() => c.pickQuality(k)}>
                    <span className={s.radio} />
                    <span className={s.optL}>{tx(l)}</span>
                    <span className={s.dim}>{z.w} × {z.h}</span>
                  </button>
                )
              })}
            </div>
            )}
            {!(E.kind === 'audio' && E.adv?.range === 'custom') && <span className={s.dim} data-md-exp-len="">{tx('Lengde {len}', { len: fmtT(E.kind === 'audio' ? audioDur(p) : T) })}{p.dur ? ` · ${tx('følger prosjektvarigheten')}` : ''}</span>}
            {!!p.dur && fullLen(p, E.kind) > p.dur + 0.01 && <span className={s.warn} role="alert" data-md-exp-warn="">{tx('Innhold etter prosjektslutt ({c}) kommer ikke med. Endre prosjektvarigheten under tidslinjen for å ta det med.', { c: fmtT(fullLen(p, E.kind)) })}</span>}
            {E.kind === 'video' && !!p.dur && contentDur(p) < p.dur - 0.01 && <span className={s.dim} data-md-exp-tail="">{tx('Etter innholdet ({c}) blir resten av videoen svart til prosjektslutt.', { c: fmtT(contentDur(p)) })}</span>}
            {E.busy && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className={s.bar6}><div style={{ width: `${E.pct}%` }} /></div>
                <span className={s.dim} style={{ color: '#c9c5bc' }} role="status">{E.phase ? tx(E.phase.p, E.phase.v) : ''}</span>
              </div>
            )}
            {E.kind === 'audio' && S.lastAud && (
              <div className={s.row}>
                <button type="button" className={`${s.barBtn} ${s.small}`} data-md-exp-aud-save="" onClick={() => void c.sendAudio()}>{tx('Lydfilen til Dine medier')}</button>
                {sendTo?.audio.map((x) => <button key={`a-${x.id}`} type="button" className={`${s.barBtn} ${s.small}`} onClick={() => void c.sendAudio(x.id)}>{x.label}</button>)}
              </div>
            )}
            {E.kind === 'video' && (
              <>
            <div className={s.row}>
              <button type="button" className={`${s.barBtn} ${s.small}`} onClick={() => void c.sendFrame()}>{tx('Stillbilde til Dine medier')}</button>
              {S.lastExp && <button type="button" className={`${s.barBtn} ${s.small}`} onClick={() => void c.sendVideo()}>{tx('Videoen til Dine medier')}</button>}
            </div>
            {/* «Bruk i …» (SHR-02): stillbildet eller videoen lagres i Dine medier og åpnes i det andre verktøyet */}
            {!!sendTo && (
              <div className={s.row}>
                {sendTo.image.map((x) => <button key={`i-${x.id}`} type="button" className={`${s.barBtn} ${s.small}`} onClick={() => void c.sendFrame(x.id)}>{x.label}</button>)}
                {S.lastExp && sendTo.video.map((x) => <button key={`v-${x.id}`} type="button" className={`${s.barBtn} ${s.small}`} onClick={() => void c.sendVideo(x.id)}>{x.label}</button>)}
              </div>
            )}
              </>
            )}
            {E.msg && <span className={E.err ? s.err : s.ok} role="status">{tx(E.msg.p, E.msg.v)}</span>}
            <div className={s.modalBtns}>
              {!E.busy && (
                <>
                  <button type="button" className={s.mBtn} onClick={() => c.closeExport()}>{tx('Lukk')}</button>
                  <button type="button" className={s.mBtnLight} onClick={() => void (E.kind === 'audio' ? c.doExportAudio() : c.doExport())}>{tx(E.kind === 'audio' ? 'Eksporter lydfil' : 'Eksporter MP4')}</button>
                </>
              )}
              {E.busy && <button type="button" className={`${s.mBtn} ${s.mBtnAbort}`} onClick={() => c.abortExport()}>{tx('Avbryt eksport')}</button>}
            </div>
        </Modal>
      )}
      {S.pause && <PauseDialog c={c} st={S.pause} p={p} tx={tx} />}
      {/* prosjektmappe: bare informasjon og valg – klikk utenfor, «Lukk» og Escape lukker */}
      {S.folderDlg && (
        <Modal label={tx('Prosjektmappe')} data="folder" wide z={200} onEsc={() => c.set({ folderDlg: false })} onBack={() => c.set({ folderDlg: false })}>
            <strong style={{ fontSize: 16 }}>{tx('Prosjektmappe')}</strong>
            <p className={s.lead3}>{tx('Med en prosjektmappe ligger videoer, bilder og lyd i en vanlig mappe på PC-en din, ikke i nettleseren. Filene sendes aldri over nett. Mappen kan tas med til en annen PC og åpnes med «Åpne prosjektmappe».')}</p>
            {!folders && <p className={s.warn}>{tx('Denne nettleseren støtter ikke prosjektmapper. Bruk Chrome eller Edge på PC. Prosjektet lagres i nettleseren som før.')}</p>}
            {F?.folder && (
              <p className={s.p13}>
                {tx('Mappe')}: <b>{F.folder}</b> · {tx(F.access ? 'tilgang gitt' : 'trenger tilgang')}
                {F.inBrowser ? ` · ${tx('{n} filer har også en kopi i nettleseren', { n: F.inBrowser })}` : ''}
              </p>
            )}
            {S.folderBusy && <p className={s.busy} role="status">{tx(S.folderBusy.p, S.folderBusy.v)}</p>}
            <div className={s.row} style={{ gap: 8 }}>
              {folders && !F?.folder && <button type="button" className={`${s.fBtn} ${s.fBtnLight}`} disabled={!!S.folderBusy} onClick={() => void c.pickFolder()}>{tx('Kopier til prosjektmappe …')}</button>}
              {folders && F?.folder && !F.access && <button type="button" className={`${s.fBtn} ${s.fBtnLight}`} onClick={() => void c.grantFolder()}>{tx('Gi tilgang til mappen')}</button>}
              {folders && F?.folder && F.access && F.inBrowser > 0 && <button type="button" className={`${s.fBtn} ${s.fBtnRed}`} onClick={() => void c.freeBrowser()}>{tx('Frigjør plass i nettleseren')}</button>}
              {folders && F?.folder && <button type="button" className={s.fBtn} disabled={!!S.folderBusy} onClick={() => void c.pickFolder()}>{tx('Bytt mappe …')}</button>}
              <button type="button" className={s.fBtn} onClick={() => c.set({ folderDlg: false })}>{tx('Lukk')}</button>
            </div>
        </Modal>
      )}
    </div>
  )
}

/** «Fjern pauser»: viser hva som blir borte før noe endres. */
function PauseDialog({ c, st, p, tx }: { c: MotionController; st: PauseState; p: Project; tx: Tx }) {
  const close = () => c.set({ pause: null })
  const sp = st.kind === 'clip' ? p.clips.find((x) => x.id === st.id) : null
  const speed = sp?.kind === 'video' ? sp.speed || 1 : 1
  const n = st.list?.length ?? 0
  const linked = sp?.kind === 'video' && !!sp.link && p.music.some((m) => m.link === sp.link)
  return (
    <Modal label={tx('Fjern pauser')} data="pauses" onEsc={close}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h2 className={s.modalTitle}>{tx('Fjern pauser')}</h2>
        <p className={s.modalLead}>{tx(st.kind === 'clip' ? 'Finner stille partier i talen og klipper dem bort. Tekster, undertekster, overlegg og markører flytter seg med. Egne lydspor klippes ikke.' : 'Finner stille partier i lydsporet og klipper dem bort. Andre lydspor klippes ikke.')}</p>
      </div>
      {st.busy ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className={s.bar6}><div style={{ width: `${st.pct}%` }} /></div>
          <span className={s.dim} role="status">{tx('Lytter gjennom opptaket …')}</span>
        </div>
      ) : st.msg ? <span className={s.err} role="alert">{tx(st.msg)}</span> : (
        <>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            <span>{tx('Fjern pauser lengre enn {n} s', { n: st.opts.min.toFixed(1) })}</span>
            <input type="range" className={s.range} min={0.5} max={4} step={0.1} value={st.opts.min} aria-label={tx('Korteste pause som fjernes')} data-md-pause="min" onChange={(e) => c.setPause({ min: Number(e.target.value) })} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            <span>{tx('Hvor stille det må være')}</span>
            <input type="range" className={s.range} min={0} max={1} step={0.05} value={1 - st.opts.sens} aria-label={tx('Hvor stille det må være')} data-md-pause="sens" onChange={(e) => c.setPause({ sens: 1 - Number(e.target.value) })} />
          </label>
          <span className={n ? s.ok : s.dim} role="status" data-md-pause-sum="">{st.list === null
            ? tx('Fant ingen tydelig forskjell på tale og stillhet i opptaket.')
            : n ? tx(n === 1 ? '1 pause blir borte, {len} til sammen.' : '{n} pauser blir borte, {len} til sammen.', { n, len: fmtT(pauseSum(st.list) / speed) }) : tx('Fant ingen pauser med disse innstillingene.')}</span>
          {st.subs > 0 && <span className={s.warn} data-md-pause-subs="">{tx(st.subs === 1 ? '1 undertekst ligger i en pause og blir borte.' : '{n} undertekster ligger i pausene og blir borte.', { n: st.subs })}</span>}
          {linked && <span className={s.warn}>{tx('Lydsporet som er koblet til klippet, klippes ikke og kommer ut av takt.')}</span>}
        </>
      )}
      <div className={s.modalBtns}>
        <button type="button" className={s.mBtn} onClick={close}>{tx('Avbryt')}</button>
        <button type="button" className={s.mBtnLight} disabled={st.busy || !n} onClick={() => c.applyPauses()}>{tx('Fjern pausene')}</button>
      </div>
    </Modal>
  )
}

/** Direkte tekstredigering på lerretet (dobbeltklikk på en tekst): felles komponent (components/text). */
function MotionInline({ c, id }: { c: MotionController; id: string }) {
  const x = c.s.proj?.texts.find((q) => q.id === id)
  const b = x ? c.inlineBox(id) : null
  if (!x || !b) return null
  const typo = typoOf({ font: x.font, size: x.size, color: x.color, boxWidth: b.w / b.k, upper: x.upper, textStyle: x.textStyle, legacy: { align: x.align, lh: x.lh, ls: x.track, weight: x.weight, italic: x.italic } })
  return <InlineTextEditor box={b} typo={typo} scale={b.k} value={x.text} onChange={(v) => c.patch('text', id, { text: v }, 'inline:' + id)} onDone={() => c.set({ inlineText: null })} />
}
