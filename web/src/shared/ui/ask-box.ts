/**
 * Appens egne spørsmål, navnefelt og meldinger i stedet for nettleserens confirm, prompt og alert. Teksten deles selv:
 * spørsmålet blir overskrift, resten forklaring, og knappen sier hva som skjer («Slett») i stedet for «OK».
 *
 * Vanlig DOM og ikke React: kan brukes fra kontrollere, og vinduet står der i samme øyeblikk som det spørres.
 * Uten appens tekster, så innloggingssiden i media-lab også kan bruke filen. I appen brukes `dialogs` (dialogs.ts).
 */
import s from './dialogs.module.css'

type Lang = 'no' | 'en'

/** Begynnelsen på spørsmålet → teksten på knappen. Den første som passer, gjelder. */
const VERBS: Record<Lang, readonly (readonly [RegExp, string])[]> = {
  no: [
    [/^slette\b.*\b(permanent|for godt)\b/, 'Slett for godt'], [/^slette\b/, 'Slett'], [/^fjerne\b/, 'Fjern'], [/^tømme\b/, 'Tøm'],
    [/^deaktivere\b/, 'Deaktiver'], [/^avslutte\b/, 'Avslutt'], [/^trekke tilbake\b/, 'Trekk tilbake'], [/^avslå/, 'Avslå'],
    [/^gi fra deg\b/, 'Gi fra meg'], [/^gi deg selv\b/, 'Gi tilgang'], [/^gi\b/, 'Gi rollen'], [/^logge ut\b/, 'Logg ut'], [/^koble fra\b/, 'Koble fra'],
    [/^tilbakestille\b/, 'Tilbakestill'], [/^gjenopprette\b/, 'Gjenopprett'], [/^erstatte\b/, 'Erstatt'], [/^bytte\b/, 'Bytt'],
    [/^forkaste\b/, 'Forkast'], [/^oppdatere\b/, 'Oppdater'], [/^bruke\b/, 'Bruk'], [/^endre\b/, 'Endre'], [/^lagre\b/, 'Lagre'],
    [/^legge\b/, 'Legg til'], [/^flytte\b/, 'Flytt'], [/^sette menigheten til sletting\b/, 'Sett til sletting'],
    [/^(gå tilbake|gå ut)\b/, 'Gå ut'], [/^ta opp\b/, 'Ta opp'], [/^fortsette\b/, 'Fortsett'],
  ],
  en: [
    [/^permanently delete\b/, 'Delete permanently'], [/^delete\b/, 'Delete'], [/^remove\b/, 'Remove'], [/^clear\b/, 'Clear'],
    [/^(temporarily )?deactivate\b/, 'Deactivate'], [/^disable\b/, 'Disable'], [/^end\b/, 'End'], [/^withdraw\b/, 'Withdraw'], [/^decline\b/, 'Decline'],
    [/^give up\b/, 'Give up'], [/^give yourself\b/, 'Give access'], [/^give\b/, 'Give the role'], [/^sign\b/, 'Sign out'], [/^disconnect\b/, 'Disconnect'],
    [/^reset\b/, 'Reset'], [/^restore\b/, 'Restore'], [/^replace\b/, 'Replace'], [/^change\b/, 'Change'], [/^discard\b/, 'Discard'],
    [/^update\b/, 'Update'], [/^use\b/, 'Use'], [/^save\b/, 'Save'], [/^add\b/, 'Add'], [/^move\b/, 'Move'],
    [/^set the church for deletion\b/, 'Set for deletion'], [/^(go back|leave)\b/, 'Leave'], [/^record\b/, 'Record'], [/^continue\b/, 'Continue'],
  ],
}

/** Deler teksten i setninger. Punktum og spørsmålstegn inni «navn» og parenteser deler ikke. */
function sentences(text: string): string[] {
  const out: string[] = []
  let depth = 0, from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string, next = text[i + 1]
    if ('«“('.includes(c)) depth++
    else if ('»”)'.includes(c)) depth = Math.max(0, depth - 1)
    else if (c === '\n' ? text.slice(from, i).trim() : depth === 0 && '.?!'.includes(c) && (next === undefined || /\s/.test(next))) {
      out.push(text.slice(from, i + 1))
      from = i + 1
      depth = 0
    }
  }
  if (text.slice(from).trim()) out.push(text.slice(from))
  return out
}

const verb = (text: string, lang: Lang): string | undefined => {
  const q = text.toLowerCase().replace(/^(vil du|do you want to) /, '')
  return VERBS[lang].find(([re]) => re.test(q))?.[1]
}

/** Overskrift (spørsmålet, ellers første setning) og resten av teksten. */
export function splitText(text: string): { title: string; body: string } {
  const parts = sentences(text)
  const q = Math.max(0, parts.findIndex((p) => p.trim().endsWith('?')))
  // «Fjerne Kari fra St. Olav menighet?»: punktumet hører til navnet når teksten begynner med spørsmålet
  const from = verb(text, 'no') ?? verb(text, 'en') ? 0 : q
  const title = parts.slice(from, q + 1).join('').trim()
  return {
    title: (title || text).replace(/[:.]$/, ''),
    body: [...parts.slice(0, from), ...parts.slice(q + 1)].join('').replace(/\n{3,}/g, '\n\n').trim(),
  }
}

export const okLabel = (title: string, lang: Lang): string => verb(title, lang) ?? 'OK'

export interface Spec { kind: 'confirm' | 'text' | 'alert'; text: string; ok: string; cancel: string | null; value?: string; host?: Element }
/** `host`: der vinduet henter fargene fra. `ok`: hovedknappen. `no`: den andre knappen. `gone`: Esc, klikk utenfor eller nettleserens tilbake. */
type Outcome = { by: 'ok' | 'no' | 'gone'; value: string }

let current: { box: HTMLDialogElement; gone: () => void } | null = null
const waiting = new Map<string, Promise<Outcome>>()
let last: Promise<unknown> = Promise.resolve()

/** Ett vindu om gangen. Det samme spørsmålet to ganger på rad (dragning i en skyver) gir samme svar. */
export function show(spec: Spec): Promise<Outcome> {
  const key = JSON.stringify([spec.kind, spec.text, spec.value])
  const same = waiting.get(key)
  if (same) return same
  const p = (current || waiting.size ? last.then(() => open(spec)) : open(spec)).finally(() => waiting.delete(key))
  waiting.set(key, p)
  last = p
  return p
}

let ids = 0
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string | undefined, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  e.textContent = text
  return e
}

function open(spec: Spec): Promise<Outcome> {
  return new Promise((res) => {
    const { title, body } = splitText(spec.text)
    const id = `ml-ask-${++ids}`
    const back = document.activeElement
    const box = el('dialog', s.dialog)
    box.setAttribute('role', spec.kind === 'text' ? 'dialog' : 'alertdialog')
    box.setAttribute('aria-modal', 'true')
    box.setAttribute('aria-labelledby', id)
    box.setAttribute('data-ml-popup', '')
    box.setAttribute('data-ml-ask', spec.kind)
    const form = el('form', s.form)
    form.noValidate = true
    const head = el('h2', s.title, title)
    head.id = id
    form.append(head)
    if (body) {
      const p = el('p', s.body, body)
      p.id = `${id}-b`
      box.setAttribute('aria-describedby', p.id)
      form.append(p)
    }
    let input: HTMLInputElement | null = null
    if (spec.kind === 'text') {
      input = el('input', s.input)
      input.value = spec.value ?? ''
      input.autocomplete = 'off'
      input.setAttribute('aria-labelledby', id)
      form.append(input)
    }
    const foot = el('div', s.foot)
    const ok = el('button', s.ok, spec.ok)
    ok.type = 'submit'
    ok.setAttribute('data-ml-ask-ok', '')

    let done = false
    const finish = (by: Outcome['by']) => {
      if (done) return
      done = true
      current = null
      if (box.open) box.close()
      box.remove()
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
      res({ by, value: input?.value ?? '' })
    }
    if (spec.cancel) {
      const no = el('button', s.cancel, spec.cancel)
      no.type = 'button'
      no.setAttribute('data-ml-ask-no', '')
      no.addEventListener('click', () => finish('no'))
      foot.append(no)
    }
    foot.append(ok)
    form.append(foot)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      finish('ok')
    })
    box.append(form)
    // et dobbeltklikk på knappen som åpnet vinduet, skal ikke lukke det igjen
    const since = performance.now()
    box.addEventListener('click', (e) => { if (e.target === box && performance.now() - since > 400) finish('gone') })
    // Androids tilbakeknapp
    box.addEventListener('cancel', (e) => { e.preventDefault(); finish('gone') })
    box.addEventListener('close', () => finish('gone'))
    // det som ligger bak (menyer som lukkes av klikk utenfor, React) skal ikke merke vinduet
    for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'contextmenu', 'wheel', 'focusin', 'focusout']) box.addEventListener(t, (e) => e.stopPropagation())
    const host = spec.host ?? document.body
    host.append(box)
    current = { box, gone: () => finish('gone') }
    box.showModal()
    if (input) {
      input.focus()
      input.select()
    } else ok.focus()
  })
}

if (typeof window !== 'undefined') {
  /* Verktøyenes hurtigtaster lytter på hele siden. Filen lastes med appen, så denne lytteren står først i køen. */
  const keys = (e: KeyboardEvent) => {
    if (!current) return
    e.stopImmediatePropagation()
    if (e.type === 'keydown' && e.key === 'Escape') {
      e.preventDefault()
      current.gone()
    } else if (!current.box.contains(e.target as Node)) e.preventDefault()
  }
  window.addEventListener('keydown', keys, true)
  window.addEventListener('keyup', keys, true)
  for (const t of ['paste', 'copy', 'cut', 'pointerdown', 'mousedown']) window.addEventListener(t, (e) => { if (current) e.stopImmediatePropagation() }, true)
  // siden bak byttes ut: spørsmålet gjelder ikke lenger
  window.addEventListener('popstate', () => current?.gone())
}
