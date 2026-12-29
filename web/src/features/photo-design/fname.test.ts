import { describe, expect, it } from 'vitest'
import { listZip } from '../../shared/lib/unzip'
import { ZipWriter } from '../../shared/lib/zip'
import { fileSlug } from '../../shared/export/filename'
import { PhotoController, type PDeps } from './controller'
import { newDoc } from './engine/model'

/** N-01: eksport fra editoren i Campaign heter som siden, ikke som dokumentet (formatnavnet). */
function ctl(fileBase?: PDeps['fileBase']) {
  const m = new Map<string, string>()
  const deps = {
    storage: { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) },
    t: (p: string) => p,
    confirm: () => true,
    repo: { save: async () => 'p1', list: async () => [] },
    ...(fileBase ? { fileBase } : {}),
  } as unknown as PDeps
  return new PhotoController(deps)
}
const open = (c: PhotoController, projectId: string, name = 'Story 9:16') => {
  const d = newDoc(1080, 1920, 'blank')
  d.name = name
  c.openDoc(d, projectId, false)
  c.set({ exp: { ...c.s.exp, fmt: 'png' } })
}

describe('N-01: eksportnavn', () => {
  it('med fileBase: sidens navn per side (Story 1 og Story 2 blir ulike filer)', () => {
    const names: Record<string, string> = { a: 'Story 1', b: 'Story 2' }
    const c = ctl((id) => (id ? (names[id] ?? null) : null))
    open(c, 'a')
    expect(c.fname()).toBe('story-1.png')
    open(c, 'b')
    expect(c.fname()).toBe('story-2.png')
    // ukjent side: dokumentets navn som før
    open(c, 'x')
    expect(c.fname()).toBe('story-9-16.png')
  })

  it('uten fileBase (frittstående Photo): uendret, dokumentets navn', () => {
    const c = ctl()
    open(c, 'a', 'Søndag: Gudstjeneste')
    expect(c.fname()).toBe('s-ndag-gudstjeneste.png')
  })

  it('rensing: aksenter, æ/ø, kolon og tomt navn (samme regel som før)', () => {
    expect(fileSlug('Påske: Æ Ø Å')).toBe('paske-a')
    expect(fileSlug('Story 9:16')).toBe('story-9-16')
    expect(fileSlug('Café')).toBe('cafe')
    expect(fileSlug('')).toBe('bilde')
    expect(fileSlug('***')).toBe('bilde')
  })

  it('kampanje-ZIP: to sider med samme navn gir to filer («Story (2)»), farlige tegn renses', async () => {
    const z = new ZipWriter()
    for (const n of ['Story.png', 'Story.png', 'story.png', 'Uke: 1/2.png']) await z.add(n, new Blob([n]))
    const files = await listZip(z.blob())
    const names = files.map((f) => f.name)
    expect(names).toHaveLength(4)
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(4)
    expect(names.slice(0, 3)).toEqual(['Story.png', 'Story (2).png', 'story (3).png'])
    expect(names[3]).not.toMatch(/[:/]/)
  })
})
