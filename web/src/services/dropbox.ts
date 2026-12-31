import { callServer } from '../infrastructure/api/server'
import { ServiceError } from './errors'

/**
 * Dropbox som valgfri kilde per bruker. Hver bruker kobler til SIN EGEN Dropbox (app-mappen
 * /Apps/MediaLab). Nettleseren ser aldri tokener: alt som krever tilgang går via serveren (media-lab/server/handlers/dropbox.js),
 * og filene går direkte mellom nettleseren og Dropbox via kortlivede lenker (store filer passerer aldri serveren).
 * Uten oppsett på serveren er `configured` false, og appen skjuler alt som har med Dropbox å gjøre.
 * Referanser i prosjekter: `dbx:<sti i app-mappen>` (f.eks. `dbx:/Bilder/plakat.png`).
 */
export interface DropboxStatus {
  configured: boolean
  connected: boolean
  /** false for Menighetsbrukeren (felleskonto). */
  allowed: boolean
  accountName: string | null
}
export interface DropboxEntry { tag: 'file' | 'folder'; name: string; path: string; size: number | null; modified: string | null }
export interface DropboxPage { entries: DropboxEntry[]; cursor: string | null; hasMore: boolean }

export interface DropboxService {
  status(force?: boolean): Promise<DropboxStatus>
  /** Går til Dropbox for innlogging; kommer tilbake til /app/dropbox og deretter til `returnTo`. */
  connect(returnTo?: string): Promise<void>
  /** Fullfører etter retur fra Dropbox (kalles av /app/dropbox). Gir adressen brukeren skal tilbake til. */
  finish(query: Readonly<Record<string, string>>): Promise<{ accountName: string | null; returnTo: string }>
  disconnect(): Promise<{ revoked: boolean }>
  list(path?: string, cursor?: string | null): Promise<DropboxPage>
  thumbs(paths: string[]): Promise<Record<string, string>>
  download(path: string): Promise<Blob>
  /** Lagrer en fil (bilde, eksport eller prosjektfil) i app-mappen. Finnes navnet, lager Dropbox et nytt navn. */
  upload(blob: Blob, name: string, folder?: string): Promise<{ path: string }>
  /** Finnes navnet fra før, feiler det med dropbox_conflict (ingenting overskrives). */
  createFolder(name: string, folder: string): Promise<{ path: string }>
  /** Flytter en fil eller mappe inn i `folder` med samme navn. Overskriver aldri. */
  move(path: string, folder: string): Promise<{ path: string }>
  /** Nytt navn i samme mappe. Overskriver aldri. */
  rename(path: string, name: string): Promise<{ path: string }>
  /** Sletter en fil eller mappe med alt innhold. Spør alltid brukeren først. */
  remove(path: string): Promise<void>
}

export const DBX_PREFIX = 'dbx:'
export const isDropboxRef = (ref: unknown): ref is string => typeof ref === 'string' && ref.startsWith(DBX_PREFIX) && ref.length > DBX_PREFIX.length + 1
export const dropboxRef = (path: string) => DBX_PREFIX + path
export const refPath = (ref: string) => ref.slice(DBX_PREFIX.length)
/** Samme grense og filtyper som serveren (handlers/dropbox.js). Video lagres aldri i skyen fra MediaLab. */
export const DROPBOX_UPLOAD_MAX = 150 * 1024 * 1024
export const DROPBOX_UPLOAD_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'tif', 'tiff', 'pdf', 'zip', 'json', 'motion', 'svg', 'txt']
export const DROPBOX_IMAGE = /\.(png|jpe?g|webp|gif)$/i
/** Verktøyene godtar bare Blob-er med bildetype. Mangler den i svaret fra Dropbox, settes den fra filnavnet. */
export function imageBlob(blob: Blob, name: string): Blob {
  if (/^image\//.test(blob.type)) return blob
  const ext = (DROPBOX_IMAGE.exec(name)?.[1] ?? '').toLowerCase()
  return ext ? new Blob([blob], { type: `image/${ext === 'jpg' ? 'jpeg' : ext}` }) : blob
}
export const REDIRECT_ROUTE = 'dropbox'

const MIME_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/tiff': 'tif', 'application/pdf': 'pdf', 'application/zip': 'zip', 'application/json': 'json' }
/** Filnavn med tillatt filendelse (fra typen hvis navnet mangler en). */
export function withExtension(name: string, mime: string): string {
  const base = (name || 'fil').trim() || 'fil'
  const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(base)?.[1] ?? '').toLowerCase()
  if (DROPBOX_UPLOAD_EXT.includes(ext)) return base
  const add = MIME_EXT[mime.split(';')[0]?.trim().toLowerCase() ?? '']
  return add ? `${base}.${add}` : base
}

const STATE_KEY = 'medialab.dbx.state'
const RETURN_KEY = 'medialab.dbx.return'
const OFF: DropboxStatus = { configured: false, connected: false, allowed: false, accountName: null }

/** Bare adresser i appen selv kan være mål etter innloggingen (ingen åpen omdirigering). */
export function safeReturn(v: string | null | undefined): string {
  return typeof v === 'string' && /^\/app\/(?!\/)[^\s\\]*$/.test(v) && !v.startsWith('/app/dropbox') ? v : '/app/'
}

interface Deps {
  server?: typeof callServer
  fetchImpl?: typeof fetch
  storage?: () => Storage | null
  go?: (url: string) => void
}

export function createDropboxService(token: () => Promise<string | null>, deps: Deps = {}): DropboxService {
  const server = deps.server ?? callServer
  const doFetch = deps.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const storage = deps.storage ?? (() => { try { return window.sessionStorage } catch { return null } })
  const go = deps.go ?? ((url: string) => window.location.assign(url))
  const call = async <T>(action: string, body: unknown = {}) => server<T & { ok: boolean }>(await token(), action, body)
  let cached: Promise<DropboxStatus> | null = null

  return {
    status(force = false) {
      if (!cached || force) {
        cached = call<{ configured: boolean; connected: boolean; allowed?: boolean; account_name?: string | null }>('dropbox.status')
          .then((r) => ({ configured: !!r.configured, connected: !!r.connected, allowed: r.allowed !== false && !!r.configured, accountName: r.account_name ?? null }))
          .catch(() => {
            cached = null   // prøv igjen neste gang
            return OFF   // utilgjengelig eller ikke satt opp: vis ingenting
          })
      }
      return cached
    },
    async connect(returnTo) {
      const r = await call<{ url: string; state: string }>('dropbox.start')
      const s = storage()
      s?.setItem(STATE_KEY, r.state)
      s?.setItem(RETURN_KEY, safeReturn(returnTo ?? window.location.pathname + window.location.search + window.location.hash))
      cached = null
      go(r.url)
    },
    async finish(query) {
      const s = storage()
      const expected = s?.getItem(STATE_KEY) ?? null
      const returnTo = safeReturn(s?.getItem(RETURN_KEY))
      s?.removeItem(STATE_KEY)
      s?.removeItem(RETURN_KEY)
      if (query.error) throw new ServiceError(query.error === 'access_denied' ? 'dropbox_denied' : 'dropbox_error')
      // state må være den samme som denne nettleseren startet med (mot innlogging startet av noen andre)
      if (!query.code || !query.state || !expected || query.state !== expected) throw new ServiceError('dropbox_state_invalid')
      const r = await call<{ account_name: string | null }>('dropbox.finish', { code: query.code, state: query.state })
      cached = null
      return { accountName: r.account_name ?? null, returnTo }
    },
    async disconnect() {
      const r = await call<{ revoked: boolean }>('dropbox.disconnect')
      cached = null
      return { revoked: !!r.revoked }
    },
    async list(path = '', cursor = null) {
      const r = await call<{ entries: DropboxEntry[]; cursor: string | null; has_more: boolean }>('dropbox.list', cursor ? { cursor } : { path })
      return { entries: r.entries ?? [], cursor: r.cursor ?? null, hasMore: !!r.has_more }
    },
    async thumbs(paths) {
      const out: Record<string, string> = {}
      for (let i = 0; i < paths.length; i += 25) Object.assign(out, (await call<{ thumbs: Record<string, string> }>('dropbox.thumbs', { paths: paths.slice(i, i + 25) })).thumbs)
      return out
    },
    async download(path) {
      const r = await call<{ url: string }>('dropbox.link', { path })
      let res: Response
      try {
        res = await doFetch(r.url, { signal: AbortSignal.timeout(120000) })
      } catch {
        throw new ServiceError('network')
      }
      if (res.status === 404 || res.status === 409) throw new ServiceError('dropbox_not_found')
      if (!res.ok) throw new ServiceError('dropbox_error')
      return res.blob()
    },
    createFolder: (name, folder) => call<{ path: string }>('dropbox.createFolder', { name, folder }),
    move: (path, folder) => call<{ path: string }>('dropbox.move', { path, folder }),
    rename: (path, name) => call<{ path: string }>('dropbox.move', { path, folder: path.slice(0, path.lastIndexOf('/')), name }),
    async remove(path) {
      await call('dropbox.remove', { path })
    },
    async upload(blob, name, folder = '') {
      const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] ?? '').toLowerCase()
      if (!DROPBOX_UPLOAD_EXT.includes(ext)) throw new ServiceError('type_not_allowed')
      if (blob.size <= 0 || blob.size > DROPBOX_UPLOAD_MAX) throw new ServiceError('too_large')
      const r = await call<{ url: string; path: string }>('dropbox.uploadLink', { name, folder, size: blob.size })
      let res: Response
      try {
        res = await doFetch(r.url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: blob, signal: AbortSignal.timeout(600000) })
      } catch {
        throw new ServiceError('network')
      }
      if (res.status === 429) throw new ServiceError('dropbox_rate_limited')
      if (!res.ok) throw new ServiceError(res.status === 409 ? 'dropbox_full' : 'upload_failed')
      const meta = (await res.json().catch(() => null)) as { path_display?: string } | null
      return { path: meta?.path_display ?? r.path }
    },
  }
}

/** Resultat av å løse en `dbx:`-referanse. `missing` viser hvorfor (ikke koblet til, filen finnes ikke, annen feil). */
export type DropboxResolved = { ok: true; blob: Blob } | { ok: false; missing: 'not_configured' | 'not_connected' | 'not_found' | 'error' }

/**
 * Løser en `dbx:`-referanse ved lasting av et prosjekt. Mangler tilkoblingen eller filen, meldes den som manglende
 * (prosjektet vises likevel, med plassholder). Liten og selvstendig, så den kan kobles inn i en felles løser for
 * referanser (`m:`, `ch:`, `dbx:`).
 */
export async function resolveDropboxRef(svc: DropboxService | null | undefined, ref: string): Promise<DropboxResolved> {
  if (!isDropboxRef(ref)) return { ok: false, missing: 'error' }
  if (!svc) return { ok: false, missing: 'not_configured' }
  const st = await svc.status()
  if (!st.configured) return { ok: false, missing: 'not_configured' }
  if (!st.connected) return { ok: false, missing: 'not_connected' }
  try {
    return { ok: true, blob: await svc.download(refPath(ref)) }
  } catch (e) {
    const code = e instanceof ServiceError ? e.code : ''
    if (code === 'dropbox_not_found') return { ok: false, missing: 'not_found' }
    if (code === 'dropbox_not_connected' || code === 'dropbox_reauth') {
      void svc.status(true)
      return { ok: false, missing: 'not_connected' }
    }
    return { ok: false, missing: 'error' }
  }
}
