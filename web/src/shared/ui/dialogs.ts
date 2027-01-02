import { langStore, type Lang } from '../i18n/i18n'
import { okLabel, show, splitText } from './ask-box'

/** Svar fra en bekreftelse. Testene svarer med en gang; appen venter på brukeren. */
export type Answer = boolean | null | Promise<boolean | null>

const CANCEL: Record<Lang, string> = { no: 'Avbryt', en: 'Cancel' }
const SAVE: Record<Lang, string> = { no: 'Lagre', en: 'Save' }
const KEEP: Record<Lang, [string, string]> = { no: ['Hent tilbake', 'Forkast'], en: ['Restore', 'Discard'] }

/** Appens egne spørsmål, navnefelt og meldinger (ask-box.ts) på valgt språk. Bruk aldri nettleserens confirm, prompt eller alert. */
export const dialogs = {
  /** Et ja/nei-spørsmål. Avbryt, Esc og klikk utenfor er nei. */
  async confirm(text: string, ok?: string): Promise<boolean> {
    const lang = langStore.get()
    return (await show({ kind: 'confirm', text, ok: ok ?? okLabel(splitText(text).title, lang), cancel: CANCEL[lang] })).by === 'ok'
  },
  /** Ulagrede endringer fra sist. true = hent tilbake, false = forkast, null = ikke svart (endringene skal ligge til neste gang). */
  async rescue(text: string): Promise<boolean | null> {
    const [ok, cancel] = KEEP[langStore.get()]
    const { by } = await show({ kind: 'confirm', text, ok, cancel })
    return by === 'gone' ? null : by === 'ok'
  },
  /** Ett tekstfelt. null = avbrutt. */
  async text(text: string, value = '', ok?: string): Promise<string | null> {
    const lang = langStore.get()
    const r = await show({ kind: 'text', text, value, ok: ok ?? SAVE[lang], cancel: CANCEL[lang] })
    return r.by === 'ok' ? r.value : null
  },
  async alert(text: string): Promise<void> {
    await show({ kind: 'alert', text, ok: 'OK', cancel: null })
  },
}

/** Gjør `fn` når svaret er ja. */
export function whenYes(a: Answer, fn: () => void): void {
  if (a instanceof Promise) void a.then((v) => { if (v) fn() })
  else if (a) fn()
}
