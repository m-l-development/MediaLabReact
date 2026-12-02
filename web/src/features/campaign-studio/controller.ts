import type { ProjectId } from '../../domain/ids'
import type { ProjectEnvelope } from '../../domain/project'
import type { ProjectService } from '../../services/projects/project-service'
import { createStore, type Store } from '../../shared/lib/store'
import { FORMATS, newDoc, uid, type Format, type PdDoc } from '../photo-design/engine/model'
import type { PdEntry, PdStore, PdStored } from '../photo-design/repo'
import { adaptFormat } from './adapt'
import {
  addVersion, applyEventUpdate, CAMPAIGN_SCHEMA, copyCampaign, copyPage, fillPage, MAX_PAGES, newCampaign, newPage, planEventUpdate, restoreVersion,
  type Campaign, type EventInfo, type EventKey, type Page, type UpdateItem,
} from './model'
import type { Phrase, Vars } from './texts'

export interface CEntry { id: string; name: string; folder: string | null; cat: string | null; pages: number; updated: number; thumb: string }

export type Dialog =
  | { kind: 'new' }
  | { kind: 'event' }
  | { kind: 'update'; items: UpdateItem[]; event: EventInfo }
  | { kind: 'versions' }
  | { kind: 'addPage' }
  | { kind: 'format'; pageId: string }
  | { kind: 'export' }

export interface CState {
  ready: boolean
  view: 'home' | 'campaign' | 'edit'
  list: CEntry[]
  cur: Campaign | null
  /** Siden som er åpen i editoren. */
  active: string | null
  /** Valgte sider (flervalg i sideoversikten). */
  sel: string[]
  folder: string | null
  busy: string
  toast: { p: Phrase; v?: Vars } | null
  dialog: Dialog | null
}

/** Automatisk versjon høyst så ofte (ms) mens man arbeider. */
const AUTO_EVERY = 10 * 60 * 1000

export class CampaignController {
  readonly state: Store<CState>
  private projects: ProjectService
  private envs = new Map<string, ProjectEnvelope<Campaign>>()
  private saveT: ReturnType<typeof setTimeout> | undefined
  private lastAuto = 0
  private toastT: ReturnType<typeof setTimeout> | undefined
  private alive = true

  constructor(projects: ProjectService) {
    this.projects = projects
    this.state = createStore<CState>({ ready: false, view: 'home', list: [], cur: null, active: null, sel: [], folder: null, busy: '', toast: null, dialog: null })
  }

  get s(): CState {
    return this.state.get()
  }

  set(p: Partial<CState>): void {
    this.state.set((s) => ({ ...s, ...p }))
  }

  flash(p: Phrase, v?: Vars): void {
    clearTimeout(this.toastT)
    this.set({ toast: v ? { p, v } : { p } })
    this.toastT = setTimeout(() => this.alive && this.set({ toast: null }), 3500)
  }

  dispose(): void {
    this.alive = false
    clearTimeout(this.toastT)
    if (this.saveT) {
      clearTimeout(this.saveT)
      void this.flush()
    }
  }

  // ---------- oversikt ----------

  async refresh(): Promise<void> {
    const rows = await this.projects.list('campaign-studio').catch(() => [])
    const list: CEntry[] = []
    for (const r of rows) {
      try {
        const env = await this.projects.open(CAMPAIGN_SCHEMA, r.id)
        this.envs.set(env.id, env)
        const c = env.doc
        list.push({ id: env.id, name: env.name, folder: c.folder, cat: c.cat, pages: c.pages.length, updated: env.updatedAt, thumb: c.pages[0]?.stored.thumb ?? '' })
      } catch {
        // en kampanje som ikke kan leses, hoppes over (originalen blir liggende)
      }
    }
    list.sort((a, b) => b.updated - a.updated)
    if (this.alive) this.set({ list, ready: true })
  }

  folders(): string[] {
    return [...new Set(this.s.list.map((e) => e.folder).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, 'nb'))
  }

  /** Ny kampanje: tom, eller med første side fra en mal/blank og arrangementsinformasjonen fylt inn. */
  async create(name: string, event: EventInfo, first: { doc: PdDoc; name?: string }[] = []): Promise<void> {
    const c = newCampaign(name)
    c.event = { ...event }
    c.pages = first.map((x) => fillPage(newPage(x.doc, x.name), event))
    const env = await this.projects.create(CAMPAIGN_SCHEMA, c.name, c)
    this.envs.set(env.id, env)
    this.set({ cur: env.doc, view: 'campaign', sel: [], active: null, dialog: null })
    void this.refresh()
  }

  async open(id: string): Promise<void> {
    this.set({ busy: 'load' })
    try {
      const env = this.envs.get(id) ?? (await this.projects.open(CAMPAIGN_SCHEMA, id as ProjectId))
      this.envs.set(env.id, env)
      // ny økt: automatisk versjon av tilstanden ved åpning (gjenoppretting kan alltid gå tilbake hit)
      this.lastAuto = Date.now()
      const cur = env.doc.pages.length ? addVersion(env.doc, 'auto', null) : env.doc
      this.set({ cur, view: 'campaign', sel: [], active: null, busy: '' })
      if (cur !== env.doc) this.queueSave()
    } catch {
      this.set({ busy: '' })
      this.flash('Kampanjen kunne ikke åpnes.')
    }
  }

  async close(): Promise<void> {
    await this.flush()
    this.set({ cur: null, view: 'home', active: null, sel: [], dialog: null })
    void this.refresh()
  }

  async duplicate(id: string): Promise<void> {
    const env = this.envs.get(id) ?? (await this.projects.open(CAMPAIGN_SCHEMA, id as ProjectId))
    const c = copyCampaign(env.doc)
    await this.projects.create(CAMPAIGN_SCHEMA, c.name, c)
    await this.refresh()
    this.flash('Kampanjen er kopiert.')
  }

  async remove(id: string): Promise<void> {
    await this.projects.remove(id as ProjectId)
    this.envs.delete(id)
    await this.refresh()
  }

  async organize(id: string, p: { name?: string; folder?: string | null; cat?: string | null }): Promise<void> {
    const env = this.envs.get(id) ?? (await this.projects.open(CAMPAIGN_SCHEMA, id as ProjectId))
    const doc: Campaign = { ...env.doc, ...(p.name != null ? { name: p.name.trim().slice(0, 120) || env.doc.name } : {}), ...(p.folder !== undefined ? { folder: p.folder?.trim().slice(0, 60) || null } : {}), ...(p.cat !== undefined ? { cat: p.cat?.trim().slice(0, 60) || null } : {}) }
    const saved = await this.projects.save(CAMPAIGN_SCHEMA, { ...env, name: doc.name, doc })
    this.envs.set(saved.id, saved)
    if (this.s.cur?.id === doc.id) this.set({ cur: saved.doc })
    await this.refresh()
  }

  // ---------- lagring ----------

  private envOf(c: Campaign): ProjectEnvelope<Campaign> | undefined {
    for (const e of this.envs.values()) if (e.doc.id === c.id) return e
    return undefined
  }

  /** Oppdaterer kampanjen i minnet og lagrer litt senere (samlet). */
  update(fn: (c: Campaign) => Campaign): void {
    const cur = this.s.cur
    if (!cur) return
    const next = fn(cur)
    this.set({ cur: { ...next, rev: cur.rev + 1, updated: Date.now() } })
    this.queueSave()
  }

  queueSave(): void {
    clearTimeout(this.saveT)
    this.saveT = setTimeout(() => {
      this.saveT = undefined
      void this.flush()
    }, 500)
  }

  async flush(): Promise<void> {
    clearTimeout(this.saveT)
    this.saveT = undefined
    let c = this.s.cur
    if (!c) return
    const env = this.envOf(c)
    if (!env) return
    if (Date.now() - this.lastAuto > AUTO_EVERY) {
      this.lastAuto = Date.now()
      c = addVersion(c, 'auto', null)
      this.set({ cur: c })
    }
    try {
      const saved = await this.projects.save(CAMPAIGN_SCHEMA, { ...env, name: c.name, doc: c })
      this.envs.set(saved.id, saved)
    } catch {
      this.flash('Kunne ikke lagre. Nettleseren kan være full.')
    }
  }

  // ---------- sider ----------

  page(id: string | null): Page | null {
    return this.s.cur?.pages.find((p) => p.id === id) ?? null
  }

  /** Legger til sider (fra mal eller blanke dokumenter); arrangementsinformasjonen fylles inn i de nye sidene. */
  addPages(docs: { doc: PdDoc; name?: string }[]): void {
    const cur = this.s.cur
    if (!cur) return
    if (cur.pages.length + docs.length > MAX_PAGES) {
      this.flash('Høyst {n} sider i en kampanje.', { n: MAX_PAGES })
      return
    }
    const add = docs.map((x) => fillPage(newPage(x.doc, x.name), cur.event))
    this.update((c) => ({ ...c, pages: [...c.pages, ...add] }))
    this.set({ dialog: null })
  }

  addBlank(f: Format): void {
    const d = newDoc(f.w, f.h, 'blank')
    this.addPages([{ doc: { ...d, name: f.l }, name: f.l }])
  }

  /** Samme design i et annet format: kopi av siden, tilpasset formatet (originalen er urørt). */
  addFormat(pageId: string, f: Format): void {
    const p = this.page(pageId)
    if (!p) return
    const doc = adaptFormat(p.stored.doc, f)
    const np: Page = { ...copyPage(p, `${p.name.replace(/\s+–\s+[^–]+$/, '')} – ${f.l}`), stored: { ...structuredClone(p.stored), doc: { ...doc, id: uid('p') }, thumb: '' } }
    this.update((c) => {
      const i = c.pages.findIndex((x) => x.id === pageId)
      const pages = [...c.pages]
      pages.splice(i + 1, 0, np)
      return { ...c, pages }
    })
    this.set({ dialog: null })
    this.flash('Lagt til: {name}', { name: np.name })
  }

  duplicatePages(ids: readonly string[]): void {
    this.update((c) => {
      const pages: Page[] = []
      for (const p of c.pages) {
        pages.push(p)
        if (ids.includes(p.id)) pages.push(copyPage(p))
      }
      return { ...c, pages: pages.slice(0, MAX_PAGES) }
    })
  }

  removePages(ids: readonly string[]): void {
    this.update((c) => ({ ...c, pages: c.pages.filter((p) => !ids.includes(p.id)) }))
    this.set({ sel: this.s.sel.filter((x) => !ids.includes(x)), active: ids.includes(this.s.active ?? '') ? null : this.s.active })
  }

  /** Flytter en side opp (−1) eller ned (+1); flere valgte sider flyttes samlet. */
  movePages(ids: readonly string[], dir: -1 | 1): void {
    this.update((c) => {
      const pages = [...c.pages]
      const order = dir < 0 ? pages.map((_, i) => i) : pages.map((_, i) => pages.length - 1 - i)
      for (const i of order) {
        const p = pages[i]
        const j = i + dir
        if (!p || !ids.includes(p.id) || j < 0 || j >= pages.length || ids.includes(pages[j]?.id ?? '')) continue
        pages[i] = pages[j] as Page
        pages[j] = p
      }
      return { ...c, pages }
    })
  }

  renamePage(id: string, name: string): void {
    this.update((c) => ({ ...c, pages: c.pages.map((p) => (p.id === id ? { ...p, name: name.trim().slice(0, 80) || p.name } : p)) }))
  }

  toggleSel(id: string): void {
    const s = this.s.sel
    this.set({ sel: s.includes(id) ? s.filter((x) => x !== id) : [...s, id] })
  }

  selectAll(on: boolean): void {
    this.set({ sel: on ? (this.s.cur?.pages.map((p) => p.id) ?? []) : [] })
  }

  // ---------- arrangementsinformasjon ----------

  /** Ny informasjon: lagres straks; endringer i sidene vises først som forslag brukeren velger fra. */
  setEvent(e: EventInfo): void {
    const cur = this.s.cur
    if (!cur) return
    const items = planEventUpdate(cur, e)
    this.update((c) => ({ ...c, event: { ...e } }))
    this.set({ dialog: items.length ? { kind: 'update', items, event: e } : null })
    if (!items.length) this.flash('Arrangementsinformasjonen er lagret.')
  }

  applyUpdate(pick: ReadonlySet<string>): void {
    const d = this.s.dialog
    if (d?.kind !== 'update') return
    this.update((c) => applyEventUpdate(c, d.event, pick))
    this.set({ dialog: null })
    this.flash(pick.size ? 'Oppdatert: {n} tekster.' : 'Ingen sider ble endret.', pick.size ? { n: pick.size } : undefined)
  }

  /** Kobler (eller løsner, key = null) et tekstlag på en side til et felt. */
  bind(pageId: string, layerId: string, key: EventKey | null): void {
    this.update((c) => ({
      ...c,
      pages: c.pages.map((p) => {
        if (p.id !== pageId) return p
        const binds = { ...p.binds }
        const applied = { ...p.applied }
        if (key) binds[layerId] = key
        else {
          delete binds[layerId]
          delete applied[layerId]
        }
        return { ...p, binds, applied }
      }),
    }))
  }

  // ---------- versjoner ----------

  saveVersion(name: string): void {
    this.update((c) => addVersion(c, 'manual', name.trim() || null))
    this.flash('Versjonen er lagret.')
  }

  restore(id: string): void {
    this.update((c) => restoreVersion(c, id))
    this.set({ dialog: null, active: null })
    this.flash('Versjonen er gjenopprettet. Tilstanden før er lagret som egen versjon.')
  }

  // ---------- editoren ----------

  /** Prosjektlageret den innebygde Photo-editoren bruker: siden leses fra og skrives til kampanjen. */
  pageStore(): PdStore {
    return {
      list: async (): Promise<PdEntry[]> => [],
      open: async (id: string): Promise<PdStored> => {
        const p = this.page(id)
        if (!p) throw new Error('page')
        return structuredClone(p.stored)
      },
      save: async (id: string | null, st: PdStored): Promise<string> => {
        const pid = id ?? this.s.active
        if (!pid || !this.page(pid)) throw new Error('page')
        this.update((c) => ({ ...c, pages: c.pages.map((p) => (p.id === pid ? { ...p, stored: { ...st, tpl: null } } : p)) }))
        return pid
      },
      remove: async () => undefined,
      findLegacy: () => null,
    }
  }

  edit(pageId: string): void {
    this.set({ view: 'edit', active: pageId })
  }

  backToPages(): void {
    this.set({ view: 'campaign', active: null })
  }
}

export const formatsFor = (): readonly Format[] => FORMATS
