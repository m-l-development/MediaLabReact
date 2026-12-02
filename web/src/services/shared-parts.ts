import { ServiceError } from './errors'
import type { ChurchSettingsService } from './shared-setup'

/**
 * Delte maler fordelt på flere oppsett (plan 8, L6): én rad i `church_settings` har høyst 512 kB. Når listen i et
 * område (scope) ville blitt større enn ~480 kB, fortsetter den i `<scope>-2`, `<scope>-3` … (databasen tillater bare
 * ett kolon i scope, derfor bindestrek). Hver del er `{ tpls: [...] }` som før, så eksisterende data i første del
 * virker uendret, uten migrering.
 *
 * - Lesing: alle delene som finnes, slått sammen i rekkefølge (dubletter etter id: første vinner).
 * - Skriving: et element blir i delen det ligger i (hvis det fortsatt får plass); nye elementer havner i første del
 *   med plass. Bare delene som endres, lagres (hver med sin egen versjon).
 */
export const PART_LIMIT = 480_000
/** Høyst så mange deler leses (vern mot løkker). */
export const MAX_PARTS = 20

/** Scope for del nr. `i` (0 = grunnområdet, slik det alltid har vært). */
export const partScope = (base: string, i: number): string => (i === 0 ? base : `${base}-${i + 1}`)

const enc = new TextEncoder()
/** Størrelsen databasen måler (UTF-8 av JSON). */
export const partBytes = (items: readonly unknown[]): number => enc.encode(JSON.stringify({ tpls: items })).length

const keyOf = (x: unknown): string => {
  const id = (x as { id?: unknown } | null)?.id
  return typeof id === 'string' ? 'id:' + id : 'json:' + JSON.stringify(x)
}

/** Alle delene som én liste (rekkefølgen beholdes, dubletter etter id fjernes). */
export function mergeParts<T>(parts: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  parts.forEach((p) => p.forEach((x) => {
    const k = keyOf(x)
    if (seen.has(k)) return
    seen.add(k)
    out.push(x)
  }))
  return out
}

/**
 * Fordeler `next` (hele den nye listen) på delene. Elementer som allerede ligger i en del, blir der så lenge delen
 * holder seg under grensen; ellers (og for nye elementer) brukes første del med plass, eller en ny del bakerst.
 * → nye lister per del (minst like mange deler som før; tomme deler beholdes så de kan brukes igjen).
 */
export function planParts<T>(cur: readonly (readonly T[])[], all: readonly T[], limit = PART_LIMIT, size: (items: readonly T[]) => number = partBytes): T[][] {
  const next = mergeParts([all])
  const home = new Map<string, number>()
  cur.forEach((p, pi) => p.forEach((x) => {
    const k = keyOf(x)
    if (!home.has(k)) home.set(k, pi)
  }))
  const out: T[][] = cur.map(() => [])
  if (!out.length) out.push([])
  const homeless: T[] = []
  const nextKeys = next.map(keyOf)
  // først: elementene som har en del fra før, i samme rekkefølge som i `next`
  next.forEach((x, i) => {
    const pi = home.get(nextKeys[i] as string)
    if (pi === undefined) return homeless.push(x)
    const part = out[pi] as T[]
    if (part.length && size([...part, x]) > limit) homeless.push(x)
    else part.push(x)
  })
  // så: nye (eller flyttede) elementer i første del med plass
  for (const x of homeless) {
    let placed = false
    for (const part of out) {
      if (part.length && size([...part, x]) > limit) continue
      part.push(x)
      placed = true
      break
    }
    if (!placed) out.push([x])
  }
  return out
}

type Settings = Pick<ChurchSettingsService, 'get' | 'save'>
interface Part<T> { scope: string; version: number; items: T[] }

const itemsOf = <T>(data: unknown): T[] => {
  const l = (data as { tpls?: unknown } | null)?.tpls
  return Array.isArray(l) ? (l as T[]) : []
}

/** Leser grunnområdet og alle påfølgende deler som finnes (stopper ved første som mangler). */
export async function readParts<T>(svc: Settings, church: string, base: string): Promise<Part<T>[]> {
  const out: Part<T>[] = []
  for (let i = 0; i < MAX_PARTS; i++) {
    const scope = partScope(base, i)
    const r = await svc.get(church, scope)
    if (!r) {
      // grunnområdet kan mangle (ingen delte maler ennå): da finnes heller ingen flere deler
      if (i === 0) out.push({ scope, version: 0, items: [] })
      break
    }
    out.push({ scope, version: r.version, items: itemsOf<T>(r.data) })
  }
  return out
}

/** Hele listen fra alle deler. */
export async function listParted<T>(svc: Settings, church: string, base: string): Promise<T[]> {
  return mergeParts((await readParts<T>(svc, church, base)).map((p) => p.items))
}

const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && JSON.stringify(a) === JSON.stringify(b)

/**
 * fn(hele listen) → ny liste, fordelt på delene og lagret med versjonskontroll per del. Ved `settings_conflict`
 * (noen andre lagret samtidig) leses alt på nytt og fn kjøres igjen (opptil 4 forsøk).
 * Nye deler skrives før delene elementer flyttes ut av, så et element aldri forsvinner underveis.
 */
export async function mutateParted<T>(svc: Settings, church: string, base: string, fn: (l: T[]) => T[], limit = PART_LIMIT): Promise<T[]> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = await readParts<T>(svc, church, base)
    const cur = parts.map((p) => p.items)
    const next = fn(mergeParts(cur))
    const plan = planParts(cur, next, limit)
    // rekkefølge: deler som får flere elementer først (nye/innflyttede), så deler som krymper
    const order = plan.map((items, i) => ({ i, items, grow: items.length - (cur[i]?.length ?? 0) })).sort((a, b) => b.grow - a.grow || a.i - b.i)
    try {
      for (const { i, items } of order) {
        const p = parts[i]
        if (p && same(p.items, items)) continue
        await svc.save(church, p?.scope ?? partScope(base, i), { tpls: items }, p?.version ?? 0)
      }
      return mergeParts(plan)
    } catch (e) {
      if (!(e instanceof ServiceError) || e.code !== 'settings_conflict') throw e
    }
  }
  throw new Error('conflict')
}
