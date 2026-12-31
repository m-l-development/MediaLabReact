import { useCallback, useEffect, useState } from 'react'
import { useServices } from '../../app/services'
import type { DropboxStatus } from '../../services/dropbox'
import { ServiceError } from '../../services/errors'
import type { MessageKey } from '../../shared/i18n/messages'

const OFF: DropboxStatus = { configured: false, connected: false, allowed: false, accountName: null }

/** Dropbox-status for innlogget bruker. null mens den lastes; `configured: false` skjuler alt (ikke satt opp på serveren). */
export function useDropboxStatus(): { status: DropboxStatus | null; refresh: () => void } {
  const { dropbox } = useServices()
  const [status, setStatus] = useState<DropboxStatus | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!dropbox) return
    let live = true
    void dropbox.status(n > 0).then((s) => live && setStatus(s))
    return () => {
      live = false
    }
  }, [dropbox, n])
  const refresh = useCallback(() => setN((x) => x + 1), [])
  return { status: dropbox ? status : OFF, refresh }
}

/** Feil fra Dropbox-tjenesten → tekst. */
export function dropboxErrorKey(e: unknown): { key: MessageKey; vars?: Record<string, string | number> } {
  const code = e instanceof ServiceError ? e.code : ''
  if (code === 'dropbox_rate_limited') return { key: 'dbx.error.rate', vars: { s: Number((e as ServiceError).message) || 5 } }
  if (code === 'dropbox_reauth' || code === 'dropbox_not_connected') return { key: 'dbx.error.reauth' }
  if (code === 'dropbox_not_found') return { key: 'dbx.error.missing' }
  if (code === 'dropbox_full') return { key: 'dbx.error.full' }
  if (code === 'type_not_allowed') return { key: 'dbx.error.type' }
  if (code === 'dropbox_conflict') return { key: 'dbx.error.exists' }
  if (code === 'too_large') return { key: 'dbx.error.large' }
  return { key: 'dbx.error.load' }
}
