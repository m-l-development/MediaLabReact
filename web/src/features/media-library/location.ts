import { useSyncExternalStore } from 'react'

/**
 * Stedet i «Dine medier» ligger i adressens #-del (#mappe/<navn>, #dropbox/<mappe>/<mappe>), så nettleserens tilbakeknapp
 * går én mappe tilbake, og omlasting viser det samme stedet.
 */
export type Place = { at: 'local'; folder: string | null } | { at: 'dropbox'; path: string }

const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export function parsePlace(hash: string): Place {
  const [head, ...rest] = hash.replace(/^#/, '').split('/')
  const parts = rest.filter(Boolean).map(decode)
  if (head === 'dropbox') return { at: 'dropbox', path: parts.map((p) => `/${p}`).join('') }
  return { at: 'local', folder: head === 'mappe' && parts[0] ? parts[0] : null }
}

export function placeHash(p: Place): string {
  if (p.at === 'dropbox') return `#dropbox${p.path.split('/').map(encodeURIComponent).join('/')}`
  return p.folder === null ? '' : `#mappe/${encodeURIComponent(p.folder)}`
}

const CHANGED = 'medialab:place'
const subscribe = (f: () => void) => {
  window.addEventListener('popstate', f)
  window.addEventListener(CHANGED, f)
  return () => {
    window.removeEventListener('popstate', f)
    window.removeEventListener(CHANGED, f)
  }
}

export function usePlace(): [Place, (p: Place, replace?: boolean) => void] {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return [parsePlace(hash), goPlace]
}

function goPlace(p: Place, replace = false): void {
  const hash = placeHash(p)
  if (hash === window.location.hash) return
  const url = window.location.pathname + window.location.search + hash
  if (replace) window.history.replaceState(window.history.state, '', url)
  else window.history.pushState(null, '', url)
  window.dispatchEvent(new Event(CHANGED))
}
