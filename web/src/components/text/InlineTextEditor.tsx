/**
 * Direkte tekstredigering på lerretet (dobbeltklikk på et tekstlag), felles for editorene. Et tekstfelt legges over
 * tekstboksen der teksten står, i lagets font, justering og størrelse (uten effekter). Hver endring går rett til laget
 * (samme state som panelet, så panel og lerret er synkronisert). Esc, klikk utenfor og Ctrl/⌘+Enter avslutter og beholder
 * teksten (som i Canva og PowerPoint: det som er skrevet, blir aldri borte; Ctrl+Z angrer). Enter gir linjeskift.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLang } from '../../shared/i18n/i18n'
import { backdropFor, type Typo } from './typo'

export interface ScreenBox {
  /** Tekstboksens midtpunkt, bredde og høyde i skjermpiksler, og rotasjon i grader. */
  cx: number
  cy: number
  w: number
  h: number
  rot?: number | undefined
}

export interface InlineTextEditorProps {
  box: ScreenBox
  typo: Typo
  /** Skjermpiksler per lagpiksel. */
  scale: number
  value: string
  onChange: (v: string) => void
  onDone: () => void
}

export default function InlineTextEditor({ box, typo, scale, value, onChange, onDone }: InlineTextEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const en = useLang() === 'en'
  const done = useRef(false)
  const finish = () => {
    if (done.current) return
    done.current = true
    onDone()
  }
  useEffect(() => {
    const t = ref.current
    if (!t) return
    t.focus()
    t.select()
  }, [])
  // høyden følger teksten
  useLayoutEffect(() => {
    const t = ref.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = `${Math.max(box.h, t.scrollHeight)}px`
  })
  const fs = Math.max(8, typo.size * scale)
  return createPortal(
    <textarea
      ref={ref}
      data-inline-text=""
      aria-label={en ? 'Edit text' : 'Rediger tekst'}
      value={value}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => finish()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault()
          finish()
        } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
          // Ctrl+S mens man skriver: teksten er ferdig, og editoren lagrer som ellers (ikke nettleserens «Lagre siden»)
          e.preventDefault()
          finish()
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true }))
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        zIndex: 2000,
        left: box.cx - box.w / 2,
        top: box.cy - box.h / 2,
        width: box.w,
        minHeight: box.h,
        transform: box.rot ? `rotate(${box.rot}deg)` : undefined,
        transformOrigin: '50% 50%',
        boxSizing: 'border-box',
        margin: 0,
        padding: 0,
        border: '2px solid #4f8cff',
        borderRadius: 4,
        outline: 'none',
        resize: 'none',
        overflow: 'hidden',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'break-word',
        background: backdropFor(typo.color),
        color: typo.color,
        fontFamily: typo.family,
        fontStretch: typo.stretch,
        fontWeight: typo.weight,
        fontStyle: typo.italic ? 'italic' : 'normal',
        fontSynthesis: 'none',
        fontSize: `${fs}px`,
        lineHeight: typo.lineHeight,
        letterSpacing: `${typo.tracking}em`,
        textAlign: typo.alignH,
        textTransform: typo.upper ? 'uppercase' : 'none',
      }}
    />,
    document.body,
  )
}
