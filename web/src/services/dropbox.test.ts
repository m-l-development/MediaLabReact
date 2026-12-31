import { describe, expect, it, vi } from 'vitest'
import { ServiceError } from './errors'
import { createDropboxService, imageBlob, isDropboxRef, resolveDropboxRef, safeReturn, withExtension, type DropboxService } from './dropbox'

/** Dropbox (L9): falsk server og falsk fetch – ingen ekte Dropbox-kall. */
function memStorage(): Storage {
  const m = new Map<string, string>()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size } }
}
function setup(reply: Record<string, unknown> = {}, fetchImpl: (u: string, i?: RequestInit) => Promise<Response> = vi.fn(async (_u: string, _i?: RequestInit) => new Response(new Blob(['x'], { type: 'image/png' })))) {
  const calls: [string, unknown][] = []
  const server = vi.fn(async (_t: string | null, action: string, body?: unknown) => {
    calls.push([action, body])
    const r = reply[action]
    if (r instanceof Error) throw r
    return { ok: true, ...(r as object) }
  })
  const store = memStorage()
  const go = vi.fn()
  const svc = createDropboxService(async () => 'tok', { server: server as never, fetchImpl: fetchImpl as never, storage: () => store, go })
  return { svc, calls, store, go, fetchImpl }
}

describe('dropbox-tjenesten', () => {
  it('imageBlob: bildetypen settes fra filnavnet når Dropbox ikke oppgir den', () => {
    expect(imageBlob(new Blob(['x'], { type: 'application/binary' }), 'a.JPG').type).toBe('image/jpeg')
    expect(imageBlob(new Blob(['x']), 'b.webp').type).toBe('image/webp')
    const png = new Blob(['x'], { type: 'image/png' })
    expect(imageBlob(png, 'c.jpg')).toBe(png)
  })

  it('status: uten oppsett eller ved feil skjules alt', async () => {
    expect(await setup({ 'dropbox.status': { configured: false, connected: false } }).svc.status()).toMatchObject({ configured: false, allowed: false })
    expect(await setup({ 'dropbox.status': new ServiceError('network') }).svc.status()).toMatchObject({ configured: false })
    expect(await setup({ 'dropbox.status': { configured: true, connected: true, allowed: true, account_name: 'Kari' } }).svc.status()).toEqual({ configured: true, connected: true, allowed: true, accountName: 'Kari' })
  })

  it('connect lagrer state og retur, og finish godtar bare samme state', async () => {
    const { svc, store, go, calls } = setup({ 'dropbox.start': { url: 'https://www.dropbox.com/oauth2/authorize?x', state: 'S1' }, 'dropbox.finish': { account_name: 'Kari' } })
    await svc.connect('/app/mockups?x=1')
    expect(go).toHaveBeenCalledWith('https://www.dropbox.com/oauth2/authorize?x')
    expect(store.getItem('medialab.dbx.state')).toBe('S1')
    await expect(svc.finish({ code: 'kode123456', state: 'ANNEN' })).rejects.toMatchObject({ code: 'dropbox_state_invalid' })
    expect(calls.some(([a]) => a === 'dropbox.finish')).toBe(false)
    store.setItem('medialab.dbx.state', 'S1')
    store.setItem('medialab.dbx.return', '/app/mockups?x=1')
    expect(await svc.finish({ code: 'kode123456', state: 'S1' })).toEqual({ accountName: 'Kari', returnTo: '/app/mockups?x=1' })
    expect(store.getItem('medialab.dbx.state')).toBeNull()
    await expect(svc.finish({ error: 'access_denied', state: 'S1' })).rejects.toMatchObject({ code: 'dropbox_denied' })
  })

  it('retur etter innlogging bare til adresser i appen', () => {
    expect(safeReturn('/app/medier')).toBe('/app/medier')
    for (const bad of ['https://ond.example/app/', '//ond.example', '/annet', '/app//ond.example', '/app/dropbox?code=1', null]) expect(safeReturn(bad)).toBe('/app/')
  })

  it('download henter fra den kortlivede lenken; 404/409 = mangler', async () => {
    const { svc, fetchImpl } = setup({ 'dropbox.link': { url: 'https://uc1.dl.dropboxusercontent.com/x' } })
    expect((await svc.download('/a.png')).size).toBe(1)
    expect(fetchImpl).toHaveBeenCalledWith('https://uc1.dl.dropboxusercontent.com/x', expect.anything())
    const gone = setup({ 'dropbox.link': { url: 'https://u/x' } }, vi.fn(async () => new Response('', { status: 409 })))
    await expect(gone.svc.download('/a.png')).rejects.toMatchObject({ code: 'dropbox_not_found' })
  })

  it('upload: rett til Dropbox med application/octet-stream; video og for store filer stoppes før serveren', async () => {
    const fetchImpl = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify({ path_display: '/Eksport/a (1).png' })))
    const { svc, calls } = setup({ 'dropbox.uploadLink': { url: 'https://content.dropboxapi.com/apitul/1/x', path: '/Eksport/a.png' } }, fetchImpl)
    expect(await svc.upload(new Blob(['abc'], { type: 'image/png' }), 'a.png', '/Eksport')).toEqual({ path: '/Eksport/a (1).png' })
    const init = fetchImpl.mock.calls[0]?.[1]
    expect(init?.method).toBe('POST')
    const headers = (init?.headers ?? {}) as Record<string, string>
    expect(headers['content-type']).toBe('application/octet-stream')
    expect(calls.find(([a]) => a === 'dropbox.uploadLink')?.[1]).toEqual({ name: 'a.png', folder: '/Eksport', size: 3 })
    await expect(svc.upload(new Blob(['x']), 'film.mp4')).rejects.toMatchObject({ code: 'type_not_allowed' })
    expect(withExtension('Plakat', 'image/jpeg')).toBe('Plakat.jpg')
    expect(withExtension('a.png', 'image/jpeg')).toBe('a.png')
  })

  it('mapper: opprett, flytt og slett går via serveren', async () => {
    const { svc, calls } = setup({ 'dropbox.createFolder': { path: '/Jul' }, 'dropbox.move': { path: '/Jul/a.png' }, 'dropbox.remove': {} })
    expect(await svc.createFolder('Jul', '')).toMatchObject({ path: '/Jul' })
    expect(await svc.move('/a.png', '/Jul')).toMatchObject({ path: '/Jul/a.png' })
    await svc.rename('/Jul/a.png', 'b.png')
    await svc.remove('/Jul/a.png')
    expect(calls.map(([a, b]) => [a, b])).toEqual([['dropbox.createFolder', { name: 'Jul', folder: '' }], ['dropbox.move', { path: '/a.png', folder: '/Jul' }], ['dropbox.move', { path: '/Jul/a.png', folder: '/Jul', name: 'b.png' }], ['dropbox.remove', { path: '/Jul/a.png' }]])
  })

  it('resolveDropboxRef: manglende tilkobling eller fil meldes som manglende', async () => {
    expect(isDropboxRef('dbx:/a.png')).toBe(true)
    expect(isDropboxRef('ch:123')).toBe(false)
    const base = (connected: boolean, download: DropboxService['download']) => ({ status: async () => ({ configured: true, connected, allowed: true, accountName: null }), download }) as unknown as DropboxService
    expect(await resolveDropboxRef(null, 'dbx:/a.png')).toEqual({ ok: false, missing: 'not_configured' })
    expect(await resolveDropboxRef(base(false, vi.fn()), 'dbx:/a.png')).toEqual({ ok: false, missing: 'not_connected' })
    expect(await resolveDropboxRef(base(true, async () => { throw new ServiceError('dropbox_not_found') }), 'dbx:/a.png')).toEqual({ ok: false, missing: 'not_found' })
    const blob = new Blob(['x'])
    const dl = vi.fn(async () => blob)
    expect(await resolveDropboxRef(base(true, dl), 'dbx:/Bilder/a.png')).toEqual({ ok: true, blob })
    expect(dl).toHaveBeenCalledWith('/Bilder/a.png')
  })
})

describe('ruten for retur fra Dropbox', () => {
  it('/app/dropbox gir egen rute med spørringen; adressen tilbake har ingen kode', async () => {
    const { parseLocation, hrefFor } = await import('../app/router')
    const r = parseLocation('/app/dropbox', '?code=abc&state=S')
    expect(r).toEqual({ name: 'dropbox', query: { code: 'abc', state: 'S' } })
    expect(hrefFor(r)).toBe('/app/dropbox')
  })
})
