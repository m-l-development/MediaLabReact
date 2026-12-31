import type { LibPhoto } from '../../features/photo-design/engine/templates'
import type { CatalogEntry } from '../../shared/suggest'
import catalog from './katalog.json'
import photos from './photos.json'

/**
 * De 165 første Photo-malene. De vises ikke i appen lenger (fotomalene har tatt over), men lagrede prosjekter og kampanjer er
 * laget med dem, så testene passer på at de fortsatt åpnes og ser like ut. Bare for tester: ikke med i bygget.
 */
export const loadLibrary = (): Promise<LibPhoto[]> => Promise.resolve(photos as unknown as LibPhoto[])
export const loadPhotoCatalog = (): Promise<CatalogEntry[]> => Promise.resolve(catalog as CatalogEntry[])
