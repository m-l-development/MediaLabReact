'use no memo'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { AssetId } from '../../domain/ids'
import type { AssetService } from '../../services/assets/asset-service'
import { closePic, type Pic } from '../../shared/lib/blob-image'
import { freeCanvas } from '../../shared/lib/free-canvas'
import type { PdDoc } from '../photo-design/engine/model'
import { isBundled, openBundled } from '../photo-design/engine/bundled'
import { docFonts, dropCaches, loadImg, render, type MediaEntry } from '../photo-design/engine/render'
import s from './CampaignStudio.module.css'

/**
 * Bildene sidene bruker (Dine medier, `m:<id>`), lastet én gang for forhåndsvisningene (oversikt, layoutvelger, før/etter).
 * Frigjøres når kampanjen lukkes: ImageBitmap lukkes, mellomlagre og blob-adresser ryddes (Safari-minne, se
 * shared/lib/free-canvas.ts og blob-image.ts).
 */
export class MediaCache {
  readonly media = new Map<string, MediaEntry>()
  private pending = new Set<string>()
  private failed = new Set<string>()
  private subs = new Set<() => void>()
  private v = 0
  private dead = false
  private assets: AssetService

  constructor(assets: AssetService) {
    this.assets = assets
  }

  subscribe = (f: () => void): (() => void) => {
    this.subs.add(f)
    return () => {
      this.subs.delete(f)
    }
  }

  version = (): number => this.v

  /** Er det bilder som ikke lot seg laste? */
  get lost(): boolean {
    return this.failed.size > 0
  }

  /** Laster bildene dokumentene trenger (de som ikke alt er lastet). */
  need(docs: readonly PdDoc[]): void {
    for (const d of docs) {
      for (const L of [...d.layers, ...(d.back?.layers ?? [])]) {
        const src = L.type === 'image' ? L.src : L.type === 'text' ? (L.fillSrc ?? null) : null
        if (src && (src.startsWith('m:') || isBundled(src)) && !this.media.has(src) && !this.pending.has(src) && !this.failed.has(src)) void this.load(src)
      }
    }
  }

  private async load(src: string): Promise<void> {
    this.pending.add(src)
    try {
      const b = isBundled(src) ? await openBundled(src) : await this.assets.open(src.slice(2) as AssetId)
      if (!b) throw new Error('media')
      const E = await loadImg(b)
      if (this.dead) release(E)
      else {
        this.media.set(src, E)
        this.v++
        for (const f of this.subs) f()
      }
    } catch {
      this.failed.add(src)
    } finally {
      this.pending.delete(src)
    }
  }

  /** Bilder som manglet, er kommet på plass: prøv dem på nytt. */
  retry(): void {
    this.failed.clear()
    this.v++
    for (const f of this.subs) f()
  }

  release(): void {
    this.dead = true
    for (const E of this.media.values()) release(E)
    this.media.clear()
  }
}

/** Ett bildelager per nøkkel (åpen kampanje); det forrige frigjøres når nøkkelen endres eller komponenten forsvinner. */
export function useMediaCache(assets: AssetService, key: string | null): MediaCache {
  const [st, setSt] = useState(() => ({ key, m: new MediaCache(assets) }))
  let cur = st
  if (st.key !== key) {
    cur = { key, m: new MediaCache(assets) }
    setSt(cur)
  }
  useEffect(() => () => cur.m.release(), [cur])
  return cur.m
}

/** Kan filen leses som bilde? Bildet frigjøres med en gang. */
export async function readable(b: Blob): Promise<boolean> {
  try {
    release(await loadImg(b))
    return true
  } catch {
    return false
  }
}

function release(E: MediaEntry): void {
  dropCaches(E)
  closePic(E.img as Pic)
  URL.revokeObjectURL(E.url)
}

const noSub = () => () => undefined
const zero = () => 0

/**
 * Forhåndsvisning av et Photo-dokument, tegnet av Photos egen `render` (samme motor som editoren og eksporten) i riktig
 * sideforhold. Med `media` vises sidens egne bilder; ellers plassholdere.
 */
export function DocPreview({ doc, max = 180, maxH, label, media, lazy }: { doc: PdDoc; max?: number; maxH?: number; label: string; media?: MediaCache | null; /** tegnes først når den er synlig (lange lister) */ lazy?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [seen, setSeen] = useState(() => !lazy || typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const c = ref.current
    if (seen || !c) return
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        setSeen(true)
        io.disconnect()
      }
    }, { rootMargin: '200px' })
    io.observe(c)
    return () => io.disconnect()
  }, [seen])
  const v = useSyncExternalStore(media?.subscribe ?? noSub, media?.version ?? zero)
  useEffect(() => {
    if (seen) media?.need([doc])
  }, [doc, media, v, seen])
  useEffect(() => {
    const c = ref.current
    if (!c) return
    if (!seen) {
      const z0 = Math.min(max / doc.w, (maxH ?? max) / doc.h)
      c.style.width = `${Math.round(doc.w * z0)}px`
      c.style.height = `${Math.round(doc.h * z0)}px`
      return
    }
    let live = true
    const draw = () => {
      if (!live) return
      const z = Math.min(max / doc.w, (maxH ?? max) / doc.h)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      c.width = Math.max(1, Math.round(doc.w * z * dpr))
      c.height = Math.max(1, Math.round(doc.h * z * dpr))
      c.style.width = `${Math.round(doc.w * z)}px`
      c.style.height = `${Math.round(doc.h * z)}px`
      const g = c.getContext('2d')
      if (g) render(g, doc, z * dpr, { media: media?.media ?? new Map(), masks: new Map() }, { phText: label, preview: 800 })
    }
    draw()
    void Promise.all([document.fonts?.ready, docFonts(doc)]).then(draw, () => undefined)
    return () => {
      live = false
    }
  }, [doc, max, maxH, label, media, v, seen])
  useEffect(() => {
    const c = ref.current
    return () => freeCanvas(c)
  }, [])
  return <canvas ref={ref} aria-hidden="true" data-cs-preview={`${doc.w}x${doc.h}`} />
}

/** `locked`: dialogen kan bare lukkes med et valg i den (ingen lukkeknapp; Esc og klikk utenfor gjør ingenting). */
export function Modal({ label, onClose, children, wide, xl, locked }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean; xl?: boolean; locked?: boolean }) {
  const close = locked ? noop : onClose
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && close()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [close])
  return (
    <div className={s.backdrop} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={xl ? s.modalXl : wide ? s.modalWide : s.modal} role="dialog" aria-modal="true" aria-label={label} data-ml-popup="">
        <div className={s.modalHead}><h2>{label}</h2>{!locked && <button type="button" className={s.icon} aria-label="Lukk" onClick={onClose}>×</button>}</div>
        {children}
      </div>
    </div>
  )
}

/** Et spørsmål med ett tekstfelt (navn, mappe, kategori). `optional`: tomt svar er også et svar. */
export interface Ask { title: string; label: string; value: string; optional?: boolean; hints?: readonly string[]; save: (v: string) => void }

/** Dialogen for et navn: Enter lagrer, Escape lukker uten å endre noe. */
export function AskDialog({ ask, ok, cancel, onClose }: { ask: Ask; ok: string; cancel: string; onClose: () => void }) {
  const [v, setV] = useState(ask.value)
  const can = ask.optional || !!v.trim()
  return (
    <Modal label={ask.title} onClose={onClose}>
      <form className={s.ask} data-cs-ask="" onSubmit={(e) => {
        e.preventDefault()
        if (!can) return
        onClose()
        ask.save(v.trim())
      }}>
        <label className={s.field}><span>{ask.label}</span><input autoFocus value={v} maxLength={120} list={ask.hints?.length ? 'cs-ask-hints' : undefined} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} data-cs-ask-input="" /></label>
        {!!ask.hints?.length && <datalist id="cs-ask-hints">{ask.hints.map((h) => <option key={h} value={h} />)}</datalist>}
        <div className={s.modalFoot}>
          <button type="button" className={s.ghost} onClick={onClose}>{cancel}</button>
          <button type="submit" className={s.primary} disabled={!can} data-cs-ask-ok="">{ok}</button>
        </div>
      </form>
    </Modal>
  )
}

const noop = (): void => undefined
