import { dialogs } from '../../shared/ui/dialogs'
import { useState } from 'react'
import { useServices } from '../../app/services'
import type { DropboxStatus } from '../../services/dropbox'
import { useT } from '../../shared/i18n/i18n'
import { dropboxErrorKey } from './useDropbox'

/**
 * Koble til eller fra brukerens egen Dropbox. Felles for kontomenyen («Konto og sikkerhet») og Filer; stedet gir bare
 * klassene. Vises bare når serveren er satt opp og brukeren kan koble til (ikke felleskontoen).
 */
export function DropboxConnect({ status, refresh, classes }: { status: DropboxStatus | null; refresh: () => void; classes: { button: string; note: string; error: string } }) {
  const t = useT()
  const { dropbox } = useServices()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; err?: boolean } | null>(null)
  if (!dropbox || !status?.configured || !status.allowed) return null
  const connect = async () => {
    setBusy(true)
    setNote(null)
    try {
      await dropbox.connect()
    } catch {
      setNote({ text: t('dbx.callback.failed'), err: true })
      setBusy(false)
    }
  }
  const disconnect = async () => {
    if (!await dialogs.confirm(t('dbx.confirmDisconnect'))) return
    setBusy(true)
    try {
      const r = await dropbox.disconnect()
      setNote({ text: t(r.revoked ? 'dbx.disconnected' : 'dbx.disconnectedLocal') })
      refresh()
    } catch (e) {
      const k = dropboxErrorKey(e)
      setNote({ text: t(k.key, k.vars), err: true })
    }
    setBusy(false)
  }
  return (
    <div data-dbx-settings={status.connected ? 'connected' : 'off'}>
      {status.connected ? (
        <>
          <p className={classes.note}>{status.accountName ? t('dbx.connectedAs', { name: status.accountName }) : t('dbx.connected')}</p>
          <button type="button" className={classes.button} disabled={busy} onClick={() => void disconnect()}>{t('dbx.disconnect')}</button>
          <p className={classes.note}>{t('dbx.disconnectHint')}</p>
        </>
      ) : (
        <>
          <button type="button" className={classes.button} disabled={busy} onClick={() => void connect()}>{t('dbx.connect')}</button>
          <p className={classes.note}>{t('dbx.hint')}</p>
        </>
      )}
      {note && <span className={note.err ? classes.error : classes.note} role={note.err ? 'alert' : 'status'}>{note.text}</span>}
    </div>
  )
}
