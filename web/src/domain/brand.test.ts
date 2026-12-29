import { describe, expect, it } from 'vitest'
import { BRAND_GUIDE_MAX, brandErrors, brandLogoId, brandTextFont, brandTrio, defaultBrand, isBrandProfile, parseBrand } from './brand'

const LOGO = 'ch:12345678-1234-1234-1234-123456789abc'

describe('Merkevareprofil (L3): modell og validering', () => {
  it('standardprofilen er gyldig og uten logo og fonter', () => {
    const d = defaultBrand()
    expect(isBrandProfile(d)).toBe(true)
    expect(d.logo).toBe(null)
    expect(d.fonts).toEqual({ heading: null, body: null })
    // ny kopi hver gang (ingen delt tilstand)
    d.colors.primary = '#000000'
    expect(defaultBrand().colors.primary).not.toBe('#000000')
  })

  it('validatoren finner feil i logo, farger, fonter, guide og versjon', () => {
    const ok = { ...defaultBrand(), logo: LOGO, fonts: { heading: 'Inter', body: null } }
    expect(brandErrors(ok)).toEqual([])
    expect(brandErrors(null)).toEqual(['object'])
    expect(brandErrors({ ...ok, v: 2 })).toContain('v')
    expect(brandErrors({ ...ok, logo: 'm:abc' })).toContain('logo')
    expect(brandErrors({ ...ok, colors: { ...ok.colors, accent: 'red' } })).toContain('colors.accent')
    expect(brandErrors({ ...ok, fonts: { heading: 'Ingen slik font', body: null } })).toContain('fonts.heading')
    expect(brandErrors({ ...ok, guide: 'x'.repeat(BRAND_GUIDE_MAX + 1) })).toContain('guide')
    expect(brandErrors({ ...ok, guide: 'x'.repeat(BRAND_GUIDE_MAX) })).toEqual([])
  })

  it('parseBrand leser tolerant: ugyldige felt får standardverdi, ukjent versjon gir null', () => {
    expect(parseBrand(null)).toBe(null)
    expect(parseBrand({ v: 2 })).toBe(null)
    const p = parseBrand({ v: 1, logo: LOGO.toUpperCase().replace('CH:', 'ch:'), colors: { primary: '#ABCDEF', accent: 'nei' }, fonts: { heading: 'inter', body: 'finnes ikke' }, guide: 'y'.repeat(3000) })
    expect(p).not.toBe(null)
    expect(p?.logo).toBe(LOGO)
    expect(p?.colors.primary).toBe('#abcdef')
    expect(p?.colors.accent).toBe(defaultBrand().colors.accent)
    expect(p?.fonts).toEqual({ heading: 'Inter', body: null })
    expect(p?.guide.length).toBe(BRAND_GUIDE_MAX)
    expect(isBrandProfile(p)).toBe(true)
  })

  it('tre farger til fargevalget: hovedfarge, lesbar tekst (mørk/lys) og aksent', () => {
    const p = defaultBrand()
    p.colors = { primary: '#1d4ed8', secondary: '#0f766e', accent: '#f59e0b', dark: '#111111', light: '#ffffff' }
    expect(brandTrio(p)).toEqual(['#1d4ed8', '#ffffff', '#f59e0b'])
    p.colors.primary = '#fde68a'
    expect(brandTrio(p)[1]).toBe('#111111')
  })

  it('logo-id og font for nye tekstlag', () => {
    expect(brandLogoId(null)).toBe(null)
    expect(brandLogoId({ ...defaultBrand(), logo: LOGO })).toBe(LOGO.slice(3))
    expect(brandTextFont(null)).toBe(null)
    expect(brandTextFont({ ...defaultBrand(), fonts: { heading: null, body: 'Inter' } })).toBe('Inter')
    expect(brandTextFont({ ...defaultBrand(), fonts: { heading: 'Inter Tight', body: 'Inter' } })).toBe('Inter Tight')
  })
})
