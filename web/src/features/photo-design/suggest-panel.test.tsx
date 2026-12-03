import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext, type Services } from '../../app/services'
import type { Me } from '../../domain/account'
import { defaultBrand } from '../../domain/brand'
import { brandCache } from '../../services/brand'
import type { SettingsRow } from '../../services/shared-setup'
import { createStore } from '../../shared/lib/store'
import type { PdDoc } from './engine/model'
import { SuggestPanel, type SuggestProps } from './SuggestPanel'

/** L8: «Forslag» – valg med faste lister, 3–5 kort, og de tre måtene å bruke et forslag på. */
function setup(row: SettingsRow | null, p: Partial<SuggestProps> = {}) {
  const me = { id: 'u1', roles: [], churches: [{ id: 'c1', name: 'Menighet' }] } as unknown as Me
  const services = {
    churchSettings: { available: () => true, get: vi.fn(async () => row), save: vi.fn() },
    auth: { state: createStore({ status: 'ready', me }) },
  } as unknown as Services
  const onUse = vi.fn<(d: PdDoc) => void>()
  const props = { mode: 'doc' as const, onUse, onColors: vi.fn(), onFonts: vi.fn(), date: new Date(2026, 11, 2), ...p }
  render(<ServicesContext value={services}><SuggestPanel {...props} /></ServicesContext>)
  return { ...props, onUse }
}

beforeEach(() => brandCache.clear())

describe('Photo Design: designforslag', () => {
  it('starter på advent i desember, viser 3–5 forslag, og bare farger/fonter/hele gir riktige data', async () => {
    const p = setup(null, { format: { w: 1080, h: 1350 } })
    expect(document.querySelector('[data-suggest-occ="advent"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('[data-suggest-fmt="p45"]')?.getAttribute('aria-pressed')).toBe('true')
    const cards = await vi.waitFor(() => {
      const c = document.querySelectorAll('[data-suggest-card]')
      expect(c.length).toBeGreaterThanOrEqual(3)
      return c
    }, { timeout: 20000 })
    expect(cards.length).toBeLessThanOrEqual(5)
    const first = cards[0] as HTMLElement
    fireEvent.click(within(first).getByRole('button', { name: 'Bare farger' }))
    expect(p.onColors).toHaveBeenCalledWith(expect.objectContaining({ k: 'custom', r: [0, 1, 2] }))
    fireEvent.click(within(first).getByRole('button', { name: 'Bare fonter' }))
    expect(p.onFonts).toHaveBeenCalledWith(expect.objectContaining({ heading: expect.objectContaining({ font: expect.any(String) }) }))
    fireEvent.click(within(first).getByRole('button', { name: 'Bruk hele forslaget' }))
    expect(p.onUse).toHaveBeenCalledWith(expect.objectContaining({ w: 1080, h: 1350 }))
    // ingen profil: ingen profilvalg
    expect(document.querySelector('[data-suggest-brand]')).toBe(null)
  }, 30000)

  it('med profil, men malprofil AV (standard): forslagene vises i malenes egne farger, uten profilvalg', async () => {
    const prof = { ...defaultBrand(), colors: { primary: '#102030', secondary: '#00aa00', accent: '#ffcc00', dark: '#000000', light: '#fafafa' } }
    const p = setup({ data: prof, version: 1 }, { mode: 'new' })
    const use = await screen.findAllByRole('button', { name: 'Bruk forslaget' }, { timeout: 20000 })
    expect(document.querySelector('[data-suggest-brand]')).toBe(null)
    fireEvent.click(use[0] as HTMLElement)
    expect(p.onUse.mock.calls[0]?.[0].scheme ?? null).toBe(null)
  }, 30000)

  it('med profil og malprofil PÅ: vises i profilens farger og fonter, og kan slås av', async () => {
    const prof = { ...defaultBrand(), colors: { primary: '#102030', secondary: '#00aa00', accent: '#ffcc00', dark: '#000000', light: '#fafafa' }, templates: true }
    const p = setup({ data: prof, version: 1 }, { mode: 'new' })
    const box = await screen.findByRole('checkbox', { name: 'Vis i menighetens farger' }, { timeout: 20000 })
    expect((box as HTMLInputElement).checked).toBe(true)
    const use = await screen.findAllByRole('button', { name: 'Bruk forslaget' }, { timeout: 20000 })
    expect(screen.queryByRole('button', { name: 'Bare farger' })).toBe(null)
    fireEvent.click(use[0] as HTMLElement)
    expect(p.onUse.mock.calls[0]?.[0].scheme).toEqual({ k: 'brand', c: ['#102030', '#00aa00', '#ffcc00'], r: [0, 1, 2] })
    fireEvent.click(box)
    fireEvent.click((await screen.findAllByRole('button', { name: 'Bruk forslaget' }))[0] as HTMLElement)
    expect(p.onUse.mock.calls[1]?.[0].scheme ?? null).toBe(null)
  }, 30000)
})
