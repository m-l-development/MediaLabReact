import { createAdminService } from '../services/admin'
import { createCollabService } from '../services/collab'
import { createMailService } from '../services/mail'
import { createAccountService } from '../services/account'
import { createRequestInbox, createRequestService } from '../services/requests'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createAuthService } from '../services/auth/auth-service'
import { createCommunityService } from '../services/community'
import { createFilesService } from '../services/files'
import { createChurchSettings } from '../services/shared-setup'
import { createFeedbackService } from '../services/feedback'
import { createLoopDiskService } from '../services/loop-disk'
import { App } from './App'
import { createRouter } from './router'

function setup(path = '/app/') {
  history.replaceState(null, '', path)
  const router = createRouter()
  const auth = createAuthService({ auth: null, data: null, dev: true })
  const services = { auth, community: createCommunityService(null), files: createFilesService(null, () => auth.accessToken()), churchSettings: createChurchSettings(null), feedback: createFeedbackService(null), account: createAccountService({ auth: null, data: null, token: async () => null }), requests: createRequestService(async () => { throw new Error('ingen server') }), admin: createAdminService(null, async () => null), collab: createCollabService(null, async () => null), requestInbox: createRequestInbox(null, async () => null), mail: createMailService(null, async () => null), loopDisk: createLoopDiskService(null), router }
  render(<App services={services} />)
  return services
}

// verktøyene lastes som egne moduler; Loop Studio er stor og kan bruke over 5 s første gang mens hele testsettet kjører
describe('App (lokal utvikling uten backend)', { timeout: 30000 }, () => {
  it('viser forsiden som i dag: tittel, kortene og snarveien til «Dine medier»', async () => {
    setup()
    expect(await screen.findByRole('heading', { level: 1, name: 'Media Lab' })).toBeTruthy()
    for (const name of ['Loop Studio', 'Thumbnail Studio']) expect(screen.getByText(name)).toBeTruthy()
    expect(screen.getByRole('button', { name: /SoMe/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Tools/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Dine medier/ }).getAttribute('href')).toBe('/app/medier')
  })

  it('åpner mappene SoMe og Tools (#some/#tools) med verktøyene inni', async () => {
    setup()
    fireEvent.click(await screen.findByRole('button', { name: /SoMe/ }))
    expect(location.hash).toBe('#some')
    expect(screen.getByRole('link', { name: /Motion Design/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Photo Design/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Mockups/ })).toBeNull()
    // ett trykk til en annen fane, og filene står der hele tiden
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }))
    expect(location.hash).toBe('#tools')
    expect(screen.getByRole('link', { name: /Mockups/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Motion Design/ })).toBeNull()
    expect(screen.getByRole('link', { name: /Dine medier/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Alle' }))
    expect(screen.getByRole('link', { name: /Motion Design/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Mockups/ })).toBeTruthy()
  })

  it('navigerer til et verktøy uten sideinnlasting, med «← Media Lab» til forsiden', async () => {
    setup('/app/')
    const link = await screen.findByRole('link', { name: /Loop Studio/ })
    await act(async () => {
      fireEvent.click(link)
    })
    expect(location.pathname).toBe('/app/loop-studio')
    expect(await screen.findByRole('heading', { level: 1, name: 'Loop Studio' }, { timeout: 45000 })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Se demo/ }).getAttribute('href')).toBe('/app/loop-studio?mal=week&demo=1')
    for (const a of screen.getAllByRole('link', { name: /Media Lab/ })) expect(a.getAttribute('href')).toBe('/app/')
  }, 60000) // Loop Studio-modulen (med fontbiblioteket) tar ~9 s å transformere alene og over 20 s under full parallell kjøring; ventingen over tillater 45 s

  it('direkte adresse til et verktøy som er bygget (Isolate Subject) og ett som ikke er det', async () => {
    setup('/app/isolate-subject')
    expect(await screen.findByRole('heading', { level: 1, name: 'Isolate Subject' }, { timeout: 20000 })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Slipp et bilde her/ })).toBeTruthy()
  })

  it('«Dine medier» har egen side', async () => {
    setup('/app/medier')
    expect(await screen.findByRole('heading', { level: 1, name: 'Dine medier' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Last opp' })).toBeTruthy()
  })

  it('ukjent adresse gir «Siden finnes ikke»', async () => {
    setup('/app/tull')
    expect(await screen.findByRole('heading', { name: 'Siden finnes ikke' })).toBeTruthy()
  })

  it('bytter språk (NO/EN) og tema, og husker valget', async () => {
    setup()
    fireEvent.click(await screen.findByRole('button', { name: 'EN' }))
    expect(await screen.findByRole('link', { name: /Your media/ })).toBeTruthy()
    expect(localStorage.getItem('medialab.lang')).toBe('en')
    fireEvent.click(screen.getByRole('button', { name: 'Switch between light and dark' }))
    // forsiden: den lyse visningen er standard, så første trykk gir den mørke
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('medialab.theme')).toBe('dark')
    fireEvent.click(screen.getByRole('button', { name: 'Switch between light and dark' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('medialab.theme')).toBe('light')
    fireEvent.click(screen.getByRole('button', { name: 'NO' }))
  })
})
