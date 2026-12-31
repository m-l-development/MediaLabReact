import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { ErrorBoundary, type FallbackProps } from '../../app/ErrorBoundary'
import { fastLazy } from '../../app/tool-loader'
import { useT } from '../../shared/i18n/i18n'

/** Popupen lastes først når den åpnes (Isolate Subject og AI-koden skal ikke gjøre editorene tyngre å åpne). */
const popupLoad = fastLazy(() => import('./IsolatePopup'))
const IsolatePopup = popupLoad.Component

type Apply = (png: Blob, name: string) => void | Promise<void>
interface Open { blob: Blob; name: string; apply: Apply }

/**
 * «Isoler motiv …» i en editor: `open(blob, navn, sett inn)` viser hele Isolate Subject i en popup med bildet; «Ferdig –
 * sett inn» kaller `apply` med PNG-en, Avbryt lukker uten endringer. `popup` rendres et sted i editoren.
 * En feil i popupen (nettbrudd, ny publisering, krasj) lukker bare den: før ble hele editoren lukket.
 */
export function useIsolatePopup(): { open: (blob: Blob, name: string, apply: Apply) => void; popup: ReactNode } {
  const [cur, setCur] = useState<Open | null>(null)
  const [failed, setFailed] = useState(false)
  const open = useCallback((blob: Blob, name: string, apply: Apply) => {
    setFailed(false)
    popupLoad.retry()
    setCur({ blob, name, apply })
  }, [])
  const Fallback = useCallback(({ error }: FallbackProps) => <Failed error={error} onFail={() => { setCur(null); setFailed(true) }} />, [])
  const popup = cur ? (
    <ErrorBoundary fallback={Fallback}>
      <Suspense fallback={null}>
        <IsolatePopup
          blob={cur.blob}
          name={cur.name}
          onClose={() => setCur(null)}
          onInsert={(png, name) => {
            setCur(null)
            void cur.apply(png, name)
          }}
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
      {t('isolate.loadFailed')}
    </div>
  )
}
