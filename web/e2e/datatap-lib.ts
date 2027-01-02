/* eslint-disable typescript/no-explicit-any -- testhjelper som leser rå IndexedDB-poster */
import { onAsk } from './ask'
import fs from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'

/** Hjelpere for datatapstestene (overtatt fra QA sin qa-lib.ts, qa/lagring). Bevismappe utenfor repoet. */
export const BEVIS = process.env.DT_BEVIS ?? 'C:/Users/Kristen/AppData/Local/Temp/claude/be27149fa2d15221/f2de037c-5cfc-461f-951c-e4a150397f35/scratchpad/lagring/akseptanse/bevis'
/** Merke for kjøringen (fix | base), så bevis fra begge trær ikke overskriver hverandre. */
export const RUN = process.env.DT_RUN ?? 'lagring'

export function bevis(name: string, data: unknown): void {
  fs.mkdirSync(BEVIS, { recursive: true })
  fs.writeFileSync(path.join(BEVIS, `${RUN}-${name}`), typeof data === 'string' ? data : JSON.stringify(data, null, 2))
}

/**
 * Finner en kontroller i React-treet: første objekt (i props, hook-tilstand eller ref) som har alle metodene.
 * Bare lesing/kall av offentlige metoder for oppsett og måling.
 */
export const FIND = (methods: string[]) => `(() => {
  const want = ${JSON.stringify(methods)}
  const ok = (v) => v && typeof v === 'object' && want.every((m) => typeof v[m] === 'function')
  const host = document.getElementById('root') || document.body.firstElementChild
  const ck = host && Object.keys(host).find((k) => k.startsWith('__reactContainer'))
  if (!ck) return null
  const st = [host[ck]]
  let n = 0
  while (st.length && n++ < 200000) {
    const f = st.pop()
    if (!f) continue
    const p = f.memoizedProps
    if (p && typeof p === 'object') for (const k in p) { const v = p[k]; if (ok(v)) return v }
    let s = f.memoizedState
    for (let j = 0; s && typeof s === 'object' && j < 60; j++, s = s.next) {
      const v = s.memoizedState
      if (ok(v)) return v
      if (v && typeof v === 'object') { if (ok(v.current)) return v.current; if (Array.isArray(v) && ok(v[0])) return v[0] }
    }
    if (f.sibling) st.push(f.sibling)
    if (f.child) st.push(f.child)
  }
  return null
})()`

/** Fra et DOM-element oppover i fiber-treet (som utviklerens samtid-datatap.spec.ts), ellers søk fra roten. */
const UP = (sel: string, methods: string[]) => `(() => {
  const want = ${JSON.stringify(methods)}
  const ok = (v) => v && typeof v === 'object' && want.every((m) => typeof v[m] === 'function')
  for (const el of document.querySelectorAll(${JSON.stringify(sel)})) {
    const k = Object.keys(el).find((x) => x.startsWith('__reactFiber'))
    let f = k ? el[k] : null
    while (f) { const p = f.memoizedProps; if (p && typeof p === 'object') for (const x in p) if (ok(p[x])) return p[x]; f = f.return }
  }
  return ${FIND(methods)}
})()`
export const PD = UP('[data-pd-wrap], [data-pd-view], [data-pd-projects]', ['patchL', 'addShape'])
export const CS = FIND(['commit', 'flush', 'undo'])
export const TS = FIND(['doSave', 'openTpl', 'enterEdit'])

/** Hele IndexedDB (alle databaser og lagre), lange strenger forkortet. */
export async function dumpIdb(page: Page): Promise<Record<string, Record<string, unknown[]>>> {
  return page.evaluate(async () => {
    const out: Record<string, Record<string, unknown[]>> = {}
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue
      const db = await new Promise<IDBDatabase>((r, j) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error) })
      out[name] = {}
      for (const st of Array.from(db.objectStoreNames)) {
        const tx = db.transaction(st, 'readonly')
        const keys = await new Promise<IDBValidKey[]>((r) => { const q = tx.objectStore(st).getAllKeys(); q.onsuccess = () => r(q.result) })
        const all = await new Promise<unknown[]>((r) => { const q = tx.objectStore(st).getAll(); q.onsuccess = () => r(q.result) })
        out[name][st] = all.map((v, i) => ({ key: String(keys[i]), v: v instanceof Blob ? { blob: v.size, type: v.type } : v }))
      }
      db.close()
    }
    return JSON.parse(JSON.stringify(out, (_k, v) => (typeof v === 'string' && v.length > 400 ? v.slice(0, 60) + `…(${v.length})` : v)))
  })
}

/** Prosjekter for et verktøy, direkte fra IndexedDB (uforkortet). */
export async function projects(page: Page, tool: string): Promise<{ id: string; name: string; rev?: number; updatedAt: number; doc: any; assets: string[] }[]> {
  return page.evaluate(async (tool) => {
    const d = (await indexedDB.databases()).find((x) => x.name?.startsWith('medialab@'))
    if (!d) return []
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open(d.name as string); r.onsuccess = () => res(r.result) })
    const all = await new Promise<any[]>((res) => { const r = db.transaction('projects').objectStore('projects').getAll(); r.onsuccess = () => res(r.result) })
    db.close()
    return all.filter((e) => e.tool === tool)
  }, tool)
}

export const rescueKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('medialab.rescue.')).sort())

/** Tekstene i alle Photo-prosjekter: navn → tekster. */
export async function photoTexts(page: Page): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const e of await projects(page, 'photo-design')) out[e.name] = (out[e.name] ?? []).concat(e.doc.doc.layers.filter((l: any) => l.type === 'text').map((l: any) => l.text ?? ''))
  return out
}

/** Tekstlag i alle Thumbnail-maler: «navn:tekst|tekst», sortert. */
export async function thumbTexts(page: Page): Promise<string[]> {
  return (await projects(page, 'thumbnail-studio')).map((t) => `${t.name}:${t.doc.doc.layers.filter((l: any) => l.type === 'text').map((l: any) => l.text).join('|')}`).sort()
}

export function dialogs(page: Page, answer: boolean | string = true): string[] {
  const seen: string[] = []
  onAsk(page, (d) => {
    seen.push(`${d.type()}: ${d.message()}`)
    if (d.type() === 'beforeunload') void d.accept()
    else if (answer === false) void d.dismiss()
    else void d.accept(typeof answer === 'string' ? answer : undefined)
  })
  return seen
}

// ---------- Photo ----------

export async function photoNew(page: Page, text: string) {
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-lib-open]').click()
  await page.locator('[data-tpl-picker] [data-tpl="blank"]').click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 60_000 })
  // mobil: «Legg til» ligger i ikonlinjen nederst
  const add = page.locator('[data-dock-tab="add"]')
  if (await add.isVisible()) await add.click()
  await page.getByRole('button', { name: 'Tekst', exact: true }).click()
  if (!(await page.locator('textarea[data-pd-text]').isVisible()) && (await add.isVisible())) await page.locator('[data-dock-tab="edit"]').click()
  await page.locator('textarea[data-pd-text]').fill(text)
  await page.getByRole('button', { name: 'Lagre', exact: true }).click()
  await expect(page.getByText('Prosjektet er lagret.')).toBeVisible()
}

export async function photoOpenFirst(page: Page) {
  await page.goto('/app/photo-design')
  await page.locator('[data-pd-projects] [data-pd-open-project]').first().click()
  await expect(page.locator('[data-pd-view="edit"]')).toBeVisible({ timeout: 60_000 })
}

export const pdSetText = (page: Page, t: string) => page.evaluate(`(() => { const c = ${PD}; const L = c.s.doc.layers.find((l) => l.type === 'text'); c.patchL(L.id, { text: ${JSON.stringify(t)} }) })()`)
export const pdShown = (page: Page) => page.evaluate(`(() => { const c = ${PD}; return c && c.s.doc ? c.s.doc.layers.map((l) => l.type + ':' + (l.text ?? l.shape ?? '')) : null })()`) as Promise<string[] | null>
export const pdSave = (page: Page) => page.getByRole('button', { name: 'Lagre', exact: true }).click()

/** Får alle skrivinger til prosjektlageret til å feile (simulert IndexedDB-feil / full kvote). */
export const breakSaves = (page: Page, mode: 'throw' | 'abort' = 'throw') => page.evaluate((mode) => {
  const w = window as unknown as { __qaBroken?: boolean }
  w.__qaBroken = true
  const orig = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: Parameters<IDBObjectStore['put']>) {
    if (w.__qaBroken && this.name === 'projects') {
      if (mode === 'throw') throw new DOMException('Simulert', 'QuotaExceededError')
      this.transaction.abort()
    }
    return orig.apply(this, a)
  }
}, mode)
export const fixSaves = (page: Page) => page.evaluate(() => { (window as unknown as { __qaBroken?: boolean }).__qaBroken = false })

// ---------- Campaign ----------

export async function csNew(page: Page, name: string) {
  await page.goto('/app/campaign-studio')
  await page.locator('[data-cs-new]').click()
  const dlg = page.getByRole('dialog', { name: 'Ny kampanje' })
  await dlg.locator('[data-cs-mode="blank"]').click()
  await dlg.locator('[data-cs-name]').fill(name)
  await dlg.locator('[data-cs-create]').click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible({ timeout: 60_000 })
}

export async function csOpen(page: Page, name: string, goto = true) {
  if (goto) await page.goto('/app/campaign-studio')
  await page.locator(`[data-cs-campaign="${name}"] button`).first().click()
  await expect(page.locator('[data-cs-view="campaign"]')).toBeVisible({ timeout: 60_000 })
}

/** Kampanjer fra IDB: navn → sidenavn og om en tekst finnes noe sted i dokumentet. */
export async function campaigns(page: Page): Promise<{ name: string; rev?: number; pages: string[]; versions: string[]; raw: string }[]> {
  return (await projects(page, 'campaign-studio')).map((e) => ({ name: e.name, rev: e.rev, pages: e.doc.pages.map((p: any) => p.name), versions: (e.doc.versions ?? []).map((v: any) => `${v.kind}${v.keep ? '+keep' : ''}${v.draft ? '+draft' : ''}:${v.name ?? ''}`), raw: JSON.stringify(e.doc) }))
}

export const allIdbText = (page: Page) => page.evaluate(async () => {
  let s = ''
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result) })
    for (const st of Array.from(db.objectStoreNames)) {
      const all = await new Promise<unknown[]>((r) => { const q = db.transaction(st).objectStore(st).getAll(); q.onsuccess = () => r(q.result) })
      s += JSON.stringify(all)
    }
    db.close()
  }
  return s
})

// ---------- Thumbnail ----------

export async function tsOpenCat(page: Page, name: RegExp = /Ungdomsmøte/) {
  await page.goto('/app/thumbnail-studio')
  await page.getByRole('button', { name }).first().click()
}
export async function tsNewBlank(page: Page) {
  await page.getByRole('button', { name: /Ny mal/ }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Ny mal' })
  await dialog.locator('[data-layout="blank"]').first().click()
  await expect(page.locator('[data-ts-view="edit"]')).toBeVisible({ timeout: 60_000 })
}
export async function tsAddText(page: Page, t: string) {
  await page.getByRole('button', { name: 'Tekst', exact: true }).click()
  await page.getByRole('textbox', { name: 'Tekst', exact: true }).fill(t)
  await page.keyboard.press('Escape')
}
export async function tsSave(page: Page, name?: string) {
  await page.getByRole('button', { name: 'Lagre mal' }).first().click()
  const d = page.getByRole('dialog', { name: 'Lagre mal' })
  if (name) await d.getByRole('textbox').fill(name)
  const over = d.getByRole('button', { name: 'Lagre endringer' })
  if (await over.count()) await over.click()
  else await d.getByRole('button', { name: 'Lagre som ny mal' }).click()
  await page.waitForTimeout(1200)
}
export const tsSetFirstText = (page: Page, t: string) => page.evaluate(`(() => { const c = ${FIND(['openTpl', 'enterEdit'])}; const L = c.s.doc.layers.find((l) => l.type === 'text'); c.edit((d) => { const x = d.layers.find((l) => l.id === L.id); x.text = ${JSON.stringify(t)} }) })()`)
export const tsShown = (page: Page) => page.evaluate(`(() => { const c = ${FIND(['openTpl', 'enterEdit'])}; return c && c.s.doc ? { view: c.s.view, tplId: c.s.tplId, dirty: c.s.dirty, texts: c.s.doc.layers.filter((l) => l.type === 'text').map((l) => l.text) } : { view: c && c.s.view } })()`) as Promise<{ view: string; tplId?: string; dirty?: boolean; texts?: string[] }>
export const TSC = FIND(['openTpl', 'enterEdit'])
