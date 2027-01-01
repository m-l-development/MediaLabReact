import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ADM, setupAdmin } from './testkit'

describe('nullstille totrinn for en bruker', () => {
  it('totrinn: Admin nullstiller for et medlem, med bekreftelse; uten rettighet vises ingenting', async () => {
    const { server } = setupAdmin(ADM, { hash: '#/brukere/u1', server: (a) => (a === 'mfa.status' ? { ok: true, on: true } : a === 'mfa.reset' ? { ok: true, email_sent: false } : undefined) })
    const drawer = await screen.findByRole('dialog', { name: 'Ola Nordmann' })
    const btn = await within(drawer).findByRole('button', { name: 'Nullstill totrinnsbekreftelse' })
    vi.stubGlobal('confirm', vi.fn(() => false))
    fireEvent.click(btn)
    await waitFor(() => expect(window.confirm).toHaveBeenCalled())
    expect(server).not.toHaveBeenCalledWith('tok', 'mfa.reset', expect.anything())
    vi.stubGlobal('confirm', vi.fn(() => true))
    fireEvent.click(btn)
    expect(await screen.findByText(/e-posten ble ikke sendt/)).toBeTruthy()
    expect(server).toHaveBeenCalledWith('tok', 'mfa.reset', { user: 'u1' })
    expect(within(drawer).queryByRole('button', { name: 'Nullstill totrinnsbekreftelse' })).toBe(null)
    expect(await within(drawer).findByRole('button', { name: 'Nullstill på nytt' })).toBeTruthy()
    vi.unstubAllGlobals()
  })
  it('totrinn: databasen sier nei → ingen knapp', async () => {
    setupAdmin(ADM, { hash: '#/brukere/u1', server: (a) => { if (a === 'mfa.status') throw new Error('forbidden'); return undefined } })
    const drawer = await screen.findByRole('dialog', { name: 'Ola Nordmann' })
    await act(async () => { await Promise.resolve() })
    expect(within(drawer).queryByText(/autentiseringsapp/)).toBe(null)
  })
})
