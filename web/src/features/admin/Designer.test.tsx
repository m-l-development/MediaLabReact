import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { brandCache } from '../../services/brand'
import { ChurchDetail, ChurchesView } from './Churches'
import { ADM, setupAdmin, USR } from './testkit'

/** «Designer» (brand_profile_edit per menighet): Admin gir/fjerner, Designer redigerer bare merkevareprofilen. */
const sections = {
  menigheter: ({ id, sub }: { id?: string | undefined; sub?: string | undefined }) => (id ? <ChurchDetail id={id} tab={sub} /> : <ChurchesView />),
}
const perm = (church: string, user: string) => ({ church_id: church, user_id: user, permission: 'brand_profile_edit', granted_at: '2026-12-02T10:00:00Z', granted_by_name: 'Ada Admin' })
beforeEach(() => brandCache.clear())

describe('Designer i Admin', () => {
  it('Admin ser «Designer» ved medlemmet og kan fjerne og gi tillatelsen', async () => {
    const { data } = setupAdmin(ADM, { hash: '#/menigheter/c1/medlemmer', sections, rpc: (fn) => (fn === 'church_permissions_list' ? [perm('c1', 'u1')] : fn === 'church_permission_set' ? { changed: true } : undefined) })
    await waitFor(() => expect(document.querySelector('[data-ch-designer="u1"]')).toBeTruthy())
    expect(document.querySelector('[data-ch-designer="d1"]')).toBe(null)
    const off = await screen.findByRole('button', { name: 'Fjern Designer' })
    fireEvent.click(off)
    await waitFor(() => expect(data.rpc).toHaveBeenCalledWith('church_permission_set', { p_church: 'c1', p_user: 'u1', p_permission: 'brand_profile_edit', p_on: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Gjør til Designer' }))
    await waitFor(() => expect(data.rpc).toHaveBeenCalledWith('church_permission_set', { p_church: 'c1', p_user: 'd1', p_permission: 'brand_profile_edit', p_on: true }))
    // Admin selv får ingen Designer-knapp
    expect(screen.getAllByRole('button', { name: /Designer/ })).toHaveLength(2)
  })

  it('Designer kan opprette merkevareprofilen i sin menighet', async () => {
    const { data } = setupAdmin(USR, { hash: '#/menigheter/c1/merkevare', sections, rpc: (fn) => (fn === 'church_permissions_list' ? [perm('c1', 'u1')] : fn === 'church_settings_get' ? null : fn === 'church_settings_save' ? { version: 1 } : undefined) })
    const save = await screen.findByRole('button', { name: 'Opprett profilen' })
    expect(screen.getByText('Du er Designer i menigheten og kan redigere merkevareprofilen.')).toBeTruthy()
    expect(document.querySelector('[data-ch-brand-readonly]')).toBe(null)
    fireEvent.change(document.querySelector('[data-ch-brand-guide]') as HTMLTextAreaElement, { target: { value: 'Designerens guide.' } })
    fireEvent.click(save)
    await waitFor(() => expect(data.rpc).toHaveBeenCalledWith('church_settings_save', expect.objectContaining({ p_church: 'c1', p_scope: 'brand:profile', p_version: 0, p_data: expect.objectContaining({ guide: 'Designerens guide.' }) })))
    // ingen Admin-knapper for Designer
    expect(screen.queryByRole('button', { name: /Gjør til Designer|Fjern Designer/ })).toBe(null)
  })

  it('Designer i en annen menighet gir ingen redigering her (per menighet)', async () => {
    setupAdmin(USR, { hash: '#/menigheter/c1/merkevare', sections, rpc: (fn) => (fn === 'church_permissions_list' ? [perm('c2', 'u1')] : fn === 'church_settings_get' ? null : undefined) })
    expect(await screen.findByText('Merkevareprofilen redigeres av menighetens Admin og Designer.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Lagre profilen|Opprett profilen/ })).toBe(null)
  })

  it('databasens can_edit gjør profilen redigerbar også uten listen', async () => {
    setupAdmin(USR, { hash: '#/menigheter/c1/merkevare', sections, rpc: (fn) => (fn === 'church_settings_get' ? { data: { v: 1, logo: null, colors: { primary: '#aa0000', secondary: '#00aa00', accent: '#0000aa', dark: '#000000', light: '#ffffff' }, fonts: { heading: null, body: null }, guide: 'G' }, version: 2, can_admin: false, can_edit: true } : undefined) })
    expect(await screen.findByRole('button', { name: 'Lagre profilen' })).toBeTruthy()
  })
})
