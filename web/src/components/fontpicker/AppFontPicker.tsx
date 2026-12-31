/**
 * Fontpopupen slik alle verktøyene i appen bruker den: samme <FontPicker> (uendret), samme fontliste (fonts.json),
 * samme base og palett. Innpakningen oversetter mellom tekstlagets lagrede verdier og popupen:
 * - fonten lagres som navn (+ bredde for Expanded), som før; popupen får id-en
 * - Bildefyll: et opplastet bilde (blob:) lagres i appens egen lagring (`storeImage`), og textStyle får referansen;
 *   «Bruk bildet i designet» lagrer designbildets referanse. Popupen og lerretet får adressen (`resolveImage`).
 */
import { useEffect, useRef } from 'react'
import FontPicker, { type FontEntry } from './FontPicker.jsx'
import { normalizeStyle, type TextStyle } from './TextStyle.jsx'
import { DEFAULT_PALETTE, FONT_BASE, FONT_CATEGORIES, FONT_LIST, fontPatch, fontValue } from './app-fonts'
import { imageUrlOf, withImageUrl } from './images'
import './app-fontpicker.css'

export interface AppFontPickerProps {
  /** Lagets font (navn) og bredde (prosent). */
  font: string
  stretch?: number | null | undefined
  onFont: (p: { font: string; stretch?: number }) => void
  /** Midlertidig font på lerretet (null = tilbake til valgt font). Lagres aldri. */
  onPreview?: ((f: FontEntry | null) => void) | undefined
  text: string
  textStyle: Partial<TextStyle> | null | undefined
  onTextStyleChange: (ts: TextStyle) => void
  color: string
  onColor?: ((c: string) => void) | undefined
  palette?: string[] | null | undefined
  /** Designets bilde (referanse) til «Bruk bildet i designet». */
  backgroundRef?: string | null | undefined
  /** Referanse → adresse (bilder i appens lagring). */
  resolveImage?: ((ref: string) => string | null) | undefined
  /** Lagrer et opplastet bilde (blob:) i appens lagring og gir referansen. */
  storeImage?: ((blob: Blob) => Promise<string | null>) | undefined
  baseSize: number
  label?: string | undefined
  /** Innholdstilpasset popup (FontPicker `fit`): Thumbnail og Photo. Motion og Loop sender den ikke (uendret). */
  fit?: boolean | undefined
}

/** PC: popupen flyttes ved å dra i fanelinjen (ikke i knappene). Flyttingen er en forskyvning (CSS translate). */
function dragPop(e: React.PointerEvent) {
  const t = e.target as HTMLElement
  const head = t.closest('.fp-pop > .fp-head')
  if (e.pointerType !== 'mouse' || e.button !== 0 || !head || t.closest('button, input, [role="tab"]')) return
  const pop = head.parentElement as HTMLElement
  const [x0, y0] = (pop.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0)
  const sx = e.clientX
  const sy = e.clientY
  e.preventDefault()
  const move = (ev: PointerEvent) => {
    const r = pop.getBoundingClientRect()
    const cur = (pop.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0)
    // hold fanelinjen innenfor vinduet
    let dx = (x0 ?? 0) + ev.clientX - sx
    let dy = (y0 ?? 0) + ev.clientY - sy
    dx = Math.min(Math.max(dx, (cur[0] ?? 0) - r.left), (cur[0] ?? 0) + innerWidth - r.right)
    dy = Math.min(Math.max(dy, (cur[1] ?? 0) - r.top), (cur[1] ?? 0) + innerHeight - r.top - 60)
    pop.style.translate = `${dx}px ${dy}px`
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

export default function AppFontPicker(p: AppFontPickerProps) {
  const latest = useRef(p)
  useEffect(() => {
    latest.current = p
  })
  // Esc når popupen er åpen, men fokus står utenfor den (på knappen rett etter åpning, eller på et felt som forsvant):
  // popupen lukkes, og editoren får ikke tasten, så tekstlaget fortsatt er valgt
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const trigger = root.current?.querySelector<HTMLButtonElement>('.fp-trigger[aria-expanded="true"]')
      const t = e.target as HTMLElement | null
      if (!trigger || t?.closest?.('.fp-pop')) return
      // et annet vindu oppå (f.eks. fargevelgeren i Loop) har sin egen Esc
      const other = t?.closest?.('[role="dialog"], dialog')
      if (other && !other.contains(trigger)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      trigger.click()
      trigger.focus()
    }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [])
  const bgUrl = imageUrlOf(p.backgroundRef, p.resolveImage)
  const shown = withImageUrl(p.textStyle, p.resolveImage)
  const onStyle = (ts: TextStyle) => {
    const cur = latest.current
    const img = ts.effect?.image
    const prevRef = cur.textStyle?.effect?.image
    const prevUrl = imageUrlOf(prevRef, cur.resolveImage)
    let out: TextStyle = ts
    // Fet slått av/på: en tykkelse fra et eldre lag (weight) ville ellers overstyrt knappen
    const was = normalizeStyle(cur.textStyle ?? {})
    if (ts.weight && was.bold !== ts.bold) out = { ...out, weight: null }
    if (img && prevRef && img === prevUrl) out = { ...out, effect: { ...out.effect, image: prevRef } }
    else if (img && cur.backgroundRef && img === bgUrl) out = { ...out, effect: { ...out.effect, image: cur.backgroundRef } }
    cur.onTextStyleChange(out)
    if (img && img.startsWith('blob:') && cur.storeImage) {
      // opplastet bilde: lagres i appens lagring; textStyle får referansen (aldri en blob:-adresse som lagres)
      void fetch(img)
        .then((r) => r.blob())
        .then((b) => cur.storeImage!(b))
        .then((ref) => {
          const now = latest.current
          if (!ref || now.textStyle?.effect?.image !== img) return
          now.onTextStyleChange({ ...normalizeStyle(now.textStyle), effect: { ...normalizeStyle(now.textStyle).effect, image: ref } })
        })
        .catch(() => {})
    }
  }
  return (
    // Esc i popupen lukker bare popupen (ikke også markeringen i editoren)
    <div ref={root} style={{ display: 'contents' }} data-keep-color="" onPointerDown={dragPop} onKeyDown={(e) => { if (e.key === 'Escape' && (e.target as HTMLElement).closest?.('.fp-pop')) e.stopPropagation() }}>
    <FontPicker
      fonts={FONT_LIST}
      categories={FONT_CATEGORIES}
      value={fontValue(p.font, p.stretch)}
      onChange={(f) => p.onFont(fontPatch(f, p.stretch))}
      onPreview={(f) => p.onPreview?.(f)}
      previewText={p.text}
      base={FONT_BASE}
      label={p.label ?? 'Font'}
      textStyle={shown}
      onTextStyleChange={onStyle}
      textColor={p.color}
      {...(p.onColor ? { onTextColorChange: p.onColor } : {})}
      palette={p.palette?.length ? p.palette : DEFAULT_PALETTE}
      backgroundImage={bgUrl}
      baseSize={p.baseSize}
      {...(p.fit ? { fit: true } : {})}
    />
    </div>
  )
}
