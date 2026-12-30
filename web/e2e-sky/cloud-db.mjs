/* Ekte database for testene av skyprosjekter: alle migreringene i PGlite (samme som media-lab/build/rls-run.mjs), med fiktive
   brukere. `rpc(user, fn, args)` kjører en databasefunksjon som innlogget bruker, slik API-et gjør. */
import { freshDb } from '../../media-lab/build/restore-drill.mjs'

export const CHURCH = 'c1c1c1c1-0000-4000-8000-0000000000c1'
export const USERS = {
  anna: { id: 'aaaaaaaa-0000-4000-8000-0000000000a1', name: 'Test Anna', email: 'anna@test.invalid' },
  bo: { id: 'aaaaaaaa-0000-4000-8000-0000000000a2', name: 'Test Bo', email: 'bo@test.invalid' },
  admin: { id: 'aaaaaaaa-0000-4000-8000-0000000000a3', name: 'Test Admin', email: 'admin@test.invalid' },
}

export async function cloudDb() {
  const { db } = await freshDb()
  await db.query('insert into public.churches (id, name) values ($1, $2)', [CHURCH, 'Testmenighet'])
  for (const u of Object.values(USERS)) {
    await db.query("insert into public.app_users (id, email, full_name, status) values ($1, $2, $3, 'active')", [u.id, u.email, u.name])
    await db.query('insert into public.user_identities (user_id, provider, subject) values ($1, $2, $3)', [u.id, 'test', u.id])
    await db.query("insert into public.memberships (user_id, church_id, status) values ($1, $2, 'active')", [u.id, CHURCH])
  }
  await db.query("insert into public.user_roles (user_id, role, church_id) values ($1, 'church_admin', $2)", [USERS.admin.id, CHURCH])
  const types = new Map()
  async function argTypes(fn) {
    if (!types.has(fn)) {
      const r = await db.query(`select a.name, format_type(a.t, null) as type from pg_proc p, unnest(p.proargnames, p.proargtypes::oid[]) as a(name, t)
        where p.pronamespace = 'public'::regnamespace and p.proname = $1 and a.t is not null`, [fn])
      types.set(fn, new Map(r.rows.map((x) => [x.name, x.type])))
    }
    return types.get(fn)
  }
  async function rpc(user, fn, args = {}) {
    if (!/^[a-z_]+$/.test(fn)) throw new Error('ugyldig funksjon')
    const t = await argTypes(fn)
    const names = Object.keys(args)
    const vals = names.map((n) => {
      const v = args[n]
      if (v === null || v === undefined) return null
      if (t.get(n) === 'jsonb') return JSON.stringify(v)
      return v
    })
    const call = `public.${fn}(${names.map((n, i) => `${n} => $${i + 1}::${t.get(n) ?? 'text'}`).join(', ')})`
    // en funksjon som gir en tabell, gir en liste med objekter (som API-et)
    const set = (await db.query("select bool_or(proretset) as s from pg_proc where pronamespace = 'public'::regnamespace and proname = $1", [fn])).rows[0].s
    const sql = set ? `select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as r from ${call} x` : `select ${call} as r`
    return db.transaction(async (tx) => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ iss: 'test', sub: user.id, aal: 'aal1' })])
      const r = await tx.query(sql, vals)
      return r.rows[0]?.r ?? null
    })
  }
  return { db, rpc }
}
