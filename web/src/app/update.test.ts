import { describe, expect, it, vi } from 'vitest'
import { AWAY, createUpdateWatcher, FOCUS_EVERY, SNOOZE, type UpdateDeps } from './update'
import { createIdle, nothingOpen } from './update-idle'

function deps(o: Partial<UpdateDeps> = {}): UpdateDeps {
  let t = 1000
  return { build: 'a1', enabled: true, fetchVersion: async () => 'b2', save: async () => true, busy: () => false, hidden: () => false, now: () => t++, ...o }
}

describe('varsel om ny versjon (PLT-04)', () => {
  it('ny versjon: arbeidet lagres og kortet vises', async () => {
    const save = vi.fn(async () => true as const)
    const w = createUpdateWatcher(deps({ save }))
    await w.check()
    expect(save).toHaveBeenCalledOnce()
    expect(w.state.get()).toEqual({ open: true, phase: 'saved' })
  })
  it('samme versjon, skjult fane, nettverksfeil eller av: ingenting skjer', async () => {
    for (const o of [{ fetchVersion: async () => 'a1' }, { hidden: () => true }, { fetchVersion: async () => null }, { enabled: false }]) {
      const w = createUpdateWatcher(deps(o))
      await w.check()
      expect(w.state.get().open).toBe(false)
    }
  })
  it('venter mens verktøyet er opptatt (eksport, AI)', async () => {
    let busy = true
    const w = createUpdateWatcher(deps({ busy: () => busy }))
    await w.check()
    expect(w.state.get().open).toBe(false)
    busy = false
    await w.check()
    expect(w.state.get().open).toBe(true)
  })
  it('«Senere» skjuler kortet i 10 minutter', async () => {
    let now = 0
    const w = createUpdateWatcher(deps({ now: () => now }))
    await w.check()
    w.later()
    expect(w.state.get().open).toBe(false)
    now = SNOOZE - 1
    await w.check()
    expect(w.state.get().open).toBe(false)
    now = SNOOZE + 1
    await w.check()
    expect(w.state.get().open).toBe(true)
  })
  it('lagring som feiler eller ingenting å lagre, gir riktig tekst; «Oppdater nå» lagrer før omlasting', async () => {
    const w1 = createUpdateWatcher(deps({ save: async () => false }))
    await w1.check()
    expect(w1.state.get().phase).toBe('failed')
    const w2 = createUpdateWatcher(deps({ save: async () => null }))
    await w2.check()
    expect(w2.state.get().phase).toBe('nothing')
    const order: string[] = []
    w2.setTool({ save: async () => { order.push('save'); return true }, busy: () => false })
    await w2.updateNow(() => order.push('reload'))
    expect(order).toEqual(['save', 'reload'])
  })
  it('«Oppdater nå» laster ikke siden på nytt når arbeidet ikke kunne lagres – først når brukeren ber om det igjen', async () => {
    const reload = vi.fn()
    const w = createUpdateWatcher(deps({ save: async () => null }))
    await w.check()
    w.setTool({ save: async () => false, busy: () => false })
    await w.updateNow(reload)
    expect(reload).not.toHaveBeenCalled()
    expect(w.state.get()).toEqual({ open: true, phase: 'failed' })
    await w.updateNow(reload)
    expect(reload).toHaveBeenCalledOnce()
  })
})

describe('installert app henter ny versjon selv når ingenting er åpent', () => {
  it('ubrukt: lastes på nytt uten kort; er versjonen alt prøvd, vises kortet', async () => {
    const tried = new Set<string>()
    const autoReload = vi.fn((v: string) => !tried.has(v) && !!tried.add(v))
    const w = createUpdateWatcher(deps({ idle: () => true, autoReload }))
    await w.check()
    expect(autoReload).toHaveBeenCalledWith('b2')
    expect(w.state.get().open).toBe(false)
    await w.check()
    expect(w.state.get().open).toBe(true)
  })
  it('i bruk, eller tatt i bruk mens versjonen hentes: kortet vises, aldri omlasting', async () => {
    const autoReload = vi.fn(() => true)
    let idle = true
    const w = createUpdateWatcher(deps({ idle: () => idle, autoReload, fetchVersion: async () => { idle = false; return 'b2' } }))
    await w.check()
    expect(autoReload).not.toHaveBeenCalled()
    expect(w.state.get().open).toBe(true)
  })
  it('opptatt eller samme versjon: aldri omlasting', async () => {
    const autoReload = vi.fn(() => true)
    await createUpdateWatcher(deps({ idle: () => true, autoReload, busy: () => true })).check()
    await createUpdateWatcher(deps({ idle: () => true, autoReload, fetchVersion: async () => 'a1' })).check()
    expect(autoReload).not.toHaveBeenCalled()
  })
  it('kortet sto åpent da brukeren gikk: tatt fram igjen etter en pause oppdateres appen', async () => {
    let idle = false
    const autoReload = vi.fn(() => true)
    const w = createUpdateWatcher(deps({ idle: () => idle, autoReload }))
    await w.check()
    expect(w.state.get().open).toBe(true)
    idle = true
    await w.check()
    expect(autoReload).toHaveBeenCalledOnce()
  })
  it('vindusfokus sjekker høyst én gang i minuttet', async () => {
    let now = 0
    const fetchVersion = vi.fn(async () => 'a1')
    const w = createUpdateWatcher(deps({ now: () => now, fetchVersion }))
    await w.checkSoon()
    now = FOCUS_EVERY - 1
    await w.checkSoon()
    expect(fetchVersion).toHaveBeenCalledOnce()
    now = FOCUS_EVERY
    await w.checkSoon()
    expect(fetchVersion).toHaveBeenCalledTimes(2)
  })
  it('ubrukt fra start til første trykk, og igjen etter en lang nok pause', () => {
    let now = 0
    const idle = createIdle(window, () => now)
    expect(idle.get()).toBe(true)
    window.dispatchEvent(new Event('pointerdown'))
    expect(idle.get()).toBe(false)
    window.dispatchEvent(new Event('blur'))
    now = AWAY - 1
    window.dispatchEvent(new Event('focus'))
    expect(idle.get()).toBe(false)
    window.dispatchEvent(new Event('blur'))
    now += AWAY
    window.dispatchEvent(new Event('focus'))
    expect(idle.get()).toBe(true)
  })
  it('åpen dialog eller utfylt tekst regnes som arbeid', () => {
    document.body.innerHTML = '<input type="search"><textarea></textarea><div role="alertdialog"></div>'
    expect(nothingOpen(document)).toBe(true)
    document.querySelector('textarea')!.value = 'Hei'
    expect(nothingOpen(document)).toBe(false)
    document.body.innerHTML = '<div role="dialog"></div>'
    expect(nothingOpen(document)).toBe(false)
    document.body.innerHTML = ''
  })
})
