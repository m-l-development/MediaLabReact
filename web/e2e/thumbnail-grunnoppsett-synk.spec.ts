import { expect, test, type Page } from '@playwright/test'

/**
 * QA Q2T-01 / Q2T-02 i en ekte nettleser: ekte IndexedDB (brukerens database via createWorkspace og ThumbRepo), ekte
 * localStorage (merket «ikke synket»), ekte omlasting og lukking av siden. Menigheten er en falsk church_settings-tjeneste
 * som lagrer i localStorage (overlever omlasting) og har forsinkelser; ingen backend og ingen produksjonsdata.
 * Kontrolleren og SharedSetup er de ekte modulene fra dev-serveren.
 */

type Boot = { getDelay: number; saveDelay: number }

/** Starter Thumbnail-kontrolleren i siden med ekte lagring og falsk menighet. Legger `window.__ts` for testen. */
async function boot(page: Page, o: Boot) {
  await page.evaluate(async (o) => {
    const [{ ThumbController }, { SharedSetup }, { ThumbRepo }, { createWorkspace }, { userStore }, { ServiceError }] = await Promise.all([
      import('/app/src/features/thumbnail-studio/controller.ts' as string),
      import('/app/src/services/shared-setup.ts' as string),
      import('/app/src/features/thumbnail-studio/repo.ts' as string),
      import('/app/src/app/workspace-factory.ts' as string),
      import('/app/src/infrastructure/local-user.ts' as string),
      import('/app/src/services/errors.ts' as string),
    ])
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const KEY = 'qa-falsk-menighet'
    const row = () => JSON.parse(localStorage.getItem(KEY) || 'null')
    const svc = {
      available: () => true,
      async get() {
        await wait(o.getDelay)
        return row()
      },
      async save(_c: string, _s: string, value: unknown, version: number) {
        await wait(o.saveDelay)
        const r = row()
        if ((r?.version ?? 0) !== version) throw new ServiceError('settings_conflict')
        localStorage.setItem(KEY, JSON.stringify({ data: value, version: version + 1, updated_at: new Date().toISOString() }))
        localStorage.setItem('qa-falsk-skrivinger', String(Number(localStorage.getItem('qa-falsk-skrivinger') || 0) + 1))
        return { version: version + 1 }
      },
    }
    const me = { id: 'u-test', churches: [{ id: 'ch-test', name: 'Testmenighet' }], roles: [] }
    const { workspace } = await createWorkspace(null)
    const repo = new ThumbRepo(workspace.projects, workspace.settings)
    const flashes: string[] = []
    // eslint-disable-next-line prefer-const
    let c: InstanceType<typeof ThumbController>
    const shared = new SharedSetup(svc as never, me as never, 'thumbstudio:cats', { onRemote: (d: unknown, info: { merged: boolean }) => c.applyShared(d as never, false, info.merged) })
    c = new ThumbController({
      storage: { get: (k: string) => userStore.get(k), set: (k: string, v: string) => void userStore.set(k, v) },
      images: { load: async () => undefined, loadAll: async () => undefined, get: () => null, onLoad: () => () => undefined, url: () => '', failed: () => false },
      renderer: { snapshot: async () => 'data:image/jpeg;base64,x', snapshotUrl: async () => 'data:image/jpeg;base64,x' },
      repo, shared,
      shareImage: async () => 'ch:00000000-0000-4000-8000-000000000009',
      confirm: () => true, prompt: () => null, t: (p: string, v?: Record<string, unknown>) => p.replace(/\{(\w+)\}/g, (_m: string, k: string) => String(v?.[k] ?? '')), onLocation: () => undefined,
      pickFile: () => undefined, putImage: async () => 'm:x', cutout: async () => 'm:x',
    } as never)
    const fr = (c as unknown as { flashRaw: (p: string) => void }).flashRaw.bind(c)
    ;(c as unknown as { flashRaw: (p: string) => void }).flashRaw = (p: string) => {
      flashes.push(p)
      fr(p)
    }
    const f = (c as unknown as { flash: (p: string) => void }).flash.bind(c)
    ;(c as unknown as { flash: (p: string) => void }).flash = (p: string) => {
      flashes.push(p)
      f(p)
    }
    await c.init({ cat: 'sunday' })
    const logoX = (cats: { id: string; baseDoc?: { layers: { id: string; x: number }[] } | null }[] | undefined) =>
      cats?.find((k) => k.id === 'sunday')?.baseDoc?.layers.find((l) => l.id === 'logo')?.x ?? null
    ;(window as unknown as { __ts: object }).__ts = {
      c, flashes, logoX,
      ui: () => logoX(c.s.cats as never),
      disk: async () => logoX((await repo.loadCats()) as never),
      church: () => logoX(row()?.data?.cats),
      mark: () => userStore.get('thumbstudio.catsUnsynced'),
      ready: () => c.s.sharedReady,
      vers(cats: { id: string; baseDoc?: { layers: { id: string; x: number }[] } | null; layouts?: { name: string; doc: { layers: { id: string; x: number }[] } }[] }[] | undefined, id = 'sunday') {
        const k = cats?.find((x) => x.id === id)
        if (!k) return null
        const lx = (d: { layers: { id: string; x: number }[] } | null | undefined) => d?.layers.find((l) => l.id === 'logo')?.x ?? null
        return { main: lx(k.baseDoc), extra: (k.layouts ?? []).map((l) => l.name + '=' + lx(l.doc)) }
      },
      async all(id = 'sunday') {
        const t = (window as unknown as { __ts: { vers: (c: unknown, id: string) => unknown } }).__ts
        return { ui: t.vers(c.s.cats, id), disk: t.vers(await repo.loadCats(), id), church: t.vers(row()?.data?.cats, id) }
      },
      kept: () => c.keptOf('sunday').map((k: { name: string; doc: { layers: { id: string; x: number }[] } }) => k.name + '=' + (k.doc.layers.find((l) => l.id === 'logo')?.x ?? null)),
      keptStore: () => localStorage.getItem('thumbstudio.catsConflict') ?? '',
      restoreFirstKept() {
        const k = c.keptOf('sunday')[0]
        if (k) c.restoreKept(k)
      },
      delLayout(i: number) {
        const cat = c.s.cats.find((x: { id: string }) => x.id === 'sunday')
        const l = cat?.layouts?.[i]
        if (cat && l) c.delLayout(cat, l)
      },
      writes: () => Number(localStorage.getItem('qa-falsk-skrivinger') || 0),
      async save(x: number) {
        c.editBase('main')
        const d = structuredClone(c.s.doc) as { layers: { id: string; x: number }[] }
        const logo = d.layers.find((l) => l.id === 'logo')
        if (logo) logo.x = x
        // standardoppsett uten logo (ny enhet): legg til en logo, som brukeren gjør med «Logo»
        else d.layers.push({ ...structuredClone(d.layers.find((l) => (l as { type?: string }).type === 'image') ?? d.layers[0]), id: 'logo', x } as never)
        ;(c as unknown as { set: (p: object) => void }).set({ doc: d, dirty: true })
        await c.saveBase()
        return c.s.msg
      },
    }
  }, o)
}

const ts = (page: Page) => ({
  ui: () => page.evaluate(() => (window as unknown as { __ts: { ui: () => number } }).__ts.ui()),
  disk: () => page.evaluate(() => (window as unknown as { __ts: { disk: () => Promise<number> } }).__ts.disk()),
  church: () => page.evaluate(() => (window as unknown as { __ts: { church: () => number } }).__ts.church()),
  mark: () => page.evaluate(() => (window as unknown as { __ts: { mark: () => string | null } }).__ts.mark()),
  ready: () => page.evaluate(() => (window as unknown as { __ts: { ready: () => boolean } }).__ts.ready()),
  flashes: () => page.evaluate(() => (window as unknown as { __ts: { flashes: string[] } }).__ts.flashes),
  all: (id = 'sunday') => page.evaluate((id) => (window as unknown as { __ts: { all: (id: string) => Promise<{ ui: V; disk: V; church: V }> } }).__ts.all(id), id),
  kept: () => page.evaluate(() => (window as unknown as { __ts: { kept: () => string[] } }).__ts.kept()),
  keptStore: () => page.evaluate(() => (window as unknown as { __ts: { keptStore: () => string } }).__ts.keptStore()),
  restoreFirstKept: () => page.evaluate(() => (window as unknown as { __ts: { restoreFirstKept: () => void } }).__ts.restoreFirstKept()),
  delLayout: (i: number) => page.evaluate((i) => (window as unknown as { __ts: { delLayout: (i: number) => void } }).__ts.delLayout(i), i),
  writes: () => page.evaluate(() => (window as unknown as { __ts: { writes: () => number } }).__ts.writes()),
  save: (x: number) => page.evaluate((x) => (window as unknown as { __ts: { save: (x: number) => Promise<unknown> } }).__ts.save(x), x),
})

type V = { main: number | null; extra: string[] } | null

/** Logo-dokument med x (samme form som seed). */
const docX = (x: number) => ({ v: 1, bg: { type: 'color', color: '#000000', c1: '#000', c2: '#000', angle: 0, radial: false, src: null, zoom: 1, px: 0.5, py: 0.5, blur: 0, dim: 0 }, vig: { on: false, amt: 0, size: 0.5, color: '#000000', top: false }, layers: [{ id: 'logo', type: 'image', src: 'ch:00000000-0000-4000-8000-00000000000a', x, y: 10, w: 300, h: 200, rot: 0, flipX: false, flipY: false, op: 1, hidden: false, lock: false, shadow: 0, role: null, name: '', orig: null, cT: 0, cB: 0, cL: 0, cR: 0, shape: 'rect', radius: 0, fit: 'contain', zoom: 1, px: 0.5, py: 0.5, flip: false, border: 0, borderColor: '#ffffff', tint: null }] })
const catX = (id: string, x: number, extra: { id: string; name: string; doc: unknown }[] = []) => ({ id, name: id, desc: '', base: id === 'sunday' || id === 'kbs' || id === 'youth' ? id : 'blank', baseDoc: docX(x), ...(extra.length ? { layouts: extra } : {}) })

/** En annen bruker lagrer hos menigheten (ny versjon, senere tidspunkt). */
async function otherUser(page: Page, fn: string, arg: unknown, laterMs = 5000) {
  await page.evaluate(({ fn, arg, laterMs }) => {
    const r = JSON.parse(localStorage.getItem('qa-falsk-menighet') || 'null')
    // eslint-disable-next-line no-new-func
    const cats = new Function('cats', 'arg', fn)(r.data.cats, arg)
    localStorage.setItem('qa-falsk-menighet', JSON.stringify({ data: { cats }, version: r.version + 1, updated_at: new Date(Date.now() + laterMs).toISOString() }))
  }, { fn, arg, laterMs })
}

/** Menighetens grunnoppsett med logo på x=100 (versjon 1), og enheten har sett det (lokal lagring = 100). */
async function seed(page: Page) {
  await page.goto('/app/')
  await page.evaluate(() => {
    const d = { v: 1, bg: { type: 'color', color: '#000000', c1: '#000', c2: '#000', angle: 0, radial: false, src: null, zoom: 1, px: 0.5, py: 0.5, blur: 0, dim: 0 }, vig: { on: false, amt: 0, size: 0.5, color: '#000000', top: false }, layers: [{ id: 'logo', type: 'image', src: 'ch:00000000-0000-4000-8000-00000000000a', x: 100, y: 10, w: 300, h: 200, rot: 0, flipX: false, flipY: false, op: 1, hidden: false, lock: false, shadow: 0, role: null, name: '', orig: null, cT: 0, cB: 0, cL: 0, cR: 0, shape: 'rect', radius: 0, fit: 'contain', zoom: 1, px: 0.5, py: 0.5, flip: false, border: 0, borderColor: '#ffffff', tint: null }] }
    localStorage.setItem('qa-falsk-menighet', JSON.stringify({ data: { cats: [{ id: 'sunday', name: 'Søndagsmøte', desc: '', base: 'sunday', baseDoc: d }] }, version: 1 }))
  })
  await boot(page, { getDelay: 0, saveDelay: 0 })
  await expect.poll(() => ts(page).ready()).toBe(true)
  await expect.poll(() => ts(page).disk()).toBe(100)
}

test.describe('grunnoppsett: lagring overlever lukking og omlasting (QA Q2T-01/Q2T-02, ekte IndexedDB)', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium på PC; Safari: IKKE VERIFISERT')

  test('Q2T-02: lagret før menighetens versjon er hentet, så omlasting → endringen står i IndexedDB, i visningen og hos menigheten', async ({ page }) => {
    await seed(page)
    await page.reload()
    await boot(page, { getDelay: 3000, saveDelay: 0 })
    expect(await ts(page).ready()).toBe(false)
    await ts(page).save(300)
    expect(await ts(page).disk()).toBe(300)
    expect(JSON.parse((await ts(page).mark()) || 'null')).toMatchObject({ church: 'ch-test', v: 1 })
    await page.reload() // hentingen er ikke ferdig
    await boot(page, { getDelay: 0, saveDelay: 0 })
    await expect.poll(() => ts(page).church(), { timeout: 5000 }).toBe(300)
    expect(await ts(page).ui()).toBe(300)
    expect(await ts(page).disk()).toBe(300)
    await expect.poll(() => ts(page).mark()).toBe('')
  })

  test('Q2T-02: samme, men siden LUKKES og åpnes igjen', async ({ page, context }) => {
    await seed(page)
    await page.reload()
    await boot(page, { getDelay: 3000, saveDelay: 0 })
    await ts(page).save(310)
    expect(await ts(page).disk()).toBe(310)
    await page.close()
    const p2 = await context.newPage()
    await p2.goto('/app/')
    await boot(p2, { getDelay: 0, saveDelay: 0 })
    await expect.poll(() => ts(p2).church(), { timeout: 5000 }).toBe(310)
    expect(await ts(p2).ui()).toBe(310)
    expect(await ts(p2).disk()).toBe(310)
  })

  test('Q2T-01: to lagringer der nr. 2 kommer mens nr. 1 sendes, så omlasting → nr. 2 står overalt, ingen feil melding', async ({ page }) => {
    await seed(page)
    await page.reload()
    await boot(page, { getDelay: 0, saveDelay: 600 })
    await expect.poll(() => ts(page).ready()).toBe(true)
    await ts(page).save(200)
    await page.waitForTimeout(1000) // synk nr. 1 er startet og venter på menigheten
    await ts(page).save(300)
    await expect.poll(() => ts(page).church(), { timeout: 3000 }).toBe(200) // nr. 1 bekreftet, nr. 2 ikke sendt
    expect(await ts(page).disk()).toBe(300)
    await page.reload()
    await boot(page, { getDelay: 0, saveDelay: 0 })
    await expect.poll(() => ts(page).church(), { timeout: 5000 }).toBe(300)
    expect(await ts(page).ui()).toBe(300)
    expect(await ts(page).disk()).toBe(300)
    expect((await ts(page).flashes()).some((f) => f.includes('andre i menigheten'))).toBe(false)
  })

  test('lagring og lukking innen 900 ms → sendes likevel; ny åpning viser den', async ({ page, context }) => {
    await seed(page)
    await page.reload()
    await boot(page, { getDelay: 0, saveDelay: 0 })
    await expect.poll(() => ts(page).ready()).toBe(true)
    await ts(page).save(250)
    await page.close()
    const p2 = await context.newPage()
    await p2.goto('/app/')
    await boot(p2, { getDelay: 0, saveDelay: 0 })
    await expect.poll(() => ts(p2).church(), { timeout: 5000 }).toBe(250)
    expect(await ts(p2).ui()).toBe(250)
    expect(await ts(p2).disk()).toBe(250)
  })

  test('Q2T-07: NY enhet lagrer før menighetens versjon er hentet → ingen synk før forsoning; menighetens andre kategorier urørt', async ({ page }) => {
    await page.goto('/app/')
    await page.evaluate((cats) => localStorage.setItem('qa-falsk-menighet', JSON.stringify({ data: { cats }, version: 5, updated_at: new Date(Date.now() - 3600_000).toISOString() })), [catX('sunday', 100), catX('kbs', 888), catX('youth', 777)])
    await boot(page, { getDelay: 2500, saveDelay: 0 })
    expect(await ts(page).ready()).toBe(false)
    await ts(page).save(300) // enhetens standardoppsett for Søndagsmøte (ingen logo) + endring
    await page.waitForTimeout(1500)
    expect(await ts(page).writes()).toBe(0) // ingen synk før menighetens versjon er hentet og forsont
    await expect.poll(() => ts(page).ready(), { timeout: 5000 }).toBe(true)
    await expect.poll(() => ts(page).writes(), { timeout: 5000 }).toBeGreaterThan(0)
    for (const id of ['kbs', 'youth']) {
      const a = await ts(page).all(id)
      const want = { main: id === 'kbs' ? 888 : 777, extra: [] }
      expect(a.church, id).toEqual(want)
      expect(a.disk, id).toEqual(want)
      expect(a.ui, id).toEqual(want)
    }
    // Søndagsmøte: brukerens lagring (nyest) er hoved, menighetens som eget grunnoppsett – begge finnes
    const s1 = await ts(page).all()
    expect(s1.church?.main).toBe(300)
    expect(s1.church?.extra.some((e) => /menighetens versjon\)=100$/.test(e))).toBe(true)
    // etter omlasting: det samme fra IndexedDB og menigheten
    await page.reload()
    await boot(page, { getDelay: 0, saveDelay: 0 })
    await expect.poll(() => ts(page).ready()).toBe(true)
    expect((await ts(page).all('kbs')).ui).toEqual({ main: 888, extra: [] })
    expect((await ts(page).all()).disk).toEqual(s1.church)
  })

  test('Q2T-08: en annen sletter kategorien mens jeg har en usynket endring → kategorien gjenopprettes med endringen, sann melding', async ({ page }) => {
    await seed(page)
    await page.reload()
    await boot(page, { getDelay: 0, saveDelay: 60_000 }) // synken når ikke fram før omlasting
    await expect.poll(() => ts(page).ready()).toBe(true)
    await ts(page).save(200)
    await page.waitForTimeout(1200)
    await page.reload()
    await otherUser(page, 'return cats.filter((c) => c.id !== "sunday")', null)
    await boot(page, { getDelay: 0, saveDelay: 0 })
    await expect.poll(async () => (await ts(page).all()).church?.main, { timeout: 5000 }).toBe(200)
    const a = await ts(page).all()
    expect(a.ui?.main).toBe(200)
    expect(a.disk?.main).toBe(200)
    const f = await ts(page).flashes()
    expect(f.some((x) => /var slettet av en annen.*gjenopprettet med endringene dine/.test(x))).toBe(true)
    expect(f.some((x) => /tatt vare på/.test(x))).toBe(false)
  })

  test('P2: en annen endrer en ANNEN kategori → ingen kopi, ingen konfliktmelding; begge endringene står', async ({ page }) => {
    await page.goto('/app/')
    await page.evaluate((cats) => localStorage.setItem('qa-falsk-menighet', JSON.stringify({ data: { cats }, version: 1 })), [catX('sunday', 100), catX('youth', 500)])
    await boot(page, { getDelay: 0, saveDelay: 60_000 })
    await expect.poll(() => ts(page).ready()).toBe(true)
    await ts(page).save(200)
    await page.waitForTimeout(1200)
    await page.reload()
    await otherUser(page, 'return cats.map((c) => c.id === "youth" ? { ...c, baseDoc: { ...c.baseDoc, layers: c.baseDoc.layers.map((l) => ({ ...l, x: 555 })) } } : c)', null)
    await boot(page, { getDelay: 0, saveDelay: 0 })
    await expect.poll(async () => (await ts(page).all()).church?.main, { timeout: 5000 }).toBe(200)
    expect(await ts(page).all()).toEqual({ ui: { main: 200, extra: [] }, disk: { main: 200, extra: [] }, church: { main: 200, extra: [] } })
    expect((await ts(page).all('youth')).church).toEqual({ main: 555, extra: [] })
    expect((await ts(page).all('youth')).disk).toEqual({ main: 555, extra: [] })
    expect((await ts(page).flashes()).some((x) => /slått sammen|tatt vare på/.test(x))).toBe(false)
  })

  test('P2: full kategori, to konflikter etter hverandre → begge tapte versjonene tas vare på, listes og kan legges inn igjen', async ({ page }) => {
    const extra = [1, 2, 3, 4].map((i) => ({ id: 'l' + i, name: 'Ekstra ' + i, doc: docX(i) }))
    await page.goto('/app/')
    await page.evaluate((cats) => localStorage.setItem('qa-falsk-menighet', JSON.stringify({ data: { cats }, version: 1 })), [catX('sunday', 100, extra)])
    await boot(page, { getDelay: 0, saveDelay: 0 })
    await expect.poll(() => ts(page).ready()).toBe(true)
    for (const [mine, theirs] of [[201, 901], [202, 902]]) {
      await page.reload()
      await boot(page, { getDelay: 0, saveDelay: 60_000 })
      await expect.poll(() => ts(page).ready()).toBe(true)
      await ts(page).save(mine)
      await page.waitForTimeout(1200)
      await page.reload()
      await otherUser(page, 'return cats.map((c) => c.id === "sunday" ? { ...c, baseDoc: { ...c.baseDoc, layers: c.baseDoc.layers.map((l) => ({ ...l, x: arg })) } } : c)', theirs)
      await boot(page, { getDelay: 0, saveDelay: 0 })
      await expect.poll(async () => (await ts(page).all()).church?.main, { timeout: 5000 }).toBe(theirs)
    }
    // begge tapte versjonene (201 og 202) står i listen og i localStorage
    expect(await ts(page).kept()).toEqual(['Grunnoppsett (din versjon)=201', 'Grunnoppsett (din versjon)=202'])
    const store = await ts(page).keptStore()
    expect(store.includes('"x":201') && store.includes('"x":202')).toBe(true)
    // gjenoppretting: slett et ekstra grunnoppsett, legg den første tapte inn igjen
    await ts(page).delLayout(0)
    await ts(page).restoreFirstKept()
    await expect.poll(async () => (await ts(page).all()).disk?.extra.some((e) => /din versjon\)=201$/.test(e)), { timeout: 3000 }).toBe(true)
    expect(await ts(page).kept()).toEqual(['Grunnoppsett (din versjon)=202'])
    await expect.poll(async () => (await ts(page).all()).church?.extra.some((e) => /din versjon\)=201$/.test(e)), { timeout: 5000 }).toBe(true)
  })
})
