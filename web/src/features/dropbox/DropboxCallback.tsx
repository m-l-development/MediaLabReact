import { useEffect, useRef, useState } from 'react'
import { useServices } from '../../app/services'
import { ServiceError } from '../../services/errors'
import { useT } from '../../shared/i18n/i18n'
import type { MessageKey } from '../../shared/i18n/messages'
import { Spinner } from '../../shared/ui/Spinner'

/**
 * /app/dropbox: hit kommer brukeren tilbake fra Dropbox sin innlogging (L9). Koden brukes én gang: adressen ryddes med en
 * gang (så koden ikke blir liggende i historikken), serveren bytter den mot tokener, og brukeren sendes tilbake dit hun
 * startet.
 */
export function DropboxCallback({ query }: { query: Readonly<Record<string, string>> }) {
  const t = useT()
  const { dropbox } = useServices()
  const [state, setState] = useState<{ msg: MessageKey; back?: string } | null>(null)
  const once = useRef(false)

  useEffect(() => {
    if (once.current) return
    once.current = true
    try {
      window.history.replaceState(window.history.state, '', window.location.pathname)
    } catch {
      // uten History API: adressen blir stående, men koden virker uansett bare én gang
    }
    if (!dropbox) return
    dropbox.finish(query).then(
      (r) => {
        setState({ msg: 'dbx.callback.done', back: r.returnTo })
        window.location.replace(r.returnTo)
      },
      (e) => {
        const code = e instanceof ServiceError ? e.code : ''
        setState({ msg: code === 'dropbox_denied' ? 'dbx.callback.denied' : code === 'dropbox_state_invalid' ? 'dbx.callback.state' : 'dbx.callback.failed', back: '/app/' })
      },
    )
  }, [dropbox, query])

  const shown = dropbox ? state : { msg: 'dbx.callback.failed' as MessageKey, back: '/app/' }
  return (
    <section style={{ padding: '2rem', maxWidth: '40rem' }} aria-live="polite" data-dbx-callback="">
      <h1>{t('dbx.title')}</h1>
      {!shown && <Spinner label={t('dbx.callback.working')} />}
      {shown && <p role="status">{t(shown.msg)}</p>}
      {shown?.back && shown.msg !== 'dbx.callback.done' && <p><a href={shown.back}>{t('dbx.callback.back')}</a></p>}
    </section>
  )
}
