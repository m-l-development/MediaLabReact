import { describe, expect, it } from 'vitest'
import { ServiceError } from './errors'
import { listParted, mergeParts, mutateParted, partBytes, partScope, planParts, readParts } from './shared-parts'
import type { SettingsRow } from './shared-setup'

type It = { id: string; pad?: string }
const mk = (id: string, n = 0): It => ({ id, pad: 'x'.repeat(n) })

/** Falskt church_settings: én rad per scope, versjon per rad, valgfrie konflikter. */
function fake(rows: Record<string, unknown[]> = {}) {
  const db = new Map<string, SettingsRow>()
  for (const [k, v] of Object.entries(rows)) db.set(k, { data: { tpls: v }, version: 1 })
  const st = { db, saves: [] as string[], conflictOn: null as string | null }
  const svc = {
    get: async (_c: string, scope: string) => (db.has(scope) ? structuredClone(db.get(scope) as SettingsRow) : null),
    save: async (_c: string, scope: string, value: unknown, version: number) => {
      expect(scope).toMatch(/^[a-z][a-z0-9_-]{1,30}:[a-z0-9_-]{1,40}$/)
      if (st.conflictOn === scope) {
        st.conflictOn = null
        // noen andre lagret i mellomtiden
        const r = db.get(scope)
        db.set(scope, { data: r?.data ?? { tpls: [] }, version: (r?.version ?? 0) + 1 })
        throw new ServiceError('settings_conflict')
      }
      const cur = db.get(scope)?.version ?? 0
      if (cur !== version) throw new ServiceError('settings_conflict')
      db.set(scope, { data: value, version: cur + 1 })
      st.saves.push(scope)
      return { version: cur + 1 }
    },
  }
  return { svc, st, items: (scope: string) => ((db.get(scope)?.data as { tpls: It[] } | undefined)?.tpls ?? []).map((x) => x.id) }
}

describe('shared-parts: delte maler fordelt på flere oppsett', () => {
  it('scope-navn: grunnområdet uendret, så -2, -3 (gyldig mot databasens regex)', () => {
    expect(partScope('photodesign:tpls', 0)).toBe('photodesign:tpls')
    expect(partScope('photodesign:tpls', 1)).toBe('photodesign:tpls-2')
    expect(partScope('thumbstudio:tpls', 2)).toBe('thumbstudio:tpls-3')
  })

  it('mergeParts: rekkefølge beholdes, dubletter etter id fjernes', () => {
    expect(mergeParts([[mk('a'), mk('b')], [mk('b'), mk('c')]]).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })

  it('planParts: alt i én del så lenge det får plass (eksisterende data uendret)', () => {
    const cur = [[mk('a'), mk('b')]]
    expect(planParts(cur, [mk('a'), mk('b'), mk('c')], 10_000)).toEqual([[mk('a'), mk('b'), mk('c')]])
  })

  it('planParts: nytt element går til ny del når grensen nås; eksisterende blir der de er', () => {
    const lim = partBytes([mk('a', 400), mk('b', 400)]) + 5
    const plan = planParts([[mk('a', 400), mk('b', 400)]], [mk('a', 400), mk('b', 400), mk('c', 400)], lim)
    expect(plan.map((p) => p.map((x) => x.id))).toEqual([['a', 'b'], ['c']])
    // fjernes a, er det plass i første del igjen for neste nye
    const plan2 = planParts(plan, [mk('b', 400), mk('c', 400), mk('d', 400)], lim)
    expect(plan2.map((p) => p.map((x) => x.id))).toEqual([['b', 'd'], ['c']])
  })

  it('planParts: et element som vokser ut av sin del, flyttes til en del med plass', () => {
    const lim = 1000
    const plan = planParts([[mk('a', 300), mk('b', 300)], [mk('c', 10)]], [mk('a', 300), mk('b', 900), mk('c', 10)], lim)
    expect(plan.map((p) => p.map((x) => x.id))).toEqual([['a'], ['c', 'b']])
    for (const p of plan) expect(partBytes(p)).toBeLessThanOrEqual(lim)
  })

  it('planParts: dubletter i den nye listen lagres bare én gang', () => {
    expect(planParts([[mk('a')]], [mk('a'), mk('a'), mk('b')], 10_000).flat().map((x) => x.id)).toEqual(['a', 'b'])
  })

  it('readParts/listParted: leser alle deler som finnes; tomt grunnområde gir tom liste', async () => {
    const f = fake({ 'photodesign:tpls': [mk('a')], 'photodesign:tpls-2': [mk('b')], 'photodesign:tpls-4': [mk('z')] })
    expect((await listParted<It>(f.svc, 'c', 'photodesign:tpls')).map((x) => x.id)).toEqual(['a', 'b'])
    expect(await listParted(fake().svc, 'c', 'photodesign:tpls')).toEqual([])
    expect((await readParts(fake().svc, 'c', 'x:tpls'))[0]).toMatchObject({ scope: 'x:tpls', version: 0, items: [] })
  })

  it('mutateParted: gamle data i ett oppsett virker; bare endrede deler lagres', async () => {
    const f = fake({ 'thumbstudio:tpls': [mk('a'), mk('b')] })
    const out = await mutateParted<It>(f.svc, 'c', 'thumbstudio:tpls', (l) => [...l, mk('c')])
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(f.st.saves).toEqual(['thumbstudio:tpls'])
    expect(f.st.db.has('thumbstudio:tpls-2')).toBe(false)
  })

  it('mutateParted: over grensen fortsetter listen i «-2»; slett og endring skriver delen elementet ligger i', async () => {
    const f = fake({ 'photodesign:tpls': [mk('a', 400), mk('b', 400)] })
    const lim = partBytes([mk('a', 400), mk('b', 400)]) + 5
    await mutateParted<It>(f.svc, 'c', 'photodesign:tpls', (l) => [...l, mk('c', 400)], lim)
    expect(f.items('photodesign:tpls')).toEqual(['a', 'b'])
    expect(f.items('photodesign:tpls-2')).toEqual(['c'])
    f.st.saves = []
    await mutateParted<It>(f.svc, 'c', 'photodesign:tpls', (l) => l.map((x) => (x.id === 'c' ? { ...x, pad: 'y'.repeat(400) } : x)), lim)
    expect(f.st.saves).toEqual(['photodesign:tpls-2'])
    f.st.saves = []
    await mutateParted<It>(f.svc, 'c', 'photodesign:tpls', (l) => l.filter((x) => x.id !== 'a'), lim)
    expect(f.st.saves).toEqual(['photodesign:tpls'])
    expect((await listParted<It>(f.svc, 'c', 'photodesign:tpls')).map((x) => x.id)).toEqual(['b', 'c'])
  })

  it('mutateParted: samtidig endring (settings_conflict) leses på nytt og prøves igjen', async () => {
    const f = fake({ 'photodesign:tpls': [mk('a')] })
    f.st.conflictOn = 'photodesign:tpls'
    let runs = 0
    const out = await mutateParted<It>(f.svc, 'c', 'photodesign:tpls', (l) => { runs++; return [...l, mk('b')] })
    expect(runs).toBe(2)
    expect(out.map((x) => x.id)).toEqual(['a', 'b'])
    expect(f.items('photodesign:tpls')).toEqual(['a', 'b'])
  })

  it('mutateParted: andre feil sendes videre', async () => {
    const f = fake()
    await expect(mutateParted<It>(f.svc, 'c', 'p:tpls', () => { throw new Error('full') })).rejects.toThrow('full')
  })
})
