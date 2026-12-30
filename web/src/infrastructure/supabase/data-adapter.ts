import type { SupabaseClient } from '@supabase/supabase-js'
import { fromSqlState, ServiceError } from '../../services/errors'
import type { DataAdapter } from '../../services/auth/types'
import { retryRead } from '../../services/retry'

/** Funksjoner som bare leser (stable i databasen). Bare disse prøves på nytt ved forbigående feil. */
const READS = new Set(['whoami', 'church_settings_get', 'church_settings_head', 'my_groups', 'my_admin_access', 'admin_access_overview',
  'church_permissions_list', 'storage_usage', 'member_usage', 'church_peers', 'my_item_shares', 'cloud_project_list', 'cloud_project_get', 'cloud_project_head'])
const PAGE = 1000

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
        if (result.error) {
          const e = result.error as { code?: string; message?: string }
          throw new ServiceError(fromSqlState(e.code), e.message)
        }
        return result.data as T
      }
      return READS.has(fn) ? retryRead(once) : once()
    },
    async select<T>(table: string, opts: import('../../services/auth/types').SelectOptions = {}): Promise<T[]> {
      const page = async (from: number | null): Promise<T[]> => {
        let q = client.from(table).select(opts.columns ?? '*')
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
        if (result.error) {
          const e = result.error as { code?: string; message?: string }
          throw new ServiceError(fromSqlState(e.code), e.message)
        }
        return (result.data ?? []) as T[]
      }
      if (!opts.all) return retryRead(() => page(null))
      const out: T[] = []
      for (;;) {
        const rows = await retryRead(() => page(out.length))
        out.push(...rows)
        if (rows.length < PAGE) return out
      }
    },
    async insert<T>(table: string, row: Record<string, unknown>, columns?: string): Promise<T> {
      let result
      try {
        result = await client.from(table).insert(row).select(columns ?? '*').single()
      } catch {
        throw new ServiceError('network')
      }
      if (result.error) {
        const e = result.error as { code?: string; message?: string }
        throw new ServiceError(fromSqlState(e.code), e.message)
      }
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
      if (result.error) {
        const e = result.error as { code?: string; message?: string }
        throw new ServiceError(fromSqlState(e.code), e.message)
      }
      return (result.data ?? []) as T[]
    },
  }
}
