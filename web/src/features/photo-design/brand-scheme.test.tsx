import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext, type Services } from '../../app/services'
import type { Me } from '../../domain/account'
import { defaultBrand } from '../../domain/brand'
import { brandCache } from '../../services/brand'
import type { SettingsRow } from '../../services/shared-setup'
import { createStore } from '../../shared/lib/store'
import { ColorBar } from './Colors'
import type { Scheme } from './engine/model'
import { tr } from './texts'

/** L3: «Menighetens profil» i Photos fargevalg – bare når menigheten har en profil, og bare når brukeren velger den. */
function setup(row: SettingsRow | null, value: Scheme | null = null) {
  const me = { id: 'u1', roles: [], churches: [{ id: 'c1', name: 'Menighet' }] } as unknown as Me
  const services = {
    churchSettings: { available: () => true, get: vi.fn(async () => row), save: vi.fn() },
    auth: { state: createStore({ status: 'ready', me }) },
  } as unknown as Services
  const onChange = vi.fn()
  render(
    <ServicesContext value={services}>
      <ColorBar value={value} onChange={onChange} tx={(p, v) => tr('no', p, v)} scope="home" />
    </ServicesContext>,
  )
  return { onChange, services }
}

beforeEach(() => brandCache.clear())

describe('Photo Design: fargevalget «Menighetens profil»', () => {
  it('vises ikke uten profil, og ingenting endres', async () => {
    const { onChange, services } = setup(null)
    await vi.waitFor(() => expect(services.churchSettings.get).toHaveBeenCalledWith('c1', 'brand:profile'))
    expect(screen.queryByRole('button', { name: /Menighetens profil/ })).toBe(null)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('med profil: knappen gir et vanlig fargevalg (egne farger) fra profilen, uten å endre noe før du klikker', async () => {
    const p = { ...defaultBrand(), colors: { primary: '#102030', secondary: '#00aa00', accent: '#ffcc00', dark: '#000000', light: '#fafafa' } }
    const { onChange } = setup({ data: p, version: 1 })
    const btn = await screen.findByRole('button', { name: /Menighetens profil/ })
    expect(onChange).not.toHaveBeenCalled()
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(btn)
    expect(onChange).toHaveBeenCalledWith({ k: 'custom', c: ['#102030', '#fafafa', '#ffcc00'], r: [0, 1, 2] })
  })

  it('markeres som valgt når dokumentets farger er profilens', async () => {
    const p = { ...defaultBrand(), colors: { primary: '#102030', secondary: '#00aa00', accent: '#ffcc00', dark: '#000000', light: '#fafafa' } }
    setup({ data: p, version: 1 }, { k: 'custom', c: ['#ffcc00', '#102030', '#fafafa'], r: [1, 2, 0] })
    const btn = await screen.findByRole('button', { name: /Menighetens profil/ })
    expect(btn.getAttribute('aria-pressed')).toBe('true')
  })
})
