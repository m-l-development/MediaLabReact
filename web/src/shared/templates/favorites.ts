import { useCallback, useMemo, useState } from 'react'
import { userStore } from '../../infrastructure/local-user'

/** Fanen «Favoritter» i malbiblioteket. */
export const FAV = 'fav:'
/** Favorittene ligger per bruker i nettleseren. Photo og Campaign bruker samme maler, og derfor samme liste. */
export const PHOTO_FAVS = 'photodesign.tpl.fav'
export const THUMB_FAVS = 'thumbstudio.tpl.fav'
const MAX = 500

export function readFavs(key: string): string[] {
  try {
    const v: unknown = JSON.parse(userStore.get(key) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Slår favoritten av eller på. Leser på nytt først, så en annen fane ikke mister sine. */
export function toggleFav(key: string, id: string): string[] {
  const cur = readFavs(key)
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur].slice(0, MAX)
  userStore.set(key, JSON.stringify(next))
  return next
}

export function useFavs(key: string | undefined): { favs: ReadonlySet<string>; toggle: (id: string) => void } {
  const [list, setList] = useState<string[]>(() => (key ? readFavs(key) : []))
  const toggle = useCallback((id: string) => { if (key) setList(toggleFav(key, id)) }, [key])
  const favs = useMemo(() => new Set(list), [list])
  return { favs, toggle }
}
