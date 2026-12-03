import { same } from '../../shared/lib/merge3'
import { uid } from '../photo-design/engine/model'
import { capVersions, copyPage, EVENT_KEYS, MAX_PAGES, normalizeOrder, type Campaign, type EventInfo, type Group, type Page, type Version } from './model'

/**
 * Tre-veis sammenslåing av en kampanje (F-07), samme mønster som church_settings (shared/lib/merge3.ts): `base` er
 * kampanjen slik denne fanen sist leste eller lagret den, `mine` er tilstanden her nå, `theirs` det som faktisk er
 * lagret (en annen fane, senere en annen enhet eller skyen).
 *
 * Regler (ingenting forsvinner i stillhet):
 * - Sider og grupper slås sammen element for element på `id`. Endring på bare én side tas med.
 * - Ny side på den ene siden kommer med, på samme plass (etter samme nabo) som der den ble laget.
 * - Slettet på én side og uendret på den andre: slettes. Slettet på én side og *endret* på den andre: beholdes (`kept`).
 * - Endret ulikt begge steder: konflikt. Valget gjelder alle konfliktene:
 *   'both' (standard): deres side beholdes på plassen, min side legges inn rett etter som «… (min versjon)»;
 *   'theirs' / 'mine': den ene vinner. Det som velges bort (og felt som ikke kan beholdes begge), lagres som en egen
 *   automatisk versjon, så det kan hentes tilbake.
 * - Navn, mappe, kategori og rød tråd er enkeltverdier; feltene i arrangementsinformasjonen slås sammen hver for seg.
 * - Versjoner er uforanderlige: union på `id`, deretter grensene i `addVersion`.
 * - Rekkefølgen: min hvis bare jeg har flyttet sider, ellers deres.
 */

export type MergeChoice = 'both' | 'theirs' | 'mine'

export type Conflict =
  | { kind: 'page'; id: string; mine: Page; theirs: Page }
  | { kind: 'field'; key: string; label: string }

export interface MergeResult {
  doc: Campaign
  conflicts: Conflict[]
  /** Sider som var slettet på den ene siden, men endret på den andre, og derfor er beholdt. */
  kept: string[]
  /** Resultatet har endringer fra `theirs` (det skiller seg fra `mine`). */
  foreign: boolean
  /** Sider over grensen (MAX_PAGES): tatt vare på i en egen versjon i stedet for å forsvinne. */
  overflow: number
}

/** Skissen (`thumb`) lages på nytt i editoren og er ikke en endring. */
const pageKey = (p: Page): unknown => ({ ...p, stored: { ...p.stored, thumb: '' } })
const samePage = (a: Page | undefined, b: Page | undefined): boolean => (!a || !b ? a === b : a === b || same(pageKey(a), pageKey(b)))
const sameVal = (a: unknown, b: unknown): boolean => a === b || same(a, b)

type WithId = { id: string }

/** Felles regel for lister med id-er (sider, grupper). */
function mergeItems<T extends WithId>(
  base: readonly T[], mine: readonly T[], theirs: readonly T[], eq: (a: T | undefined, b: T | undefined) => boolean,
): { keep: Map<string, T>; conflicts: { id: string; m: T; t: T }[]; kept: string[] } {
  const B = new Map(base.map((x) => [x.id, x]))
  const M = new Map(mine.map((x) => [x.id, x]))
  const T = new Map(theirs.map((x) => [x.id, x]))
  const keep = new Map<string, T>()
  const conflicts: { id: string; m: T; t: T }[] = []
  const kept: string[] = []
  for (const id of new Set([...T.keys(), ...M.keys()])) {
    const b = B.get(id), m = M.get(id), t = T.get(id)
    if (m && t) {
      const mc = !eq(m, b), tc = !eq(t, b)
      if (mc && tc && !eq(m, t)) conflicts.push({ id, m, t })
      keep.set(id, mc && !tc ? m : t)
    } else if (t) {
      // ikke her: ny hos dem, eller slettet her
      if (!b) keep.set(id, t)
      else if (!eq(t, b)) {
        keep.set(id, t)
        kept.push(id)
      }
    } else if (m) {
      // ikke hos dem: ny her, eller slettet hos dem
      if (!b) keep.set(id, m)
      else if (!eq(m, b)) {
        keep.set(id, m)
        kept.push(id)
      }
    }
  }
  return { keep, conflicts, kept }
}

/**
 * Rekkefølgen: felles elementer i min rekkefølge hvis bare jeg har endret den, ellers deres. Elementer som bare finnes på
 * én side, settes inn etter nærmeste forgjenger i listen de kom fra (så en kopi havner rett etter originalen).
 */
function mergeOrder(base: readonly WithId[], mine: readonly WithId[], theirs: readonly WithId[], keep: ReadonlySet<string>): string[] {
  const inAll = new Set(base.map((x) => x.id).filter((id) => mine.some((x) => x.id === id) && theirs.some((x) => x.id === id)))
  const order = (l: readonly WithId[]) => l.map((x) => x.id).filter((id) => inAll.has(id)).join('\n')
  const mineFirst = order(mine) !== order(base) && order(theirs) === order(base)
  const [first, second] = mineFirst ? [mine, theirs] : [theirs, mine]
  const out = first.map((x) => x.id).filter((id) => keep.has(id))
  const has = new Set(out)
  for (const src of [second, first]) {
    src.forEach((x, i) => {
      if (!keep.has(x.id) || has.has(x.id)) return
      let j = i - 1
      while (j >= 0 && !has.has((src[j] as WithId).id)) j--
      const at = j < 0 ? 0 : out.indexOf((src[j] as WithId).id) + 1
      out.splice(at, 0, x.id)
      has.add(x.id)
    })
  }
  return out
}

/** Union av versjonene (på id), i tidsrekkefølge, med samme grenser som `addVersion`. */
export function mergeVersions(...lists: readonly (readonly Version[])[]): Version[] {
  const byId = new Map<string, Version>()
  for (const l of lists) for (const v of l) if (!byId.has(v.id)) byId.set(v.id, v)
  return capVersions([...byId.values()].sort((a, b) => a.at - b.at))
}

/**
 * En beskyttet versjon av en tilstand (det som velges bort i en konflikt): teller ikke i grensene for automatiske og
 * manuelle versjoner og skyves aldri ut. `draft` = uløst konflikt (mine endringer før valget).
 */
export function snapshot(c: Pick<Campaign, 'event' | 'groups' | 'pages' | 'thread'>, name: string, at: number, draft = false): Version {
  return { id: uid('v'), at, name, kind: 'auto', keep: true, ...(draft ? { draft: true } : {}), event: { ...c.event }, groups: structuredClone(c.groups), pages: structuredClone(c.pages).map((p) => ({ ...p, stored: { ...p.stored, thumb: '' } })), ...(c.thread ? { thread: { ...c.thread } } : {}) }
}

/**
 * Hva «Ta inn endringene mine» fra en uløst konflikt vil gjøre (F-07/F-08), før noe endres:
 * - Med grunnlaget (sidene før konflikten, `base`): tre-veis sammenslåing med samme regler som i dialogen. Sider bare
 *   jeg endret, tas inn; sider bare den andre fanen endret eller slettet, røres ikke; samme side endret begge steder gir
 *   «(min versjon)» rett etter. En side den andre fanen slettet, men som jeg endret, kommer i `revived`.
 * - Uten grunnlag (eldre uløste konflikter): to-veis. En side som ikke finnes nå, kan være ny her eller slettet i den
 *   andre fanen; alle slike kommer i `revived` (`ambiguous`).
 * Brukeren ser `revived` og velger hvilke som tas med (`applyDraftPlan`). Ingenting fjernes fra kampanjen.
 */
export interface DraftPlan { pages: Page[]; groups: Group[]; added: string[]; copies: string[]; revived: string[]; ambiguous: boolean }

export function planDraft(c: Campaign, mine: readonly Page[], base: readonly Page[] | null, mineGroups: readonly Group[] = []): DraftPlan {
  const have = new Set(c.pages.map((p) => p.id))
  let pages: Page[]
  const copies: string[] = []
  let revived: string[] = []
  const added: string[] = []
  if (base) {
    const r = mergeCampaign({ ...c, pages: [...base] }, { ...c, pages: [...mine] }, c, 'both')
    pages = r.doc.pages
    for (const x of r.conflicts) if (x.kind === 'page') {
      const i = pages.findIndex((p) => p.id === x.id)
      const cp = pages[i + 1]
      if (cp) copies.push(cp.id)
    }
    const inBase = new Set(base.map((p) => p.id))
    revived = pages.filter((p) => !have.has(p.id) && inBase.has(p.id)).map((p) => p.id)
    for (const p of pages) if (!have.has(p.id) && !inBase.has(p.id) && !copies.includes(p.id)) added.push(p.id)
  } else {
    pages = [...c.pages]
    mine.forEach((p, i) => {
      const at = pages.findIndex((q) => q.id === p.id)
      if (at >= 0) {
        if (samePage(pages[at], p)) return
        const cp = copyPage(p, `${p.name} (min versjon)`)
        pages.splice(at + 1, 0, cp)
        copies.push(cp.id)
      } else {
        let j = i - 1
        while (j >= 0 && !pages.some((q) => q.id === (mine[j] as Page).id)) j--
        const after = j < 0 ? -1 : pages.findIndex((q) => q.id === (mine[j] as Page).id)
        pages.splice(after + 1, 0, p)
        revived.push(p.id)
      }
    })
  }
  const gids = new Set(c.groups.map((g) => g.id))
  const groups = [...c.groups, ...mineGroups.filter((g) => !gids.has(g.id) && pages.some((p) => p.groupId === g.id))]
  return { pages, groups, added, copies, revived, ambiguous: !base }
}

/** Utfører planen: sidene i `revived` som ikke er valgt, utelates. Versjonen blir en vanlig beskyttet versjon. */
export function applyDraftPlan(c: Campaign, versionId: string, plan: DraftPlan, revive: ReadonlySet<string>): Campaign {
  const pages = plan.pages.filter((p) => !plan.revived.includes(p.id) || revive.has(p.id))
  return normalizeOrder(settleDrafts({ ...c, groups: plan.groups, pages: pages.slice(0, MAX_PAGES) }, new Set([versionId])))
}

/** Fjerner merket «uløst» fra versjonene (beskyttelsen beholdes). */
export function settleDrafts(c: Campaign, ids?: ReadonlySet<string>): Campaign {
  if (!c.versions.some((v) => v.draft && (!ids || ids.has(v.id)))) return c
  return { ...c, versions: c.versions.map((v) => {
    if (!v.draft || (ids && !ids.has(v.id))) return v
    const { draft: _d, ...rest } = v
    return rest
  }) }
}

const SCALARS = ['name', 'folder', 'cat', 'thread'] as const
const FIELD_LABEL: Record<string, string> = { name: 'Kampanjens navn', folder: 'Mappe', cat: 'Kategori', thread: 'Rød tråd' }

export function mergeCampaign(base: Campaign, mine: Campaign, theirs: Campaign, choice: MergeChoice = 'both', now = Date.now()): MergeResult {
  const conflicts: Conflict[] = []
  const pick = <T>(m: T, t: T): T => (choice === 'theirs' ? t : m)

  // enkeltverdier
  const scal: Partial<Pick<Campaign, (typeof SCALARS)[number]>> = {}
  for (const k of SCALARS) {
    const b = base[k], m = mine[k], t = theirs[k]
    const mc = !sameVal(m ?? null, b ?? null), tc = !sameVal(t ?? null, b ?? null)
    let v: unknown = t
    if (mc && !tc) v = m
    else if (mc && tc && !sameVal(m ?? null, t ?? null)) {
      conflicts.push({ kind: 'field', key: k, label: FIELD_LABEL[k] as string })
      v = pick<unknown>(m, t)
    }
    ;(scal as Record<string, unknown>)[k] = v
  }
  const event = { ...theirs.event } as EventInfo
  for (const k of EVENT_KEYS) {
    if (k === 'when') continue
    const b = base.event[k], m = mine.event[k], t = theirs.event[k]
    const mc = m !== b, tc = t !== b
    if (mc && !tc) event[k] = m
    else if (mc && tc && m !== t) {
      conflicts.push({ kind: 'field', key: `event.${k}`, label: `event.${k}` })
      event[k] = pick(m, t)
    }
  }

  // sider
  const P = mergeItems(base.pages, mine.pages, theirs.pages, samePage)
  const pageOrder = mergeOrder(base.pages, mine.pages, theirs.pages, new Set(P.keep.keys()))
  const copies = new Map<string, Page>()
  for (const c of P.conflicts) {
    conflicts.push({ kind: 'page', id: c.id, mine: c.m, theirs: c.t })
    if (choice === 'mine') P.keep.set(c.id, c.m)
    else if (choice === 'theirs') P.keep.set(c.id, c.t)
    else {
      P.keep.set(c.id, c.t)
      copies.set(c.id, copyPage(c.m, `${c.m.name} (min versjon)`))
    }
  }
  const pages: Page[] = []
  for (const id of pageOrder) {
    pages.push(P.keep.get(id) as Page)
    const cp = copies.get(id)
    if (cp) pages.push(cp)
  }

  // grupper (en gruppe en side fortsatt står i, slettes aldri)
  const G = mergeItems(base.groups, mine.groups, theirs.groups, (a, b) => (!a || !b ? a === b : sameVal(a, b)))
  for (const c of G.conflicts) {
    conflicts.push({ kind: 'field', key: `group:${c.id}`, label: c.m.name })
    G.keep.set(c.id, pick(c.m, c.t))
  }
  const used = new Set(pages.map((p) => p.groupId).filter((x): x is string => !!x))
  const allGroups = new Map<string, Group>([...base.groups, ...theirs.groups, ...mine.groups].map((g) => [g.id, g]))
  for (const id of used) if (!G.keep.has(id) && allGroups.has(id)) G.keep.set(id, (mine.groups.find((g) => g.id === id) ?? theirs.groups.find((g) => g.id === id) ?? allGroups.get(id)) as Group)
  const groups = mergeOrder(base.groups, mine.groups, theirs.groups, new Set(G.keep.keys())).map((id) => G.keep.get(id) as Group)
  for (const id of G.keep.keys()) if (!groups.some((g) => g.id === id)) groups.push(G.keep.get(id) as Group)

  // det som velges bort i en konflikt, tas vare på som en versjon
  const extra: Version[] = []
  const fieldConflicts = conflicts.some((c) => c.kind === 'field')
  if (conflicts.length && choice === 'theirs') extra.push(snapshot(mine, 'Mine endringer (før «Bruk deres»)', now))
  if ((conflicts.length && choice === 'mine') || (fieldConflicts && choice === 'both')) extra.push(snapshot(theirs, 'Endringer fra en annen fane (før sammenslåing)', now))

  let doc: Campaign = normalizeOrder({
    ...theirs,
    ...scal,
    thread: scal.thread ?? null,
    event,
    groups: groups.length ? groups : theirs.groups,
    pages,
    versions: mergeVersions(theirs.versions, mine.versions, extra),
    rev: Math.max(mine.rev, theirs.rev) + 1,
    updated: now,
  })
  let overflow = 0
  if (doc.pages.length > MAX_PAGES) {
    overflow = doc.pages.length - MAX_PAGES
    const all = snapshot(doc, `Alle ${doc.pages.length} sider fra sammenslåingen`, now)
    doc = { ...doc, pages: doc.pages.slice(0, MAX_PAGES), versions: mergeVersions(doc.versions, [all]) }
  }
  if (!doc.thread) delete doc.thread

  const foreign = doc.pages.length !== mine.pages.length || doc.pages.some((p, i) => p !== mine.pages[i])
    || doc.groups.length !== mine.groups.length || doc.groups.some((g, i) => g !== mine.groups[i])
    || SCALARS.some((k) => !sameVal(doc[k] ?? null, mine[k] ?? null)) || !sameVal(doc.event, mine.event)
  return { doc, conflicts, kept: [...P.kept], foreign, overflow }
}
