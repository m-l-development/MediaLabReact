import { beforeEach, describe, expect, it } from 'vitest'
import { BRAND_SCOPE, defaultBrand, type BrandProfile } from '../domain/brand'
import { brandCache, createBrandService } from './brand'
import { ServiceError } from './errors'
import type { ChurchSettingsService, SettingsRow } from './shared-setup'

function fake(row: SettingsRow | null) {
  const st = { row, saves: [] as { scope: string; value: unknown; version: number }[], conflicts: 0, gets: 0 }
  const svc: ChurchSettingsService = {
    available: () => true,
    get: async (_c, scope) => {
      st.gets++
      expect(scope).toBe(BRAND_SCOPE)
      return st.row
    },
    save: async (_c, scope, value, version) => {
      if (st.conflicts > 0) {
        st.conflicts--
        // noen andre lagret i mellomtiden
        st.row = { data: { ...defaultBrand(), guide: 'annen' }, version: (st.row?.version ?? 0) + 1 }
        throw new ServiceError('settings_conflict')
      }
      if ((st.row?.version ?? 0) !== version) throw new ServiceError('settings_conflict')
      st.saves.push({ scope, value, version })
      st.row = { data: value, version: version + 1 }
      return { version: version + 1 }
    },
  }
  return { svc, st }
}

beforeEach(() => brandCache.clear())

describe('BrandService (church_settings «brand:profile»)', () => {
  it('canEdit: can_edit fra databasen (Admin eller Designer), ellers can_admin', async () => {
    expect((await createBrandService(fake({ data: defaultBrand(), version: 1, can_admin: false, can_edit: true }).svc).get('c1')).canEdit).toBe(true)
    expect((await createBrandService(fake({ data: defaultBrand(), version: 1, can_admin: false, can_edit: false }).svc).get('c1')).canEdit).toBe(false)
    expect((await createBrandService(fake({ data: defaultBrand(), version: 1, can_admin: true }).svc).get('c1')).canEdit).toBe(true)
    expect((await createBrandService(fake(null).svc).get('c1')).canEdit).toBe(false)
  })

  it('ingen profil: null og versjon 0; første lagring med versjon 0', async () => {
    const { svc, st } = fake(null)
    const b = createBrandService(svc)
    expect(await b.get('c1')).toMatchObject({ profile: null, version: 0 })
    await b.mutate('c1', () => ({ ...defaultBrand(), guide: 'hei' }))
    expect(st.saves).toEqual([{ scope: BRAND_SCOPE, value: expect.objectContaining({ guide: 'hei' }), version: 0 }])
    expect(brandCache.peek('c1')?.profile?.guide).toBe('hei')
  })

  it('samtidig endring: henter nyeste versjon og kjører endringen på nytt', async () => {
    const { svc, st } = fake({ data: defaultBrand(), version: 3 })
    st.conflicts = 1
    const seen: (BrandProfile | null)[] = []
    const out = await createBrandService(svc).mutate('c1', (cur) => {
      seen.push(cur)
      return { ...(cur ?? defaultBrand()), colors: { ...(cur ?? defaultBrand()).colors, primary: '#123456' } }
    })
    expect(seen.length).toBe(2)
    expect(seen[1]?.guide).toBe('annen')
    expect(out.guide).toBe('annen')
    expect(out.colors.primary).toBe('#123456')
    expect(st.saves[0]?.version).toBe(4)
  })

  it('gir opp etter fire konflikter, og lagrer aldri en ugyldig profil', async () => {
    const { svc, st } = fake(null)
    st.conflicts = 10
    await expect(createBrandService(svc).mutate('c1', () => defaultBrand())).rejects.toMatchObject({ code: 'settings_conflict' })
    const f2 = fake(null)
    await expect(createBrandService(f2.svc).mutate('c1', () => ({ ...defaultBrand(), guide: 'x'.repeat(5000) }))).rejects.toMatchObject({ code: 'invalid' })
    expect(f2.st.saves).toEqual([])
  })

  it('hurtigbufferen deler én henting og tåler feil', async () => {
    const { svc, st } = fake({ data: { ...defaultBrand(), guide: 'g' }, version: 1 })
    const b = createBrandService(svc)
    const [a, c] = await Promise.all([brandCache.load(b, 'c1'), brandCache.load(b, 'c1')])
    expect(a?.guide).toBe('g')
    expect(c).toBe(a)
    expect(st.gets).toBe(1)
    await brandCache.load(b, 'c1')
    expect(st.gets).toBe(1)
    const broken = createBrandService({ ...svc, get: async () => { throw new ServiceError('forbidden') } })
    expect(await brandCache.load(broken, 'c2')).toBe(null)
  })
})
