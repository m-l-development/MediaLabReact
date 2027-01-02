import { afterEach, describe, expect, it } from 'vitest'
import { langStore } from '../i18n/i18n'
import { okLabel, splitText } from './ask-box'
import { dialogs } from './dialogs'

const box = () => document.querySelector<HTMLDialogElement>('[data-ml-ask]')
const press = (sel: string) => box()?.querySelector<HTMLButtonElement>(sel)?.click()

afterEach(() => { langStore.set('no') })

describe('teksten deles i overskrift og forklaring', () => {
  it.each([
    ['Slette «Møtepromo»? Du kan hente tilbake fra papirkurven i 30 dager.', 'Slette «Møtepromo»?', 'Du kan hente tilbake fra papirkurven i 30 dager.', 'Slett'],
    ['Slette «Hva nå? Del 2. ferdig»?', 'Slette «Hva nå? Del 2. ferdig»?', '', 'Slett'],
    ['Slette prosjektet?\nPåske. Uke 2?', 'Slette prosjektet?', 'Påske. Uke 2?', 'Slett'],
    ['Slette «A» for godt? Dette kan ikke angres.', 'Slette «A» for godt?', 'Dette kan ikke angres.', 'Slett for godt'],
    ['Fjerne Kari fra St. Olav menighet?\n\nKontoen slettes ikke.', 'Fjerne Kari fra St. Olav menighet?', 'Kontoen slettes ikke.', 'Fjern'],
    ['Endre den samlede lagringsgrensen: 1024 MB → 2048 MB?\n\nIngen filer slettes.', 'Endre den samlede lagringsgrensen: 1024 MB → 2048 MB?', 'Ingen filer slettes.', 'Endre'],
    ['Endringene dine kunne ikke lagres. Vil du gå ut likevel?', 'Vil du gå ut likevel?', 'Endringene dine kunne ikke lagres.', 'Gå ut'],
    ['Slette forespørselen permanent (f.eks. spam)? Handlingen loggføres.', 'Slette forespørselen permanent (f.eks. spam)?', 'Handlingen loggføres.', 'Slett for godt'],
  ])('%s', (text, title, body, ok) => {
    expect(splitText(text)).toEqual({ title, body })
    expect(okLabel(title, 'no')).toBe(ok)
  })
  it('engelsk', () => {
    const { title } = splitText('Your changes could not be saved. Leave anyway?')
    expect([title, okLabel(title, 'en')]).toEqual(['Leave anyway?', 'Leave'])
  })
})

describe('svarene', () => {
  it('ja, avbryt og Esc', async () => {
    const a = dialogs.confirm('Slette «A»?')
    expect(box()?.querySelector('[data-ml-ask-ok]')?.textContent).toBe('Slett')
    press('[data-ml-ask-ok]')
    expect(await a).toBe(true)
    expect(box()).toBeNull()
    const b = dialogs.confirm('Slette «A»?')
    press('[data-ml-ask-no]')
    expect(await b).toBe(false)
    const c = dialogs.confirm('Slette «A»?')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(await c).toBe(false)
  })
  it('ulagrede endringer: Esc forkaster aldri', async () => {
    const a = dialogs.rescue('Det finnes endringer som ikke ble lagret. Vil du hente dem tilbake?')
    expect(box()?.querySelector('[data-ml-ask-ok]')?.textContent).toBe('Hent tilbake')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(await a).toBeNull()
    const b = dialogs.rescue('Vil du hente dem tilbake?')
    press('[data-ml-ask-no]')
    expect(await b).toBe(false)
  })
  it('navnefelt: teksten eller null', async () => {
    const a = dialogs.text('Nytt navn', 'Gammelt')
    const input = box()?.querySelector('input') as HTMLInputElement
    expect(input.value).toBe('Gammelt')
    input.value = 'Nytt'
    press('[data-ml-ask-ok]')
    expect(await a).toBe('Nytt')
    const b = dialogs.text('Nytt navn')
    press('[data-ml-ask-no]')
    expect(await b).toBeNull()
  })
  it('ett vindu om gangen, og samme spørsmål på nytt gir samme svar', async () => {
    const a = dialogs.confirm('Fortsette?'), same = dialogs.confirm('Fortsette?'), b = dialogs.confirm('Fjerne B?')
    expect(document.querySelectorAll('[data-ml-ask]')).toHaveLength(1)
    press('[data-ml-ask-ok]')
    expect(await Promise.all([a, same])).toEqual([true, true])
    await new Promise((r) => setTimeout(r))
    expect(box()?.querySelector('h2')?.textContent).toBe('Fjerne B?')
    press('[data-ml-ask-no]')
    expect(await b).toBe(false)
  })
  it('hurtigtastene bak vinduet er stille mens det er åpent', async () => {
    let n = 0
    const k = () => { n++ }
    window.addEventListener('keydown', k, true)
    const a = dialogs.confirm('Slette «A»?')
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(n).toBe(0)
    press('[data-ml-ask-no]')
    await a
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(n).toBe(1)
    window.removeEventListener('keydown', k, true)
  })
})
