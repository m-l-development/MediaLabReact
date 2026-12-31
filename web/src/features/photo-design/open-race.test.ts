import { describe, expect, it } from 'vitest'
import { PhotoController, type PDeps } from './controller'
import { newDoc, shapeLayer, type PdDoc } from './engine/model'
import type { PdStored } from './repo'

const stored = (id: string): PdStored => ({ doc: { ...newDoc(1000, 1000, 'blank'), id: `p${id}`, layers: [shapeLayer({ id: `s${id}` })] }, masks: {}, thumb: '', tpl: null })

/** Et lager der hver åpning og lasting av bilder kan holdes igjen. */
function kit() {
  const gate = new Map<string, () => void>()
  const saves: string[] = []
  const fail = new Set<string>()
  const deps = {
    storage: { get: () => null, set: () => undefined }, brand: null, engine: {}, legacyDefaults: false, now: () => 1, mobile: () => false,
    t: (p: string) => p, confirm: () => true, openMedia: async () => null,
    repo: {
      list: async () => [],
      open: (id: string) => new Promise<PdStored>((res, rej) => gate.set(id, () => (fail.has(id) ? rej(new Error('borte')) : res(stored(id))))),
      save: async (id: string) => { saves.push(id); return id },
    },
  } as unknown as PDeps
  const c = new PhotoController(deps)
  const inner = c as unknown as { thumbOf: () => string; loadMedia: (d: PdDoc) => Promise<void> }
  inner.thumbOf = () => ''
  const media = new Map<string, () => void>()
  let hold = false
  inner.loadMedia = (d) => (hold ? new Promise<void>((res) => media.set(d.id as string, res)) : Promise.resolve())
  const tick = () => new Promise((r) => setTimeout(r, 0))
  const go = async (id: string) => { const p = c.open(id); gate.get(id)?.(); await p }
  return { c, gate, media, saves, fail, tick, go, holdMedia: (v: boolean) => { hold = v } }
}

describe('Åpning av en side mens en annen lastes', () => {
  it('den siste åpningen vinner, også når den første blir ferdig sist', async () => {
    const { c, gate } = kit()
    const a = c.open('1')
    const b = c.open('2')
    gate.get('2')?.()
    await b
    gate.get('1')?.()
    await a
    expect(c.s.projectId).toBe('2')
    expect(c.s.doc?.id).toBe('p2')
    expect(c.s.busy).toBe('')
  })

  it('siden som er på vei ut, lagres aldri etter at bildene og maskene dens er sluppet', async () => {
    const { c, gate, media, saves, tick, go, holdMedia } = kit()
    await go('1')
    holdMedia(true)
    const p = c.open('2')
    gate.get('2')?.()
    await tick()
    await c.saveNow()
    expect(saves).toEqual([])
    expect(c.currentStored()).toBeNull()
    media.get('p2')?.()
    await p
    await c.saveNow()
    expect(saves).toEqual(['2'])
  })

  it('feiler en ny åpning midt i en annen, hentes siden i editoren på nytt', async () => {
    const { c, gate, tick, go, fail, holdMedia } = kit()
    await go('1')
    holdMedia(true)
    void c.open('2')
    gate.get('2')?.()
    await tick()
    fail.add('3')
    const p = c.open('3')
    gate.get('3')?.()
    await tick()
    holdMedia(false)
    gate.get('1')?.()
    await p
    expect(c.s.projectId).toBe('1')
    expect(c.s.view).toBe('edit')
    expect(c.s.busy).toBe('')
    expect(c.currentStored()?.doc.id).toBe('p1')
  })
})
