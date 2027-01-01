import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { ErrorBoundary, type FallbackProps } from '../../app/ErrorBoundary'
import { fastLazy } from '../../app/tool-loader'
import { useT } from '../../shared/i18n/i18n'

/** Popupen lastes først når den åpnes (editorene skal ikke bli tyngre å åpne). */
const popupLoad = fastLazy(() => import('./MockupPopup'))
const MockupPopup = popupLoad.Component

type Insert = (img: Blob, name: string) => void
interface Open { blob: Blob; name: string; insert?: Insert | undefined }

/**
 * «Vis i mockup …» i en editor: `open(bilde, navn, sett inn)` viser Mockups i en popup med designet. Uten `sett inn` kan
 * resultatet bare lastes ned, kopieres eller lagres. En feil i popupen lukker bare den, ikke editoren.
 */
export function useMockupPopup(): { open: (blob: Blob, name: string, insert?: Insert) => void; popup: ReactNode } {
  const [cur, setCur] = useState<Open | null>(null)
  const [failed, setFailed] = useState(false)
  const open = useCallback((blob: Blob, name: string, insert?: Insert) => {
    setFailed(false)
    popupLoad.retry()
    setCur({ blob, name, insert })
  }, [])
  const Fallback = useCallback(({ error }: FallbackProps) => <Failed error={error} onFail={() => { setCur(null); setFailed(true) }} />, [])
  const popup = cur ? (
    <ErrorBoundary fallback={Fallback}>
      <Suspense fallback={null}>
        <MockupPopup
          blob={cur.blob}
          name={cur.name}
          onClose={() => setCur(null)}
          onInsert={cur.insert && ((img, name) => {
            setCur(null)
            cur.insert?.(img, name)
          })}
        />
      </Suspense>
    </ErrorBoundary>
  ) : failed ? <Note onClose={() => setFailed(false)} /> : null
  return { open, popup }
}

function Failed({ onFail }: { error: Error; onFail: () => void }) {
  useEffect(onFail, [onFail])
  return null
}

function Note({ onClose }: { onClose: () => void }) {
  const t = useT()
  useEffect(() => {
    const id = setTimeout(onClose, 8000)
    return () => clearTimeout(id)
  }, [onClose])
  return (
    <div role="alert" style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 10000, maxWidth: 'min(440px, calc(100vw - 32px))', padding: '12px 16px', borderRadius: 12, background: '#2a1416', color: '#fff', font: '500 14px/1.45 Archivo, sans-serif', boxShadow: '0 8px 30px rgba(0,0,0,.45)' }}>
      {t('mockups.embed.failed')}
    </div>
  )
}
