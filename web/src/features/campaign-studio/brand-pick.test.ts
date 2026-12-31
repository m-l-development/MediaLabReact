import { describe, expect, it } from 'vitest'
import { defaultBrand } from '../../domain/brand'
import type { LibPhoto } from '../photo-design/engine/templates'
import foto from '../photo-design/engine/templates/foto.json'
import { brandPick, isBranded } from './brand-pick'
import { groupFor, pickOfGroup, type TplPick } from './compose'
import { builtinRef, themeFromTemplate } from './derive-theme'
import { THEMES } from './themes'

const brand = { ...defaultBrand(), fonts: { heading: 'Anton', body: 'Montserrat' } }
const t = (foto as unknown as LibPhoto[])[0] as LibPhoto
const ref = { kind: 'library' as const, id: t.id, name: t.name }
const lib: TplPick = { ref, theme: themeFromTemplate(t.doc, ref), doc: t.doc }

describe('merkevareprofil på kampanjenivå (F-12)', () => {
  it('malen får profilens fonter i tema og dokument; originalen er urørt', () => {
    const before = JSON.stringify(t.doc)
    const p = brandPick(lib, brand)
    expect(p.theme.fonts).toMatchObject({ heading: 'Anton', body: 'Montserrat' })
    expect(p.theme.id).not.toBe(lib.theme.id)
    expect(isBranded(p)).toBe(true)
    expect(brandPick(p, brand)).toBe(p)
    expect(JSON.stringify(t.doc)).toBe(before)
  })
  it('enkle grunnoppsett får profilens farger, og gruppen husker dem', () => {
    const th = THEMES[0]!
    const plain: TplPick = { ref: builtinRef(th), theme: th, doc: null }
    const p = brandPick(plain, brand)
    expect(p.theme.colors).toEqual([brand.colors.primary, brand.colors.light, brand.colors.accent])
    expect(pickOfGroup(groupFor(p, 'A'), () => th)?.theme).toEqual(p.theme)
    expect(groupFor(plain, 'A').theme).toBeUndefined()
  })
  it('endret profil gir en ny identitet, så sidene som er laget, beholder sin', () => {
    const b2 = { ...brand, colors: { ...brand.colors, primary: '#0a5a3c' } }
    expect(brandPick(lib, b2).theme.id).not.toBe(brandPick(lib, brand).theme.id)
    expect(brandPick(lib, structuredClone(brand)).theme.id).toBe(brandPick(lib, brand).theme.id)
    // cleanGroups kutter ID-en på 60 tegn: en egen mal (UUID) må få plass til merket
    expect(brandPick({ ...lib, theme: themeFromTemplate(t.doc, { kind: 'shared', id: '1'.repeat(36), name: 'x' }) }, brand).theme.id.length).toBeLessThanOrEqual(60)
  })
  it('uten fonter i profilen beholdes malens', () => {
    expect(brandPick(lib, defaultBrand()).theme.fonts).toEqual(lib.theme.fonts)
  })
})
