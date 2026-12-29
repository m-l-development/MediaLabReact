import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext, type Services } from '../../app/services'
import type { Me } from '../../domain/account'
import { defaultBrand } from '../../domain/brand'
import { brandCache } from '../../services/brand'
import { setPersonalTemplateProfile } from '../brand/useTemplateProfile'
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

beforeEach(() => {
  brandCache.clear()
  setPersonalTemplateProfile('c1', null)
})

const COLORS = { primary: '#102030', secondary: '#00aa00', accent: '#ffcc00', dark: '#000000', light: '#fafafa' }

describe('Photo Design: fargevalget «Menighetens profil»', () => {
  it('vises ikke uten profil, og ingenting endres', async () => {
    const { onChange, services } = setup(null)
    await vi.waitFor(() => expect(services.churchSettings.get).toHaveBeenCalledWith('c1', 'brand:profile'))
    expect(screen.queryByRole('button', { name: /Menighetens profil/ })).toBe(null)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('malprofilen er AV som standard: profilen finnes, men knappen vises ikke og ingenting endres', async () => {
    const { onChange, services } = setup({ data: { ...defaultBrand(), colors: COLORS }, version: 1, can_edit: false })
    await vi.waitFor(() => expect(services.churchSettings.get).toHaveBeenCalledWith('c1', 'brand:profile'))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: /Menighetens profil/ })).toBe(null)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('sentralt PÅ, men slått av for meg: knappen vises ikke', async () => {
    setPersonalTemplateProfile('c1', 'off')
    const { services } = setup({ data: { ...defaultBrand(), colors: COLORS, templates: true }, version: 1 })
    await vi.waitFor(() => expect(services.churchSettings.get).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: /Menighetens profil/ })).toBe(null)
  })

  it('sentralt AV: en vanlig bruker kan ikke slå den på for seg selv; Designer/Admin kan (eget designarbeid)', async () => {
    setPersonalTemplateProfile('c1', 'on')
    const a = setup({ data: { ...defaultBrand(), colors: COLORS }, version: 1, can_edit: false })
    await vi.waitFor(() => expect(a.services.churchSettings.get).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: /Menighetens profil/ })).toBe(null)
    document.body.innerHTML = ''
    brandCache.clear()
    setup({ data: { ...defaultBrand(), colors: COLORS }, version: 1, can_edit: true })
    expect(await screen.findByRole('button', { name: /Menighetens profil/ })).toBeTruthy()
  })

  it('med profil (malprofil PÅ): knappen gir et vanlig fargevalg (egne farger) fra profilen, uten å endre noe før du klikker', async () => {
    const p = { ...defaultBrand(), colors: COLORS, templates: true }
    const { onChange } = setup({ data: p, version: 1 })
    const btn = await screen.findByRole('button', { name: /Menighetens profil/ })
    expect(onChange).not.toHaveBeenCalled()
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(btn)
    expect(onChange).toHaveBeenCalledWith({ k: 'brand', c: ['#102030', '#00aa00', '#ffcc00'], r: [0, 1, 2] })
  })

  it('markeres som valgt når dokumentets farger er profilens', async () => {
    const p = { ...defaultBrand(), colors: COLORS, templates: true }
    setup({ data: p, version: 1 }, { k: 'brand', c: ['#102030', '#00aa00', '#ffcc00'], r: [0, 1, 2] })
    const btn = await screen.findByRole('button', { name: /Menighetens profil/ })
    expect(btn.getAttribute('aria-pressed')).toBe('true')
  })
})
