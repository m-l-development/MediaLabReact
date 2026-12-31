import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { shapeLayer, type PdDoc, type PdLayer } from '../photo-design/engine/model'
import { loadLibrary } from '../../test/gamle-maler'
import { type LibPhoto } from '../photo-design/engine/templates'
import baseline from './derive-theme.baseline.json'
import { templateBackground, themeFromTemplate } from './derive-theme'
import { underlayEnabled } from './identity'

/**
 * F-04 steg 3: malens bakgrunn når den er en gradient, et mønster eller har korn (`templateBackground`).
 *
 * Eierkrav: steg 1 og 3 skal ikke endre brukeropplevelsen før videre implementering og QA er godkjent. Derfor:
 * - `themeFromTemplate` (det appen bruker i dag) gir nøyaktig samme tema som før for alle 165 maler. Fasiten
 *   `derive-theme.baseline.json` er laget med koden på 80f5468 (før denne endringen).
 * - `templateBackground` og `identity.ts` kalles ikke fra appen (bare fra tester) – sjekket i kildekoden under.
 * Malene der den nye bakgrunnsfargen avviker fra dagens `colors[0]`, er låst som en liste (QA-grunnlag, ikke rettet).
 */
let lib: LibPhoto[]
beforeAll(async () => {
  lib = await loadLibrary()
})
const tpl = (id: string): PdDoc => lib.find((t) => t.id === id)!.doc
const BASE = baseline as unknown as Record<string, { colors: [string, string, string] }>

describe('ingen endring i brukeropplevelsen', () => {
  it('themeFromTemplate: samme tema som før (80f5468) for alle 165 maler', () => {
    expect(lib).toHaveLength(165)
    expect(Object.keys(BASE)).toHaveLength(165)
    for (const t of lib) {
      const th = JSON.parse(JSON.stringify(themeFromTemplate(t.doc, { kind: 'library', id: t.id, name: t.name })))
      expect(th, t.id).toEqual(BASE[t.id])
    }
  })

  it('identity.ts brukes bare i Campaign Studio og er på; templateBackground brukes ikke', () => {
    const root = join(__dirname, '..', '..')
    const users: string[] = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|tsx|js|jsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name)) {
          const s = readFileSync(p, 'utf8')
          if (/templateBackground/.test(s) && !p.endsWith('derive-theme.ts')) users.push(p)
          if (/from ['"][./]*(campaign-studio\/)?identity['"]/.test(s)) users.push(p)
        }
      }
    }
    walk(root)
    expect(users.map((p) => p.replaceAll('\\', '/').split('/').pop()).sort()).toEqual(['LayoutPicker.tsx', 'compose.ts', 'free-area.ts', 'layouts.ts', 'model.ts', 'remap.ts', 'thread.ts'])
    expect(underlayEnabled()).toBe(true)
  })
})

describe('templateBackground over alle 165 maler', () => {
  it('fordelingen av bakgrunner er låst, og bakgrunnsfargen avviker fra dagens bare der en gradient er funnet', () => {
    const kinds: Record<string, number> = {}
    const derived: string[] = []
    const differs: string[] = []
    const photo: string[] = []
    for (const t of lib) {
      const b = templateBackground(t.doc)
      const k = b.kinds.join('+') || '(bare dokumentets bakgrunn)'
      kinds[k] = (kinds[k] ?? 0) + 1
      expect(b.color, t.id).toMatch(/^#[0-9a-f]{6}$/)
      if (b.derived) derived.push(t.id)
      if (b.photo) photo.push(t.id)
      // (002, 052, 091: dagens colors[0] er en indre sideflate (pageShape), ikke bakgrunnen – ikke et avvik)
      if (b.derived && b.color !== BASE[t.id]!.colors[0]) differs.push(t.id)
      // uten gradient/mønster: samme farge som dagens utregning (dokumentets bakgrunn eller flat hex-firkant)
      if (!b.derived) {
        const full = t.doc.layers.find((L) => L.type === 'shape' && /^#[0-9a-f]{6}$/i.test(L.fill) && L.w >= t.doc.w - 4 && L.h >= t.doc.h - 4)
        expect(b.color === (t.doc.bg ?? '#ffffff') || b.color === (full as { fill?: string } | undefined)?.fill || b.color === BASE[t.id]!.colors[0], t.id).toBe(true)
      }
    }
    expect(kinds).toEqual({
      '(bare dokumentets bakgrunn)': 99,
      grain: 32,
      flat: 3,
      'gradient+grain': 21,
      gradient: 10,
    })
    expect(derived).toEqual([
      '005', '007', '009', '015', '016', '018', '020', '022', '023', '034', '035', '041', '047', '048', '049', '050', '055', '061', '062', '065', '067', '068', '076', '078', '089', '096', '100', 'P1-01', 'P1-12', 'P2-18', 'P2-23',
    ])
    expect(photo).toEqual(['024', '031', '038', '069', '081', '083', '084', '088', '092', 'P1-20', 'P2-25', 'P2-35'])
    // her ville en ny bakgrunnsfarge gi synlig endring (ikke koblet inn; QA-liste)
    expect(differs).toEqual([
      '005', '009', '015', '016', '018', '020', '023', '035', '041', '047', '049', '050', '055', '061', '065', '067', '076', '078', '096', '100', 'P1-01', 'P1-12', 'P2-18', 'P2-23',
    ])
  })

  it('fasit: 047 himmel med korn → lys blå fra gradienten; 062 → malens lyse papir; 001 bare korn → dokumentets farge; 024 bilde → uendret', () => {
    const a = templateBackground(tpl('047'))
    expect(a).toMatchObject({ derived: true, photo: false, layers: [0, 17] })
    expect(a.kinds.sort()).toEqual(['gradient', 'grain'])
    expect(a.color).toBe('#bfd5df')
    expect(templateBackground(tpl('062'))).toMatchObject({ derived: true, color: '#ebe7df' })
    const k = templateBackground(tpl('001'))
    expect(k).toMatchObject({ derived: false, kinds: ['grain'], color: tpl('001').bg })
    expect(templateBackground(tpl('024'))).toMatchObject({ derived: false, photo: true, color: tpl('024').bg })
  })

  it('malen endres ikke', () => {
    for (const t of lib) {
      const s = JSON.stringify(t.doc)
      templateBackground(t.doc)
      expect(JSON.stringify(t.doc)).toBe(s)
    }
  })
})

describe('templateBackground: blandingen', () => {
  const doc = (layers: PdLayer[], bg = '#ffffff'): PdDoc => ({ id: 'd', name: 'd', w: 100, h: 100, bg, layers, created: 0, updated: 0 })
  const cover = (o: Partial<Extract<PdLayer, { type: 'shape' }>>) => shapeLayer({ kind: 'rect', x: 50, y: 50, w: 100, h: 100, fill: 'rgba(0,0,0,0)', ...o })

  it('flat dokumentbakgrunn og flat hex-firkant: som før', () => {
    expect(templateBackground(doc([]))).toMatchObject({ color: '#ffffff', derived: false, kinds: [] })
    expect(templateBackground(doc([cover({ fill: '#123456' })]))).toMatchObject({ color: '#123456', derived: false, kinds: ['flat'] })
  })

  it('gradient over gjennomsiktig fyll: fargen som dekker mest', () => {
    const lin = cover({ paint: [{ k: 'lin', x1: 0, y1: 0, x2: 100, y2: 0, st: [[0, '#ff0000'], [0.1, '#0000ff']] }] })
    expect(templateBackground(doc([lin]))).toMatchObject({ color: '#0000ff', derived: true, kinds: ['gradient'] })
  })

  it('halvgjennomsiktig fyll blandes med dokumentets bakgrunn; korn og annen blandingsmodus endrer ikke fargen', () => {
    expect(templateBackground(doc([cover({ fill: 'rgba(0,0,0,0.5)' })])).color).toBe('#808080')
    expect(templateBackground(doc([cover({ fill: '#000000', op: 0.5 })])).color).toBe('#808080')
    const grain = cover({ name: 'Korn', pat: 'grain', paint: [{ k: 'grain', sc: 1 }], op: 0.55, blend: 'overlay' })
    expect(templateBackground(doc([grain], '#336699'))).toMatchObject({ color: '#336699', derived: false, kinds: ['grain'] })
    expect(templateBackground(doc([cover({ fill: 'rgba(0,0,0,0.5)', blend: 'multiply' })], '#336699')).color).toBe('#336699')
  })

  it('tofarget fyll (fill2) og gjentatt mønster', () => {
    const two = cover({ fill: '#ff0000', fill2: '#ff0000', gAng: 90 })
    expect(templateBackground(doc([two]))).toMatchObject({ color: '#ff0000', derived: true, kinds: ['gradient'] })
    const tile = cover({ paint: [{ k: 'lin', x1: 0, y1: 0, x2: 10, y2: 0, st: [[0, '#00ff00'], [0.2, '#00ff00'], [0.21, '#ffffff']], tile: [10, 10, 0, 0] }] })
    expect(templateBackground(doc([tile], '#000000'))).toMatchObject({ color: '#ffffff', kinds: ['pattern'] })
  })

  it('lag over et bilde som dekker hele flaten (toning) er ikke bakgrunn', () => {
    const img = { ...shapeLayer({ x: 50, y: 50, w: 100, h: 100 }), type: 'image', src: null } as unknown as PdLayer
    expect(templateBackground(doc([img, cover({ fill: 'rgba(0,0,0,0.5)' })]))).toMatchObject({ color: '#ffffff', derived: false, photo: true })
  })
})
