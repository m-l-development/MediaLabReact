import type { AssetId, ProjectId } from '../../domain/ids'
import { revOf, type ProjectCloudLink, type ProjectEnvelope } from '../../domain/project'
import type { AssetService } from '../assets/asset-service'
import { sha256 } from '../assets/hash'
import { same } from '../../shared/lib/merge3'
import { missingParts, type CloudProject, type CloudProjectsService, type CloudRole, type CloudTool } from '../cloud-projects'
import { ServiceError } from '../errors'
import { isPassing } from '../retry'
import { localRefsOf } from './package'
import { isProjectConflict, type ProjectSchema, type ProjectService } from './project-service'

/**
 * Synkronisering mellom et lokalt prosjekt (IndexedDB) og et skyprosjekt (plan-sky §2.4). IndexedDB er alltid
 * arbeidskopien; ingenting i verktøyene venter på skyen.
 *
 * - `env.cloud.version` er skyversjonen den lokale kopien bygger på, og `syncedRev` den lokale revisjonen som sist var lik
 *   skyen. `rev > syncedRev` = lokale endringer som ikke er lastet opp (køen; overlever lukking og krasj).
 * - `cloudbase:<id>` er skydokumentet sist synkronisert, grunnlaget for tre-veis sammenslåing. Mangler det (eller hører
 *   det til en annen versjon), legges det bare til, og ingenting slettes.
 * - Samme sted endret begge steder: `conflict`. Ingenting lagres før brukeren velger; mine endringer ligger lokalt og
 *   deres i skyen, så ingenting kan gå tapt imens.
 * - Bilder ligger fortsatt i «Dine medier» (`m:<id>`). Skydokumentet har et medieregister med innholds-hash og eventuelt
 *   ID-en til en fil i Fellesmappe, så en annen enhet kan hente eller gjenkjenne bildet og legge det inn under samme ID.
 */
export interface CloudMedia { name: string; hash: string; size: number; type: string; /**
 * ID-en til filen i Fellesmappe når bildet er lagt der. Uten «ch:»: databasen avviser hele lagringen når en slik
 * referanse ikke finnes lenger, og en slettet fil skal ikke stoppe synkroniseringen. Tilgangen til filen avgjøres ved henting.
 */ file?: string }
export type MediaIndex = Record<string, CloudMedia>
/** Skjelettet: bare referanser til delene (sha256). `parts` = alle deler som brukes (databasen kontrollerer listen). */
export interface CloudSkeleton { format: 'medialab.cloud'; v: 1; tool: CloudTool; schemaVersion: number; body: unknown; media: string; parts: string[] }

export interface CloudAdapter<TDoc, TConflict> {
  schema: ProjectSchema<TDoc>
  tool: CloudTool
  nameOf(doc: TDoc): string
  folderOf(doc: TDoc): string | null
  /** Dokumentet delt i innholdsadresserte deler. */
  encode(doc: TDoc, put: (text: string) => Promise<string>): Promise<unknown>
  decode(body: unknown, get: (ref: string) => string): unknown
  /** `base` null = grunnlaget mangler: slå sammen uten å fjerne noe. */
  merge(base: TDoc | null, mine: TDoc, theirs: TDoc, choice?: MergeChoice): { doc: TDoc; conflicts: TConflict[]; foreign: boolean }
  /** Det som bare finnes her (intern ID, skisser, lokale versjoner), lagt på et dokument fra skyen. */
  keepLocal(theirs: TDoc, local: TDoc): TDoc
}
export type MergeChoice = 'both' | 'theirs' | 'mine'

export type SyncState = 'synced' | 'conflict' | 'deleted' | 'lost' | 'offline' | 'busy' | 'newer' | 'error' | 'unlinked'
export interface SyncResult<TConflict> {
  state: SyncState
  /** Det lokale prosjektet er endret (les det på nytt). */
  changed: boolean
  /** Den som sist endret (eller slettet) i skyen. */
  by?: string | null
  conflicts?: TConflict[]
  /** Lokale endringer er lagt i en egen kopi fordi redigeringstilgangen er borte. */
  copied?: boolean
  error?: unknown
}

interface BaseRecord { version: number; doc: CloudSkeleton; parts: Record<string, string> }
/** `prev`: grunnlaget før, til koblingen i prosjektet også er skrevet (avbrudd eller samtidig lagring imellom). */
interface BaseStore extends BaseRecord { prev?: BaseRecord }
export interface SyncStore { get<T>(key: string): Promise<T | undefined>; set(key: string, value: unknown): Promise<void> }

export interface CloudSyncDeps<TDoc, TConflict> {
  cloud: CloudProjectsService
  projects: ProjectService
  store: SyncStore
  assets: Pick<AssetService, 'get' | 'open' | 'adopt' | 'query' | 'hasLocalCopy'>
  adapter: CloudAdapter<TDoc, TConflict>
  /** Laster opp til Fellesmappe → fil-ID. */
  upload(blob: Blob, name: string, churchId: string): Promise<string>
  download(fileId: string): Promise<Blob | null>
}

/** Tegn per del: høyst 3 byte per tegn, så delen er alltid under databasens grense på 1 MB. */
const SLICE = 300_000
const canEdit = (r: CloudRole | null | undefined) => r === undefined || r === 'owner' || r === 'editor'
const link = (p: Pick<CloudProject, 'id' | 'version' | 'church_id' | 'role'>, syncedRev: number): ProjectCloudLink =>
  ({ id: p.id, version: p.version, churchId: p.church_id, syncedRev, ...(p.role ? { role: p.role } : {}) })

/** Stor tekst deles i flere deler; referansen er `hash` eller `hash+hash+…`. Et tegnpar (emoji) deles aldri. */
export async function putText(text: string, parts: Map<string, string>, hash: (s: string) => Promise<string>): Promise<string> {
  const refs: string[] = []
  let i = 0
  do {
    let end = Math.min(text.length, i + SLICE)
    if (end < text.length && (text.charCodeAt(end - 1) & 0xfc00) === 0xd800) end--
    const s = text.slice(i, end)
    const h = await hash(s)
    parts.set(h, s)
    refs.push(h)
    i = end
  } while (i < text.length)
  return refs.join('+')
}

export function getText(ref: string, parts: (h: string) => string | undefined): string {
  return ref.split('+').map((h) => {
    const s = parts(h)
    if (s === undefined) throw new ServiceError('parts_missing', h)
    return s
  }).join('')
}

/** Bare én synkronisering per prosjekt om gangen, også på tvers av faner der nettleseren støtter det. */
const running = new Map<string, Promise<unknown>>()
async function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const before = running.get(key) ?? Promise.resolve()
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  const run = before.catch(() => undefined).then(() => (locks ? (locks.request(`ml-cloud:${key}`, fn) as Promise<T>) : fn()))
  running.set(key, run)
  try {
    return await run
  } finally {
    if (running.get(key) === run) running.delete(key)
  }
}

export class CloudSync<TDoc, TConflict> {
  private d: CloudSyncDeps<TDoc, TConflict>
  private hashes = new Map<string, string>()

  constructor(deps: CloudSyncDeps<TDoc, TConflict>) {
    this.d = deps
  }

  private hash = async (s: string): Promise<string> => {
    const hit = this.hashes.get(s)
    if (hit) return hit
    const h = await sha256(new Blob([s]))
    if (this.hashes.size > 600) this.hashes.clear()
    this.hashes.set(s, h)
    return h
  }

  // ---------- omforming ----------

  private async encode(doc: TDoc, media: MediaIndex): Promise<{ skel: CloudSkeleton; parts: Map<string, string> }> {
    const parts = new Map<string, string>()
    const put = (t: string) => putText(t, parts, this.hash)
    const body = await this.d.adapter.encode(doc, put)
    const mediaRef = await put(JSON.stringify(Object.fromEntries(Object.entries(media).sort(([a], [b]) => (a < b ? -1 : 1)))))
    return { skel: { format: 'medialab.cloud', v: 1, tool: this.d.adapter.tool, schemaVersion: this.d.adapter.schema.version, body, media: mediaRef, parts: [...parts.keys()].sort() }, parts }
  }

  /** Skydokumentet → verktøyets dokument (kontrollert). `newer`: laget med en nyere versjon av appen. */
  private decode(skel: CloudSkeleton, parts: Record<string, string>): { doc: TDoc; media: MediaIndex } {
    if (skel?.format !== 'medialab.cloud' || skel.tool !== this.d.adapter.tool) throw new ServiceError('invalid_project')
    if (skel.v > 1 || skel.schemaVersion > this.d.adapter.schema.version) throw new ServiceError('newer')
    const get = (ref: string) => getText(ref, (h) => parts[h])
    const r = this.d.adapter.schema.validate(this.d.adapter.decode(skel.body, get))
    if (!r.ok) throw new ServiceError('invalid_project', r.errors.slice(0, 3).join('; '))
    return { doc: r.value, media: JSON.parse(get(skel.media)) as MediaIndex }
  }

  private async partsOf(id: string, hashes: readonly string[], have: Record<string, string> = {}): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    const need: string[] = []
    for (const h of hashes) {
      if (have[h] !== undefined) out[h] = have[h]
      else need.push(h)
    }
    if (need.length) {
      const r = await this.d.cloud.parts(id, need)
      if (r.missing.length) throw new ServiceError('parts_missing', r.missing.join(' '))
      Object.assign(out, r.parts)
    }
    return out
  }

  // ---------- lagret tilstand ----------

  /** Grunnlaget for den versjonen prosjektet er koblet til (null = mangler). */
  private async base(id: string, version: number): Promise<BaseRecord | null> {
    const r = await this.d.store.get<BaseStore | null>(`cloudbase:${id}`)
    if (!r) return null
    if (r.version === version) return r
    return r.prev?.version === version ? r.prev : null
  }
  private setBase(id: string, b: BaseRecord, prev: BaseRecord | null = null): Promise<void> {
    const old = prev && { version: prev.version, doc: prev.doc, parts: prev.parts }
    return this.d.store.set(`cloudbase:${id}`, old && old.version !== b.version ? { ...b, prev: old } : b)
  }
  private async mediaIndex(id: string): Promise<MediaIndex> {
    return (await this.d.store.get<MediaIndex | null>(`cloudmedia:${id}`)) ?? {}
  }
  /** Registeret fra skyen slås sammen med det lokale (en fil i Fellesmappe går aldri tapt). */
  private async addMedia(id: string, add: MediaIndex): Promise<void> {
    const cur = await this.mediaIndex(id)
    for (const [k, v] of Object.entries(add)) cur[k] = { ...cur[k], ...v }
    await this.d.store.set(`cloudmedia:${id}`, cur)
  }
  /** Registeret for bildene dokumentet bruker nå. */
  private async mediaFor(doc: TDoc, id: string | null): Promise<MediaIndex> {
    const known = id ? await this.mediaIndex(id) : {}
    const out: MediaIndex = {}
    for (const a of localRefsOf(doc)) {
      const ref = `m:${a}`
      const have = known[ref]
      if (have) {
        out[ref] = have
        continue
      }
      const asset = await this.d.assets.get(a).catch(() => undefined)
      if (asset) out[ref] = { name: asset.name, hash: asset.content.hash, size: asset.content.size, type: asset.content.mime }
    }
    return out
  }

  // ---------- koble til / åpne ----------

  /** «Lagre i skyen»: lager skyprosjektet og kobler det til det lokale. */
  async create(id: ProjectId, churchId: string | null): Promise<string> {
    return exclusive(id, async () => {
      const env = await this.d.projects.open(this.d.adapter.schema, id)
      if (env.cloud) return env.cloud.id
      const media = await this.mediaFor(env.doc, null)
      const { skel, parts } = await this.encode(env.doc, media)
      const r = await this.d.cloud.save({
        id: null, tool: this.d.adapter.tool, name: this.d.adapter.nameOf(env.doc), folder: this.d.adapter.folderOf(env.doc), doc: skel,
        parts: [...parts].map(([h, d]) => ({ h, d })), expectedVersion: null, churchId,
      })
      await this.addMedia(r.id, media)
      await this.setBase(r.id, { version: r.version, doc: skel, parts: Object.fromEntries(parts) })
      await this.d.projects.setCloud(id, { id: r.id, version: r.version, churchId, syncedRev: revOf(env), role: 'owner' })
      return r.id
    })
  }

  /** Det lokale prosjektet som er koblet til skyprosjektet, om det finnes. */
  async localOf(cloudId: string): Promise<ProjectId | null> {
    return (await this.d.projects.list(this.d.adapter.tool)).find((p) => p.cloud?.id === cloudId)?.id ?? null
  }

  /** «Åpne fra skyen»: bruker kopien her hvis den finnes, også fra papirkurven (da følger versjonene med), ellers lages den. */
  async fetch(cloudId: string): Promise<ProjectId> {
    return exclusive(`fetch:${cloudId}`, async () => {
      const local = await this.localOf(cloudId)
      if (local) return local
      for (const t of await this.d.projects.listTrash(this.d.adapter.tool)) {
        if (t.cloud?.id !== cloudId || !(await this.d.projects.restore(t.id))) continue
        await this.sync(t.id)
        return t.id
      }
      const p = await this.d.cloud.get<CloudSkeleton>(cloudId)
      if (!p) throw new ServiceError('forbidden')
      const parts = await this.partsOf(cloudId, p.parts)
      const { doc, media } = this.decode(p.doc, parts)
      await this.addMedia(cloudId, media)
      await this.setBase(cloudId, { version: p.version, doc: p.doc, parts })
      const env = await this.d.projects.create(this.d.adapter.schema, p.name, doc)
      await this.d.projects.setCloud(env.id, link(p, revOf(env)))
      return env.id
    })
  }

  /** Fjerner koblingen: prosjektet blir et vanlig lokalt prosjekt. */
  async unlink(id: ProjectId): Promise<void> {
    // etter en synkronisering som er i gang: den ville ellers skrevet koblingen tilbake
    return exclusive(id, async () => {
      const env = await this.d.projects.open(this.d.adapter.schema, id)
      await this.d.projects.setCloud(id, null)
      if (env.cloud) await this.forget(env.cloud.id)
    })
  }

  /** Rydder synkroniseringsdata for et skyprosjekt når ingen kopi på enheten er koblet til det, heller ikke i papirkurven. */
  async forget(cloudId: string): Promise<void> {
    const { projects, adapter } = this.d
    if ([...(await projects.list(adapter.tool)), ...(await projects.listTrash(adapter.tool))].some((p) => p.cloud?.id === cloudId)) return
    for (const k of ['cloudbase', 'cloudmedia', 'cloudtry', 'cloudcopy']) await this.d.store.set(`${k}:${cloudId}`, null)
  }

  // ---------- synkronisering ----------

  async sync(id: ProjectId, opts: { choice?: MergeChoice } = {}): Promise<SyncResult<TConflict>> {
    return exclusive(id, async () => {
      const st = { changed: false, by: null as string | null, copied: false }
      try {
        const r = await this.run(id, st, opts.choice)
        return { ...st, ...r }
      } catch (e) {
        const code = e instanceof ServiceError ? e.code : ''
        return { ...st, state: code === 'network' || code === 'timeout' ? 'offline' : isPassing(e) ? 'busy' : code === 'newer' ? 'newer' : 'error', error: e }
      }
    })
  }

  private async run(id: ProjectId, st: { changed: boolean; by: string | null; copied: boolean }, choice?: MergeChoice): Promise<{ state: SyncState; conflicts?: TConflict[]; by?: string | null; changed?: boolean; error?: unknown }> {
    const { cloud, projects, adapter } = this.d
    let role: CloudRole | null | undefined
    for (let attempt = 0; attempt < 6; attempt++) {
      const env = await projects.open(adapter.schema, id)
      const L = env.cloud
      if (!L) return { state: 'unlinked' }
      const head = (await cloud.head([L.id]))[0]
      if (!head) return { state: 'lost' }
      if (head.deleted) return { state: 'deleted', by: head.deleted_by_name ?? null }
      const base = await this.base(L.id, L.version)
      if (!canEdit(L.role) && role === undefined) {
        // rollen følger ikke med i `head`: den som bare kan se, sjekker om redigering er gitt
        const p = await cloud.get(L.id)
        if (!p) return { state: 'lost' }
        role = p.role
        if (canEdit(role)) await projects.setCloud(id, { ...L, role: role as 'editor' })
      }
      const editable = canEdit(role === undefined ? L.role : role)
      const dirty = revOf(env) > L.syncedRev

      if (head.version !== L.version || (dirty && !editable)) {
        const p = await cloud.get<CloudSkeleton>(L.id)
        if (!p) return { state: 'lost' }
        role = p.role
        const parts = await this.partsOf(L.id, p.parts, base?.parts)
        const theirs = this.decode(p.doc, parts)
        const rev = revOf(env)
        // opplastingen lyktes, men svaret kom aldri: skyen har nettopp det vi sendte, og det er grunnlaget (ellers ble det
        // en konflikt med oss selv)
        const tried = await this.d.store.get<{ rev: number; doc: CloudSkeleton } | null>(`cloudtry:${L.id}`)
        if (tried && canEdit(p.role) && tried.rev <= rev && same(tried.doc, p.doc)) {
          await this.addMedia(L.id, theirs.media)
          await this.setBase(L.id, { version: p.version, doc: p.doc, parts }, base)
          await this.d.store.set(`cloudtry:${L.id}`, null)
          await projects.setCloud(id, link(p, tried.rev))
          continue
        }
        // `cloudbase` skrives før koblingen: avbrytes det imellom, regnes grunnlaget som manglende (aldri som feil grunnlag)
        const save = async (doc: TDoc, syncedRev: number): Promise<boolean> => {
          await this.addMedia(L.id, theirs.media)
          await this.setBase(L.id, { version: p.version, doc: p.doc, parts }, base)
          try {
            await projects.saveIfRev(adapter.schema, { ...env, name: adapter.nameOf(doc), doc }, { expectedRev: rev, cloud: link(p, syncedRev) })
            return true
          } catch (e) {
            // en annen fane lagret imellom: prøv på nytt med det nyeste
            if (isProjectConflict(e)) return false
            throw e
          }
        }
        if (!dirty || !canEdit(p.role)) {
          if (dirty) {
            // redigeringstilgangen er borte: endringene her legges i en egen, lokal kopi før skyens innhold hentes
            await this.keepCopy(L.id, env)
            st.copied = true
          }
          if (!(await save(adapter.keepLocal(theirs.doc, env.doc), rev + 1))) continue
          if (dirty) await this.d.store.set(`cloudcopy:${L.id}`, null)
          st.changed = true
          st.by = p.updated_by_name
          return { state: 'synced' }
        }
        const baseDoc = base ? this.decode(base.doc, base.parts).doc : null
        const r = adapter.merge(baseDoc, env.doc, theirs.doc, choice)
        if (r.conflicts.length && !choice) return { state: 'conflict', conflicts: r.conflicts, by: p.updated_by_name }
        // det som velges bort i skyen, tas også vare på der, så den andre kan hente det tilbake (den lokale versjonen
        // finnes uansett, så en full kvote stopper ikke valget)
        if (r.conflicts.length && choice === 'mine') await cloud.saveVersion(L.id, 'manual', 'Før sammenslåing', { keep: true }).catch(() => undefined)
        if (!(await save(adapter.keepLocal(r.doc, env.doc), L.syncedRev))) continue
        st.changed = true
        if (r.foreign) st.by = p.updated_by_name
        choice = undefined
        continue
      }

      const media = await this.mediaFor(env.doc, L.id)
      if (!dirty && !editable) return { state: 'synced' }
      const { skel, parts } = await this.encode(env.doc, media)
      // bare lokale ting er endret (versjonslisten, skisser): ingenting å laste opp
      // (`same`: databasen gir feltene i en annen rekkefølge enn vi skrev dem)
      if (base && same(skel, base.doc)) {
        if (dirty) await projects.setCloud(id, { ...L, syncedRev: revOf(env) })
        return { state: 'synced' }
      }
      const known = new Set(base?.doc.parts ?? [])
      const send = (hs: Iterable<string>) => [...hs].filter((h) => parts.has(h)).map((h) => ({ h, d: parts.get(h) as string }))
      const input = {
        id: L.id, tool: adapter.tool, name: adapter.nameOf(env.doc), folder: adapter.folderOf(env.doc), doc: skel, expectedVersion: L.version,
        autoVersion: true,
      }
      await this.d.store.set(`cloudtry:${L.id}`, { rev: revOf(env), doc: skel })
      try {
        let saved
        try {
          saved = await cloud.save({ ...input, parts: send(skel.parts.filter((h) => !known.has(h))) })
        } catch (e) {
          if (!missingParts(e).length) throw e
          saved = await cloud.save({ ...input, parts: send(parts.keys()) })
        }
        await this.addMedia(L.id, media)
        await this.setBase(L.id, { version: saved.version, doc: skel, parts: Object.fromEntries(parts) }, base)
        await projects.setCloud(id, { ...L, version: saved.version, syncedRev: revOf(env) })
        return { state: 'synced' }
      } catch (e) {
        const code = e instanceof ServiceError ? e.code : ''
        if (code === 'project_conflict') continue
        if (code !== 'forbidden') throw e
        // mistet tilgangen, eller bare lesetilgang
        const p = await cloud.get(L.id)
        if (!p) return { state: 'lost' }
        if (canEdit(p.role)) throw e
        role = p.role
      }
    }
    return { state: 'error', error: new ServiceError('project_conflict') }
  }

  /**
   * Endringene her i en egen, lokal kopi. Avbrytes synkroniseringen etterpå og kjøres på nytt, oppdateres samme kopi (til
   * brukeren selv har endret den), så det aldri blir en ny for hvert forsøk.
   */
  private async keepCopy(cloudId: string, env: ProjectEnvelope<TDoc>): Promise<void> {
    const { projects, store, adapter } = this.d
    const doc = adapter.schema.reidentify ? adapter.schema.reidentify(env.doc) : env.doc
    const name = `${env.name} (min kopi)`.slice(0, 120)
    const mark = await store.get<{ id: ProjectId; rev: number } | null>(`cloudcopy:${cloudId}`)
    if (mark) {
      const old = await projects.open(adapter.schema, mark.id).catch(() => null)
      if (old && revOf(old) === mark.rev) {
        try {
          const saved = await projects.saveIfRev(adapter.schema, { ...old, doc }, { expectedRev: mark.rev })
          await store.set(`cloudcopy:${cloudId}`, { id: saved.id, rev: revOf(saved) })
          return
        } catch (e) {
          if (!isProjectConflict(e)) throw e
        }
      }
    }
    const made = await projects.create(adapter.schema, name, doc)
    await store.set(`cloudcopy:${cloudId}`, { id: made.id, rev: revOf(made) })
  }

  /**
   * Kan prosjektet slettes på denne enheten uten at noe går tapt? Laster opp det som venter, og svarer ja bare når skyen
   * svarer og har alt.
   */
  async safeToDrop(id: ProjectId): Promise<boolean> {
    const r = await this.sync(id)
    return r.state === 'synced' && !(await this.state(id)).pending
  }

  // ---------- bilder ----------

  /** Bildene prosjektet bruker: hvilke som mangler på denne enheten, og hvilke som bare finnes her. */
  async media(id: ProjectId): Promise<{ missing: { ref: string; entry: CloudMedia | null }[]; localOnly: string[] }> {
    const env = await this.d.projects.open(this.d.adapter.schema, id)
    const idx = env.cloud ? await this.mediaFor(env.doc, env.cloud.id) : {}
    const missing: { ref: string; entry: CloudMedia | null }[] = []
    const localOnly: string[] = []
    for (const a of localRefsOf(env.doc)) {
      const ref = `m:${a}`
      const here = await this.d.assets.open(a).then(() => true, () => false)
      if (!here) missing.push({ ref, entry: idx[ref] ?? null })
      else if (!idx[ref]?.file) localOnly.push(ref)
    }
    return { missing, localOnly }
  }

  private adoptInto = async (ref: string, e: CloudMedia, blob: Blob) => {
    await this.d.assets.adopt(ref.slice(2) as AssetId, blob.type ? blob : new Blob([blob], { type: e.type }), { name: e.name })
  }

  /** Henter bilder som mangler: først fra «Dine medier» (samme innhold), så fra Fellesmappe. → antall hentet */
  async fetchMedia(id: ProjectId): Promise<number> {
    const { missing } = await this.media(id)
    if (!missing.length) return 0
    const byHash = new Map((await this.d.assets.query({ kinds: ['image'] })).map((a) => [a.content.hash as string, a.id]))
    let n = 0
    for (const { ref, entry } of missing) {
      if (!entry) continue
      const same = byHash.get(entry.hash)
      const blob = (same ? await this.d.assets.open(same).catch(() => null) : null)
        ?? (entry.file ? await this.d.download(entry.file).catch(() => null) : null)
      if (!blob) continue
      try {
        await this.adoptInto(ref, entry, blob)
        n++
      } catch {
        // filen kan ikke brukes: bildet regnes fortsatt som manglende
      }
    }
    return n
  }

  /** Kobler filer brukeren velger, til bildene som mangler (nøyaktig samme innhold). → antall koblet */
  async relink(id: ProjectId, files: readonly File[]): Promise<number> {
    const { missing } = await this.media(id)
    let n = 0
    for (const f of files) {
      const h = await sha256(f)
      for (const m of missing) {
        if (m.entry?.hash !== h) continue
        await this.adoptInto(m.ref, m.entry, f)
        n++
      }
    }
    return n
  }

  /** Laster bildene som bare finnes her, opp til Fellesmappe (brukeren har valgt det). Synkroniseres av kalleren. */
  async publishMedia(id: ProjectId, onProgress?: (done: number, total: number) => void): Promise<number> {
    const env = await this.d.projects.open(this.d.adapter.schema, id)
    const L = env.cloud
    if (!L?.churchId) throw new ServiceError('invalid')
    const { localOnly } = await this.media(id)
    const idx = await this.mediaFor(env.doc, L.id)
    // samme bilde brukt flere ganger lastes opp én gang
    const done = new Map(Object.values(idx).filter((e) => e.file).map((e) => [e.hash, e.file as string]))
    let n = 0
    for (const ref of localOnly) {
      const e = idx[ref]
      if (!e || !e.type.startsWith('image/')) continue
      const file = done.get(e.hash) ?? (await this.d.upload(await this.d.assets.open(ref.slice(2) as AssetId), e.name, L.churchId))
      done.set(e.hash, file)
      await this.addMedia(L.id, { [ref]: { ...e, file } })
      n++
      onProgress?.(n, localOnly.length)
    }
    return n
  }

  /** Lokale prosjekter med endringer som ikke er lastet opp. */
  async pending(): Promise<ProjectId[]> {
    return (await this.d.projects.list(this.d.adapter.tool)).filter((p) => p.cloud && canEdit(p.cloud.role) && revOf(p) > p.cloud.syncedRev).map((p) => p.id)
  }

  /** Den lokale konvolutten (rolle, versjon og om noe venter på opplasting). */
  async state(id: ProjectId): Promise<{ env: ProjectEnvelope<TDoc>; link: ProjectCloudLink | null; pending: boolean }> {
    const env = await this.d.projects.open(this.d.adapter.schema, id)
    return { env, link: env.cloud ?? null, pending: !!env.cloud && revOf(env) > env.cloud.syncedRev }
  }
}

export const roleCanEdit = canEdit
