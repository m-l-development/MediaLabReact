import type { IncomingMessage, ServerResponse } from 'node:http'
import { mergeConfig, type Plugin } from 'vite'
import base from '../vite.config.ts'
// @ts-expect-error ren JS uten typer
import { CHURCH, cloudDb, USERS } from './cloud-db.mjs'

/**
 * Utviklingsserver for testene av skyprosjekter: den nye appen mot en lokal database (PGlite med alle migreringene) i samme
 * prosess. Etterligner bare det appen bruker av Supabase (innlogging, rpc) og fil-API-et. Aldri mot en ekte database:
 * adressen er alltid denne serveren. Passordet er likt for alle de fiktive brukerne og gjelder bare her.
 */
const PORT = Number(process.env.ML_SKY_PORT || 5187)
type User = { id: string; name: string; email: string }
type Api = { db: { query(s: string, v?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }; rpc(u: User, fn: string, args: Record<string, unknown>): Promise<unknown> }

function sky(): Plugin {
  let api: Promise<Api> | null = null
  const files = new Map<string, { data: Buffer; mime: string; name: string }>()
  const users = Object.values(USERS as Record<string, User>)
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const session = (u: User) => {
    const exp = Math.floor(Date.now() / 1000) + 36000
    const user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
    return { access_token: `${b64({ alg: 'none' })}.${b64({ iss: 'test', sub: u.id, aal: 'aal1', session_id: u.id, exp })}.x`, token_type: 'bearer', expires_in: 36000, expires_at: exp, refresh_token: u.id, user }
  }
  const userOf = (req: IncomingMessage) => {
    try {
      const sub = (JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1] ?? '', 'base64url').toString()) as { sub: string }).sub
      return users.find((u) => u.id === sub) ?? null
    } catch {
      return null
    }
  }
  const handle = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> => {
    const json = (status: number, body: unknown) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(body ?? null))
    }
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const raw = Buffer.concat(chunks)
    const p = url.pathname
    if (p.startsWith('/sky-fil/')) {
      const f = files.get(p.slice(9))
      if (!f) return json(404, {})
      if (req.method === 'PUT') f.data = raw
      res.setHeader('content-type', f.mime)
      res.end(req.method === 'PUT' ? '' : f.data)
      return
    }
    const body = raw.length ? (JSON.parse(raw.toString()) as Record<string, unknown>) : {}
    if (p === '/sky/auth/v1/token') {
      const u = users.find((x) => x.email === body.email || x.id === body.refresh_token)
      return u && (body.password === 'sky-test' || body.refresh_token) ? json(200, session(u)) : json(400, { code: 'invalid_credentials', message: 'x' })
    }
    const u = userOf(req)
    if (p === '/sky/auth/v1/user') return u ? json(200, session(u).user) : json(401, {})
    if (p.startsWith('/sky/auth/')) return json(200, {})
    if (!u) return json(401, { code: '42501', message: 'Ikke innlogget' })
    const { rpc, db } = await (api ??= cloudDb() as Promise<Api>)
    if (p.startsWith('/sky/rest/v1/rpc/')) {
      try {
        return json(200, await rpc(u, p.slice(17), body))
      } catch (e) {
        const x = e as { code?: string; message?: string }
        return json(400, { code: x.code ?? 'XX000', message: x.message })
      }
    }
    if (p.startsWith('/sky/rest/')) return json(200, [])
    if (p === '/api/ch') {
      const a = url.searchParams.get('a')
      if (a === 'upload.start') {
        const id = crypto.randomUUID()
        files.set(id, { data: Buffer.alloc(0), mime: String(body.mime), name: String(body.name) })
        return json(200, { ok: true, id, url: `/sky-fil/${id}`, mime: body.mime })
      }
      if (a === 'upload.finish') {
        const id = String(body.id)
        const f = files.get(id) as { data: Buffer; mime: string; name: string }
        await db.query("insert into public.files (id, church_id, storage_key, file_name, mime_type, file_size, folder, visibility, uploaded_by) values ($1,$2,$3,$4,$5,$6,'bilder','church',$7)", [id, CHURCH, id, f.name, f.mime, f.data.length, u.id])
        return json(200, { ok: true, file: { id, church_id: CHURCH, file_name: f.name } })
      }
      if (a === 'file.urls') return json(200, { ok: true, urls: Object.fromEntries((body.ids as string[]).filter((i) => files.has(i)).map((i) => [i, `/sky-fil/${i}`])) })
    }
    return json(404, { ok: false, error: 'not_found' })
  }
  return {
    name: 'media-lab-web:sky-test',
    enforce: 'pre',
    configureServer(s) {
      s.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (!/^\/(sky\/|sky-fil\/|api\/ch$)/.test(url.pathname)) return next()
        handle(req, res, url).catch((e: unknown) => {
          res.statusCode = 500
          res.end(String(e))
        })
      })
    },
  }
}

const cfg = mergeConfig(base, { server: { hmr: false, watch: null } })
cfg.plugins = [sky(), ...(cfg.plugins ?? []), {
  name: 'media-lab-web:sky-backend',
  enforce: 'post',
  config: () => ({ define: { __CH_BACKEND__: JSON.stringify({ url: `http://localhost:${PORT}/sky`, key: 'lokal-test', ref: 'lokal', target: 'local' }) } }),
} satisfies Plugin]
export default cfg
