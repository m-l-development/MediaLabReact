import type { AssetId, ProjectId } from '../../domain/ids'
import { revOf, type ProjectEnvelope } from '../../domain/project'
import type { Validation } from '../../domain/validation'
import { isProjectConflict, type ProjectSchema, type ProjectService } from '../../services/projects/project-service'
import { createProjectChannel, type ProjectChannel } from '../../services/projects/project-channel'
import { cleanOrigin, type Origin } from '../../services/shared-versions'
import { cleanBatch } from './engine/batch'
import { collectAssetRefs } from '../../services/projects/asset-refs'
import { uid, type PdDoc } from './engine/model'
import { mergePd } from './merge'

/** Lagret prosjekt: dokumentet, maskene (PNG som data-URL per nøkkel), miniatyr og ev. malkategori. */
export interface PdStored { doc: PdDoc; masks: Record<string, string>; thumb: string; tpl?: { cat: string } | null }

/** Et prosjekt eller en mal i oversikten. */
export interface PdEntry { id: string; name: string; w: number; h: number; updated: number; thumb: string; tpl: boolean; cat: string | null; /** Bildeserie: antall bilder (null = vanlig prosjekt). */ batch: number | null; /** Kopi av en delt mal (L6). */ from?: Origin | null }

const DATA_PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function assetIdsOf(d: Pick<PdDoc, 'layers' | 'back' | 'batch'>): string[] {
  // S-P-08: alle referanser i dokumentet (bildelag, bildefyll i tekst, panoramakilder, bildeserie, fyll …)
  return [...collectAssetRefs(d)]
}

/** Grunnleggende kontroll av et dokument (felt som må finnes for å kunne åpnes). */
export function validDoc(d: unknown): d is PdDoc {
  return isRec(d) && typeof d.id === 'string' && Array.isArray(d.layers) && Number(d.w) > 0 && Number(d.h) > 0
}

export const PROJECT_SCHEMA: ProjectSchema<PdStored> = {
  tool: 'photo-design',
  version: 1,
  migrations: {},
  validate(input: unknown): Validation<PdStored> {
    if (!isRec(input) || !validDoc(input.doc)) return { ok: false, errors: ['photo: ugyldig dokument'] }
    const masks: Record<string, string> = {}
    if (isRec(input.masks)) for (const [k, v] of Object.entries(input.masks)) if (typeof v === 'string' && DATA_PNG.test(v)) masks[k] = v
    const tpl = isRec(input.tpl) && typeof input.tpl.cat === 'string' ? { cat: input.tpl.cat.slice(0, 40) } : null
    const doc: PdDoc = { ...input.doc }
    if (typeof doc.cat === 'string' && doc.cat.trim()) doc.cat = doc.cat.trim().slice(0, 40)
    else delete doc.cat
    // kopi av en delt mal (L6): beholdes når den er gyldig
    const from = cleanOrigin(doc.from)
    if (from) doc.from = from
    else delete doc.from
    if (doc.batch != null) {
      const b = cleanBatch(doc.batch)
      if (b) doc.batch = b
      else delete doc.batch
    }
    return { ok: true, value: { doc, masks, thumb: typeof input.thumb === 'string' && /^data:image\/(jpeg|png);base64,/.test(input.thumb) ? input.thumb : '', tpl } }
  },
  assetsOf: (s) => assetIdsOf(s.doc) as AssetId[],
}

/** Prosjekter og maler i brukerens database (verktøy `photo-design`). */
/**
 * Hva siste lagring endte med når en annen fane hadde lagret samme prosjekt imellom (S-P-03):
 * - `merged`: endringene er slått sammen og lagret; editoren må vise `stored` (med den andre fanens endringer).
 * - `conflict`: samme lag eller felt endret begge steder. Mine endringer er lagret som en kopi (`copyId`) før noe
 *   annet skjer, så ingenting går tapt om fanen lukkes. Originalen (`originalId`) er den andre fanens. Brukeren velger.
 * - `revived`: prosjektet var slettet i en annen fane; mine endringer er lagret på nytt.
 */
export type PdSaveOutcome =
  | { kind: 'merged'; id: string; stored: PdStored }
  | { kind: 'conflict'; originalId: string; copyId: string; name: string; conflicts: string[] }
  | { kind: 'revived'; id: string }

/** Varsel om at et prosjekt er lagret eller slettet i en annen fane (eller at fanen har fått fokus igjen). */
export type PdRemote = { type: 'saved' | 'removed'; id: string; rev: number } | { type: 'focus' }

/** Prosjektlageret Photo-editoren bruker: Photo Designs egne prosjekter (PdRepo) eller et innebygd lager (Campaign Studio). */
export interface PdStore {
  /** Verten (Campaign) holder på angre-historikken per side, også når editoren lukkes. Innholdet eies av PhotoController. */
  history?: Map<string, unknown>
  list(): Promise<PdEntry[]>
  open(id: string): Promise<PdStored>
  save(projectId: string | null, s: PdStored, opts?: { legacy?: { source: string; id: string }; createdAt?: number }): Promise<string>
  remove(id: string): Promise<void>
  findLegacy(id: string): string | null
  /** Utfallet av siste `save` når det ikke var en vanlig lagring (null = vanlig). Leses én gang. */
  outcome?(): PdSaveOutcome | null
  /** Varsler fra andre faner og ved fokus. Gir en funksjon som avslutter. */
  watch?(fn: (m: PdRemote) => void): () => void
  /** Er det lagret en nyere revisjon enn den denne fanen bygde på? (null = slettet) */
  newer?(id: string): Promise<boolean | null>
  /** Det denne fanen sist leste eller lagret (grunnlaget for sammenslåing av nødlagrede endringer). */
  baseOf?(id: string): PdStored | null
  /** Konfliktvalg: «Bruk mine» lagrer mine over originalen og sletter kopien; «Bruk deres» sletter kopien. */
  resolve?(o: Extract<PdSaveOutcome, { kind: 'conflict' }>, choice: 'both' | 'mine' | 'theirs', mine: PdStored): Promise<string>
}

export class PdRepo implements PdStore {
  private projects: ProjectService
  private envs = new Map<string, ProjectEnvelope<PdStored>>()
  private last: PdSaveOutcome | null = null
  private channel: ProjectChannel | null = null

  constructor(projects: ProjectService) {
    this.projects = projects
  }

  async list(): Promise<PdEntry[]> {
    const rows = await this.projects.list('photo-design')
    const out: PdEntry[] = []
    for (const p of rows) {
      try {
        const env = await this.projects.open(PROJECT_SCHEMA, p.id)
        // grunnlaget for et åpent prosjekt byttes ikke ut av listen (den kan være nyere enn det editoren bygde på)
        if (!this.envs.has(env.id)) this.envs.set(env.id, env)
        out.push({ id: env.id, name: env.name, w: env.doc.doc.w, h: env.doc.doc.h, updated: env.updatedAt, thumb: env.doc.thumb, tpl: !!env.doc.tpl, cat: env.doc.tpl?.cat ?? env.doc.doc.cat ?? null, batch: env.doc.doc.batch ? env.doc.doc.batch.items.length : null, from: env.doc.doc.from ?? null })
      } catch {
        // et prosjekt som ikke kan leses, hoppes over (originalen blir liggende)
      }
    }
    return out.sort((a, b) => b.updated - a.updated)
  }

  /** Leser alltid det som er lagret nå (en annen fane kan ha lagret siden listen ble laget). */
  async open(id: string): Promise<PdStored> {
    const env = await this.projects.open(PROJECT_SCHEMA, id as ProjectId)
    this.envs.set(env.id, env)
    return structuredClone(env.doc)
  }

  /** Det prosjektet denne fanen sist leste eller lagret (grunnlaget for sammenslåing av nødlagrede endringer). */
  baseOf(id: string): PdStored | null {
    const e = this.envs.get(id)
    return e ? e.doc : null
  }

  outcome(): PdSaveOutcome | null {
    const o = this.last
    this.last = null
    return o
  }

  private post(id: string, rev: number, type: 'saved' | 'removed' = 'saved'): void {
    this.channel?.post({ type, tool: 'photo-design', id, rev })
  }

  /**
   * Lagrer (oppretter første gang) med revisjonskontroll. Har en annen fane lagret imellom, slås endringene sammen
   * lag for lag; ved konflikt lagres mine som kopi (se PdSaveOutcome). Med én fane: som før. → prosjektets ID (ved
   * konflikt kopiens, så editoren fortsetter i kopien).
   */
  async save(projectId: string | null, s: PdStored, opts: { legacy?: { source: string; id: string }; createdAt?: number } = {}): Promise<string> {
    this.last = null
    const env = projectId ? this.envs.get(projectId) : undefined
    if (env) {
      let base = env
      for (let i = 0; i < 4; i++) {
        try {
          const saved = await this.projects.saveIfRev(PROJECT_SCHEMA, { ...base, name: s.doc.name || 'Uten navn', doc: s }, { expectedRev: revOf(base) })
          this.envs.set(saved.id, saved)
          this.post(saved.id, revOf(saved))
          return saved.id
        } catch (e) {
          if (!isProjectConflict(e)) throw e
          const theirs = e.current as ProjectEnvelope<PdStored> | null
          if (!theirs) {
            // slettet i en annen fane: mine endringer lagres på nytt (ingenting går tapt)
            const back = await this.projects.saveIfRev(PROJECT_SCHEMA, { ...env, name: s.doc.name || 'Uten navn', doc: s }, { expectedRev: null })
            this.envs.set(back.id, back)
            this.post(back.id, revOf(back))
            this.last = { kind: 'revived', id: back.id }
            return back.id
          }
          const r = mergePd(base.doc, s, theirs.doc)
          if (r.conflicts.length) {
            // Q-02-vern: mine lagres som kopi FØR brukeren spørres
            const name = `${s.doc.name || 'Uten navn'} (min versjon)`
            const copy = await this.projects.create(PROJECT_SCHEMA, name, { ...s, doc: { ...s.doc, id: uid('p'), name } })
            this.envs.set(copy.id, copy)
            this.envs.set(theirs.id, theirs)
            this.post(copy.id, revOf(copy))
            this.last = { kind: 'conflict', originalId: theirs.id, copyId: copy.id, name: s.doc.name || 'Uten navn', conflicts: r.conflicts }
            return copy.id
          }
          // sammenslått: lagres på det nyeste (ny runde hvis enda en fane har lagret)
          this.envs.set(theirs.id, theirs)
          base = theirs
          s = r.stored
          this.last = { kind: 'merged', id: theirs.id, stored: r.stored }
        }
      }
      throw new Error('save')
    }
    const created = await this.projects.create(PROJECT_SCHEMA, s.doc.name || 'Uten navn', s, { ...(opts.legacy ? { legacy: opts.legacy } : {}), ...(opts.createdAt ? { createdAt: opts.createdAt } : {}) })
    this.envs.set(created.id, created)
    this.post(created.id, revOf(created))
    return created.id
  }

  async resolve(o: Extract<PdSaveOutcome, { kind: 'conflict' }>, choice: 'both' | 'mine' | 'theirs', mine: PdStored): Promise<string> {
    if (choice === 'both') return o.copyId
    if (choice === 'theirs') {
      await this.drop(o.copyId)
      return o.originalId
    }
    // «Bruk mine»: over originalen (med revisjonskontroll mot den andre fanens lagring), deretter bort med kopien
    const orig = this.envs.get(o.originalId) ?? (await this.projects.open(PROJECT_SCHEMA, o.originalId as ProjectId))
    const doc = { ...mine.doc, id: orig.doc.doc.id, name: o.name }
    const saved = await this.projects.saveIfRev(PROJECT_SCHEMA, { ...orig, name: o.name, doc: { ...mine, doc } }, { expectedRev: revOf(orig) })
    this.envs.set(saved.id, saved)
    this.post(saved.id, revOf(saved))
    await this.drop(o.copyId)
    return saved.id
  }

  async newer(id: string): Promise<boolean | null> {
    const env = this.envs.get(id)
    try {
      const now = await this.projects.open(PROJECT_SCHEMA, id as ProjectId)
      return !env || revOf(now) > revOf(env)
    } catch {
      return null
    }
  }

  watch(fn: (m: PdRemote) => void): () => void {
    this.channel ??= createProjectChannel()
    const off = this.channel.subscribe((m) => {
      if (m.tool === 'photo-design') fn({ type: m.type, id: m.id, rev: m.rev })
    })
    const focus = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') fn({ type: 'focus' })
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', focus)
      document.addEventListener('visibilitychange', focus)
    }
    return () => {
      off()
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', focus)
        document.removeEventListener('visibilitychange', focus)
      }
      this.channel?.close()
      this.channel = null
    }
  }

  /**
   * Legger prosjektet i papirkurven på enheten – bare hvis det ikke er lagret på nytt i en annen fane siden denne fanen leste det (QL-13).
   * Ellers ProjectConflictError (ingenting slettes).
   */
  async remove(id: string): Promise<void> {
    const env = this.envs.get(id)
    if (env) await this.projects.trashIfRev(PROJECT_SCHEMA, id as ProjectId, revOf(env))
    else await this.projects.trash(id as ProjectId)
    this.envs.delete(id)
    this.post(id, -1, 'removed')
  }

  /** Kopien fra en konflikt, når brukeren har valgt: bort for godt (revisjonskontroll som i `remove`). */
  private async drop(id: string): Promise<void> {
    const env = this.envs.get(id)
    if (env) await this.projects.removeIfRev(PROJECT_SCHEMA, id as ProjectId, revOf(env))
    else await this.projects.remove(id as ProjectId)
    this.envs.delete(id)
    this.post(id, -1, 'removed')
  }

  /** Prosjektet som ble laget fra et prosjekt i dagens app (eller en sikkerhetskopi) med denne ID-en. */
  findLegacy(id: string): string | null {
    for (const e of this.envs.values()) if (e.legacy?.source === 'photodesign' && e.legacy.id === id) return e.id
    return null
  }
}
