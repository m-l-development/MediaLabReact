import type { AssetId, ProjectId } from '../../domain/ids'
import { revOf, type ProjectEnvelope } from '../../domain/project'
import type { Validation } from '../../domain/validation'
import { isProjectConflict, type ProjectSchema, type ProjectService } from '../../services/projects/project-service'
import { createProjectChannel, type ProjectChannel } from '../../services/projects/project-channel'
import { merge3, mergeList, same, type Item } from '../../shared/lib/merge3'
import { mergeThumb } from './merge'
import { collectAssetRefs } from '../../services/projects/asset-refs'
import { cleanOrigin, type Origin } from '../../services/shared-versions'
import { cleanCategory, cleanDoc, type Category, type Template } from './engine/backup'
import type { Doc } from './engine/model'

/** Dokumentet i en mal-prosjektkonvolutt. */
export interface TplDoc { catId: string; order: number; thumb: string; doc: Doc; /** Kopi av en delt mal (L6). */ from?: Origin | null }


/** Asset-ID-ene et dokument bruker (bilder i Dine medier). */
export function assetIdsOf(doc: Doc): string[] {
  // S-P-08: alle referanser i dokumentet (bildelag og originaler, bakgrunn, bildefyll i tekst …)
  return [...collectAssetRefs(doc)]
}

const keepLocal = (s: string) => (s.startsWith('m:') ? s : null)

export const TEMPLATE_SCHEMA: ProjectSchema<TplDoc> = {
  tool: 'thumbnail-studio',
  version: 1,
  migrations: {},
  validate(input: unknown): Validation<TplDoc> {
    const r = input as Partial<TplDoc> | null
    if (!r || typeof r !== 'object' || typeof r.catId !== 'string') return { ok: false, errors: ['mal: mangler kategori'] }
    const doc = cleanDoc(r.doc, keepLocal)
    if (!doc) return { ok: false, errors: ['mal: ugyldig dokument'] }
    const from = cleanOrigin(r.from)
    return { ok: true, value: { catId: r.catId, order: typeof r.order === 'number' && Number.isFinite(r.order) ? r.order : 0, thumb: typeof r.thumb === 'string' ? r.thumb : '', doc, ...(from ? { from } : {}) } }
  },
  assetsOf: (d) => assetIdsOf(d.doc) as AssetId[],
}

export const CATS_KEY = 'thumbstudio.cats'

/**
 * Hva siste lagring av malene møtte fra andre faner (S-P-03 / S-T-01). Tomt = vanlig lagring.
 * - `merged`: maler der den andre fanens endringer er tatt med (editoren må vise det lagrede).
 * - `conflicts`: samme mal endret begge steder. Mine endringer er lagret som kopi (`copyId`, på malens plass i listen),
 *   den andre fanens versjon (`originalId`) står sist. Brukeren velger (resolveConflicts).
 * - `kept`: maler som er slettet her, men endret i en annen fane, og derfor ikke slettet.
 * - `revived`: maler som var slettet i en annen fane, men endret her, og derfor lagret på nytt.
 * - `cats`: kategorier som også var endret i en annen fane (begge sider tatt med; ved samme kategori: mine).
 */
export interface ThumbReport {
  merged: string[]
  conflicts: { originalId: string; copyId: string; name: string }[]
  kept: string[]
  revived: string[]
  cats: string[]
}
const emptyReport = (): ThumbReport => ({ merged: [], conflicts: [], kept: [], revived: [], cats: [] })
const hasReport = (r: ThumbReport) => !!(r.merged.length || r.conflicts.length || r.kept.length || r.revived.length || r.cats.length)

/** Varsel om at maler er lagret eller slettet i en annen fane, eller at fanen har fått fokus igjen. */
export type ThumbRemote = { type: 'saved' | 'removed'; id: string } | { type: 'focus' }

/** Kategorilister: element for element, og felt for felt når samme kategori er endret begge steder (samme felt: mitt). */
function mergeCats(base: Item[], mine: Item[], theirs: Item[]): { list: Item[]; conflicts: string[] } {
  const r = mergeList(base, mine, theirs)
  if (!r.conflict) return { list: r.list, conflicts: [] }
  const by = (l: Item[]) => new Map(l.map((c) => [c.id, c]))
  const B = by(base), M = by(mine), T = by(theirs)
  const conflicts: string[] = []
  const list = r.list.map((c) => {
    const m = M.get(c.id), t = T.get(c.id)
    if (!m || !t) return c
    const x = merge3(B.get(c.id) ?? null, t, m)
    if (x.conflicts.length) conflicts.push(String(m.name ?? ''))
    return x.data as Item
  })
  return { list, conflicts }
}

const toTpl = (env: ProjectEnvelope<TplDoc>): Template => ({ id: env.id, catId: env.doc.catId, name: env.name, doc: env.doc.doc, thumb: env.doc.thumb, updated: env.updatedAt, ...(env.doc.from ? { from: env.doc.from } : {}) })

/**
 * Lagring for Thumbnail Studio i brukerens egen database:
 * - Kategoriene (lokal kopi; felles for menigheten via church_settings når ConnectHub er tilgjengelig).
 * - Malene som prosjekter (verktøy `thumbnail-studio`), så bildene de bruker vises som «i bruk» i Dine medier.
 * Begge lagres slik at en annen fanes endringer aldri skrives over i stillhet (revisjonskontroll per mal, sammenslåing).
 */
export class ThumbRepo {
  private envs = new Map<string, ProjectEnvelope<TplDoc>>()
  private projects: ProjectService
  private settings: { get<T>(key: string): Promise<T | undefined>; set(key: string, value: unknown): Promise<void>; update<T>(key: string, fn: (current: T | undefined) => T): Promise<T> }
  private report = emptyReport()
  /**
   * Kategoriene slik kalleren sist leste eller sendte dem (grunnlaget for sammenslåing). Hver lagring får grunnlaget i
   * det øyeblikket den kalles, også når tidligere lagringer eller lesinger ikke er ferdige.
   */
  private catsBase: { v: unknown[] | null } = { v: null }
  /** Resultatet av siste sammenslåing og grunnlaget det hører til (se catsAfterMerge). */
  private catsMerged: { of: { v: unknown[] | null }; out: unknown[] } | null = null
  private catsQueue: Promise<unknown> = Promise.resolve()
  private channel: ProjectChannel | null = null

  constructor(projects: ProjectService, settings: ThumbRepo['settings']) {
    this.projects = projects
    this.settings = settings
  }

  /** Lesing og lagring av kategoriene skjer én om gangen, i rekkefølgen de ble bedt om. */
  private inCatsQueue<T>(run: () => Promise<T>): Promise<T> {
    const p = this.catsQueue.then(run)
    this.catsQueue = p.catch(() => undefined)
    return p
  }

  loadCats(): Promise<Category[] | null> {
    const at = this.catsBase
    return this.inCatsQueue(async () => {
      const raw = await this.settings.get<unknown[]>(CATS_KEY)
      // en lagring som ble bedt om i mellomtiden, bygger på det gamle grunnlaget og skal beholde det
      // (er ingenting lagret, gjelder fortsatt standardkategoriene fra assumeCats)
      if (this.catsBase === at && Array.isArray(raw)) this.catsBase = { v: structuredClone(raw) }
      if (!Array.isArray(raw) || !raw.length) return null
      return raw.map((c) => cleanCategory(c, keepLocal)).filter((c): c is Category => !!c)
    })
  }

  /** Ingenting er lagret ennå, og kalleren viser disse (standardkategoriene): de er grunnlaget for første lagring. */
  assumeCats(cats: readonly Category[]): void {
    if (!this.catsBase.v) this.catsBase = { v: structuredClone([...cats]) }
  }

  /**
   * Lagrer kategoriene. Har en annen fane lagret kategoriene siden de ble lest, slås listene sammen kategori for
   * kategori og felt for felt (bare samme felt endret begge steder gir konflikt: mitt felt, med melding i rapporten).
   */
  saveCats(cats: readonly Category[]): Promise<void> {
    const baseRef = this.catsBase
    const sent: { v: unknown[] | null } = { v: structuredClone([...cats]) }
    this.catsBase = sent
    return this.inCatsQueue(async () => {
      let names: string[] = []
      try {
        // lesing, sammenslåing og skriving i én transaksjon: to faner kan lagre i samme øyeblikk
        const out = await this.settings.update<unknown[]>(CATS_KEY, (now) => {
          const base = baseRef.v
          if (!Array.isArray(now) || (base && same(now, base))) return [...cats]
          const r = mergeCats((base ?? []) as Item[], cats as unknown as Item[], now as Item[])
          names = r.conflicts
          return r.list
        })
        const merged = names.length > 0 || !same(out, cats)
        if (merged) this.report.cats.push(...(names.length ? names : ['']))
        this.catsMerged = merged ? { of: sent, out: structuredClone(out) } : null
      } catch (e) {
        // ikke lagret: neste lagring bygger fortsatt på det som faktisk ligger lagret
        sent.v = baseRef.v
        throw e
      }
    })
  }

  /**
   * Kategoriene slik de faktisk ble lagret (etter en sammenslåing), eller null når de er som sendt. Kalleren tar dem i
   * bruk, så de er grunnlaget videre. Er en nyere lagring underveis, gis null: den slår sammen på nytt.
   */
  async catsAfterMerge(): Promise<Category[] | null> {
    const m = this.catsMerged
    if (!m || m.of !== this.catsBase) return null
    this.catsMerged = null
    this.catsBase = { v: m.out }
    return m.out.map((c) => cleanCategory(c, keepLocal)).filter((c): c is Category => !!c)
  }

  async listTpls(): Promise<Template[]> {
    const list = await this.projects.list('thumbnail-studio')
    const out: { t: Template; order: number }[] = []
    this.envs.clear()
    for (const p of list) {
      try {
        const env = await this.projects.open(TEMPLATE_SCHEMA, p.id)
        this.envs.set(env.id, env)
        out.push({ t: toTpl(env), order: env.doc.order })
      } catch {
        // et prosjekt som ikke kan leses, hoppes over (originalen blir liggende)
      }
    }
    return out.sort((a, b) => a.order - b.order || a.t.updated - b.t.updated).map((x) => x.t)
  }

  /** Malen slik den sist ble lest eller lagret her (grunnlaget for sammenslåing av nødlagrede endringer). */
  savedOf(id: string): { doc: Doc; name: string } | null {
    const e = this.envs.get(id)
    return e ? { doc: e.doc.doc, name: e.name } : null
  }

  /** Rapporten fra siste lagring (null = vanlig lagring). Leses én gang. */
  takeReport(): ThumbReport | null {
    const r = this.report
    this.report = emptyReport()
    return hasReport(r) ? r : null
  }

  private post(id: string, type: 'saved' | 'removed' = 'saved'): void {
    this.channel?.post({ type, tool: 'thumbnail-studio', id, rev: 0 })
  }

  /**
   * Lagrer malene i rekkefølge: nye opprettes (får ny ID), endrede lagres, fjernede legges i papirkurven – med revisjonskontroll per
   * mal. Med én fane: som før. → listen med endelige ID-er (samme plass for hver mal; ekstra maler fra andre faner sist).
   */
  async saveTpls(next: readonly Template[], legacy?: ReadonlyMap<string, { source: string; id: string }>): Promise<Template[]> {
    const keep = new Set<string>()
    const out: Template[] = []
    const extra: Template[] = []
    for (let i = 0; i < next.length; i++) {
      const t = next[i] as Template
      const doc: TplDoc = { catId: t.catId, order: i, thumb: t.thumb, doc: t.doc, ...(t.from ? { from: t.from } : {}) }
      const env = this.envs.get(t.id)
      if (env) {
        const same = env.name === t.name && env.doc.order === i && env.doc.thumb === t.thumb && env.doc.catId === t.catId && JSON.stringify(env.doc.from ?? null) === JSON.stringify(t.from ?? null) && JSON.stringify(env.doc.doc) === JSON.stringify(t.doc)
        if (same) {
          keep.add(env.id)
          out.push({ ...t, updated: env.updatedAt })
          continue
        }
        const r = await this.saveOne(env, t, doc)
        keep.add(r.tpl.id)
        out.push(r.tpl)
        if (r.other) {
          keep.add(r.other.id)
          extra.push(r.other)
        }
      } else {
        const lg = legacy?.get(t.id)
        const created = await this.projects.create(TEMPLATE_SCHEMA, t.name, doc, { createdAt: t.updated || Date.now(), ...(lg ? { legacy: lg } : {}) })
        this.envs.set(created.id, created)
        this.post(created.id)
        keep.add(created.id)
        out.push({ ...t, id: created.id, updated: created.updatedAt })
      }
    }
    for (const [id, env] of [...this.envs]) {
      if (keep.has(id)) continue
      try {
        await this.projects.trashIfRev(TEMPLATE_SCHEMA, id as ProjectId, revOf(env))
        this.envs.delete(id)
        this.post(id, 'removed')
      } catch (e) {
        if (!isProjectConflict(e)) throw e
        const theirs = e.current as ProjectEnvelope<TplDoc> | null
        if (theirs) {
          // slettet her, men endret i en annen fane: slettes ikke
          this.envs.set(theirs.id, theirs)
          extra.push(toTpl(theirs))
          this.report.kept.push(theirs.name)
        } else this.envs.delete(id)
      }
    }
    return [...out, ...extra]
  }

  /** Lagrer én endret mal med revisjonskontroll; slår sammen eller lagrer mine som kopi ved konflikt. */
  private async saveOne(env: ProjectEnvelope<TplDoc>, t: Template, doc: TplDoc): Promise<{ tpl: Template; other?: Template }> {
    let base = env
    let mine = { name: t.name, doc }
    for (let n = 0; n < 4; n++) {
      try {
        const saved = await this.projects.saveIfRev(TEMPLATE_SCHEMA, { ...base, name: mine.name, doc: mine.doc }, { expectedRev: revOf(base) })
        this.envs.set(saved.id, saved)
        this.post(saved.id)
        return { tpl: { ...t, id: saved.id, name: saved.name, catId: saved.doc.catId, doc: saved.doc.doc, thumb: saved.doc.thumb, updated: saved.updatedAt, ...(saved.doc.from ? { from: saved.doc.from } : {}) } }
      } catch (e) {
        if (!isProjectConflict(e)) throw e
        const theirs = e.current as ProjectEnvelope<TplDoc> | null
        if (!theirs) {
          // slettet i en annen fane, men endret her: lagres på nytt
          const back = await this.projects.saveIfRev(TEMPLATE_SCHEMA, { ...env, name: mine.name, doc: mine.doc }, { expectedRev: null })
          this.envs.set(back.id, back)
          this.post(back.id)
          this.report.revived.push(back.name)
          return { tpl: { ...t, id: back.id, updated: back.updatedAt } }
        }
        const r = mergeThumb(
          { name: base.name, catId: base.doc.catId, doc: base.doc.doc, thumb: base.doc.thumb, from: base.doc.from ?? null },
          { name: mine.name, catId: mine.doc.catId, doc: mine.doc.doc, thumb: mine.doc.thumb, from: mine.doc.from ?? null },
          { name: theirs.name, catId: theirs.doc.catId, doc: theirs.doc.doc, thumb: theirs.doc.thumb, from: theirs.doc.from ?? null },
        )
        if (r.conflicts.length) {
          // Q-02-vern: mine lagres som kopi før brukeren spørres; kopien tar malens plass, den andre fanens står sist
          const name = `${t.name} (min versjon)`.slice(0, 60)
          const copy = await this.projects.create(TEMPLATE_SCHEMA, name, mine.doc)
          this.envs.set(copy.id, copy)
          this.envs.set(theirs.id, theirs)
          this.post(copy.id)
          this.report.conflicts.push({ originalId: theirs.id, copyId: copy.id, name: t.name })
          return { tpl: { ...t, id: copy.id, name, updated: copy.updatedAt }, other: toTpl(theirs) }
        }
        base = theirs
        const from = r.tpl.from ?? null
        mine = { name: r.tpl.name, doc: { ...mine.doc, catId: r.tpl.catId, doc: r.tpl.doc, ...(from ? { from } : {}) } }
        if (!from) delete mine.doc.from
        if (!this.report.merged.includes(theirs.id)) this.report.merged.push(theirs.id)
      }
    }
    throw new Error('save')
  }

  /**
   * Konfliktvalg for malene i `conflicts`: «Behold begge» = ingenting; «Bruk mine» = kopiens innhold over originalen
   * (med revisjonskontroll), kopien slettes; «Bruk deres» = kopien slettes. → id-bytte (kopi → original) for listen.
   */
  async resolveConflicts(conflicts: ThumbReport['conflicts'], choice: 'both' | 'mine' | 'theirs'): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    if (choice === 'both') return map
    for (const c of conflicts) {
      const copy = this.envs.get(c.copyId) ?? (await this.projects.open(TEMPLATE_SCHEMA, c.copyId as ProjectId))
      if (choice === 'mine') {
        const orig = await this.projects.open(TEMPLATE_SCHEMA, c.originalId as ProjectId)
        const saved = await this.projects.saveIfRev(TEMPLATE_SCHEMA, { ...orig, name: c.name, doc: { ...copy.doc, order: orig.doc.order } }, { expectedRev: revOf(orig) })
        this.envs.set(saved.id, saved)
        this.post(saved.id)
      }
      await this.projects.removeIfRev(TEMPLATE_SCHEMA, copy.id, revOf(copy)).catch(() => undefined)
      this.envs.delete(copy.id)
      this.post(copy.id, 'removed')
      map.set(c.copyId, c.originalId)
    }
    return map
  }

  watch(fn: (m: ThumbRemote) => void): () => void {
    this.channel ??= createProjectChannel()
    const off = this.channel.subscribe((m) => {
      if (m.tool === 'thumbnail-studio') fn({ type: m.type, id: m.id })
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

  /** Er noe lagret av en annen fane siden malene ble lest eller lagret her? */
  async changedElsewhere(): Promise<boolean> {
    const rows = await this.projects.list('thumbnail-studio').catch(() => null)
    if (!rows) return false
    if (rows.length !== this.envs.size) return true
    return rows.some((r) => { const e = this.envs.get(r.id); return !e || revOf(r) !== revOf(e) || r.updatedAt !== e.updatedAt })
  }
}
