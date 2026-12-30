import { expect, it } from 'vitest'
import { ThumbController, type Deps } from './controller'
import { emptyDoc, L, type Doc, type ImageLayer } from './engine/model'

/** Et AI-utklipp som er avbrutt, eller hører til en mal brukeren har forlatt, skal aldri havne i en mal. */
function kit() {
  let finish: (src: string) => void = () => undefined
  const deps = {
    storage: { get: () => null, set: () => undefined },
    images: { load: async () => undefined, loadAll: async () => undefined, get: () => null, onLoad: () => () => undefined },
    renderer: { snapshot: async () => 'data:image/jpeg;base64,x' },
    repo: { saveTpls: async (l: unknown) => l, saveCats: async () => undefined },
    confirm: () => true, prompt: () => null, t: (p: string) => p, onLocation: () => undefined, shared: null,
    cutout: () => new Promise<string>((r) => { finish = r }),
  } as unknown as Deps
  const c = new ThumbController(deps)
  const raw = c as unknown as { alive: boolean; set(p: object): void; setL(id: string, p: object): void }
  raw.alive = true
  const doc = (src: string): Doc => ({ ...emptyDoc(), layers: [L('image', { id: 'bilde', src, x: 0, y: 0, w: 100, h: 100 })] }) as Doc
  raw.set({ ready: true, cats: [{ id: 'sunday', name: 'Søndag', desc: '', base: 'sunday' }], cat: 'sunday', tpls: [] })
  c.enterEdit(doc('m:a'), null, 'A')
  return { c, raw, doc, finish: (s: string) => finish(s), src: () => (c.s.doc?.layers[0] as ImageLayer | undefined)?.src }
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }

it('ferdig utklipp brukes i laget', async () => {
  const k = kit()
  const p = k.c.runAI('bilde', 'person')
  await flush()
  k.finish('m:klipp')
  await p
  expect(k.src()).toBe('m:klipp')
  expect(k.c.s.ai).toBeNull()
})

it('avbrutt: verktøyet er ledig straks, og et resultat som kommer etterpå brukes ikke', async () => {
  const k = kit()
  const p = k.c.runAI('bilde', 'person')
  await flush()
  k.c.cancelAi()
  expect(k.c.s.ai).toBeNull()
  k.finish('m:klipp')
  await p
  expect(k.src()).toBe('m:a')
})

it('en kopi av malen åpnes underveis (samme lag-id): bildet i kopien erstattes ikke', async () => {
  const k = kit()
  const p = k.c.runAI('bilde', 'person')
  await flush()
  k.c.enterEdit(k.doc('m:b'), null, 'Kopi')
  k.finish('m:klipp')
  await p
  expect(k.src()).toBe('m:b')
})

it('bildet i laget byttes underveis: utklippet av det gamle bildet brukes ikke', async () => {
  const k = kit()
  const p = k.c.runAI('bilde', 'person')
  await flush()
  k.raw.setL('bilde', { src: 'm:nytt' })
  k.finish('m:klipp')
  await p
  expect(k.src()).toBe('m:nytt')
  expect(k.c.s.ai).toBeNull()
})
