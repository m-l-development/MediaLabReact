import type { DropboxStatus } from '../../services/dropbox'
import { DropboxConnect } from './DropboxConnect'
import { DropboxFiles } from './DropboxFiles'

/** Dropbox-visningen i Filer og Dine medier: filene når brukeren er koblet til, og tilkoblingen under (eller alene). */
export function DropboxPanel({ status, refresh, onSave, classes }: { status: DropboxStatus; refresh: () => void; onSave?: (blob: Blob, name: string) => void; classes: Parameters<typeof DropboxConnect>[0]['classes'] }) {
  return (
    <div style={{ display: 'grid', gap: 24 }} data-dbx-panel="">
      {status.connected && <DropboxFiles refresh={refresh} {...(onSave ? { onSave } : {})} />}
      <DropboxConnect status={status} refresh={refresh} classes={classes} />
    </div>
  )
}
