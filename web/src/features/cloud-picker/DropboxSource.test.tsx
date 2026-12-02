import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ServicesContext, type Services } from '../../app/services'
import type { Me } from '../../domain/account'
import type { DropboxService, DropboxStatus } from '../../services/dropbox'
import { createStore } from '../../shared/lib/store'
import { CloudPicker } from './CloudPicker'

/** Dropbox-kilden i bildevelgeren (L9) med falsk tjeneste – ingen ekte Dropbox. */
function setup(status: DropboxStatus, withProp = true) {
  const blob = new Blob(['x'], { type: 'image/jpeg' })
  const dropbox = {
    status: vi.fn(async () => status),
    list: vi.fn(async (path: string) => ({
      entries: path === '' ? [{ tag: 'folder', name: 'Bilder', path: '/Bilder', size: null, modified: null }, { tag: 'file', name: 'a.jpg', path: '/a.jpg', size: 1, modified: null }, { tag: 'file', name: 'notat.pdf', path: '/notat.pdf', size: 1, modified: null }] : [],
      cursor: null, hasMore: false,
    })),
    thumbs: vi.fn(async () => ({ '/a.jpg': 'data:image/jpeg;base64,QUJD' })),
    download: vi.fn(async () => blob),
    connect: vi.fn(async () => undefined),
  } as unknown as DropboxService
  const me = { id: 'u1', roles: [], churches: [] } as unknown as Me
  const services = { files: { available: () => true, list: vi.fn(async () => []), urls: vi.fn(), upload: vi.fn() }, auth: { state: createStore({ status: 'ready', me }) }, dropbox } as unknown as Services
  const onPick = vi.fn()
  render(
    <ServicesContext value={services}>
      <CloudPicker title="cloud.pickLogo" dropbox={withProp} onPick={onPick} onClose={vi.fn()} />
    </ServicesContext>,
  )
  return { onPick, dropbox, blob }
}

describe('Dropbox i bildevelgeren', () => {
  it('koblet til: viser mapper og bilder (ikke andre filer), valg gir Blob og dbx:-referanse', async () => {
    const { onPick, blob } = setup({ configured: true, connected: true, allowed: true, accountName: 'Kari' })
    fireEvent.click(await screen.findByRole('tab', { name: 'Dropbox' }))
    expect(await screen.findByText('a.jpg')).toBeTruthy()
    expect(screen.getByText('Bilder')).toBeTruthy()
    expect(screen.queryByText('notat.pdf')).toBeNull()
    fireEvent.click(screen.getByText('a.jpg'))
    await waitFor(() => expect(onPick).toHaveBeenCalledWith({ ref: 'dbx:/a.jpg', id: '/a.jpg', name: 'a.jpg', blob }))
  })

  it('ikke koblet til: knapp for å koble til', async () => {
    const { dropbox } = setup({ configured: true, connected: false, allowed: true, accountName: null })
    fireEvent.click(await screen.findByRole('tab', { name: 'Dropbox' }))
    fireEvent.click(screen.getByRole('button', { name: 'Koble til Dropbox' }))
    expect(dropbox.connect).toHaveBeenCalled()
  })

  it('uten oppsett på serveren, eller uten valget, vises ingen Dropbox-fane', async () => {
    setup({ configured: false, connected: false, allowed: false, accountName: null })
    await screen.findByText(/Du er ikke medlem av en menighet/)
    expect(screen.queryByRole('tab', { name: 'Dropbox' })).toBeNull()
  })
})
