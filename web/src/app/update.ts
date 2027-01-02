/**
 * Varsel om ny versjon (PLT-04), samme regler som media-lab/src/shared/ml-update.js:
 * - Hvert bygg har et nummer (BUILD) og filen version.json. Siden sjekker ved oppstart, omtrent hvert femte minutt, når fanen
 *   blir synlig, og når vinduet tas i bruk igjen eller nettet kommer tilbake (høyst én gang i minuttet).
 * - Ved ny versjon lagres arbeidet (verktøyets livssyklus) og et kort med «Oppdater nå» / «Senere» vises.
 * - «Senere» skjuler kortet i 10 minutter. Ingen tvungen omlasting. Mens verktøyet er opptatt (eksport, AI), ventes det.
 * - Installert web-app (eget vindu, ofte åpent i dagevis og uten oppdater-knapp): står den på forsiden uten noe åpent, og er
 *   den nettopp startet eller tatt fram igjen etter en pause, hentes ny versjon uten spørsmål (`idle`). Høyst én gang per
 *   versjon; kommer den gamle likevel, vises kortet som ellers. Aldri med et verktøy, en dialog eller utfylt tekst åpen.
 * - I utvikling (BUILD = «dev») er sjekken av, med mindre en test slår den på (sessionStorage `ml.updateCheck`).
 */
import { createStore, type Store } from '../shared/lib/store'

/** Hvert femte minutt: hver sjekk er en forespørsel hos verten, og med mange åpne faner blir hvert minutt for mye. */
export const EVERY = 5 * 60 * 1000
export const SNOOZE = 10 * 60 * 1000
/** Vindusfokus kommer ofte; da sjekkes det høyst én gang i minuttet. */
export const FOCUS_EVERY = 60 * 1000
/** Så lenge må den installerte appen ha ligget ubrukt før den kan hente ny versjon av seg selv. */
export const AWAY = 10 * 60 * 1000

export type UpdatePhase = 'saving' | 'saved' | 'failed' | 'nothing'
export interface UpdateState { open: boolean; phase: UpdatePhase }

export interface UpdateDeps {
  build: string
  /** Versjonsnummeret som ligger ute nå (null ved nettverksfeil). */
  fetchVersion(): Promise<string | null>
  /** Lagrer det åpne verktøyets arbeid: true = lagret, false = kunne ikke lagre, null = ingenting å lagre. */
  save(): Promise<boolean | null>
  busy(): boolean
  hidden(): boolean
  now(): number
  enabled: boolean
  /** Sant når siden kan lastes på nytt uten at brukeren mister noe (se over). Mangler den, vises alltid kortet. */
  idle?(): boolean
  /** Laster siden på nytt av seg selv. → false når det alt er prøvd for denne versjonen. */
  autoReload?(version: string): boolean
}

export interface UpdateWatcher {
  state: Store<UpdateState>
  /** Én sjekk (kalles av tidtakeren og når fanen blir synlig). */
  check(): Promise<void>
  /** Som `check`, men høyst én gang i minuttet (vindusfokus, nettet tilbake). */
  checkSoon(): Promise<void>
  later(): void
  /** Verktøyet som er åpent nå (lagring og «opptatt»). */
  setTool(tool: Pick<UpdateDeps, 'save' | 'busy'>): void
  /** «Oppdater nå»: lagrer og laster siden på nytt (ikke når lagringen feilet, før brukeren har fått vite det). */
  updateNow(reload: () => void): Promise<void>
}

export function createUpdateWatcher(d: UpdateDeps): UpdateWatcher {
  const state = createStore<UpdateState>({ open: false, phase: 'nothing' })
  let snoozeUntil = 0
  let checking = false
  let lastCheck = -Infinity

  async function check() {
    if (!d.enabled) return
    const waiting = () => state.get().open || d.now() < snoozeUntil
    if (checking || d.hidden() || (waiting() && !d.idle?.())) return
    checking = true
    lastCheck = d.now()
    try {
      const v = await d.fetchVersion()
      if (!v || v === d.build || d.busy()) return
      // spørres på nytt etter hentingen: har brukeren begynt på noe i mellomtiden, vises kortet i stedet
      if (d.idle?.() && d.autoReload?.(v)) return
      if (waiting()) return
      state.set({ open: true, phase: 'saving' })
      const r = await d.save()
      state.set({ open: true, phase: r === true ? 'saved' : r === false ? 'failed' : 'nothing' })
    } finally {
      checking = false
    }
  }

  return {
    state,
    check,
    async checkSoon() {
      if (d.now() - lastCheck >= FOCUS_EVERY) await check()
    },
    setTool(tool) {
      d.save = tool.save
      d.busy = tool.busy
    },
    later() {
      snoozeUntil = d.now() + SNOOZE
      state.set({ open: false, phase: 'nothing' })
    },
    async updateNow(reload) {
      // kunne arbeidet ikke lagres, får brukeren vite det først; trykker de en gang til, er det deres valg
      const warned = state.get().phase === 'failed'
      state.set({ open: true, phase: 'saving' })
      if ((await d.save()) === false && !warned) {
        state.set({ open: true, phase: 'failed' })
        return
      }
      reload()
    },
  }
}
