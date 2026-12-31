import { useCallback, useSyncExternalStore } from 'react'

/** Følger en medieregel (for eksempel «PC med mus») mens siden er åpen. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback((cb: () => void) => {
    const m = window.matchMedia?.(query)
    m?.addEventListener('change', cb)
    return () => m?.removeEventListener('change', cb)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false, () => false)
}
