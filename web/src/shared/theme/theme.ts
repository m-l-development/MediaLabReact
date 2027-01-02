import { localStore } from '../lib/storage'
import { createStore, useStore } from '../lib/store'

export type Theme = 'dark' | 'light'

/** Samme nøkkel som dagens app (media-lab/src/legacy/theme.js). Mørk er standard. */
export const THEME_KEY = 'medialab.theme'

const readTheme = (): Theme => (localStore.get(THEME_KEY) === 'light' ? 'light' : 'dark')

export const themeStore = createStore<Theme>(readTheme())

/** Forsidens visning: kveldsbildet er den lyse og standard, nattbildet vises bare når brukeren har valgt mørk. Startsidene i
    verktøyene bruker samme bilde (data-look på <html>). */
const readLook = (): Theme => (localStore.get(THEME_KEY) === 'dark' ? 'dark' : 'light')
const lookStore = createStore<Theme>(readLook())
export const useLook = (): Theme => useStore(lookStore)

/** Forsiden er åpen: menyene der (konto, filer, tilbakemelding) følger forsidens visning. */
let onHub = false

function apply(theme: Theme): void {
  const shown = onHub ? lookStore.get() : theme
  document.documentElement.dataset.theme = shown
  document.documentElement.dataset.look = lookStore.get()
  document.documentElement.style.colorScheme = shown
}

export function setOnHub(on: boolean): void {
  onHub = on
  apply(themeStore.get())
}

export function initTheme(): void {
  apply(themeStore.get())
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY) {
      themeStore.set(readTheme())
      lookStore.set(readLook())
      apply(themeStore.get())
    }
  })
}

export function setTheme(theme: Theme): void {
  localStore.set(THEME_KEY, theme)
  themeStore.set(theme)
  lookStore.set(theme)
  apply(theme)
}

export const useTheme = (): Theme => useStore(themeStore)
