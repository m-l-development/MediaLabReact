import { normalizeOrder, type Group, type Page, type Thread } from './model'

/**
 * Angre/gjør om på kampanjenivå (sider, grupper, rekkefølge, layout og tema) – utenfor editoren. Editoren har sin egen
 * angring (Photo). Hvert steg husker tilstanden før og hvilke sider steget endret (`touched`). Ved angring hentes bare
 * de sidene tilbake; de andre beholder dagens innhold, så endringer gjort i editoren etterpå ikke går tapt.
 */
export interface Snap { pages: Page[]; groups: Group[]; /** kampanjens røde tråd (mangler = uendret) */ thread?: Thread | null }
export interface Step {
  snap: Snap; touched: readonly string[] | 'all'; label: string
  /** S-P-07: sidene slik steget etterlot dem (referanser), så angring kan se om de er endret i editoren etterpå. */
  after?: ReadonlyMap<string, unknown>
}

export const MAX_STEPS = 40

/** Tilstanden etter angring av et steg (rent). */
export function restoreSnap(step: Step, cur: Snap): Snap {
  if (step.touched === 'all') return { ...normalizeOrder({ groups: step.snap.groups, pages: step.snap.pages }), ...('thread' in step.snap ? { thread: step.snap.thread ?? null } : {}) }
  const touched = new Set(step.touched)
  const now = new Map(cur.pages.map((p) => [p.id, p]))
  const pages = step.snap.pages.map((p) => (touched.has(p.id) ? p : (now.get(p.id) ?? p)))
  // sider som finnes nå, men ikke i steget (og som steget ikke laget): beholdes – ingenting forsvinner i stillhet
  const have = new Set(pages.map((p) => p.id))
  for (const p of cur.pages) if (!have.has(p.id) && !touched.has(p.id)) pages.push(p)
  return { ...normalizeOrder({ groups: step.snap.groups, pages }), ...('thread' in step.snap ? { thread: step.snap.thread ?? null } : {}) }
}

export class History {
  undo: Step[] = []
  redo: Step[] = []
  private max: number

  constructor(max = MAX_STEPS) {
    this.max = max
  }

  push(step: Step): void {
    this.undo.push(step)
    if (this.undo.length > this.max) this.undo.shift()
    this.redo = []
  }

  /** Angrer siste steg; null = ingenting å angre. */
  back(cur: Snap): { snap: Snap; label: string } | null {
    const s = this.undo.pop()
    if (!s) return null
    this.redo.push({ snap: cur, touched: s.touched, label: s.label })
    return { snap: restoreSnap(s, cur), label: s.label }
  }

  /** Gjør om siste angrede steg; null = ingenting å gjøre om. */
  forward(cur: Snap): { snap: Snap; label: string } | null {
    const s = this.redo.pop()
    if (!s) return null
    this.undo.push({ snap: cur, touched: s.touched, label: s.label })
    return { snap: restoreSnap(s, cur), label: s.label }
  }

  clear(): void {
    this.undo = []
    this.redo = []
  }
}
