import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSupabaseDataAdapter } from '../infrastructure/supabase/data-adapter'
import { createAuthService } from './auth/auth-service'
import { createAdminService } from './admin'
import { ServiceError } from './errors'
import { cachedBlob, claimFileCache, clearFileCache, limiter, originalBlob, rememberBlob } from './file-cache'
import { createFilesService } from './files'
import { createLoopDiskService, type LoopDiskRow } from './loop-disk'
import { retryRead } from './retry'
import { createChurchSettings } from './shared-setup'

/** Mange samtidige brukere: ingen unødvendige nedlastinger, trygge nye forsøk og hele lister også over 1000 rader. */
const NOW = '2026-12-30T10:00:00+00:00'

describe('felles grunnoppsett hentes bare på nytt når det er endret', () => {
  const setup = (row: Record<string, unknown> | null, head = true) => {
    const state = { row }
    const rpc = vi.fn(async (fn: string) => {
      if (fn === 'church_settings_get') return structuredClone(state.row)
      if (!head) throw new ServiceError('not_found')
      if (!state.row) return null
      const { data: _d, ...rest } = state.row
      return rest
    })
    return { state, rpc, svc: createChurchSettings({ rpc } as never), names: () => rpc.mock.calls.map((c) => c[0]) }
  }
  it('uendret versjon: bare versjonen hentes, og mottakeren får sin egen kopi', async () => {
    const k = setup({ data: { a: { b: 1 } }, version: 3, updated_at: NOW, can_admin: false })
    const first = await k.svc.get('c1', 'loopstudio:week')
    ;(first!.data as { a: { b: number } }).a.b = 99
    k.state.row!.can_admin = true
    const again = await k.svc.get('c1', 'loopstudio:week')
    expect(again).toEqual({ data: { a: { b: 1 } }, version: 3, updated_at: NOW, can_admin: true })
    expect(k.names()).toEqual(['church_settings_get', 'church_settings_head'])
  })
  it('ny versjon, eller slettet og laget på nytt med samme versjon: alt hentes', async () => {
    const k = setup({ data: { a: 1 }, version: 1, updated_at: NOW })
    await k.svc.get('c1', 's:x')
    k.state.row = { data: { a: 2 }, version: 1, updated_at: '2026-12-30T10:05:00+00:00' }
    expect((await k.svc.get('c1', 's:x'))?.data).toEqual({ a: 2 })
    k.state.row = null
    expect(await k.svc.get('c1', 's:x')).toBeNull()
  })
  it('andre menigheter og områder blandes ikke', async () => {
    const k = setup({ data: {}, version: 1, updated_at: NOW })
    await k.svc.get('c1', 's:x')
    await k.svc.get('c2', 's:x')
    await k.svc.get('c1', 's:y')
    expect(k.names()).toEqual(['church_settings_get', 'church_settings_get', 'church_settings_get'])
  })
  it('databasen mangler funksjonen (før migreringen): virker som før, og spør ikke igjen', async () => {
    const k = setup({ data: { a: 1 }, version: 1, updated_at: NOW }, false)
    for (let i = 0; i < 3; i++) expect((await k.svc.get('c1', 's:x'))?.data).toEqual({ a: 1 })
    expect(k.names()).toEqual(['church_settings_get', 'church_settings_head', 'church_settings_get', 'church_settings_get'])
  })
  it('ingen tilgang lenger: feilen går videre, og den gamle raden vises ikke', async () => {
    const k = setup({ data: { a: 1 }, version: 1, updated_at: NOW })
    await k.svc.get('c1', 's:x')
    k.rpc.mockRejectedValueOnce(new ServiceError('forbidden'))
    await expect(k.svc.get('c1', 's:x')).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('menighetens disk', () => {
  const loop = (id: string, version = 1): LoopDiskRow => ({ id, church_id: 'c1', name: id, base: 'week', data: { programText: `${id}${version}`, slides: [], cfg: {} }, version, updated_at: `t${version}` })
  it('henter bare innholdet i looper som er nye eller endret; slettede forsvinner', async () => {
    let rows = [loop('a'), loop('b')]
    const select = vi.fn(async (_t: string, o: { columns?: string; inList?: { id: string[] } }) => {
      const l = o.inList ? rows.filter((r) => o.inList!.id.includes(r.id)) : rows
      return (o.columns?.includes('data') ? l : l.map(({ id, version, updated_at }) => ({ id, version, updated_at }))) as never
    })
    const s = createLoopDiskService({ select } as never)
    expect(await s.list('c1')).toEqual(rows)
    expect(await s.list('c1')).toEqual(rows)
    expect(select).toHaveBeenCalledTimes(2)
    expect(select.mock.calls[1]![1].columns).toBe('id, version, updated_at')
    rows = [loop('c'), loop('b', 2)]
    expect(await s.list('c1')).toEqual(rows)
    expect(select.mock.calls[3]![1].inList).toEqual({ id: ['c', 'b'] })
  })
})

describe('nye forsøk ved forbigående feil', () => {
  const nap = async () => undefined
  it('prøver på nytt ved overbelastning og nettfeil, men aldri ved avslag', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new ServiceError('overloaded')).mockRejectedValueOnce(new ServiceError('network')).mockResolvedValue('ok')
    expect(await retryRead(fn, 3, 1, nap)).toBe('ok')
    const no = vi.fn().mockRejectedValue(new ServiceError('forbidden'))
    await expect(retryRead(no, 3, 1, nap)).rejects.toMatchObject({ code: 'forbidden' })
    expect(no).toHaveBeenCalledTimes(1)
    const always = vi.fn().mockRejectedValue(new ServiceError('overloaded'))
    await expect(retryRead(always, 3, 1, nap)).rejects.toMatchObject({ code: 'overloaded' })
    expect(always).toHaveBeenCalledTimes(3)
  })
  it('databasekall: lesing prøves på nytt, lagring sendes bare én gang', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: 'PGRST003' } }))
    const d = createSupabaseDataAdapter({ rpc } as never)
    await expect(d.rpc('church_settings_save')).rejects.toMatchObject({ code: 'overloaded' })
    expect(rpc).toHaveBeenCalledTimes(1)
    await expect(d.rpc('whoami')).rejects.toMatchObject({ code: 'overloaded' })
    expect(rpc).toHaveBeenCalledTimes(4)
  })
})

describe('feil uten kode fra databasen', () => {
  it.each([[0, 'network'], [503, 'overloaded'], [502, 'overloaded'], [520, 'overloaded'], [400, 'invalid']])('status %i gir %s', async (status, code) => {
    const rpc = async () => ({ data: null, status, error: { code: '', message: 'x' } })
    await expect(createSupabaseDataAdapter({ rpc } as never).rpc('church_settings_save')).rejects.toMatchObject({ code })
  })
})

describe('lange lister', () => {
  it('en lavere radgrense på serveren kutter ikke listen', async () => {
    const all = Array.from({ length: 1200 }, (_, i) => ({ id: i }))
    const from = () => {
      let a = 0
      const q = { select: () => q, order: () => q, range: (x: number) => { a = x; return q }, then: (f: (x: unknown) => unknown) => Promise.resolve({ data: all.slice(a, a + 500), count: 1200, error: null }).then(f) }
      return q
    }
    expect(await createSupabaseDataAdapter({ from } as never).select('app_users', { order: 'id', all: true })).toHaveLength(1200)
  })
  it('rader som blir slettet mens listen hentes, ødelegger den ikke', async () => {
    const from = () => {
      let a = 0
      const q = { select: () => q, order: () => q, range: (x: number) => { a = x; return q }, then: (f: (x: unknown) => unknown) => Promise.resolve(a ? { data: null, status: 416, error: { code: 'PGRST103' } } : { data: Array.from({ length: 1000 }, (_, id) => ({ id })), count: 1001, error: null }).then(f) }
      return q
    }
    expect(await createSupabaseDataAdapter({ from } as never).select('app_users', { order: 'id', all: true })).toHaveLength(1000)
  })
  it('all: henter alle sidene i en fast rekkefølge', async () => {
    const all = Array.from({ length: 2300 }, (_, i) => ({ id: i }))
    const orders: string[] = []
    const from = () => {
      let r: [number, number] = [0, 999]
      const q = { select: () => q, order: (k: string) => { orders.push(k); return q }, range: (a: number, b: number) => { r = [a, b]; return q }, then: (f: (x: unknown) => unknown) => Promise.resolve({ data: all.slice(r[0], r[1] + 1), error: null }).then(f) }
      return q
    }
    const rows = await createSupabaseDataAdapter({ from } as never).select('app_users', { order: ['email', 'id'], all: true })
    expect(rows).toEqual(all)
    expect(orders.slice(0, 2)).toEqual(['email', 'id'])
  })
  it('medlemmer i store menigheter slås opp i bunker på 100', async () => {
    const ms = Array.from({ length: 250 }, (_, i) => ({ user_id: `u${i}`, church_id: 'c1', status: 'active', created_at: NOW }))
    const select = vi.fn(async (t: string, o: { inList?: { id: string[] } }) => (t === 'memberships' ? ms : t === 'app_users' ? o.inList!.id.map((id) => ({ id, email: id })) : []))
    const l = await createAdminService({ select } as never, async () => 't').members('c1')
    expect(l.every((m) => m.user)).toBe(true)
    expect(select.mock.calls.filter((c) => c[0] === 'app_users').map((c) => c[1].inList!.id.length)).toEqual([100, 100, 50])
  })
})

describe('bilder fra skyen', () => {
  const stored = new Map<string, Response>()
  const urlOf = (q: string | Request) => (typeof q === 'string' ? q : q.url)
  const cache = {
    match: async (q: string) => stored.get(urlOf(q))?.clone(),
    put: async (q: string, r: Response) => void stored.set(urlOf(q), r),
    keys: async () => [...stored.keys()].map((url) => ({ url })),
    delete: async (q: string | Request) => stored.delete(urlOf(q)),
  }
  beforeEach(() => {
    stored.clear()
    vi.stubGlobal('caches', { open: async () => cache, delete: async () => { stored.clear(); return true } })
  })
  afterEach(() => vi.unstubAllGlobals())
  const png = (n = 3) => new Blob(['x'.repeat(n)], { type: 'image/png' })

  it('originalen lastes ned én gang, og tømmes ved utlogging', async () => {
    const fetchFn = vi.fn(async () => new Response(png()))
    vi.stubGlobal('fetch', fetchFn)
    await Promise.all([originalBlob('f1', 'https://x/1?t=a'), originalBlob('f1', 'https://x/1?t=b')])
    await vi.waitFor(() => expect(stored.size).toBe(1))
    expect(await originalBlob('f1', 'https://x/1?t=c')).toBeTruthy()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await clearFileCache()
    expect(await cachedBlob('original', 'f1')).toBeNull()
  })
  it('en nedlasting som pågår under utlogging, legger ikke bildet tilbake', async () => {
    let go: (r: Response) => void = () => undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { go = r })))
    const p = originalBlob('f9', 'https://x/9')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    await clearFileCache()
    go(new Response(png()))
    expect(await p).toBeTruthy()
    await new Promise((r) => setTimeout(r, 20))
    expect(stored.size).toBe(0)
  })
  it('nedlastinger som står i kø ved utlogging, hentes ikke og legges ikke igjen', async () => {
    const go: ((r: Response) => void)[] = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { go.push(r) })))
    const all = Array.from({ length: 10 }, (_, i) => originalBlob(`k${i}`, `https://x/${i}`))
    await vi.waitFor(() => expect(go).toHaveLength(6))
    await clearFileCache()
    for (const r of go) r(new Response(png()))
    await Promise.all(all)
    await new Promise((r) => setTimeout(r, 20))
    expect(go).toHaveLength(6)
    expect(stored.size).toBe(0)
  })
  it('en annen bruker på samme PC: forrige brukers bilder fjernes; samme bruker beholder sine', async () => {
    claimFileCache('a')
    await rememberBlob('original', 'f1', png())
    claimFileCache('a')
    await Promise.resolve()
    expect(stored.size).toBe(1)
    claimFileCache('b')
    await vi.waitFor(() => expect(stored.size).toBe(0))
  })
  it.each(['økten utløper eller logges ut i en annen fane', 'ingen økt når appen åpnes'])('%s: bildene fjernes', async (how) => {
    localStorage.setItem('ch.files.owner', 'u1')
    await rememberBlob('original', 'f1', png())
    const hasSession = how.startsWith('økten')
    let change: (s: null) => void = () => undefined
    const s = hasSession ? { accessToken: 't', userId: 'u', expiresAt: 0 } : null
    const auth = { getSession: async () => s, onChange: (f: typeof change) => { change = f }, mfaStatus: async () => null }
    const me = { id: 'u1', email: 'a@example.invalid', roles: [], churches: [] }
    const svc = createAuthService({ auth, data: { rpc: async () => me }, dev: false, writeCookie: () => undefined } as never)
    await svc.start()
    if (hasSession) {
      expect(svc.state.get().status).toBe('ready')
      expect(stored.size).toBe(1)
      change(null)
    }
    expect(svc.state.get().status).toBe('signed-out')
    await vi.waitFor(() => expect(stored.size).toBe(0))
  })
  it('uten lenke fra serveren (ingen tilgang) brukes ikke bufferen', async () => {
    await rememberBlob('original', 'f1', png())
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, urls: {} })))
    expect(await createFilesService({} as never, async () => 't').blob('f1')).toBeNull()
  })
  it('store filer og gamle bilder tar ikke plassen til prosjektene', async () => {
    await rememberBlob('original', 'stor', png(2_000_001))
    expect(stored.size).toBe(0)
    for (let i = 0; i < 45; i++) await rememberBlob('original', `f${i}`, png())
    expect(stored.size).toBe(40)
    expect(await cachedBlob('original', 'f0')).toBeNull()
    expect(await cachedBlob('original', 'f44')).toBeTruthy()
  })
  it('høyst så mange samtidig, også når noen feiler', async () => {
    const slot = limiter(2)
    let now = 0, max = 0
    const job = (i: number) => slot(async () => {
      max = Math.max(max, ++now)
      await Promise.resolve()
      now--
      if (i % 3 === 0) throw new Error('x')
      return i
    })
    const r = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => job(i)))
    expect(max).toBe(2)
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(6)
  })
})
