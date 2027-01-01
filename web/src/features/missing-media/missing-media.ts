import { isUuid, type AssetId } from '../../domain/ids'
import type { AssetService } from '../../services/assets/asset-service'
import { sha256 } from '../../services/assets/hash'
import { ServiceError } from '../../services/errors'
import { classifyRefs, refKind, type RefKind } from '../../services/project-refs'

/**
 * ST-03: bildene et prosjekt viser til, men som ikke kan åpnes på denne enheten, og gjenkobling. Bildet legges inn igjen
 * under den ID-en prosjektet bruker (`assets.adopt`), så dokumentet ikke endres, og alle prosjekter med bildet får det tilbake.
 */

/** En bildereferanse og hvor den brukes (lagnavn, eller side og lagnavn). */
export interface MediaUse { ref: string; where: string }

export type MissingReason =
  /** Ligger ikke i nettleseren på denne enheten. */
  | 'absent'
  /** Ligger i en prosjektmappe nettleseren ikke har tilgang til nå. */
  | 'folder'
  /** Ligger i Fellesmappe, men kan ikke hentes (nett, tilgang eller slettet). */
  | 'church'
  | 'dropbox'

export interface MissingItem {
  ref: string
  kind: RefKind
  reason: MissingReason
  /** Filnavnet, når det er kjent her. */
  name: string | null
  where: string[]
  /** Kan bildet legges inn igjen under samme ID? */
  canPick: boolean
}

type Assets = Pick<AssetService, 'get' | 'open' | 'adopt' | 'setFolder' | 'addLocation'>

const idOf = (ref: string) => ref.slice(2) as AssetId

/** Bildene som ikke kan åpnes her, i rekkefølgen de brukes. `church` avgjør om en fil fra Fellesmappe kan hentes. */
export async function findMissing(uses: readonly MediaUse[], assets: Pick<Assets, 'get' | 'open'>, church?: (id: string) => boolean | Promise<boolean>): Promise<MissingItem[]> {
  const why = new Map<string, MissingReason>()
  const { missing } = await classifyRefs(uses.map((u) => u.ref), {
    local: async (id) => {
      try {
        return !!(await assets.open(id as AssetId))
      } catch (e) {
        // content_missing med en prosjektmappe: filen finnes, men nettleseren må få tilgang til mappen
        if (e instanceof ServiceError && e.code === 'content_missing' && (await assets.get(id as AssetId))?.locations.some((l) => l.type === 'project-folder')) why.set(`m:${id}`, 'folder')
        return false
      }
    },
    ...(church ? { church } : {}),
  })
  return Promise.all(missing.map(async ({ ref, kind }) => {
    const local = kind === 'local'
    const a = local ? await assets.get(idOf(ref)).catch(() => undefined) : undefined
    return {
      ref, kind,
      reason: local ? (why.get(ref) ?? 'absent') : kind === 'church' ? 'church' as const : 'dropbox' as const,
      name: a?.name ?? null,
      where: [...new Set(uses.filter((u) => u.ref === ref).map((u) => u.where))],
      canPick: local && isUuid(ref.slice(2)),
    }
  }))
}

/** `different`: bildet er kjent, og filen er en annen. Den nye ville vist seg i alle prosjekter med bildet, så brukeren må si ja. */
export type RelinkResult = 'ok' | 'different'

/** Brukeren har valgt filen til ett bestemt bilde. En annen fil enn den som mangler, tas bare med `replace`. */
export async function relinkOne(assets: Assets, item: MissingItem, file: File, replace = false): Promise<RelinkResult> {
  if (!item.canPick || !file.type.startsWith('image/')) throw new ServiceError('unsupported_type')
  const id = idOf(item.ref)
  const before = await assets.get(id).catch(() => undefined)
  // originalen ligger fortsatt i prosjektmappen, eller filen er en annen: koblingen byttes aldri uten videre
  if (before && !replace && before.content.hash !== (await sha256(file))) return 'different'
  const after = await assets.adopt(id, file, { name: item.name ?? file.name })
  // det som sto på bildet fra før, følger med: mappen i Dine medier, og andre steder den samme filen ligger
  if (before?.folder) await assets.setFolder(id, before.folder)
  if (before?.content.hash === after.content.hash) for (const l of before.locations) if (l.type !== 'local') await assets.addLocation(id, l)
  return 'ok'
}

/**
 * Mange filer på én gang: bare filer med nøyaktig samme innhold som et av bildene (SHA-256) kobles, så et annet bilde med
 * likt filnavn aldri havner på feil plass. Gir antallet bilder som kom på plass.
 */
export async function relinkMany(assets: Assets, items: readonly MissingItem[], files: readonly File[]): Promise<number> {
  const want = new Map<string, MissingItem[]>()
  for (const it of items) {
    if (!it.canPick) continue
    const hash = (await assets.get(idOf(it.ref)).catch(() => undefined))?.content.hash
    if (hash) want.set(hash, [...(want.get(hash) ?? []), it])
  }
  let n = 0
  for (const f of files) {
    if (!want.size) break
    if (!f.type.startsWith('image/')) continue
    const h = await sha256(f)
    for (const it of want.get(h) ?? []) {
      await relinkOne(assets, it, f)
      n++
    }
    want.delete(h)
  }
  return n
}

/** Referansene som er bilder (`m:`, `ch:`, `dbx:`); innebygde bilder og data-adresser kan ikke mangle. */
export const onlyRefs = (uses: readonly MediaUse[]): MediaUse[] => uses.filter((u) => refKind(u.ref) !== null)
