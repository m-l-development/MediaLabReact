import type { SupabaseClient } from '@supabase/supabase-js'
import { fromSqlState, ServiceError } from '../../services/errors'
import type { DataAdapter } from '../../services/auth/types'
import { retryRead } from '../../services/retry'

/** Funksjoner som bare leser (stable i databasen). Bare disse prøves på nytt ved forbigående feil. */
const READS = new Set(['whoami', 'church_settings_get', 'church_settings_head', 'my_groups', 'my_admin_access',
  'church_permissions_list', 'storage_usage', 'member_usage', 'church_peers', 'my_item_shares', 'cloud_project_list', 'cloud_project_get', 'cloud_project_head', 'cloud_project_parts_get',
  'cloud_project_members', 'cloud_project_versions', 'cloud_project_version_get'])
const PAGE = 1000

interface Failed { error: unknown; status?: number }
/** Klienten kaster ikke ved nettfeil, men gir status 0. Uten kode fra databasen brukes HTTP-statusen (502–504 og 520–524 = for mye å gjøre). */
function failure(r: Failed): ServiceError {
  const e = r.error as { code?: string; message?: string }
  if (r.status === 0) return new ServiceError('network', e.message)
  if (!e.code && r.status && ((r.status >= 502 && r.status <= 504) || (r.status >= 520 && r.status <= 524))) return new ServiceError('overloaded', e.message)
  return new ServiceError(fromSqlState(e.code), e.message)
}

/** Databasefunksjoner via Supabase (PostgREST). Feil oversettes til nøytrale koder. */
export function createSupabaseDataAdapter(client: SupabaseClient): DataAdapter {
  return {
    async rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
      const once = async () => {
        let result
        try {
          result = await client.rpc(fn, args ?? {})
        } catch {
          throw new ServiceError('network')
        }
        if (result.error) throw failure(result)
        return result.data as T
      }
      return READS.has(fn) ? retryRead(once) : once()
    },
    async select<T>(table: string, opts: import('../../services/auth/types').SelectOptions = {}): Promise<T[]> {
      const page = async (from: number | null): Promise<{ rows: T[]; total: number | null }> => {
        let q = client.from(table).select(opts.columns ?? '*', from === null ? undefined : { count: 'exact' })
        for (const [k, v] of Object.entries(opts.eq ?? {})) q = q.eq(k, v)
        for (const k of opts.isNull ?? []) q = q.is(k, null)
        for (const [k, v] of Object.entries(opts.inList ?? {})) q = q.in(k, v)
        for (const k of opts.order ? [opts.order].flat() : []) q = q.order(k, { ascending: !opts.desc })
        if (opts.limit) q = q.limit(opts.limit)
        if (from !== null) q = q.range(from, from + PAGE - 1)
        let result
        try {
          result = await q
        } catch {
          throw new ServiceError('network')
        }
        // listen er blitt kortere enn der vi leter (rader slettet imens): ferdig
        if (from && (result.error as { code?: string } | null)?.code === 'PGRST103') return { rows: [], total: null }
        if (result.error) throw failure(result)
        return { rows: (result.data ?? []) as T[], total: result.count ?? null }
      }
      if (!opts.all) return (await retryRead(() => page(null))).rows
      const out: T[] = []
      for (;;) {
        const { rows, total } = await retryRead(() => page(out.length))
        out.push(...rows)
        // antallet avgjør, så en lavere radgrense på serveren ikke kutter listen
        if (!rows.length || (total === null ? rows.length < PAGE : out.length >= total)) return out
      }
    },
    async insert<T>(table: string, row: Record<string, unknown>, columns?: string): Promise<T> {
      let result
      try {
        result = await client.from(table).insert(row).select(columns ?? '*').single()
      } catch {
        throw new ServiceError('network')
      }
      if (result.error) throw failure(result)
      return result.data as T
    },
    async update<T>(table: string, match: Record<string, string | number | boolean>, patch: Record<string, unknown>): Promise<T[]> {
      let q = client.from(table).update(patch)
      for (const [k, v] of Object.entries(match)) q = q.eq(k, v)
      let result
      try {
        result = await q.select()
      } catch {
        throw new ServiceError('network')
      }
      if (result.error) throw failure(result)
      return (result.data ?? []) as T[]
    },
  }
}
