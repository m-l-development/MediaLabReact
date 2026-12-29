import { describe, expect, it } from 'vitest'
import { defaultBrand, parseBrand } from '../../domain/brand'
import { templateProfileOn } from './useTemplateProfile'

/** Malprofilen: AV som standard; sentral innstilling (Admin/Designer) og personlig innstilling (bare deg). */
describe('malprofil', () => {
  const off = { ...defaultBrand(), templates: false }
  const on = { ...defaultBrand(), templates: true }

  it('standard: av – også for eldre profiler uten feltet', () => {
    expect(defaultBrand().templates).toBe(false)
    const legacy = parseBrand({ v: 1, logo: null, colors: defaultBrand().colors, fonts: { heading: null, body: null }, guide: '' })
    expect(legacy?.templates).toBe(false)
    expect(templateProfileOn({ profile: legacy, canEdit: false, personal: null })).toBe(false)
    expect(parseBrand({ ...defaultBrand(), templates: true })?.templates).toBe(true)
  })

  it('uten profil: alltid av', () => {
    for (const personal of [null, 'on', 'off'] as const) expect(templateProfileOn({ profile: null, canEdit: true, personal })).toBe(false)
  })

  it('sentralt av: vanlige brukere kan ikke slå den på for seg selv; Admin/Designer kan (eget designarbeid)', () => {
    expect(templateProfileOn({ profile: off, canEdit: false, personal: null })).toBe(false)
    expect(templateProfileOn({ profile: off, canEdit: false, personal: 'on' })).toBe(false)
    expect(templateProfileOn({ profile: off, canEdit: true, personal: null })).toBe(false)
    expect(templateProfileOn({ profile: off, canEdit: true, personal: 'on' })).toBe(true)
  })

  it('sentralt på: gjelder alle som standard, og hver bruker kan slå den av for seg selv', () => {
    expect(templateProfileOn({ profile: on, canEdit: false, personal: null })).toBe(true)
    expect(templateProfileOn({ profile: on, canEdit: false, personal: 'off' })).toBe(false)
    expect(templateProfileOn({ profile: on, canEdit: true, personal: 'off' })).toBe(false)
  })
})
