import { sessionStore } from '../shared/lib/storage'
import { isChunkLoadError } from './chunk-error'

/**
 * Selvreparasjon (PLT-05): feiler en programfil (f.eks. like etter en publisering, når en gammel fil er husket i
 * nettleseren), hentes sidens filer forbi hurtigbufferen og siden lastes én gang til. Det skjer bare når et verktøy skal
 * åpnes (ingen åpne arbeider går tapt), og bare når nettet svarer: uten nett ville omlastingen gitt en tom side.
 *
 * Feil i selve oppstartsfilen fanges av det innebygde skriptet fra dagens app (lagt inn ved bygging, vite.config.ts, og
 * uendret på grunn av hashen i CSP-en). Det skriptet laster siden på nytt ved enhver feilet fil. Når appen kjører, slås det
 * derfor av med `appStarted`: ellers kunne en vindusdel som ikke lot seg hente, lukke en editor med ulagret arbeid.
 */
/** Flagget det innebygde skriptet leser: satt = skriptet gjør ingenting. */
export const HEAL_KEY = 'medialab.heal'
/** Når siden sist ble lastet på nytt for et verktøy: høyst én gang per HEAL_WAIT, så det aldri blir en løkke. */
export const HEAL_TOOL_KEY = 'medialab.heal.tool'
const HEAL_WAIT = 5 * 60_000

export interface HealDeps {
  urls(): string[]
  /** → noe når nettet svarte (også 404), undefined når det ikke gjorde det. */
  refetch(url: string): Promise<unknown>
  reload(): void
}

const browser: HealDeps = {
  urls: () =>
    Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[type=module][src],link[rel=modulepreload][href],link[rel=stylesheet][href*="/assets/"]')).map((e) =>
      'src' in e && e.src ? e.src : (e as HTMLLinkElement).href,
    ),
  refetch: (u) => fetch(u, { cache: 'reload', credentials: 'same-origin' }).catch(() => undefined),
  reload: () => location.reload(),
}

/** Kan feilen repareres med en omlasting (ikke prøvd nettopp)? */
export const canHeal = (error: Error): boolean => isChunkLoadError(error) && Date.now() - Number(sessionStore.get(HEAL_TOOL_KEY) ?? 0) > HEAL_WAIT

/** Prøver å reparere etter en feil ved lasting av et verktøy. → true når siden lastes på nytt. */
export async function healChunk(error: Error, d: HealDeps = browser): Promise<boolean> {
  if (!canHeal(error)) return false
  sessionStore.set(HEAL_TOOL_KEY, String(Date.now()))
  const failed = /(https?:\/\/\S+)/.exec(error.message)?.[1]
  const urls = [...new Set([...(failed ? [failed] : []), ...d.urls()])]
  const answers = await Promise.all(urls.map((u) => d.refetch(u)))
  if (!answers.some(Boolean)) {
    sessionStore.remove(HEAL_TOOL_KEY)
    return false
  }
  d.reload()
  return true
}

/**
 * Appen har startet: det innebygde skriptet slås av så lenge siden er åpen, og feilede deler gir en vanlig feil der de
 * brukes. Skriptet ser flagget som satt bare i denne siden; det ligger ikke i sessionStorage. Et lagret flagg måtte vært
 * fjernet når siden forlates, og det rekker ikke alltid fram: da ville neste side ikke kunnet reparere seg selv.
 */
export function appStarted(win: Window = window): void {
  try {
    win.sessionStorage.removeItem(HEAL_KEY)
    // i forhåndsvisningen er lagringen et vanlig objekt i minnet: da endres bare det, ikke prototypen alle objekter deler
    const store = win.sessionStorage, own = Object.getPrototypeOf(store) as Storage
    const target = 'getItem' in own ? own : store, get = target.getItem
    target.getItem = function (this: Storage, key: string) { return key === HEAL_KEY ? '1' : get.call(this, key) }
  } catch {
    // låst nettleser: skriptet virker som før
  }
  // Skriptets lytter ville gjort en feilet import om til «undefined» (og åpnet verktøyet uten stilark). Den er lagt til før
  // alt annet, så den kan ikke stanses med en egen lytter; hendelsen leveres derfor ikke når appen kjører.
  const dispatch = win.dispatchEvent.bind(win)
  win.dispatchEvent = (e) => (e.type === 'vite:preloadError' ? true : dispatch(e))
}
