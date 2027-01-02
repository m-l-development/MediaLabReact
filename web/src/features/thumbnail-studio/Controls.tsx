'use no memo'
// Komponentene leser fra kontrolleren (c.selL(), c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useRef, useState, type KeyboardEvent } from 'react'
import { useLang } from '../../shared/i18n/i18n'
import { BgColor } from '../../shared/ui/BgColor'
import { AdvAdjust } from '../../shared/image/AdvAdjust'
import AppFontPicker from '../../components/fontpicker/AppFontPicker'
import { fontEntry } from '../../components/fontpicker/app-fonts'
import TextQuickBar from '../../components/text/TextQuickBar'
import TextLiveField from '../../components/text/TextLiveField'
import { typoOf } from '../../components/text/typo'
import { QrFields } from '../../shared/qr/QrFields'
import { PicThumb } from '../../shared/ui/PicThumb'
import { PaintEditor } from '../../shared/paint/PaintEditor'
import { ShadowFields } from '../../shared/paint/ShadowFields'
import { ClipPresets, GradPresets, ShapePresets } from '../photo-design/MalControls'
import type { PdLayer, ShapeLayer } from '../photo-design/engine/model'
import { tr as photoTr, type Tx as PhotoTx } from '../photo-design/texts'
import type { Pic } from '../../shared/lib/blob-image'
import { localStore } from '../../shared/lib/storage'
import type { LayerPatch, ThumbController } from './controller'
import type { Ctrl, Unit } from './ctrl-defs'
import { PALETTE, type TextLayer } from './engine/model'
import { applyListAction, bakeList, listKey, type ListAction } from './engine/text-list'
import type { Phrase, Tx } from './texts'
import s from './ThumbnailStudio.module.css'

const UNITS_KEY = 'medialab.units'
const HEX = /^#[0-9a-f]{6}$/i

function readUnits(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStore.get(UNITS_KEY) ?? '{}')
    return v && typeof v === 'object' ? (v as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** Egenskapspanelet: tegner kontrollene fra `controls.ts`. */
export function Controls({ ctrls, c, tx, profileColors, imageUrl, imagePic }: { ctrls: Ctrl[]; c: ThumbController; tx: Tx; profileColors: string[]; imageUrl: (src: string | null) => string; imagePic: (src: string | null) => Pic | null }) {
  return (
    <>
      {ctrls.map((x, i) => {
        switch (x.k) {
          case 'h':
            return <div key={i} className={s.ctrlHead}>{tx(x.label)}</div>
          case 'slider':
            return <Slider key={`${i}:${x.label}`} ctrl={x} tx={tx} />
          case 'adv':
            return <AdvAdjust key={i} value={x.val} onChange={x.set} skip={['bri', 'con', 'sat']} />
          case 'bg':
            return <BgColor key={i} label={tx(x.label)} value={x.val} def={x.def} note={tx(x.note)} onChange={x.set} />
          case 'color':
            return <ColorRow key={i} label={tx(x.label)} val={x.val} set={x.set} profile={profileColors} tx={tx} />
          case 'seg':
            return (
              <div key={i} className={s.ctrl}>
                <span className={s.ctrlLabel}>{tx(x.label)}</span>
                <div className={s.seg}>
                  {x.opts.map(([v, label]) => <button key={v} type="button" aria-pressed={x.val === v} onClick={() => x.set(v)}>{tx(label)}</button>)}
                </div>
              </div>
            )
          case 'check':
            return (
              <label key={i} className={s.check}>
                <input type="checkbox" checked={x.val} onChange={(e) => x.set(e.target.checked)} />
                <span>{tx(x.label)}</span>
              </label>
            )
          case 'area':
            return <TextArea key={`${i}:${x.label}`} ctrl={x} c={c} tx={tx} />
          case 'fontpop':
            return <ThumbFont key={i} c={c} id={x.id} label={tx(x.label)} palette={profileColors} imageUrl={imageUrl} />
          case 'select':
            return (
              <label key={i} className={s.ctrl}>
                <span className={s.ctrlLabel}>{tx(x.label)}</span>
                <select className={s.select} value={x.val} onChange={(e) => x.set(e.target.value)}>
                  {x.opts.map((o) => <option key={o.v} value={o.v}>{o.phrase ? tx(o.phrase) : o.label}{o.suffix ? tx(o.suffix) : ''}</option>)}
                </select>
              </label>
            )
          case 'note':
            return <span key={i} className={s.note}>{tx(x.text, x.v)}</span>
          case 'nums':
            return (
              <div key={i} className={s.nums}>
                {x.items.map(([label, val, set]) => (
                  <label key={label}>
                    <span>{label}</span>
                    <input type="number" value={Math.round(val)} onChange={(e) => {
                      const n = Number(e.target.value)
                      if (Number.isFinite(n)) set(Math.round(n))
                    }} />
                  </label>
                ))}
              </div>
            )
          case 'btns':
            return (
              <div key={i} className={s.btns}>
                {x.items.map((b) => (
                  <button key={b.label} type="button" className={b.kind === 'p' ? s.btnOn : b.kind === 'd' ? s.btnDanger : s.btnSmall} disabled={b.disabled} onClick={b.on}>{tx(b.label, b.v)}</button>
                ))}
              </div>
            )
          case 'paint':
            return <PaintEditor key={i} value={x.val} w={x.w} h={x.h} color={x.color} onChange={x.set} />
          case 'shadow':
            return <ShadowFields key={i} value={x.val} shape={x.shape} onChange={x.set} />
          case 'presets':
            return <Presets key={i} ctrl={x} />
          case 'qr':
            return <QrFields key={i} value={x.val} onChange={x.set} />
          case 'img':
            return <ImageCtrl key={i} ctrl={x} c={c} tx={tx} url={imageUrl(x.src)} pic={imagePic(x.src)} />
        }
      })}
    </>
  )
}

/** Malenes overganger, former og klippformer: samme lister som i Photo Design. */
function Presets({ ctrl }: { ctrl: Extract<Ctrl, { k: 'presets' }> }) {
  const lang = useLang()
  const ptx: PhotoTx = (p, v) => photoTr(lang, p, v)
  // Photo-feltene laget også har her (paint, path, poly, fill, w, h); Photos eget mønsternavn brukes ikke i Thumbnail
  const L = ctrl.layer as unknown as PdLayer
  const put = (o: Partial<PdLayer>) => {
    const { pat: _pat, ...rest } = o as Partial<ShapeLayer>
    ctrl.set(rest as LayerPatch)
  }
  return (
    <div className={s.ctrl} data-ts-presets="">
      {L.type === 'shape' && <><GradPresets L={L} tx={ptx} P={put} /><ShapePresets L={L} tx={ptx} P={put} /></>}
      <ClipPresets L={L} tx={ptx} P={put} />
    </div>
  )
}

function Slider({ ctrl, tx }: { ctrl: Extract<Ctrl, { k: 'slider' }>; tx: Tx }) {
  const lang = useLang()
  const [pref, setPref] = useState(readUnits)
  const [edit, setEdit] = useState<string | null>(null)
  const units = ctrl.units
  const ui = Math.max(0, units.findIndex((x) => x.u === pref[ctrl.key]))
  const U = units[ui] as Unit
  const multi = units.length > 1
  const shown = String(+(Number(ctrl.val) * U.k).toFixed(U.d ?? 0)).replace('.', lang === 'en' ? '.' : ',')
  const clamp = (n: number) => Math.max(ctrl.lim[0], Math.min(ctrl.lim[1], n))
  const commit = (t: string) => {
    const n = parseFloat(t.replace(',', '.'))
    setEdit(null)
    if (Number.isFinite(n)) ctrl.set(clamp(n / U.k))
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.blur()
    } else if (e.key === 'Escape') setEdit(null)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const cur = parseFloat(e.currentTarget.value.replace(',', '.'))
      const stp = (e.shiftKey ? 10 : 1) * (U.d ? Math.pow(10, -U.d) * (U.u === '%' ? 10 : 1) : 1)
      if (Number.isFinite(cur)) {
        setEdit(null)
        ctrl.set(clamp((cur + (e.key === 'ArrowUp' ? stp : -stp)) / U.k))
      }
    }
  }
  const label = tx(ctrl.label)
  return (
    <div className={s.ctrl}>
      <span className={s.sliderHead}>
        <span>{label}</span>
        <span className={s.numBox}>
          <input type="text" inputMode="decimal" aria-label={label} value={edit ?? shown}
            onChange={(e) => setEdit(e.target.value.slice(0, 12))} onFocus={(e) => e.target.select()}
            onBlur={(e) => edit != null && commit(e.target.value)} onKeyDown={onKey} />
          {U.u && (
            <button type="button" className={multi ? s.unitMulti : s.unit} disabled={!multi}
              title={multi ? `${tx('Trykk for å bytte enhet')}: ${units.map((x) => x.u + (x.t ? ` (${tx(x.t)})` : '')).join(' / ')}` : undefined}
              onClick={() => {
                if (!multi) return
                const next = { ...readUnits(), [ctrl.key]: (units[(ui + 1) % units.length] as Unit).u }
                localStore.set(UNITS_KEY, JSON.stringify(next))
                setPref(next)
                setEdit(null)
              }}>{U.u}</button>
          )}
        </span>
      </span>
      <input type="range" className={s.range} min={ctrl.min} max={ctrl.max} step={ctrl.step} value={ctrl.val} aria-label={label} onChange={(e) => ctrl.set(+e.target.value)} />
    </div>
  )
}

/** Fargevalg: grunnoppsettets farger («Profil»), faste farger og egen farge. */
export function ColorRow({ label, val, set, profile, tx, small }: { label: string; val: string; set: (v: string) => void; profile: string[]; tx: Tx; small?: boolean }) {
  const v = val.toLowerCase()
  const rest = PALETTE.filter((x) => !profile.includes(x))
  const sw = (x: string) => (
    <button key={x} type="button" className={small ? s.swatchSm : s.swatch} style={{ background: x }} aria-pressed={x === v} title={x} aria-label={x} onClick={() => set(x)} />
  )
  const custom = !profile.includes(v) && !(PALETTE as readonly string[]).includes(v)
  return (
    <div className={s.ctrl}>
      <span className={s.ctrlLabel}>{label}</span>
      {profile.length > 0 && (
        <div className={s.profileRow}>
          <span className={s.profileTag}>{tx('Profil')}</span>
          <div className={s.swatches}>{profile.map(sw)}</div>
        </div>
      )}
      <div className={s.swatches}>
        {rest.map(sw)}
        <label className={small ? s.customSm : s.custom} title={tx('Egen farge')} aria-pressed={custom}>
          <input type="color" value={HEX.test(v) ? v : '#ffffff'} aria-label={tx('Egen farge')} onChange={(e) => HEX.test(e.target.value) && set(e.target.value)} />
        </label>
      </div>
    </div>
  )
}

const LIST_TOOLS: [Phrase, ListAction, Phrase][] = [['Tekst', 'plain', 'Vanlig tekst'], ['• Punkt', 'bullet', 'Punktliste'], ['1. Nummer', 'num', 'Nummerert liste'], ['⇤', 'out', 'Mindre innrykk'], ['⇥', 'in', 'Underpunkt']]

function TextArea({ ctrl, c, tx }: { ctrl: Extract<Ctrl, { k: 'area' }>; c: ThumbController; tx: Tx }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const l: TextLayer | undefined = ctrl.list
  const caret = (a: number, b: number) => {
    setTimeout(() => {
      const t = ref.current
      if (!t) return
      t.focus()
      try {
        t.setSelectionRange(a, b)
      } catch {
        // markeringen er ikke viktig
      }
    }, 30)
  }
  const act = (a: ListAction) => {
    if (!l) return
    const t = ref.current
    const text = bakeList(String(l.text || ''), l.list)
    const r = applyListAction(text, t ? t.selectionStart : 0, t ? t.selectionEnd : text.length, a)
    c.setL(l.id, { text: r.text, list: '' })
    caret(r.sel[0], r.sel[1])
  }
  return (
    <div className={s.ctrl}>
      <span className={s.ctrlLabel}>{tx(ctrl.label)}</span>
      {l && (
        <div className={s.listTools}>
          {LIST_TOOLS.map(([label, a, title]) => (
            <button key={a} type="button" title={tx(title)} aria-label={tx(title)} onMouseDown={(e) => {
              e.preventDefault()
              act(a)
            }}>{tx(label)}</button>
          ))}
        </div>
      )}
      {(() => {
        const ta = (
      <textarea ref={ref} className={s.textarea} value={ctrl.val} rows={ctrl.rows} placeholder={tx(ctrl.ph)} aria-label={tx(ctrl.label)} data-ts-text={l ? '1' : undefined}
        onChange={(e) => ctrl.set(e.target.value)}
        onKeyDown={(e) => {
          if (!l) return
          const r = listKey(bakeList(String(l.text || ''), l.list), e.currentTarget.selectionStart, e.currentTarget.selectionEnd, e.key, e.shiftKey)
          if (!r) return
          e.preventDefault()
          c.setL(l.id, { text: r.text, list: '' })
          caret(r.sel[0], r.sel[1])
        }} />
        )
        // tekstlag: live-visning (lagets typografi, uten effekter) eller dagens tekstboks («Vis tekstboks»)
        return l ? (
          <TextLiveField typo={typoOf({ font: l.font, stretch: l.stretch, size: l.size, color: l.color, boxWidth: l.w, upper: l.upper, textStyle: l.textStyle, legacy: { align: l.align, lh: l.lh, ls: l.ls, weight: l.weight, italic: l.italic } })}>{ta}</TextLiveField>
        ) : ta
      })()}
      {l && <span className={s.hint}>{tx('Enter gir nytt punkt. Tab gir underpunkt, Shift+Tab går tilbake. Vanlig tekst og lister kan blandes.')}</span>}
    </div>
  )
}

function ImageCtrl({ ctrl, c, tx, url, pic }: { ctrl: Extract<Ctrl, { k: 'img' }>; c: ThumbController; tx: Tx; url: string; pic: Pic | null }) {
  const S = c.s
  const l = ctrl.layer
  const ai = S.ai
  const busy = !!ai && !!l && ai.id === l.id
  // TB-7EB53A: også bilder fra menighetens filer kan få bakgrunnen fjernet (hentes inn i Dine medier først)
  const own = !!l?.src && c.canCutout(l.src)
  return (
    <div className={s.ctrl}>
      <span className={s.ctrlLabel}>{tx(ctrl.label)}</span>
      <div className={s.imgRow}>
        <div className={s.imgThumb}><PicThumb pic={pic} url={url} /></div>
        <div className={s.imgActions}>
          <button type="button" className={s.btnOn} onClick={ctrl.pick}>{tx(ctrl.src ? 'Bytt bilde' : 'Velg bilde')}</button>
          <button type="button" className={s.btnSmall} onClick={() => c.openPicker('media', l ? { mode: 'replace', id: l.id } : { mode: 'bg' })}>{tx('Fra Dine medier …')}</button>
          {ctrl.src && <button type="button" className={s.btnSmall} onClick={ctrl.clear}>{tx('Fjern bildet')}</button>}
          {ctrl.src && c.canIsolate && <button type="button" className={s.btnSmall} data-isolate-open="" onClick={() => ctrl.src && c.isolateSrc(ctrl.src, l ? { mode: 'replace', id: l.id } : { mode: 'bg' })}>{tx('Isoler motiv …')}</button>}
        </div>
      </div>
      {l && own && !busy && !ai && (
        <div className={s.aiBox}>
          <span>{tx('Valgfritt: fjern bakgrunnen med AI. Kjører i nettleseren, og originalen tas vare på.')}</span>
          <div>
            <button type="button" className={s.btnSmall} onClick={() => void c.runAI(l.id, 'person')}>{tx('Person')}</button>
            <button type="button" className={s.btnSmall} onClick={() => void c.runAI(l.id, 'object')}>{tx('Objekt')}</button>
          </div>
        </div>
      )}
      {busy && ai && (
        <div className={s.aiProgress} role="status">
          <span>{ai.phase === 'model' && !ai.pct ? tx('Starter AI-modellen …') : ai.phase === 'model' ? tx('Laster ned AI-modellen … {pct} %', { pct: ai.pct }) : tx('Fjerner bakgrunnen …')}</span>
          <div><i style={{ width: `${ai.phase === 'model' ? ai.pct : 100}%` }} /></div>
          <button type="button" className={s.btnSmall} data-ts-ai-cancel="" onClick={() => c.cancelAi()}>{tx('Avbryt')}</button>
        </div>
      )}
      {l?.orig && !busy && <button type="button" className={s.btnSmall} data-ts-mask-open="" onClick={() => void c.openMaskEdit(l.id)}>{tx('Finjuster utklippet')}</button>}
      {l?.orig && !busy && <button type="button" className={s.linkBtn} onClick={() => c.setL(l.id, { src: l.orig, orig: null })}>{tx('Bruk originalbildet')}</button>}
      {/* TB-FC418D: legg en bakgrunn bak motivet (f.eks. etter at bakgrunnen er fjernet), eller ta den bort igjen */}
      {l?.src && !busy && (
        <div className={s.aiBox} data-ts-fill="">
          <span>{tx('Bakgrunn bak motivet')}</span>
          <div>
            <button type="button" className={l.fill ? s.btnSmall : s.btnOn} aria-pressed={!l.fill} onClick={() => c.setL(l.id, { fill: null })}>{tx('Ingen')}</button>
            <button type="button" className={l.fill ? s.btnOn : s.btnSmall} aria-pressed={!!l.fill} onClick={() => c.setL(l.id, { fill: l.fill || '#ffffff' })}>{tx('Farge')}</button>
            {l.fill && <input type="color" aria-label={tx('Farge')} value={l.fill} onChange={(e) => c.setL(l.id, { fill: e.target.value }, 'fill:' + l.id)} style={{ width: 40, height: 30, padding: 0, border: 0, background: 'none' }} />}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Fontpopupen for et tekstlag (components/fontpicker, samme popup i alle verktøyene). Endringer går rett til laget og
 * vises på lerretet med en gang; fonten som holdes over, vises midlertidig (lagres aldri).
 */
function ThumbFont({ c, id, label, palette, imageUrl }: { c: ThumbController; id: string; label: string; palette: string[]; imageUrl: (src: string | null) => string }) {
  const l = c.layer(id)
  if (!l || l.type !== 'text') return null
  const ts = c.textStyleOf(id)
  return (
    <div className={s.ctrl} data-fontpop="">
      <AppFontPicker
        fit
        font={l.font}
        stretch={l.stretch}
        onFont={(p) => c.setTextFont(id, p)}
        onPreview={(f) => c.previewFont(id, f)}
        text={bakeList(String(l.text || ''), l.list)}
        textStyle={ts}
        onTextStyleChange={(v) => c.setTextStyle(id, v)}
        color={l.color}
        onColor={(col) => c.setL(id, { color: col })}
        palette={palette}
        backgroundRef={c.designImage()}
        resolveImage={(r) => imageUrl(r) || null}
        storeImage={(b) => c.storeFillImage(b)}
        baseSize={l.size}
        label={label}
      />
      {/* størrelse, fet, kursiv, understrek og gjennomstreking uten å åpne popupen – samme stil og samme vei som popupen */}
      <TextQuickBar style={ts} font={fontEntry(l.font, l.stretch)} baseSize={l.size} onChange={(v) => c.setTextStyle(id, v)} />
    </div>
  )
}
