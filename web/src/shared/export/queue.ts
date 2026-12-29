import { createStore, type Store } from '../lib/store'
import { no } from '../i18n/messages'
import { EncodeError } from './encode'

/**
 * Eksportkø: tunge eksportjobber kjøres én om gangen (store lerreter i minnet samtidig gir tomme bilder og krasj i
 * Safari/iOS). Hver jobb har status, fremdrift, avbryt og nytt forsøk; en jobb som feiler, prøves automatisk én gang
 * til. Køen er en liten observerbar verdi (shared/lib/store), som ExportQueuePanel viser.
 */

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'canceled'

export interface ExportJob {
  id: string
  /** Filnavnet jobben lager. */
  name: string
  /** Format som vises (PNG, JPG, WebP, TIFF, ZIP …). */
  format: string
  status: JobStatus
  /** 0–1. */
  progress: number
  /** Forklaring på norsk når jobben feilet. */
  error?: string
  result?: Blob
  /** Antall forsøk så langt. */
  attempts: number
  /** Formatet ble byttet underveis (WebP → PNG); vises i panelet. */
  note?: string
}

export interface JobContext {
  signal: AbortSignal
  progress(p: number): void
  /** Legger en merknad på jobben (f.eks. at WebP ble PNG). */
  note(text: string): void
  /** Nytt filnavn (f.eks. .png når WebP ikke støttes). */
  rename(name: string): void
}

/** Lager filen. null = kunne ikke lages (regnes som feil). */
export type JobTask = (ctx: JobContext) => Promise<Blob | null>

export interface JobSpec {
  name: string
  format: string
  task: JobTask
}

export interface ExportQueue {
  readonly store: Store<ExportJob[]>
  /** Legger jobben i køen og gir id-en. */
  add(spec: JobSpec): string
  /** Legger jobben i køen og venter på filen (avvises ved feil eller avbrudd). */
  run(spec: JobSpec): Promise<Blob>
  cancel(id: string): void
  /** Nytt forsøk på en jobb som feilet eller ble avbrutt. */
  retry(id: string): void
  remove(id: string): void
  /** Fjerner ferdige, feilede og avbrutte jobber. */
  clearFinished(): void
}

export const CANCELED_MSG = no['export.err.canceled']
export const GENERIC_MSG = no['export.err.generic']
export const MEMORY_MSG = no['export.err.memory']

/** Forklaring brukeren forstår, uansett hva som feilet. */
export function errorMessage(e: unknown): string {
  if (e instanceof DOMException && e.name === 'AbortError') return CANCELED_MSG
  if (e instanceof EncodeError) return e.kind === 'memory' ? MEMORY_MSG : e.message
  if (e instanceof RangeError) return MEMORY_MSG // «Array buffer allocation failed» o.l.
  if (e instanceof ExportJobError) return e.message
  return GENERIC_MSG
}

/** Feil med en ferdig norsk forklaring (vises som den er). */
export class ExportJobError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExportJobError'
  }
}

export interface QueueOptions {
  /** Automatiske nye forsøk ved feil (standard 1). */
  autoRetry?: number
  /** Hvor mange ferdige jobber som beholdes i listen (standard 8). */
  keep?: number
  /** Ferdige jobber uten merknad tas ut av listen etter så mange ms (standard 8000; 0 = aldri). */
  doneTtl?: number
}

interface Live {
  spec: JobSpec
  ctl: AbortController | null
  waiters: { ok: (b: Blob) => void; fail: (e: unknown) => void }[]
}

export function createExportQueue(opt: QueueOptions = {}): ExportQueue {
  const autoRetry = opt.autoRetry ?? 1
  const keep = opt.keep ?? 8
  const doneTtl = opt.doneTtl ?? 8000
  const store = createStore<ExportJob[]>([])
  const live = new Map<string, Live>()
  let seq = 0
  let running: string | null = null
  const drop = new Set<string>()

  const patch = (id: string, p: Partial<ExportJob>) => store.set((l) => l.map((j) => (j.id === id ? { ...j, ...p } : j)))
  const get = (id: string) => store.get().find((j) => j.id === id)

  const settle = (id: string, ok: boolean, v: Blob | unknown) => {
    const L = live.get(id)
    if (!L) return
    const w = L.waiters
    L.waiters = []
    for (const x of w) {
      if (ok) x.ok(v as Blob)
      else x.fail(v)
    }
  }

  /** Gamle ferdige jobber ryddes bort (filene holder på minne). */
  const trim = () => {
    const done = store.get().filter((j) => j.status === 'done' || j.status === 'error' || j.status === 'canceled')
    const old = new Set(done.slice(0, Math.max(0, done.length - keep)).map((j) => j.id))
    if (!old.size) return
    for (const id of old) live.delete(id)
    store.set((l) => l.filter((j) => !old.has(j.id)))
  }

  const pump = () => {
    if (running) return
    const next = store.get().find((j) => j.status === 'queued')
    if (!next) return
    void exec(next.id)
  }

  const exec = async (id: string) => {
    const L = live.get(id)
    if (!L) return
    running = id
    const ctl = new AbortController()
    L.ctl = ctl
    const ctx: JobContext = {
      signal: ctl.signal,
      progress: (p) => {
        if (!ctl.signal.aborted) patch(id, { progress: Math.max(0, Math.min(1, p)) })
      },
      note: (text) => patch(id, { note: text }),
      rename: (name) => patch(id, { name }),
    }
    let auto = autoRetry
    try {
      for (;;) {
        patch(id, { status: 'running', progress: 0, attempts: (get(id)?.attempts ?? 0) + 1 })
        try {
          const b = await L.spec.task(ctx)
          if (ctl.signal.aborted) throw new DOMException('Avbrutt', 'AbortError')
          if (!b) throw new EncodeError('memory', MEMORY_MSG)
          patch(id, { status: 'done', progress: 1, result: b })
          settle(id, true, b)
          if (doneTtl > 0 && !get(id)?.note) {
            setTimeout(() => {
              if (get(id)?.status !== 'done') return
              live.delete(id)
              store.set((l) => l.filter((x) => x.id !== id))
            }, doneTtl)
          }
          break
        } catch (e) {
          if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) {
            patch(id, { status: 'canceled', error: CANCELED_MSG })
            settle(id, false, new DOMException('Avbrutt', 'AbortError'))
            break
          }
          if (auto-- > 0) {
            // automatisk nytt forsøk; la nettleseren rydde minnet først
            await new Promise((r) => setTimeout(r, 50))
            if (!ctl.signal.aborted) continue
          }
          patch(id, { status: 'error', error: errorMessage(e) })
          settle(id, false, e)
          break
        }
      }
    } finally {
      L.ctl = null
      running = null
      if (drop.delete(id)) {
        live.delete(id)
        store.set((l) => l.filter((x) => x.id !== id))
      }
      trim()
      pump()
    }
  }

  const enqueue = (spec: JobSpec, waiters: Live['waiters']): string => {
    seq += 1
    const id = 'x' + seq
    // venteren registreres før jobben kan starte
    live.set(id, { spec, ctl: null, waiters })
    store.set((l) => [...l, { id, name: spec.name, format: spec.format, status: 'queued', progress: 0, attempts: 0 }])
    pump()
    return id
  }

  function cancel(id: string): void {
    const j = get(id)
    const L = live.get(id)
    if (!j || !L) return
    if (j.status === 'queued') {
      patch(id, { status: 'canceled', error: CANCELED_MSG })
      settle(id, false, new DOMException('Avbrutt', 'AbortError'))
    } else if (j.status === 'running') {
      // jobben står som avbrutt med en gang; køen går videre først når den faktisk har stoppet (minnet)
      L.ctl?.abort()
      patch(id, { status: 'canceled', error: CANCELED_MSG })
    }
  }

  return {
    store,
    add: (spec) => enqueue(spec, []),
    run: (spec) => new Promise<Blob>((ok, fail) => void enqueue(spec, [{ ok, fail }])),
    cancel,
    retry(id) {
      const j = get(id)
      if (!j || !live.has(id) || running === id || (j.status !== 'error' && j.status !== 'canceled')) return
      store.set((l) => l.map((x) => (x.id === id ? { id: x.id, name: x.name, format: x.format, attempts: x.attempts, status: 'queued', progress: 0 } : x)))
      pump()
    },
    remove(id) {
      const j = get(id)
      if (!j) return
      if (j.status === 'running' || j.status === 'queued') cancel(id)
      if (running === id) {
        drop.add(id) // fjernes når den faktisk har stoppet
        return
      }
      live.delete(id)
      store.set((l) => l.filter((x) => x.id !== id))
    },
    clearFinished() {
      const fin = new Set(store.get().filter((j) => j.status === 'done' || j.status === 'error' || j.status === 'canceled').map((j) => j.id))
      for (const id of fin) live.delete(id)
      store.set((l) => l.filter((j) => !fin.has(j.id)))
    },
  }
}

/** Køen som verktøyene deler (én tung eksport om gangen i hele appen). */
export const exportQueue = createExportQueue()
