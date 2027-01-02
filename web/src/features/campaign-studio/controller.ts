import { dialogs } from '../../shared/ui/dialogs'
import type { CloudRole } from '../../services/cloud-projects'
import type { ProjectId } from '../../domain/ids'
import type { ProjectEnvelope } from '../../domain/project'
import type { ProjectService } from '../../services/projects/project-service'
import { claimClipboard, newStamp } from '../../shared/lib/app-clipboard'
import { formatKeys } from '../../shared/ui/shortcuts'
import { insertClip, pageClip, setPageClip } from './page-clipboard'
import { createStore, type Store } from '../../shared/lib/store'
import { FORMATS, newDoc, uid, type Format, type PdDoc } from '../photo-design/engine/model'
import type { PdEntry, PdStore, PdStored } from '../photo-design/repo'
import { adaptFormat } from './adapt'
import { fmtByKey, groupFor, makePage, type Choice, type TplPick } from './compose'
import { History, type Snap } from './history'
import {
  addVersion, applyEventUpdate, CAMPAIGN_SCHEMA, copyCampaign, copyPage, eventValue, fillPage, formatOf, groupOf, MAX_PAGES, themeIn, themeOfPage, newCampaign, newPage, normalizeOrder, planEventUpdate, restoreVersion,
  type Campaign, type EventInfo, type EventKey, type Group, type Page, type UpdateItem,
} from './model'
import { rebaseFormat, applyTheme, type Kept, type RemapResult } from './remap'
import { customPage, groupTheme as groupThemeOf, ownTheme, threadPage, threadPages, type Thread } from './thread'
import { langStore } from '../../shared/i18n/i18n'
import { tr, type Phrase, type Vars } from './texts'
import { revOf } from '../../domain/project'
import { isProjectConflict } from '../../services/projects/project-service'
import { createProjectChannel, type ProjectChannel, type ProjectChannelMsg } from '../../services/projects/project-channel'
import { same } from '../../shared/lib/merge3'
import { applyDraftPlan, mergeCampaign, mergeVersions, planDraft, settleDrafts, snapshot, type Conflict, type DraftPlan, type MergeChoice, type MergeResult } from './merge'
import { applyExternalized, encodeVersion, externalize, inlineVersions, referencedChunks, versionBase, versionPages } from './version-chunks'
import { sweepChunks } from '../../services/projects/chunk-store'
import { rescueAdopt, rescueClear, rescueClearIf, rescueEntries, rescueKey, rescuePut, sigOf } from '../cloud-projects/rescue'

/** Signaturen nødlageret sammenligner med: innholdet (uten skisser og masker; maskene følger nøklene i lagene). */
const pageSig = (p: Page): string => sigOf({ ...p, stored: { ...p.stored, thumb: '', tpl: null, masks: undefined } })
const csSig = (c: Campaign): string => sigOf({ name: c.name, folder: c.folder, cat: c.cat, event: c.event, groups: c.groups, thread: c.thread ?? null, pages: c.pages.map(pageSig) })
import { savedOverLimit, versionSize, type Version } from './model'
import { validateCampaign } from './model'

export interface CEntry { id: string; name: string; folder: string | null; cat: string | null; pages: number; updated: number; thumb: string; /** Første side når den ikke har en skisse ennå (tegnes i oversikten). */ doc?: PdDoc | null; /** Skyprosjektet kampanjen er koblet til. */ cloud: string | null; role: CloudRole | null; /** Versjonen i skyen som er hentet hit. */ ver: number; /** Versjoner som bare ligger på denne enheten. */ versions?: number }

export type Dialog =
  | { kind: 'new' }
  | { kind: 'event' }
  | { kind: 'suggest' }
  | { kind: 'update'; items: UpdateItem[]; event: EventInfo }
  | { kind: 'versions' }
  | { kind: 'addPage' }
  /** Lysbilder laget av tekst (sangtekst). */
  | { kind: 'slides' }
  | { kind: 'format'; pageId: string }
  | { kind: 'export' }
  /** Sidene som ikke kunne eksporteres, og hvorfor. */
  | { kind: 'exportFailed'; ids: string[]; pages: { name: string; why: Phrase }[]; done: number; /** til Dine medier, ikke lastet ned */ to?: boolean }
  /** Layoutvelgeren: ny side i en gruppe, eller ny layout for en side. */
  | { kind: 'picker'; mode: 'add'; groupId: string; /** plass i kampanjen (indeks); mangler = sist */ at?: number }
  | { kind: 'thread' }
  | { kind: 'picker'; mode: 'change'; pageId: string; quick?: boolean }
  | { kind: 'theme'; pageIds: string[]; groupId: string | null }
  | { kind: 'moveGroup'; pageIds: string[] }
  | { kind: 'group'; groupId: string | null }
  /** Samme side er endret både her og i en annen fane: lagringen venter på brukerens valg (kan ikke lukkes uten valg). */
  | { kind: 'conflict'; items: Conflict[] }
  /** En uløst konflikt fra en fane som ble lukket før valget: mine endringer ligger i en beskyttet versjon. */
  | { kind: 'draft'; versionId: string; at: number; pages: number; missing: boolean; added: string[]; copies: string[]; revived: { id: string; name: string }[]; ambiguous: boolean }
  /** Kampanjen ble slettet i en annen fane mens det fantes ulagrede endringer her; de er lagret på nytt. Beholde? */
  | { kind: 'deleted' }
  /** Skyprosjekter (CampaignCloud): lagre/dele/versjoner i skyen, og kampanjene som ligger der. */
  | { kind: 'cloud' }

/** Hvilke sider et temabytte gjelder. */
export type ThemeScope = { kind: 'pages'; ids: readonly string[] } | { kind: 'group'; groupId: string } | { kind: 'campaign' }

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
  /** Antall steg som kan angres / gjøres om. */
  hist: { undo: number; redo: number }
  /**
   * Øker når en strukturell endring (layout, mal, angre/gjør om …) har endret siden som er åpen i editoren – editoren
   * leser den da på nytt. Endringer editoren selv lagrer, går ikke hit.
   */
  reload: number
  /** Skykampanje brukeren bare kan se: alle endringer avvises (lagre en kopi for å redigere). */
  readOnly: boolean
}

/** Automatisk versjon høyst så ofte (ms) mens man arbeider. */
const AUTO_EVERY = 10 * 60 * 1000

export class CampaignController {
  readonly state: Store<CState>
  private projects: ProjectService
  private saveT: ReturnType<typeof setTimeout> | undefined
  private lastAuto = 0
  private toastT: ReturnType<typeof setTimeout> | undefined
  private alive = true
  readonly history = new History()

  // ---- samtidighet (F-07) ----
  /** Konvolutten til den åpne kampanjen slik den sist ble lest eller lagret. */
  private env: ProjectEnvelope<Campaign> | null = null
  /** Kampanjen slik den sist ble lest eller lagret (grunnlaget for sammenslåing). */
  private base: Campaign | null = null
  /** Revisjonen `base` har på lagringen; null = finnes ikke der (slettet et annet sted, lagres på nytt). */
  private baseRev: number | null = 0
  /** Endringer i minnet som ikke er lagret. */
  dirty = false
  /** Automatisk versjon er tatt i denne økten (ved første faktiske endring, ikke ved åpning). */
  private versioned = false
  private saving: Promise<void> | null = null
  /** Konflikt som venter på brukerens valg: det som er lagret. Lagringen står på pause så lenge. */
  private pending: ProjectEnvelope<Campaign> | null = null
  /** Versjonen med mine endringer som ble lagret før konfliktdialogen (fjernes når konflikten er løst). */
  private draftId: string | null = null
  /** Planen som vises i tilbudet for en uløst konflikt (offerDraft). */
  private draftPlan: { versionId: string; plan: DraftPlan } | null = null
  private channel: ProjectChannel
  private unsub: () => void
  /** En sjekk ved fokus/synlighet pågår (fokus og synlighet kommer ofte samtidig). */
  private checking = false
  /**
   * Lagrer ulagrede endringer i den innebygde editoren inn i kampanjen (settes av CampaignStudio). Kalles før en
   * sammenslåing eller omlasting, så editoren aldri leser en side på nytt over endringer som ikke er lagret.
   */
  private editorSync: (() => Promise<void>) | null = null

  /** Kalles etter hver lagring av den åpne kampanjen (skysynkroniseringen venter litt og laster opp). */
  onSaved: ((id: ProjectId) => void) | null = null
  /** Navnet på den som endret i skyen, mens endringene tas inn (meldingen til brukeren). */
  private cloudBy: string | null = null

  setEditorSync(fn: (() => Promise<void>) | null): void {
    this.editorSync = fn
  }

  constructor(projects: ProjectService, opts: { channel?: ProjectChannel } = {}) {
    this.projects = projects
    this.state = createStore<CState>({ ready: false, view: 'home', list: [], cur: null, active: null, sel: [], folder: null, busy: '', toast: null, dialog: null, hist: { undo: 0, redo: 0 }, reload: 0, readOnly: false })
    this.channel = opts.channel ?? createProjectChannel()
    this.unsub = this.channel.subscribe((m) => this.onRemote(m))
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisible)
      window.addEventListener('focus', this.onVisible)
      window.addEventListener('pagehide', this.onHide)
    }
  }

  /** Fanen skjules eller lukkes: ulagrede endringer lagres straks (så godt nettleseren rekker). */
  private onHide = (): void => {
    if (this.alive && this.dirty && !this.pending) void this.flush()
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
    this.unsub()
    this.channel.close()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisible)
      window.removeEventListener('focus', this.onVisible)
      window.removeEventListener('pagehide', this.onHide)
    }
    // en konflikt som ikke er besvart: «Behold begge» (ingenting går tapt)
    if (this.pending) this.resolveConflict('both')
    if (this.saveT || this.dirty) {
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
        const c = env.doc
        list.push({ id: env.id, name: env.name, folder: c.folder, cat: c.cat, pages: c.pages.length, updated: env.updatedAt, thumb: c.pages[0]?.stored.thumb ?? '', doc: c.pages[0]?.stored.thumb ? null : c.pages[0]?.stored.doc ?? null, cloud: env.cloud?.id ?? null, role: env.cloud?.role ?? null, ver: env.cloud?.version ?? 0, versions: c.versions.length })
      } catch {
        // en kampanje som ikke kan leses, hoppes over (originalen blir liggende)
      }
    }
    list.sort((a, b) => b.updated - a.updated)
    if (this.alive) this.set({ list, ready: true })
  }

  /** Skyprosjektene som er koblet til en kampanje på denne enheten nå. */
  async linked(): Promise<string[]> {
    return (await this.projects.list('campaign-studio')).flatMap((p) => (p.cloud ? [p.cloud.id] : []))
  }

  cats(): string[] {
    return [...new Set(this.s.list.map((e) => e.cat).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, 'nb'))
  }

  folders(): string[] {
    return [...new Set(this.s.list.map((e) => e.folder).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, 'nb'))
  }

  /** Ny kampanje: tom, eller med første side fra en mal/blank og arrangementsinformasjonen fylt inn. */
  async create(name: string, event: EventInfo, first: { doc: PdDoc; name?: string }[] = [], planned?: { groups: Group[]; pages: Page[] }): Promise<void> {
    const c = newCampaign(name)
    c.event = { ...event }
    // laget fra en åpen mappe: kampanjen legges der
    c.folder = this.s.folder
    const gid = (c.groups[0] as Group).id
    c.pages = first.map((x) => fillPage(newPage(x.doc, x.name, { groupId: gid, layout: { themeId: null, layoutId: null, source: x.doc.layers.length ? 'template' : 'blank', slots: {}, base: {} } }), event))
    // forhåndsviste sider (ny kampanje med grupper og temaer): akkurat de sidene som ble vist
    if (planned?.groups.length) {
      c.groups = planned.groups
      // S-P-06: ingen sider kuttes i stillhet (forhåndsvisningen begrenser antallet)
      c.pages = [...planned.pages]
    }
    this.history.clear()
    this.syncHist()
    const env = await this.projects.create(CAMPAIGN_SCHEMA, c.name, c)
    this.adopt(env)
    this.set({ cur: env.doc, view: 'campaign', sel: [], active: null, dialog: null })
    this.channel.post({ type: 'saved', tool: 'campaign-studio', id: env.id, rev: revOf(env) })
    void this.refresh()
  }

  async open(id: string): Promise<void> {
    this.editHistory = new Map()
    this.set({ busy: 'load' })
    try {
      // alltid lest på nytt (listen kan være eldre enn det en annen fane har lagret)
      const env = await this.projects.open(CAMPAIGN_SCHEMA, id as ProjectId)
      // åpning skriver ingenting: den automatiske versjonen tas ved første endring i økten (se update)
      this.adopt(env)
      this.history.clear()
      // en uløst konflikt fra en fane som ble lukket: mine endringer tilbys igjen (Q-02)
      this.set({ cur: env.doc, view: 'campaign', sel: [], active: null, busy: '', hist: { undo: 0, redo: 0 }, dialog: null })
      const draft = env.doc.versions.find((v) => v.draft)
      if (draft) await this.offerDraft(draft.id)
      else await this.offerRescue(env)
    } catch {
      this.set({ busy: '' })
      this.flash('Kampanjen kunne ikke åpnes.')
    }
  }

  async close(): Promise<void> {
    await this.flush()
    // en konflikt som ikke er besvart: «Behold begge» (ingenting går tapt)
    if (this.pending) {
      this.resolveConflict('both')
      await this.flush()
    }
    this.history.clear()
    this.env = null
    this.base = null
    this.dirty = false
    this.editHistory = new Map()
    this.set({ cur: null, view: 'home', active: null, sel: [], dialog: null, hist: { undo: 0, redo: 0 } })
    await this.refresh()
    void this.sweep()
  }

  /**
   * Rydder i versjonslageret (F-08): deler ingen kampanjes versjoner viser til lenger (slettede versjoner eller
   * kampanjer), og som er eldre enn en time (en annen fane kan ha skrevet dem uten å ha lagret ennå), slettes.
   */
  async sweep(): Promise<void> {
    const store = this.projects.chunks
    if (!store) return
    try {
      // også kampanjene i papirkurven: versjonene deres skal være hele når de hentes tilbake
      const rows = [...(await this.projects.list('campaign-studio')), ...(await this.projects.listTrash('campaign-studio'))]
      const docs = rows.map((r) => r.doc as Partial<Campaign> | null).filter((d): d is Pick<Campaign, 'versions'> => !!d && Array.isArray(d.versions))
      const cur = this.s.cur
      await sweepChunks(store, referencedChunks(cur ? [...docs, cur] : docs))
    } catch {
      // opprydding er bare en forbedring
    }
  }

  async duplicate(id: string): Promise<ProjectId> {
    const env = await this.projects.open(CAMPAIGN_SCHEMA, id as ProjectId)
    const c = copyCampaign(env.doc)
    const copy = await this.projects.create(CAMPAIGN_SCHEMA, c.name, c)
    await this.refresh()
    this.flash('Kampanjen er kopiert.')
    return copy.id
  }

  /**
   * Til papirkurven på enheten. `gone`: skyen har kampanjen, så kopien her fjernes for godt. Versjonene lastes aldri opp,
   * så har den noen, går den likevel i papirkurven (med skykoblingen, så den hentes tilbake hel).
   */
  async remove(id: string, gone = false): Promise<void> {
    if (gone) gone = !(await this.projects.open(CAMPAIGN_SCHEMA, id as ProjectId)).doc.versions.length
    await (gone ? this.projects.remove(id as ProjectId) : this.projects.trash(id as ProjectId))
    this.channel.post({ type: 'removed', tool: 'campaign-studio', id, rev: -1 })
    await this.refresh()
    void this.sweep()
  }

  /** Henter en kampanje tilbake fra papirkurven på enheten. → false når den ikke ligger der lenger. */
  async untrash(p: Pick<ProjectEnvelope, 'id' | 'cloud'>): Promise<boolean> {
    // skyprosjektet er hentet hit på nytt i mellomtiden: denne blir en egen kampanje, så to kopier aldri lastes opp til samme
    const taken = !!p.cloud && (await this.projects.list('campaign-studio')).some((x) => x.cloud?.id === p.cloud?.id)
    if (!(await this.projects.restore(p.id))) return false
    if (taken) await this.projects.setCloud(p.id, null)
    return true
  }

  /** Svar på «slettet i en annen fane» (endringene her er alt lagret på nytt): behold, eller slett igjen. */
  async answerDeleted(keep: boolean): Promise<void> {
    this.set({ dialog: null })
    if (keep) return
    await this.flush()
    const id = this.env?.id
    this.history.clear()
    this.env = null
    this.base = null
    this.dirty = false
    this.editHistory = new Map()
    this.set({ cur: null, view: 'home', active: null, sel: [], hist: { undo: 0, redo: 0 } })
    if (id) await this.remove(id)
  }

  async organize(id: string, p: { name?: string; folder?: string | null; cat?: string | null }): Promise<void> {
    const apply = (c: Campaign): Campaign => ({ ...c, ...(p.name != null ? { name: p.name.trim().slice(0, 120) || c.name } : {}), ...(p.folder !== undefined ? { folder: p.folder?.trim().slice(0, 60) || null } : {}), ...(p.cat !== undefined ? { cat: p.cat?.trim().slice(0, 60) || null } : {}) })
    if (this.env?.id === id && this.s.cur) {
      // den åpne kampanjen: som en vanlig endring (ulagrede endringer beholdes, samme revisjonskontroll)
      this.update(apply)
      await this.flush()
    } else {
      // lest på nytt og lagret med revisjonskontroll; har en annen fane lagret imellom, prøves det igjen på det nyeste
      for (let i = 0; i < 3; i++) {
        const env = await this.projects.open(CAMPAIGN_SCHEMA, id as ProjectId)
        if (isReadOnly(env)) {
          this.flash('Du kan bare se denne kampanjen. Lagre en kopi for å redigere.')
          return
        }
        const doc = apply(env.doc)
        try {
          const saved = await this.projects.saveIfRev(CAMPAIGN_SCHEMA, { ...env, name: doc.name, doc })
          this.channel.post({ type: 'saved', tool: 'campaign-studio', id: saved.id, rev: revOf(saved) })
          break
        } catch (e) {
          if (!isProjectConflict(e) || i === 2) throw e
        }
      }
    }
    await this.refresh()
  }

  // ---------- lagring ----------

  /** Ny åpen kampanje: grunnlaget for revisjonskontroll og sammenslåing. */
  private adopt(env: ProjectEnvelope<Campaign>): void {
    this.env = env
    this.base = env.doc
    this.baseRev = revOf(env)
    this.dirty = false
    this.versioned = false
    this.pending = null
    this.lastAuto = Date.now()
    this.set({ readOnly: isReadOnly(env) })
  }

  /** Prosjekt-ID-en til den åpne kampanjen (null i oversikten). */
  get openId(): ProjectId | null {
    return this.env?.id ?? null
  }

  /** Venter kampanjen på et konfliktvalg mellom faner? Da synkroniseres den ikke med skyen. */
  get held(): boolean {
    return !!this.pending
  }

  /** Skysynkroniseringen har endret det som er lagret: hent det inn her og i andre faner. */
  async cloudChanged(id: ProjectId, by: string | null): Promise<void> {
    const env = await this.projects.open(CAMPAIGN_SCHEMA, id).catch(() => null)
    if (env) this.channel.post({ type: 'saved', tool: 'campaign-studio', id, rev: revOf(env) })
    if (!this.alive) return
    if (this.env?.id !== id) {
      if (this.s.view === 'home') await this.refresh()
      return
    }
    this.cloudBy = by
    try {
      await this.syncRemote()
    } finally {
      this.cloudBy = null
    }
  }

  setReadOnly(on: boolean): void {
    if (on === this.s.readOnly) return
    this.set({ readOnly: on, ...(on && this.s.view === 'edit' ? { view: 'campaign' as const, active: null } : {}) })
  }

  /** «Kan se»: sier fra og gir true når kampanjen ikke kan endres. */
  denied(): boolean {
    if (!this.s.readOnly) return false
    this.flash('Du kan bare se denne kampanjen. Lagre en kopi for å redigere.')
    return true
  }

  /** Har kampanjen endringer som ikke er lagret (eller venter på et konfliktvalg)? */
  /** Siste lagring feilet, og endringene er fortsatt ulagret. */
  get failed(): boolean {
    return this.dirty && this.saveFailed
  }

  private saveFailed = false

  get unsaved(): boolean {
    return this.dirty || !!this.pending
  }

  /** Oppdaterer kampanjen i minnet og lagrer litt senere (samlet). */
  update(fn: (c: Campaign) => Campaign): void {
    const cur = this.s.cur
    if (!cur || this.denied()) return
    let next = normalizeOrder(fn(cur))
    // første endring i økten: automatisk versjon av tilstanden før (åpning alene skriver ingenting)
    if (!this.versioned) {
      this.versioned = true
      this.lastAuto = Date.now()
      const v = cur.pages.length ? addVersion(cur, 'auto', null).versions.at(-1) : undefined
      if (v) {
        const had = new Set(cur.versions.map((x) => x.id))
        next = { ...next, versions: mergeVersions([...next.versions.filter((x) => had.has(x.id)), v, ...next.versions.filter((x) => !had.has(x.id))]) }
      }
    }
    this.dirty = true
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

  /**
   * Lagrer endringene med revisjonskontroll (én lagring om gangen). Har en annen fane lagret imellom, slås endringene
   * sammen side for side og lagres på nytt; samme side endret begge steder gir konfliktdialogen, og lagringen venter.
   * Ingen endringer = ingen skriving.
   */
  async flush(): Promise<void> {
    clearTimeout(this.saveT)
    this.saveT = undefined
    while (this.saving) await this.saving
    if (!this.dirty || this.pending || !this.env || !this.s.cur) return
    const run = this.write()
    this.saving = run
    try {
      await run
    } finally {
      this.saving = null
    }
  }

  private async write(): Promise<void> {
    if (Date.now() - this.lastAuto > AUTO_EVERY && this.s.cur) {
      this.lastAuto = Date.now()
      this.set({ cur: addVersion(this.s.cur, 'auto', null) })
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.moveVersions()
      const c = this.s.cur
      if (!c || !this.env || this.env.doc.id !== c.id) return
      // skykoblingen eies av synkroniseringen (cloud-sync.ts): en eldre kopi i minnet skal aldri skrives tilbake
      // (unntatt når kampanjen ble slettet i en annen fane og lagres på nytt: da finnes ingen lagret kobling å beholde)
      const { cloud, ...rest } = this.env
      const env = this.baseRev === null && cloud ? { ...rest, cloud } : rest
      try {
        const saved = await this.projects.saveIfRev(CAMPAIGN_SCHEMA, { ...env, name: c.name, doc: c }, { expectedRev: this.baseRev })
        this.saveFailed = false
        this.env = saved
        this.base = saved.doc
        this.baseRev = revOf(saved)
        // endret mens lagringen pågikk: lagres i neste runde
        this.dirty = this.s.cur !== c
        if (this.dirty) this.queueSave()
        // QL-01/QL-05: bare denne fanens oppføring, og bare når nøyaktig det innholdet nå er lagret
        if (!this.dirty) rescueClear(rescueKey(`cs.${saved.id}`))
        else rescueClearIf(rescueKey(`cs.${saved.id}`), csSig(saved.doc))
        this.channel.post({ type: 'saved', tool: 'campaign-studio', id: saved.id, rev: revOf(saved) })
        this.onSaved?.(saved.id)
        return
      } catch (e) {
        if (!isProjectConflict(e)) {
          this.saveFailed = true
          // S-P-04: lagringen feilet (IndexedDB, kvote): endringene tas vare på i nødlageret og tilbys neste gang
          if (this.rescueNow()) this.flash('Kunne ikke lagre. Endringene er tatt vare på i nettleseren og tilbys neste gang du åpner kampanjen. Prøv igjen, eller eksporter.')
          else this.flash('Kunne ikke lagre. Nettleseren kan være full.')
          return
        }
        if (!(await this.reconcile(e.current as ProjectEnvelope<Campaign> | null))) return
      }
    }
    this.flash('Kunne ikke lagre. Prøv igjen.')
  }

  /**
   * F-08: nye (og eldre) versjoner med sidene i dokumentet flyttes til versjonslageret før lagring: delene skrives først,
   * deretter står bare referansene i dokumentet. Feiler det, blir versjonene liggende i dokumentet (ingenting tapt).
   */
  private async moveVersions(): Promise<void> {
    const store = this.projects.chunks
    const c = this.s.cur
    if (!store || !c || !inlineVersions(c).length) return
    const moved = await externalize(c, store)
    const now = this.s.cur
    if (now) {
      const n = applyExternalized(now, moved)
      if (n !== now) this.set({ cur: n })
    }
  }

  // ---------- nødlagring (S-P-04): lukking, omlasting og lagringsfeil ----------

  /**
   * Skriver ulagrede endringer synkront til nettleserens nødlager: sidene som er endret eller nye (og den åpne siden i
   * editoren, `editor`), rekkefølgen og feltene. → false når det ikke var noe å ta vare på eller det ikke fikk plass.
   */
  rescueNow(editor?: { pageId: string; stored: PdStored } | null): boolean {
    const env = this.env
    let c = this.s.cur
    if (!env || !c || (!this.dirty && !this.pending && !editor)) return false
    if (editor) c = { ...c, pages: c.pages.map((p) => (p.id === editor.pageId ? { ...p, stored: { ...editor.stored, tpl: null } } : p)) }
    const base = new Map((this.base?.pages ?? []).map((p) => [p.id, p]))
    const changed = c.pages.filter((p) => base.get(p.id) !== p).map((p) => ({ ...p, stored: { ...p.stored, thumb: '' } }))
    // grunnlaget for hver endrede side (signatur), så endringene kan legges inn der ingen andre har endret siden
    const baseSigs: Record<string, string> = {}
    for (const p of changed) { const b = base.get(p.id); if (b) baseSigs[p.id] = pageSig(b) }
    // QL-05: egen nøkkel per fane
    return rescuePut(rescueKey(`cs.${env.id}`), {
      baseRev: this.baseRev, order: c.pages.map((p) => p.id), baseIds: [...base.keys()], changed, baseSigs,
      name: c.name, folder: c.folder, cat: c.cat, event: c.event, groups: c.groups, thread: c.thread ?? null,
    }, csSig(this.normalized(c)))
  }

  /** Tilbyr ulagrede endringer fra forrige økt (lukket fane, omlasting, lagringsfeil) når kampanjen åpnes. */
  private async offerRescue(env: ProjectEnvelope<Campaign>): Promise<void> {
    type D = { baseRev: number | null; order: string[]; baseIds: string[]; changed: Page[]; baseSigs?: Record<string, string>; name: string; folder: string | null; cat: string | null; event: EventInfo; groups: Group[]; thread: Thread | null }
    // kan ikke endres nå: endringene blir liggende i nødlageret og tilbys hvis redigering blir gitt igjen
    if (this.s.readOnly) return
    let first = true
    // alle oppføringer for kampanjen, fra alle faner og økter (QL-05)
    for (const { key, r } of rescueEntries<D>(`cs.${env.id}`)) {
      const d = r.data
      if (!Array.isArray(d.order) || !Array.isArray(d.changed)) continue
      // nøyaktig dette innholdet er allerede lagret: ryddes stille (aldri på grunnlag av tidspunkt)
      if (r.sig && r.sig === csSig(env.doc)) {
        rescueClear(key)
        continue
      }
      const ask = typeof window !== 'undefined' ? await dialogs.rescue(tr(langStore.get(), 'Det finnes endringer i kampanjen som ikke ble lagret ({when}). Vil du hente dem tilbake?', { when: new Date(r.at).toLocaleString() })) : false
      // ikke svart, eller kampanjen er lukket imens: endringene ligger til neste gang
      if (ask === null || this.s.cur?.id !== env.doc.id || this.s.readOnly) return
      if (!ask) {
        rescueClear(key)
        continue
      }
      const exact = first && d.baseRev === revOf(env)
      this.update((c) => {
        const byId = new Map(c.pages.map((p) => [p.id, p]))
        const changed = new Map(d.changed.map((p) => [p.id, p]))
        let pages: Page[]
        if (exact) {
          // ingen andre har lagret siden: tilstanden gjenskapes nøyaktig
          pages = d.order.map((id) => changed.get(id) ?? byId.get(id)).filter((p): p is Page => !!p)
        } else {
          // andre har lagret imellom: ingenting fjernes. En side ingen andre har endret, får endringene; en side som
          // også er endret der, beholdes og får min versjon rett etter som «(gjenopprettet)»
          pages = [...c.pages]
          for (const p of d.changed) {
            const i = pages.findIndex((x) => x.id === p.id)
            if (i < 0) pages.push(p)
            else if (d.baseSigs?.[p.id] && pageSig(pages[i] as Page) === d.baseSigs[p.id]) pages[i] = p
            else if (pageSig(pages[i] as Page) !== pageSig(p)) pages.splice(i + 1, 0, copyPage(p, `${p.name} (gjenopprettet)`))
          }
        }
        const gids = new Set(c.groups.map((g) => g.id))
        return { ...c, name: d.name ?? c.name, folder: d.folder ?? c.folder, cat: d.cat ?? c.cat, event: d.event ?? c.event, thread: d.thread ?? c.thread ?? null, groups: [...c.groups, ...(d.groups ?? []).filter((g) => !gids.has(g.id))], pages }
      })
      // endringene står nå i kampanjen, men er ikke lagret: oppføringen flyttes til denne fanen og ryddes først ved lagring
      rescueAdopt(key, `cs.${env.id}`)
      first = false
      this.flash('Endringene er hentet tilbake.')
    }
  }

  /** Kampanjen slik den blir lagret (samme kontroll som ved lesing), så sammenligningen med grunnlaget blir rettferdig. */
  private normalized(c: Campaign): Campaign {
    const r = validateCampaign(c)
    return r.ok ? r.value : c
  }

  /** En annen fane har lagret: slå sammen. Gir true når det skal lagres på nytt, false når brukeren må velge. */
  private async reconcile(theirs: ProjectEnvelope<Campaign> | null): Promise<boolean> {
    await this.editorSync?.().catch(() => undefined)
    if (!theirs) {
      // slettet i en annen fane mens det fantes ulagrede endringer her: lagres på nytt, ingenting går tapt
      // Q-05: aldri stille: brukeren får spørsmålet om kampanjen skal beholdes eller slettes igjen
      this.baseRev = null
      this.set({ dialog: { kind: 'deleted' } })
      return true
    }
    const mine = this.s.cur
    if (!mine) return false
    const r = mergeCampaign(this.base ?? theirs.doc, this.normalized(mine), theirs.doc)
    if (r.conflicts.length) {
      // Q-02: før dialogen vises, lagres mine endringer som en beskyttet, uløst versjon på det som er lagret (deres sider
      // endres ikke). Lukkes fanen, lastes den på nytt eller krasjer den før valget, går ingenting tapt: versjonen
      // tilbys ved neste åpning.
      // med grunnlaget (sidene før konflikten), så «Ta inn endringene mine» senere blir en tre-veis sammenslåing (F-08)
      let draft: Version = { ...snapshot(this.normalized(mine), 'Uløst konflikt: mine endringer', Date.now(), true), ...(this.base ? { base: structuredClone(this.base.pages) } : {}) }
      const store = this.projects.chunks
      if (store) {
        try {
          const e = await encodeVersion(draft)
          await store.put(e.chunks)
          draft = e.version
        } catch {
          // versjonslageret feilet: versjonen lagres i dokumentet (som før)
        }
      }
      let held = theirs
      try {
        held = await this.projects.saveIfRev(CAMPAIGN_SCHEMA, { ...theirs, doc: { ...theirs.doc, versions: [...theirs.doc.versions, draft] } }, { expectedRev: revOf(theirs) })
        this.draftId = draft.id
        this.channel.post({ type: 'saved', tool: 'campaign-studio', id: held.id, rev: revOf(held) })
      } catch (e) {
        // lagret på nytt imellom: prøv igjen mot det nyeste (sammenslåingen gjøres på nytt)
        if (isProjectConflict(e)) return true
        this.flash('Kunne ikke lagre. Nettleseren kan være full.')
      }
      this.pending = held
      this.set({ dialog: { kind: 'conflict', items: r.conflicts } })
      return false
    }
    this.applyMerge(theirs, r, 'both')
    return true
  }

  /** Brukerens valg i konfliktdialogen: sammenslåingen gjøres på nytt med det siste innholdet her, og lagres. */
  resolveConflict(choice: MergeChoice): void {
    const theirs = this.pending
    const mine = this.s.cur
    if (!theirs || !mine) return
    const r = mergeCampaign(this.base ?? theirs.doc, this.normalized(mine), theirs.doc, choice)
    // den uløste versjonen er overflødig nå: mine endringer står i kampanjen eller i versjonen av det som ble valgt bort
    const draftId = this.draftId
    this.draftId = null
    if (draftId) r.doc = { ...r.doc, versions: r.doc.versions.filter((v) => v.id !== draftId) }
    this.applyMerge(theirs, r, choice)
    this.flash(choice === 'both' ? 'Begge versjonene er beholdt. Din versjon står rett etter som «(min versjon)».' : choice === 'theirs' ? 'Endringene fra den andre fanen er brukt. Dine er lagret som en versjon.' : 'Dine endringer er brukt. Den andre fanens er lagret som en versjon.')
    void this.flush()
  }

  /**
   * Valget for en uløst konflikt fra en lukket fane: `restore` = mine endringer tas inn uten å fjerne noe (som «Behold
   * begge»); ellers blir de liggende som beskyttet versjon. I begge tilfeller er konflikten ikke lenger uløst.
   */
  settleDraft(versionId: string, restore: boolean, revive?: ReadonlySet<string>): void {
    const plan = this.draftPlan?.versionId === versionId ? this.draftPlan.plan : null
    this.draftPlan = null
    let added = 0
    this.update((c) => {
      if (!restore || !plan) return settleDrafts(c, new Set([versionId]))
      const keep = revive ?? new Set(plan.revived)
      const next = applyDraftPlan(c, versionId, plan, keep)
      const had = new Set(c.pages.map((p) => p.id))
      added = next.pages.filter((p) => !had.has(p.id)).length
      return next
    })
    this.set({ dialog: null })
    if (restore && !plan) this.flash('Versjonens innhold finnes ikke i denne nettleseren.')
    else if (restore) this.flash(added ? 'Endringene dine er tatt inn igjen ({n} sider). Ingenting er fjernet.' : 'Endringene dine fantes allerede i kampanjen.', { n: added })
    else this.flash('Endringene dine er beholdt som en beskyttet versjon (Versjoner …).')
  }

  /**
   * Viser tilbudet for en uløst konflikt (Q-02/F-08) med hva «Ta inn endringene mine» vil gjøre: nye sider, sider med
   * «(min versjon)» og sider den andre fanen slettet (eller som ikke finnes nå), som brukeren selv velger om skal med.
   */
  async offerDraft(versionId: string): Promise<void> {
    const c = this.s.cur
    const v = c?.versions.find((x) => x.id === versionId)
    if (!c || !v) return
    let plan: DraftPlan | null = null
    try {
      const mine = await versionPages(v, this.projects.chunks)
      const base = await versionBase(v, this.projects.chunks)
      plan = planDraft(c, mine, base, v.groups ?? [])
    } catch {
      plan = null
    }
    if (this.s.cur?.id !== c.id) return
    this.draftPlan = plan ? { versionId, plan } : null
    const name = (id: string) => plan?.pages.find((p) => p.id === id)?.name ?? ''
    this.set({
      dialog: {
        kind: 'draft', versionId, at: v.at, pages: versionSize(v), missing: !plan,
        added: plan?.added.map(name) ?? [], copies: plan?.copies.map(name) ?? [],
        revived: plan?.revived.map((id) => ({ id, name: name(id) })) ?? [], ambiguous: plan?.ambiguous ?? false,
      },
    })
  }

  // ---------- versjoner (F-08) ----------

  /** Sletter en versjon (bare på brukerens valg). Innholdet ryddes bort fra versjonslageret senere. */
  deleteVersion(id: string): void {
    this.update((c) => ({ ...c, versions: c.versions.filter((v) => v.id !== id) }))
    this.flash('Versjonen er slettet.')
  }

  private applyMerge(theirs: ProjectEnvelope<Campaign>, r: MergeResult, choice: MergeChoice): void {
    const was = this.page(this.s.active)
    this.env = theirs
    this.base = theirs.doc
    this.baseRev = revOf(theirs)
    this.pending = null
    this.dirty = true
    const ids = new Set(r.doc.pages.map((p) => p.id))
    let active = this.s.active && ids.has(this.s.active) ? this.s.active : null
    // «Behold begge» på siden som er åpen i editoren: editoren fortsetter med min versjon
    if (active && choice === 'both' && r.conflicts.some((c) => c.kind === 'page' && c.id === active)) {
      const i = r.doc.pages.findIndex((p) => p.id === active)
      active = r.doc.pages[i + 1]?.id ?? active
    }
    const leave = this.s.view === 'edit' && !active
    this.set({ cur: r.doc, dialog: this.s.dialog?.kind === 'conflict' ? null : this.s.dialog, sel: this.s.sel.filter((x) => ids.has(x)), active, ...(leave ? { view: 'campaign' as const } : {}) })
    if (r.foreign) this.foreignChanges()
    // sider den andre fanen slettet, men som var endret her, beholdes (ingenting forsvinner) – og brukeren får vite det
    const revived = r.kept.filter((id) => !theirs.doc.pages.some((p) => p.id === id) && ids.has(id)).length
    if (revived) this.flash('{n} sider som ble slettet i den andre fanen, er beholdt fordi du hadde endret dem. Slett dem igjen hvis de ikke trengs.', { n: revived })
    if (r.overflow) this.flash('Kampanjen har {k} sider etter sammenslåingen (anbefalt høyst {n}). Ingen sider er fjernet.', { n: MAX_PAGES, k: r.doc.pages.length })
    this.reloadIfChanged(was)
  }

  /**
   * Endringer fra en annen fane er tatt inn: angre-historikken tømmes (et øyeblikksbilde fra før kunne ellers hentet
   * tilbake en side den andre fanen har slettet).
   */
  private foreignChanges(): void {
    const had = this.history.undo.length + this.history.redo.length > 0
    this.history.clear()
    this.syncHist()
    if (this.cloudBy) {
      this.flash('Endringer fra {name} er tatt med.', { name: this.cloudBy })
      return
    }
    this.flash(had ? 'Endringer fra en annen fane er tatt med. Angre-historikken er tømt.' : 'Endringer fra en annen fane er tatt med.')
  }

  /** Editoren leser siden på nytt hvis innholdet faktisk er endret (eller en annen side er åpen). */
  private reloadIfChanged(was: Page | null): void {
    if (this.s.view !== 'edit') return
    const now = this.page(this.s.active)
    if (!now) return
    if (!was || was.id !== now.id || !same({ ...was.stored, thumb: '' }, { ...now.stored, thumb: '' })) this.set({ reload: this.s.reload + 1 })
  }

  /** Varsel fra en annen fane (BroadcastChannel). */
  private onRemote(m: ProjectChannelMsg): void {
    if (!this.alive || m.tool !== 'campaign-studio') return
    if (!this.env) {
      if (this.s.view === 'home') void this.refresh()
      return
    }
    if (m.id !== this.env.id) return
    if (m.type === 'removed') {
      // C-11: ulagret tekst i den innebygde editoren teller også: den hentes inn først, og da lagres kampanjen på nytt
      // (brukeren spørres om den skal beholdes eller slettes igjen) i stedet for at fanen går stille til oversikten
      void (async () => {
        await this.editorSync?.().catch(() => undefined)
        if (!this.unsaved) this.deletedElsewhere()
        else await this.flush()
      })()
      return
    }
    if (this.baseRev !== null && m.rev <= this.baseRev) return
    void this.syncRemote()
  }

  /** Kampanjen er slettet i en annen fane, og det finnes ingen ulagrede endringer her: tilbake til oversikten. */
  private deletedElsewhere(): void {
    this.history.clear()
    this.env = null
    this.base = null
    this.dirty = false
    this.editHistory = new Map()
    this.set({ cur: null, view: 'home', active: null, sel: [], dialog: null, hist: { undo: 0, redo: 0 } })
    this.flash('Kampanjen ble slettet i en annen fane.')
    void this.refresh()
  }

  /** Fanen blir synlig eller får fokus igjen (virker også uten BroadcastChannel): hent en nyere lagring. */
  private onVisible = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (!this.alive || !this.env || this.checking) return
    this.checking = true
    void this.syncRemote().finally(() => {
      this.checking = false
    })
  }

  /**
   * En annen fane har lagret: uten ulagrede endringer her lastes kampanjen stille på nytt; med ulagrede endringer
   * lagres de straks, og sammenslåingen tar over.
   */
  async syncRemote(): Promise<void> {
    if (this.pending || !this.env) return
    await this.editorSync?.().catch(() => undefined)
    if (this.dirty || this.saveT) {
      await this.flush()
      return
    }
    while (this.saving) await this.saving
    const id = this.env?.id
    if (!id) return
    let missing = false
    const env = await this.projects.open(CAMPAIGN_SCHEMA, id).catch((e: unknown) => {
      missing = (e as { code?: string } | null)?.code === 'not_found'
      return null
    })
    if (this.env?.id !== id || this.pending) return
    if (this.dirty) {
      // slettet og endret her: lagringen gir konflikt uten innhold, og endringene lagres på nytt med melding
      await this.flush()
      return
    }
    // Q-05: slettet i en annen fane (også uten BroadcastChannel): tilbake til oversikten med melding, aldri stille
    if (missing) {
      this.deletedElsewhere()
      return
    }
    if (!env || (this.baseRev !== null && revOf(env) <= this.baseRev)) return
    const was = this.page(this.s.active)
    const before = this.s.cur
    this.env = env
    this.base = env.doc
    this.baseRev = revOf(env)
    this.setReadOnly(isReadOnly(env))
    const ids = new Set(env.doc.pages.map((p) => p.id))
    const active = this.s.active && ids.has(this.s.active) ? this.s.active : null
    this.set({ cur: env.doc, sel: this.s.sel.filter((x) => ids.has(x)), active, ...(this.s.view === 'edit' && !active ? { view: 'campaign' as const } : {}) })
    // bare nye versjoner (f.eks. en annen fanes uløste konflikt): ingen melding og angre-historikken beholdes
    const content = (c: Campaign | null) => c && { name: c.name, folder: c.folder, cat: c.cat, event: c.event, groups: c.groups, pages: c.pages, thread: c.thread ?? null }
    if (!same(content(before), content(env.doc))) this.foreignChanges()
    this.reloadIfChanged(was)
  }

  // ---------- angre/gjør om ----------

  private snap(): Snap {
    const c = this.s.cur
    return { pages: c?.pages ?? [], groups: c?.groups ?? [], thread: c?.thread ?? null }
  }

  private syncHist(): void {
    this.set({ hist: { undo: this.history.undo.length, redo: this.history.redo.length } })
  }

  /**
   * En endring som kan angres: tilstanden før lagres sammen med sidene som endres (`touched`: ID-er; nye sider tas med
   * automatisk). Brukes av alle strukturelle endringer (sider, grupper, rekkefølge, layout, tema).
   */
  commit(label: Phrase, touched: readonly string[] | 'all', fn: (c: Campaign) => Campaign): void {
    const cur = this.s.cur
    if (!cur || this.denied()) return
    const before = this.snap()
    let next = normalizeOrder(fn(cur))
    // S-P-06/S-P-11: ingen strukturell endring får legge kampanjen over grensen (gjenoppretting av en eldre versjon
    // unntatt: den skal kunne hentes tilbake som den var)
    if (label !== 'gjenopprettet versjon' && next.pages.length > MAX_PAGES && next.pages.length > cur.pages.length) {
      this.flash('Høyst {n} sider i en kampanje.', { n: MAX_PAGES })
      return
    }
    let t: readonly string[] | 'all' = touched
    if (t !== 'all') {
      const had = new Set(cur.pages.map((p) => p.id))
      t = [...new Set([...t, ...next.pages.filter((p) => !had.has(p.id)).map((p) => p.id)])]
    }
    // kampanjens røde tråd følger med på sidene endringen gjelder (nye sider, ny mal, ny gruppe …)
    if (next.thread || cur.thread) next = { ...next, pages: threadPages(next, next.thread, t === 'all' ? undefined : new Set(t)).pages }
    const step = { snap: before, touched: t, label }
    this.history.push(step)
    const was = this.page(this.s.active)?.stored
    this.update(() => next)
    // S-P-07: hva steget etterlot, så en senere angring ser om sidene er redigert etterpå
    const tset = t === 'all' ? null : new Set(t)
    ;(step as { after?: ReadonlyMap<string, unknown> }).after = new Map((this.s.cur?.pages ?? []).filter((p) => !tset || tset.has(p.id)).map((p) => [p.id, p.stored]))
    this.syncHist()
    this.reloadIfActive(was)
  }

  /** Editoren leser den åpne siden på nytt hvis en strukturell endring har byttet innholdet. */
  private reloadIfActive(was: unknown): void {
    const now = this.page(this.s.active)?.stored
    if (this.s.view === 'edit' && now && now !== was) this.set({ reload: this.s.reload + 1 })
  }

  private restoreTo(snap: Snap): void {
    const was = this.page(this.s.active)?.stored
    this.update((c) => ({ ...c, groups: snap.groups, pages: snap.pages, ...('thread' in snap ? { thread: snap.thread ?? null } : {}) }))
    const ids = new Set(snap.pages.map((p) => p.id))
    this.set({ sel: this.s.sel.filter((x) => ids.has(x)), active: this.s.active && ids.has(this.s.active) ? this.s.active : null })
    this.syncHist()
    this.reloadIfActive(was)
  }

  undo(): void {
    if (this.denied()) return
    // S-P-07: er sidene steget gjelder, redigert etterpå (i editoren), tas tilstanden vare på som beskyttet versjon før
    // angringen – ellers kunne redigeringen gått tapt for godt når en ny endring tømmer «gjør om»
    const last = this.history.undo.at(-1)
    const edited = !!last?.after && [...last.after].some(([id, st]) => { const p = this.page(id); return !!p && p.stored !== st })
    if (edited) this.update((c) => addVersion(c, 'auto', `Før angring: ${last?.label ?? ''}`.slice(0, 80), Date.now(), { keep: true }))
    const r = this.history.back(this.snap())
    if (!r) return
    this.restoreTo(r.snap)
    this.flash(edited ? 'Angret: {what}. Det du redigerte etterpå, er lagret som beskyttet versjon (Versjoner …).' : 'Angret: {what}', { what: r.label })
  }

  redo(): void {
    if (this.denied()) return
    const r = this.history.forward(this.snap())
    if (!r) return
    this.restoreTo(r.snap)
    // C-9: også et gjort-om-steg husker sidene det etterlot, så en senere angring ser redigering etterpå (S-P-07)
    const st = this.history.undo.at(-1) as { touched: readonly string[] | 'all'; after?: ReadonlyMap<string, unknown> } | undefined
    if (st) {
      const tset = st.touched === 'all' ? null : new Set(st.touched)
      st.after = new Map((this.s.cur?.pages ?? []).filter((p) => !tset || tset.has(p.id)).map((p) => [p.id, p.stored]))
    }
    this.flash('Gjort om: {what}', { what: r.label })
  }

  // ---------- sider ----------

  page(id: string | null): Page | null {
    return this.s.cur?.pages.find((p) => p.id === id) ?? null
  }

  group(id: string | null | undefined): Group | null {
    return this.s.cur?.groups.find((g) => g.id === id) ?? null
  }

  /** Formatet nye sider i en gruppe får: gruppens format, ellers formatet til første side i gruppen, ellers 1:1. */
  groupFormat(groupId: string): Format {
    const c = this.s.cur
    const g = this.group(groupId)
    if (g?.format) return fmtByKey(g.format)
    const first = (c?.pages ?? []).find((p) => c && groupOf(c, p).id === groupId) ?? c?.pages[0]
    return (first && formatOf(first.stored.doc)) || fmtByKey('sq')
  }

  private lastGroup(): string {
    const gs = this.s.cur?.groups ?? []
    return (gs[gs.length - 1] as Group | undefined)?.id ?? 'g0'
  }

  /** Legger til sider (fra mal eller blanke dokumenter); arrangementsinformasjonen fylles inn i de nye sidene. */
  addPages(docs: { doc: PdDoc; name?: string }[], groupId?: string): void {
    const cur = this.s.cur
    if (!cur) return
    if (cur.pages.length + docs.length > MAX_PAGES) {
      this.flash('Høyst {n} sider i en kampanje.', { n: MAX_PAGES })
      return
    }
    const gid = groupId ?? this.lastGroup()
    const add = docs.map((x) => fillPage(newPage(x.doc, x.name, { groupId: gid, layout: { themeId: null, layoutId: null, source: x.doc.layers.length ? 'template' : 'blank', slots: {}, base: {} } }), cur.event))
    this.commit('ny side', [], (c) => ({ ...c, pages: [...c.pages, ...add] }))
    this.set({ dialog: null })
  }

  /** Ferdige sider (lysbilder fra tekst), sist i kampanjen og nøyaktig slik de er laget. */
  addReady(add: Page[]): boolean {
    const cur = this.s.cur
    if (!cur || !add.length) return false
    if (cur.pages.length + add.length > MAX_PAGES) {
      this.flash('Høyst {n} sider i en kampanje.', { n: MAX_PAGES })
      return false
    }
    this.commit('ny side', [], (c) => ({ ...c, pages: [...c.pages, ...add] }))
    this.set({ dialog: null })
    this.flash('{n} sider er lagt til.', { n: add.length })
    return true
  }

  addBlank(f: Format): void {
    const d = newDoc(f.w, f.h, 'blank')
    this.addPages([{ doc: { ...d, name: f.l }, name: f.l }])
  }

  /** Ny side fra layoutvelgeren (tema + layout, annen mal, kopi eller blank) – nøyaktig den som ble forhåndsvist. */
  addPage(p: Page, group?: Group | null, at?: number): void {
    const cur = this.s.cur
    if (!cur) return
    if (cur.pages.length + 1 > MAX_PAGES) {
      this.flash('Høyst {n} sider i en kampanje.', { n: MAX_PAGES })
      return
    }
    // en annen mal: siden kommer i en (ny) gruppe med malens identitet
    const add = group && !cur.groups.some((g) => g.id === group.id) ? [group] : []
    // på plassen brukeren valgte (mellom to sider), ellers sist
    this.commit('ny side', [p.id], (c) => {
      const pages = [...c.pages]
      pages.splice(at == null ? pages.length : Math.max(0, Math.min(pages.length, at)), 0, p)
      return { ...c, groups: [...c.groups, ...add], pages }
    })
    this.set({ dialog: null })
    this.flash('Lagt til: {name}', { name: p.name })
  }

  /** Lager en side fra et valg i velgeren (samme funksjon som forhåndsvisningen bruker). */
  makePage(choice: Choice, groupId: string, f: Format, pending?: Group | null): Page | null {
    const cur = this.s.cur
    if (!cur) return null
    const groups = pending && !cur.groups.some((g) => g.id === pending.id) ? [...cur.groups, pending] : cur.groups
    const p = makePage(choice, f, { groupId, event: cur.event, pages: cur.pages, groups })
    // med tråden: forhåndsvisningen er siden slik den blir (tråden lagt over)
    return p && cur.thread ? threadPage({ groups }, p, cur.thread).page : p
  }

  /** Gruppen for egne sider (lages ved behov, ikke lagret før en side legges til). */
  customGroup(): Group {
    const c = this.s.cur
    return c?.groups.find((g) => g.custom) ?? { id: uid('g'), name: 'Egne sider', themeId: null, custom: true }
  }

  /**
   * «Egen side»: fri side i kampanjens identitet (hovedmalen med tråden, ellers identiteten til siden ved siden av, ellers
   * første mal). Ikke bundet til noen mal; plasseres hvor som helst.
   */
  makeCustomPage(f: Format, near?: Page | null): { page: Page; group: Group } | null {
    const c = this.s.cur
    if (!c) return null
    const g = this.customGroup()
    const groups = c.groups.some((x) => x.id === g.id) ? c.groups : [...c.groups, g]
    const base = (c.thread ? groupThemeOf(c, c.thread.lead) : null) ?? (near ? ownTheme(c, near) : null) ?? c.pages.map((p) => ownTheme(c, p)).find((t) => !!t) ?? null
    return { page: customPage({ groups }, base, c.thread, f, g.id), group: g }
  }

  /** Slår kampanjens røde tråd på, endrer den eller slår den av (null). Alle sidene oppdateres; kan angres. */
  setThread(t: Thread | null): void {
    const cur = this.s.cur
    if (!cur) return
    let n = 0
    this.commit(t ? 'rød tråd' : 'rød tråd av', 'all', (c) => {
      const r = threadPages({ groups: c.groups, pages: c.pages }, t)
      n = r.changed
      return { ...c, thread: t, pages: r.pages }
    })
    this.set({ dialog: null })
    this.flash(t ? 'Rød tråd på {n} sider.' : 'Rød tråd av: {n} sider har fått malens egen identitet igjen.', { n })
  }

  /**
   * Ny layout på en side: resultatet er det som ble forhåndsvist (remapLayout/remapInto). Innhold og koblinger beholdes;
   * nye plassholdertekster får arrangementsinformasjonen.
   */
  changeLayout(pageId: string, r: RemapResult): void {
    const p = this.page(pageId)
    if (!p) return
    const ev = this.s.cur?.event
    const ids = new Set(r.doc.layers.map((L) => L.id))
    const binds: Record<string, EventKey> = {}
    for (const [k, v] of Object.entries(p.binds)) if (ids.has(k)) binds[k] = v
    const applied: Record<string, string> = {}
    for (const [k, v] of Object.entries(p.applied)) if (ids.has(k)) applied[k] = v
    let doc = r.doc
    for (const [id, k] of Object.entries(r.newBinds)) {
      binds[id] = k
      const v = ev ? eventValue(ev, k) : ''
      if (v) {
        applied[id] = v
        doc = { ...doc, layers: doc.layers.map((L) => (L.id === id && L.type === 'text' ? { ...L, text: v } : L)) }
      }
    }
    this.commit('ny layout', [pageId], (c) => ({
      ...c,
      pages: c.pages.map((x) => (x.id === pageId ? { ...x, binds, applied, stored: { ...x.stored, doc, thumb: '' }, layout: { ...r.info, source: r.info.source === 'blank' ? 'theme' : r.info.source } } : x)),
    }))
    this.set({ dialog: null })
    this.flash(r.unplaced.length ? 'Ny layout. {n} elementer bør justeres for hånd.' : 'Ny layout på siden.', r.unplaced.length ? { n: r.unplaced.length } : undefined)
  }

  /** Sidene et temabytte gjelder. */
  scopeIds(scope: ThemeScope): string[] {
    const c = this.s.cur
    if (!c) return []
    if (scope.kind === 'pages') return c.pages.filter((p) => scope.ids.includes(p.id)).map((p) => p.id)
    if (scope.kind === 'group') return c.pages.filter((p) => groupOf(c, p).id === scope.groupId).map((p) => p.id)
    return c.pages.map((p) => p.id)
  }

  /**
   * Ny mal (identitet) for en side, valgte sider, en gruppe eller hele kampanjen: temaet malen gir, brukes på sidene.
   * Andre sider endres aldri. Gruppen får malen (gruppe/kampanje), så nye sider i gruppen også får den; sider alene får
   * identiteten lagret på siden. Egne endringer på sidene beholdes og telles opp.
   */
  changeIdentity(pick: TplPick, scope: ThemeScope): { pages: number; kept: Kept[] } {
    const t = pick.theme
    const cur = this.s.cur
    if (!cur) return { pages: 0, kept: [] }
    const ids = new Set(this.scopeIds(scope))
    const kept: Kept[] = []
    const whole = (g: Group) => scope.kind === 'campaign' || (scope.kind === 'group' && g.id === scope.groupId)
    this.commit('nytt tema', [...ids], (c) => {
      const groups = c.groups.map((g) => {
        if (!whole(g)) return g
        const n = groupFor(pick, g.name, g.format ?? null)
        return { ...n, id: g.id, name: g.name }
      })
      const next = { ...c, groups }
      return {
        ...next,
        pages: c.pages.map((p) => {
          if (!ids.has(p.id)) return p
          const r = applyTheme(p.stored.doc, p.layout, t, themeOfPage(c, p), { under: pick.doc })
          kept.push(...r.kept)
          const own = themeIn(next, t.id) ? null : t
          return { ...p, stored: { ...p.stored, doc: r.doc, thumb: '' }, layout: { ...r.layout, ...(own ? { theme: own } : {}) } }
        }),
      }
    })
    this.set({ dialog: null })
    this.flash(kept.length ? 'Nytt tema på {n} sider. {k} egne endringer er beholdt.' : 'Nytt tema på {n} sider.', { n: ids.size, k: kept.length })
    return { pages: ids.size, kept }
  }

  /** Flytter sider til en annen gruppe (sist i gruppen); `adopt` = sidene får gruppens tema. */
  movePagesToGroup(ids: readonly string[], groupId: string, adopt: boolean): void {
    const g = this.group(groupId)
    if (!g) return
    const t = adopt ? themeIn(this.s.cur, g.themeId) : null
    this.commit('flyttet til gruppe', ids, (c) => {
      const moving = c.pages.filter((p) => ids.includes(p.id)).map((p) => {
        const q: Page = { ...p, groupId }
        if (!t || p.layout?.themeId === t.id) return q
        const r = applyTheme(p.stored.doc, p.layout, t, themeOfPage(c, p), { under: g.tplDoc ?? null })
        return { ...q, stored: { ...q.stored, doc: r.doc, thumb: '' }, layout: r.layout }
      })
      return { ...c, pages: [...c.pages.filter((p) => !ids.includes(p.id)), ...moving] }
    })
    this.set({ dialog: null, sel: [] })
    this.flash('Flyttet til «{name}».', { name: g.name })
  }

  addGroup(name: string, pick: TplPick | null, format?: string | null): string {
    const g: Group = groupFor(pick, name.trim().slice(0, 80) || 'Ny gruppe', format ?? null)
    const id = g.id
    this.commit('ny gruppe', [], (c) => ({ ...c, groups: [...c.groups, g] }))
    this.set({ dialog: null })
    return id
  }

  renameGroup(id: string, name: string): void {
    const n = name.trim().slice(0, 80)
    if (!n) return
    this.commit('nytt gruppenavn', [], (c) => ({ ...c, groups: c.groups.map((g) => (g.id === id ? { ...g, name: n } : g)) }))
  }

  /** Bare tomme grupper kan slettes (sidene må flyttes eller slettes først), og den siste gruppen blir alltid stående. */
  removeGroup(id: string): void {
    const c = this.s.cur
    if (!c || c.groups.length < 2 || c.pages.some((p) => groupOf(c, p).id === id)) return
    this.commit('slettet gruppe', [], (x) => ({ ...x, groups: x.groups.filter((g) => g.id !== id) }))
  }

  /** Flytter en gruppe opp (−1) eller ned (+1) i oversikten. */
  moveGroup(id: string, dir: -1 | 1): void {
    this.commit('flyttet gruppe', [], (c) => {
      const gs = [...c.groups]
      const i = gs.findIndex((g) => g.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= gs.length) return c
      ;[gs[i], gs[j]] = [gs[j] as Group, gs[i] as Group]
      return { ...c, groups: gs }
    })
  }

  /**
   * Samme design i et annet format: kopi av siden, tilpasset formatet (originalen er urørt). Bildene beholder
   * motivpunktet (F-03); `dims` gir størrelsen på lastede bilder for eldre lag uten srcW/srcH.
   */
  addFormat(pageId: string, f: Format, dims?: (src: string) => { w: number; h: number } | null): void {
    const p = this.page(pageId)
    if (!p) return
    // S-P-06: grensen gjelder også nytt format (ellers ble siden kuttet stille ved lagring før)
    if ((this.s.cur?.pages.length ?? 0) + 1 > MAX_PAGES) {
      this.flash('Høyst {n} sider i en kampanje.', { n: MAX_PAGES })
      return
    }
    const doc = adaptFormat(p.stored.doc, f, { dims: dims ?? null })
    const np: Page = { ...copyPage(p, `${p.name.replace(/\s+–\s+[^–]+$/, '')} – ${f.l}`), stored: { ...structuredClone(p.stored), doc: { ...doc, id: uid('p') }, thumb: '' } }
    // F-09: grunnlaget følger formatet, ellers ble pynt og eksempeltekster tatt for brukerens egne
    if (np.layout) np.layout = rebaseFormat(p.stored.doc, doc, np.layout)
    this.commit('nytt format', [np.id], (c) => {
      const i = c.pages.findIndex((x) => x.id === pageId)
      const pages = [...c.pages]
      pages.splice(i + 1, 0, np)
      return { ...c, pages }
    })
    this.set({ dialog: null })
    this.flash('Lagt til: {name}', { name: np.name })
  }

  // ---------- kopier, klipp ut og lim inn sider (se page-clipboard.ts) ----------

  /** Kopierer sidene til utklippstavlen. Ingenting i kampanjen endres. */
  copyPages(ids: readonly string[], quiet = false): boolean {
    const cur = this.s.cur
    const pages = cur?.pages.filter((p) => ids.includes(p.id)) ?? []
    if (!cur || !pages.length) return false
    const stamp = newStamp('page')
    setPageClip({ owner: this.projects, stamp, campaignId: cur.id, pages: structuredClone(pages), groups: cur.groups })
    claimClipboard(stamp)
    if (!quiet) this.flash(pages.length === 1 ? 'Kopiert: {name}. Lim inn med {k}.' : 'Kopiert: {n} sider. Lim inn med {k}.', { name: pages[0]?.name ?? '', n: pages.length, k: formatKeys('Mod+V') })
    return true
  }

  cutPages(ids: readonly string[]): void {
    if (this.denied()) return
    if (!this.copyPages(ids, true)) return
    this.removePages(ids)
    this.flash('Klippet ut. Lim inn med {k}, eller angre med {z}.', { k: formatKeys('Mod+V'), z: formatKeys('Mod+Z') })
  }

  hasPageClip(): boolean {
    return !!pageClip(this.projects)
  }

  pageStamp(): string | null {
    return pageClip(this.projects)?.stamp ?? null
  }

  /** Limer inn de kopierte sidene etter `after` (uten: etter den siste valgte siden, ellers sist) og velger dem. */
  pastePages(after?: string | null): void {
    const cur = this.s.cur
    const k = pageClip(this.projects)
    if (!cur || !k || this.denied()) return
    if (cur.pages.length + k.pages.length > MAX_PAGES) {
      this.flash('Høyst {n} sider i en kampanje. Sidene er ikke limt inn.', { n: MAX_PAGES })
      return
    }
    const at = after ?? cur.pages.filter((p) => this.s.sel.includes(p.id)).at(-1)?.id ?? null
    const r = insertClip(cur, k, at)
    this.commit('limt inn', r.ids, () => r.doc)
    this.set({ sel: r.ids })
    this.flash(r.ids.length === 1 ? 'Siden er limt inn.' : '{n} sider er limt inn.', { n: r.ids.length })
  }

  duplicatePages(ids: readonly string[]): void {
    const cur = this.s.cur
    if (!cur || this.denied()) return
    // S-P-06: kopier bare når alle kopiene får plass; ellers avvises det med melding (eksisterende sider røres aldri)
    const n = cur.pages.filter((p) => ids.includes(p.id)).length
    if (cur.pages.length + n > MAX_PAGES) {
      this.flash('Høyst {n} sider i en kampanje. Kopien er ikke laget.', { n: MAX_PAGES })
      return
    }
    this.commit('kopi', [], (c) => {
      const pages: Page[] = []
      for (const p of c.pages) {
        pages.push(p)
        if (ids.includes(p.id)) pages.push(copyPage(p))
      }
      return { ...c, pages }
    })
  }

  removePages(ids: readonly string[]): void {
    if (this.denied()) return
    this.commit('slettet', ids, (c) => ({ ...c, pages: c.pages.filter((p) => !ids.includes(p.id)) }))
    this.set({ sel: this.s.sel.filter((x) => !ids.includes(x)), active: ids.includes(this.s.active ?? '') ? null : this.s.active })
  }

  /** Flytter en side opp (−1) eller ned (+1) innen gruppen; flere valgte sider flyttes samlet. */
  movePages(ids: readonly string[], dir: -1 | 1): void {
    this.commit('ny rekkefølge', [], (c) => {
      const pages = [...c.pages]
      const order = dir < 0 ? pages.map((_, i) => i) : pages.map((_, i) => pages.length - 1 - i)
      for (const i of order) {
        const p = pages[i]
        const j = i + dir
        const q = pages[j]
        // fri rekkefølge i hele kampanjen (sider fra ulike maler og egne sider om hverandre)
        if (!p || !q || !ids.includes(p.id) || ids.includes(q.id)) continue
        pages[i] = q
        pages[j] = p
      }
      return { ...c, pages }
    })
  }

  /** Sidene dras til en ny plass: før eller etter siden `target`. De beholder rekkefølgen seg imellom. */
  placePages(ids: readonly string[], target: string, after: boolean): void {
    const cur = this.s.cur
    if (!cur || ids.includes(target)) return
    const moving = cur.pages.filter((p) => ids.includes(p.id))
    const rest = cur.pages.filter((p) => !ids.includes(p.id))
    const i = rest.findIndex((p) => p.id === target)
    if (i < 0 || !moving.length) return
    const pages = [...rest.slice(0, after ? i + 1 : i), ...moving, ...rest.slice(after ? i + 1 : i)]
    if (pages.every((p, k) => p.id === cur.pages[k]?.id)) return
    this.commit('ny rekkefølge', [], (c) => ({ ...c, pages }))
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
    const over = this.s.cur ? savedOverLimit(this.s.cur) : 0
    if (over) this.flash('Versjonen er lagret. Du har {n} flere lagrede versjoner enn anbefalt – slett de du ikke trenger under Versjoner.', { n: over })
    else this.flash('Versjonen er lagret.')
  }

  /** Gjenoppretter en versjon (sidene hentes fra versjonslageret ved behov). Ingen andre versjoner røres. */
  async restore(id: string): Promise<void> {
    const v = this.s.cur?.versions.find((x) => x.id === id)
    if (!v) return
    let pages: Page[]
    try {
      pages = await versionPages(v, this.projects.chunks)
    } catch {
      this.flash('Versjonens innhold finnes ikke i denne nettleseren.')
      return
    }
    this.commit('gjenopprettet versjon', 'all', (c) => restoreVersion(c, id, Date.now(), pages))
    this.set({ dialog: null, active: null })
    this.flash('Versjonen er gjenopprettet. Tilstanden før er lagret som egen versjon.')
  }

  // ---------- editoren ----------

  /** Prosjektlageret den innebygde Photo-editoren bruker: siden leses fra og skrives til kampanjen. */
  /** Angre-historikken for sidene editoren har vært på i den åpne kampanjen (bare i minnet). */
  private editHistory = new Map<string, unknown>()

  pageStore(): PdStore {
    return {
      history: this.editHistory,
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
    if (this.denied()) return
    this.set({ view: 'edit', active: pageId })
  }

  backToPages(): void {
    this.set({ view: 'campaign', active: null })
  }
}

/** Skykampanje brukeren ikke kan endre (rollen slik den sist ble hentet; databasen avgjør alltid). */
const isReadOnly = (env: ProjectEnvelope): boolean => env.cloud?.role === 'viewer' || env.cloud?.role === 'admin'

export const formatsFor = (): readonly Format[] => FORMATS
