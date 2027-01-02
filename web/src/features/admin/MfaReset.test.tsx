import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { dialogs } from '../../shared/ui/dialogs'
import { ADM, DEV, setupAdmin } from './testkit'

describe('nullstille totrinn for en bruker', () => {
  it('totrinn: Developer nullstiller for en Admin, med bekreftelse', async () => {
    const { server } = setupAdmin(DEV, { hash: '#/brukere/a1', server: (a) => (a === 'mfa.status' ? { ok: true, on: true } : a === 'mfa.reset' ? { ok: true, email_sent: false } : undefined) })
    const drawer = await screen.findByRole('dialog', { name: 'Ada Admin' })
    const btn = await within(drawer).findByRole('button', { name: 'Nullstill totrinnsbekreftelse' })
    vi.spyOn(dialogs, 'confirm').mockImplementation(async () => false)
    fireEvent.click(btn)
    await waitFor(() => expect(dialogs.confirm).toHaveBeenCalled())
    expect(server).not.toHaveBeenCalledWith('tok', 'mfa.reset', expect.anything())
    vi.spyOn(dialogs, 'confirm').mockImplementation(async () => true)
    fireEvent.click(btn)
    expect(await screen.findByText(/e-posten ble ikke sendt/)).toBeTruthy()
    expect(server).toHaveBeenCalledWith('tok', 'mfa.reset', { user: 'a1' })
    expect(within(drawer).queryByRole('button', { name: 'Nullstill totrinnsbekreftelse' })).toBe(null)
    expect(await within(drawer).findByRole('button', { name: 'Nullstill på nytt' })).toBeTruthy()
    vi.restoreAllMocks()
  })
  it('totrinn: Admin får verken knapp eller oppslag for medlemmene sine', async () => {
    const { server } = setupAdmin(ADM, { hash: '#/brukere/u1' })
    const drawer = await screen.findByRole('dialog', { name: 'Ola Nordmann' })
    await act(async () => { await Promise.resolve() })
    expect(within(drawer).queryByRole('button', { name: /^Nullstill/ })).toBe(null)
    expect(server).not.toHaveBeenCalledWith('tok', 'mfa.status', expect.anything())
  })
  it('totrinn: en vanlig bruker uten app har ikke kortet; en gammel app kan fjernes', async () => {
    const off = setupAdmin(DEV, { hash: '#/brukere/u1', server: (a) => (a === 'mfa.status' ? { ok: true, on: false } : undefined) })
    let drawer = await screen.findByRole('dialog', { name: 'Ola Nordmann' })
    await waitFor(() => expect(off.server).toHaveBeenCalledWith('tok', 'mfa.status', { user: 'u1' }))
    expect(within(drawer).queryByText('Totrinnsbekreftelse')).toBe(null)
    cleanup()
    setupAdmin(DEV, { hash: '#/brukere/u1', server: (a) => (a === 'mfa.status' ? { ok: true, on: true } : undefined) })
    drawer = await screen.findByRole('dialog', { name: 'Ola Nordmann' })
    expect(await within(drawer).findByText(/ikke en rolle som krever totrinn/)).toBeTruthy()
  })
  it('totrinn: databasen sier nei → ingen knapp', async () => {
    setupAdmin(DEV, { hash: '#/brukere/a1', server: (a) => { if (a === 'mfa.status') throw new Error('forbidden'); return undefined } })
    const drawer = await screen.findByRole('dialog', { name: 'Ada Admin' })
    await act(async () => { await Promise.resolve() })
    expect(within(drawer).queryByRole('button', { name: /^Nullstill/ })).toBe(null)
  })
})
