import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * NY-1 (revisjon/feil.md): `createServices` hadde to `return` etter hverandre, så `dropbox` ble aldri registrert.
 * Testen bruker en falsk backend og en falsk klient (ingen nettverkskall, ingen ekte nøkler).
 */
const fakeClient = { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null }, error: null }) }, from: () => ({}), rpc: async () => ({ data: null, error: null }) }

async function load(withBackend: boolean) {
  vi.resetModules()
  vi.doMock('../infrastructure/config', () => ({ backend: withBackend ? { url: 'http://test.invalid', anonKey: 'test-anon' } : null, devRef: null }))
  vi.doMock('../infrastructure/supabase/client', () => ({ getClient: () => fakeClient }))
  vi.doMock('../infrastructure/supabase/auth-adapter', () => ({ createSupabaseAuthAdapter: () => ({ getSession: async () => null, onChange: () => () => undefined }) }))
  vi.doMock('../infrastructure/supabase/data-adapter', () => ({ createSupabaseDataAdapter: () => ({ select: async () => [], rpc: async () => null }) }))
  vi.doMock('../services/auth/auth-service', () => ({ createAuthService: () => ({ accessToken: async () => null, state: { get: () => ({ status: 'anon' }) } }) }))
  const { createServices } = await import('./services')
  return createServices({} as never)
}

afterEach(() => {
  vi.doUnmock('../infrastructure/config')
  vi.doUnmock('../infrastructure/supabase/client')
  vi.doUnmock('../infrastructure/supabase/auth-adapter')
  vi.doUnmock('../infrastructure/supabase/data-adapter')
  vi.doUnmock('../services/auth/auth-service')
})

describe('createServices (NY-1)', () => {
  it('med backend: både cloudProjects og dropbox er registrert', async () => {
    const s = await load(true)
    expect(s.cloudProjects).toBeDefined()
    expect(s.dropbox).toBeDefined()
    expect(typeof s.dropbox?.status).toBe('function')
  })

  it('uten backend: ingen dropbox (skjult som før), cloudProjects finnes fortsatt', async () => {
    const s = await load(false)
    expect(s.dropbox).toBeUndefined()
    expect(s.cloudProjects).toBeDefined()
  })
})
