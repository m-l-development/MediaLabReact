import { useEffect, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { langStore, type Lang } from '../i18n/i18n'
import { createStore, useStore } from '../lib/store'
import { isIOS } from '../platform/ios'
import s from './share-file.module.css'

/**
 * iPhone og iPad: en vanlig nedlasting havner i Filer. Delingsmenyen har «Arkiver bilde» og «Arkiver video», som legger
 * filen rett i Bilder. Safari åpner den bare rett etter et trykk, og en eksport tar ofte lengre tid enn det. Derfor
 * vises et lite valg når filen er klar. Vanlig nedlasting er fortsatt ett av valgene. Andre enheter er uendret.
 */
const SHARED = new Set(['image/png', 'image/jpeg', 'image/webp', 'video/mp4'])

const TEXT = {
  no: { one: 'Filen er klar', many: '{n} filer er klare', body: 'Velg «Arkiver bilde» eller «Arkiver video» i delingsmenyen for å legge den i Bilder.', share: 'Lagre i Bilder eller del …', file: 'Last ned i Filer', close: 'Lukk', fail: 'Delingsmenyen kunne ikke åpnes. Bruk «Last ned i Filer».' },
  en: { one: 'Your file is ready', many: '{n} files are ready', body: 'Choose “Save Image” or “Save Video” in the share sheet to add it to Photos.', share: 'Save to Photos or share …', file: 'Download to Files', close: 'Close', fail: 'The share sheet could not be opened. Use “Download to Files”.' },
}

interface Ready {
  file: File
  save: () => void
}

const ready = createStore<readonly Ready[]>([])
let root: Root | null = null
let host: HTMLElement | null = null

function close() {
  root?.unmount()
  host?.remove()
  root = null
  host = null
  ready.set([])
}

function ShareDialog({ lang }: { lang: Lang }) {
  const l = TEXT[lang]
  const items = useStore(ready)
  const box = useRef<HTMLDivElement>(null)
  const [fail, setFail] = useState(false)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const b = [...(box.current?.querySelectorAll('button') ?? [])]
        const i = b.indexOf(document.activeElement as HTMLButtonElement)
        e.preventDefault()
        b[(i < 0 ? 0 : i + (e.shiftKey ? b.length - 1 : 1)) % b.length]?.focus()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [])
  const title = items.length > 1 ? l.many.replace('{n}', String(items.length)) : l.one
  const share = async () => {
    try {
      await navigator.share({ files: items.map((x) => x.file) })
      close()
    } catch (e) {
      // lukket brukeren delingsmenyen, står valget fortsatt her, så filen ikke må lages på nytt
      if (!(e instanceof Error && e.name === 'AbortError')) setFail(true)
    }
  }
  return (
    <div className={s.backdrop}>
      <div ref={box} className={s.sheet} role="dialog" aria-modal="true" aria-label={title} data-ml-popup="" data-ml-share="">
        <h2>{title}</h2>
        <p role={fail ? 'alert' : undefined}>{fail ? l.fail : l.body}</p>
        <button type="button" className={s.primary} autoFocus onClick={() => void share()} data-ml-share-pick="share">{l.share}</button>
        <button type="button" onClick={() => { for (const x of items) x.save(); close() }} data-ml-share-pick="file">{l.file}</button>
        <button type="button" onClick={close} data-ml-share-pick="close">{l.close}</button>
      </div>
    </div>
  )
}

/**
 * Viser valget på iPhone og iPad når nettleseren kan dele filen. Gir `false` ellers, og da laster verktøyet ned som før.
 * `save` er verktøyets vanlige nedlasting. Flere filer etter hverandre samles i samme valg.
 */
export function offerShare(blob: Blob, name: string, save: () => void): boolean {
  const type = blob.type.split(';')[0] ?? ''
  if (!SHARED.has(type) || !isIOS() || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false
  const file = new File([blob], name, { type })
  const list = [...ready.get(), { file, save }]
  if (!navigator.canShare({ files: list.map((x) => x.file) })) return false
  ready.set(list)
  if (!root) {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    root.render(<ShareDialog lang={langStore.get()} />)
  }
  return true
}
