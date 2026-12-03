import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { brandCache } from '../../services/brand'
import { ChurchDetail, ChurchesView } from './Churches'
import { ADM, setupAdmin, USR } from './testkit'

/** Merkevareprofil (L3) i Admin: Admin redigerer og lagrer i church_settings («brand:profile»), medlemmer ser den. */
const sections = {
  menigheter: ({ id, sub }: { id?: string | undefined; sub?: string | undefined }) => (id ? <ChurchDetail id={id} tab={sub} /> : <ChurchesView />),
}
const LOGO = 'ch:12345678-1234-1234-1234-123456789abc'
beforeEach(() => brandCache.clear())

describe('Merkevareprofil i Admin', () => {
  it('Admin: oppretter profilen med farge, font og guide; lagres med versjon 0 i brand:profile', async () => {
    const { data } = setupAdmin(ADM, { hash: '#/menigheter/c1/merkevare', sections, rpc: (fn) => (fn === 'church_settings_get' ? null : fn === 'church_settings_save' ? { version: 1 } : undefined) })
    const save = await screen.findByRole('button', { name: 'Opprett profilen' })
    // uten profil kan standardverdiene lagres som de er
    fireEvent.change(screen.getByLabelText('Hovedfarge (hex)'), { target: { value: '#123456' } })
    fireEvent.change(document.querySelector('[data-ch-brand-font="heading"]') as HTMLSelectElement, { target: { value: 'Inter' } })
    fireEvent.change(document.querySelector('[data-ch-brand-guide]') as HTMLTextAreaElement, { target: { value: 'Varm og enkel tone.' } })
    expect((save as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(save)
    await waitFor(() => expect(data.rpc).toHaveBeenCalledWith('church_settings_save', {
      p_church: 'c1', p_scope: 'brand:profile', p_version: 0,
      p_data: expect.objectContaining({ v: 1, logo: null, templates: false, guide: 'Varm og enkel tone.', fonts: { heading: 'Inter', body: null }, colors: expect.objectContaining({ primary: '#123456' }) }),
    }))
  })

  it('Medlem: ser profilen (fanen finnes), men kan ikke redigere', async () => {
    setupAdmin(USR, { hash: '#/menigheter/c1/merkevare', sections, rpc: (fn) => (fn === 'church_settings_get' ? { data: { v: 1, logo: LOGO, colors: { primary: '#aa0000', secondary: '#00aa00', accent: '#0000aa', dark: '#000000', light: '#ffffff' }, fonts: { heading: null, body: null }, guide: 'Profilguide her' }, version: 2, can_admin: false } : undefined) })
    expect(await screen.findByText('Merkevareprofilen redigeres av menighetens Admin og Designer.')).toBeTruthy()
    expect((document.querySelector('[data-ch-brand-guide]') as HTMLTextAreaElement).value).toBe('Profilguide her')
    expect((document.querySelector('[data-ch-brand-guide]') as HTMLTextAreaElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /Lagre profilen|Opprett profilen/ })).toBe(null)
    expect(screen.getByRole('link', { name: 'Merkevareprofil' })).toBeTruthy()
    // malprofilen (sentral): vises som av, og kan ikke endres av et vanlig medlem
    expect(document.querySelector('[data-ch-brand-templates]')?.getAttribute('data-ch-brand-templates')).toBe('off')
    expect((document.querySelector('[data-ch-brand-templates-on]') as HTMLInputElement).disabled).toBe(true)
  })

  it('Admin: malprofilen er AV som standard og kan slås PÅ for hele menigheten (lagres i profilen)', async () => {
    const prof = { v: 1, logo: null, colors: { primary: '#aa0000', secondary: '#00aa00', accent: '#0000aa', dark: '#000000', light: '#ffffff' }, fonts: { heading: null, body: null }, guide: '' }
    const { data } = setupAdmin(ADM, { hash: '#/menigheter/c1/merkevare', sections, rpc: (fn) => (fn === 'church_settings_get' ? { data: prof, version: 3, can_admin: true, can_edit: true } : fn === 'church_settings_save' ? { version: 4 } : undefined) })
    await screen.findByRole('button', { name: 'Lagre profilen' })
    expect(document.querySelector('[data-ch-brand-templates]')?.getAttribute('data-ch-brand-templates')).toBe('off')
    fireEvent.click(screen.getByLabelText('På – bruk menighetens designprofil der det er relevant'))
    await waitFor(() => expect(document.querySelector('[data-ch-brand-templates]')?.getAttribute('data-ch-brand-templates')).toBe('on'))
    fireEvent.click(screen.getByRole('button', { name: 'Lagre profilen' }))
    await waitFor(() => expect(data.rpc).toHaveBeenCalledWith('church_settings_save', expect.objectContaining({ p_scope: 'brand:profile', p_version: 3, p_data: expect.objectContaining({ templates: true }) })))
  })
})
