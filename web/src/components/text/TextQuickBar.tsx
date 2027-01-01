/**
 * Vanlige tekstkontroller rett i panelet (Thumbnail, Photo) når et tekstlag er valgt: størrelse (−, felt, +), fet,
 * kursiv, understrek og gjennomstreking. Samme verdier og samme trinn som fontpopupens verktøylinje, og samme
 * tilstand: verktøyet gir stilen (`textStyleOf`) og tar imot endringen (`setTextStyle`) – ingen egen font-tilstand.
 * Fet og kursiv kan bare slås på når fonten har snittet (ingen simulering); forklaringen står i verktøytipset.
 */
import { useState } from 'react'
import { useLang } from '../../shared/i18n/i18n'
import { hasStyle, type FontEntry } from '../fontpicker/FontPicker.jsx'
import { normalizeStyle, type TextStyle } from '../fontpicker/TextStyle.jsx'
import './text-quickbar.css'

export interface TextQuickBarProps {
  /** Stilen popupen også viser (eldre lag: lagets egne verdier). */
  style: Partial<TextStyle> | null | undefined
  /** Lagets font (oppføringen): hvilke snitt som finnes. */
  font: FontEntry | null | undefined
  /** Lagets egen størrelse (vises når stilen ikke har en). */
  baseSize: number
  onChange: (ts: TextStyle) => void
}

const clampSize = (v: number) => Math.max(6, Math.min(600, Math.round(v)))

export default function TextQuickBar({ style, font, baseSize, onChange }: TextQuickBarProps) {
  const st = normalizeStyle(style ?? {}) as TextStyle
  const size = st.size ?? baseSize
  const en = useLang() === 'en'
  const tr = (no: string, e: string) => (en ? e : no)
  const [draft, setDraft] = useState<string | null>(null)
  const canB = !font || hasStyle(font, 'bold')
  const canI = !font || hasStyle(font, 'italic')
  const set = (patch: Partial<TextStyle>) => {
    let out = { ...st, ...patch } as TextStyle
    // som popupen (AppFontPicker): Fet av/på tar bort en egen tykkelse, ellers ville den overstyrt knappen
    if (patch.bold !== undefined && st.weight && patch.bold !== st.bold) out = { ...out, weight: null }
    onChange(out)
  }
  const setSize = (v: number) => {
    const n = clampSize(v)
    if (n !== size) set({ size: n })
  }
  const commit = () => {
    if (draft != null) {
      const n = Number(draft.replace(',', '.'))
      if (Number.isFinite(n) && n > 0) setSize(n)
    }
    setDraft(null)
  }
  return (
    <div className="fp fp-quick" role="toolbar" aria-label={tr('Tekst', 'Text')} data-tq="">
      <div className="fp-size" title={tr('Tekststørrelse (px)', 'Text size (px)')}>
        <button type="button" aria-label={tr('Mindre tekst', 'Smaller text')} data-tq="minus" onClick={() => setSize(size - (size > 40 ? 4 : 1))}>−</button>
        <input type="text" inputMode="numeric" aria-label={tr('Tekststørrelse', 'Text size')} data-tq="size" value={draft ?? String(size)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value.replace(/[^\d.,]/g, ''))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit() }
            else if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setDraft(null); setSize(size + (size >= 40 ? 4 : 1)) }
            else if (e.key === 'ArrowDown') { e.preventDefault(); setDraft(null); setSize(size - (size > 40 ? 4 : 1)) }
          }} />
        <button type="button" aria-label={tr('Større tekst', 'Larger text')} data-tq="plus" onClick={() => setSize(size + (size >= 40 ? 4 : 1))}>+</button>
      </div>
      <div className="fp-tool">
        <button type="button" data-tq="bold" className={st.bold ? 'on' : ''} aria-pressed={!!st.bold} aria-disabled={!canB && !st.bold ? 'true' : undefined}
          title={canB ? tr('Fet', 'Bold') : tr('Denne fonten har ikke fet skrift', 'This font has no bold style')} onClick={() => { if (canB || st.bold) set({ bold: !st.bold }) }}><b>B</b></button>
        <button type="button" data-tq="italic" className={st.italic ? 'on' : ''} aria-pressed={!!st.italic} aria-disabled={!canI && !st.italic ? 'true' : undefined}
          title={canI ? tr('Kursiv', 'Italic') : tr('Denne fonten har ikke kursiv skrift', 'This font has no italic style')} onClick={() => { if (canI || st.italic) set({ italic: !st.italic }) }}><i style={{ fontFamily: 'Georgia, serif' }}>I</i></button>
        <button type="button" data-tq="underline" className={st.underline !== 'none' ? 'on' : ''} aria-pressed={st.underline !== 'none'} title={tr('Understrek', 'Underline')}
          onClick={() => set({ underline: st.underline === 'none' ? 'single' : 'none' })}><u>U</u></button>
        <button type="button" data-tq="strike" className={st.strike ? 'on' : ''} aria-pressed={!!st.strike} title={tr('Gjennomstreking', 'Strikethrough')}
          onClick={() => set({ strike: !st.strike })}><s>ab</s></button>
      </div>
    </div>
  )
}
