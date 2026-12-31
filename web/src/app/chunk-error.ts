/** Feil fra dynamisk import (ny versjon publisert, nettverksbrudd), også når stilarket til delen ikke kom. */
export function isChunkLoadError(error: Error): boolean {
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i
    .test(error.message)
}
