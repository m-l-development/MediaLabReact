import { hasWebGpu } from '../../services/ai/transformers'
import { maskAdd, maskDbName, masksOf, maskTidy } from '../../infrastructure/idb/mask-db'
import { localDataWiped } from '../../infrastructure/local-user'
import type { Project } from './engine/model'
import { fromBuffer, indexAt, lacking, MASK_FPS, needed, toBlob, unpackAlpha, usesPerson, type MaskRun, type Span } from './engine/person'
import { openNet, trackPerson } from './engine/person-client'

/** Lages i biter: hver ferdig bit er lagret og synlig med en gang, og en avbrutt jobb mister høyst én bit. */
const CHUNK = 10
/** Mer video enn dette startes ikke av seg selv. */
export const AUTO_MAX = 60
/** Det samme uten WebGPU, der det tar mye lenger tid. */
const AUTO_MAX_CPU = 20
/** Så lenge etter siste endring før maskene lages. */
const WAIT = 1200

export type PersonState =
  /** Noe mangler, og jobben starter straks. */
  | { at: 'wait' }
  | { at: 'load' | 'run'; pct: number }
  /** Venter på at brukeren starter den (lang video, eller avbrutt). */
  | { at: 'ask'; secs: number }
  | { at: 'err' }

interface Deps {
  owner: () => string | null
  getBlob: (id: string) => Promise<Blob | null>
  project: () => Project | null
  onState: (s: PersonState | null) => void
}

/** Maskene for tekst bak personen: lages når de trengs, lagres på enheten og slås opp når bildet tegnes. */
export class PersonMasks {
  private d: Deps
  private runs: Record<string, MaskRun[]> = {}
  private read = new Map<string, Promise<void>>()
  private cv = new WeakMap<MaskRun, { c: HTMLCanvasElement; g: CanvasRenderingContext2D; im: ImageData; i: number }>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private job: { stop: boolean; halt: () => void; done: Promise<void> } | null = null
  /** Avbrutt av brukeren: startes ikke av seg selv igjen før noe nytt blir bedt om. */
  private held = false
  private tidied = false
  private state: PersonState | null = null

  constructor(d: Deps) {
    this.d = d
  }

  get busy(): boolean {
    return !!this.job
  }

  private set(s: PersonState | null) {
    if (JSON.stringify(s) === JSON.stringify(this.state)) return
    this.state = s
    this.d.onState(s)
  }

  /** Masken ved en tid i kilden, eller null når den ikke er laget. */
  at = (media: string, t: number): HTMLCanvasElement | null => {
    for (const r of this.runs[media] ?? []) {
      const i = indexAt(r, t)
      if (i < 0) continue
      let k = this.cv.get(r)
      if (!k) {
        const c = Object.assign(document.createElement('canvas'), { width: r.w, height: r.h })
        const g = c.getContext('2d')
        if (!g) return null
        this.cv.set(r, (k = { c, g, im: g.createImageData(r.w, r.h), i: -1 }))
      }
      if (k.i !== i) {
        unpackAlpha(r.f[i] as Uint8Array, k.im.data)
        k.g.putImageData(k.im, 0, 0)
        k.i = i
      }
      return k.c
    }
    return null
  }

  /** Maskene som er lagret fra før for filene i prosjektet. */
  private async fromDisk(media: string): Promise<void> {
    if (typeof indexedDB === 'undefined') return
    const p = this.read.get(media) ?? (async () => {
      try {
        for (const row of await masksOf(this.d.owner(), media)) {
          const r = fromBuffer(await row.blob.arrayBuffer())
          if (r) (this.runs[media] ??= []).push(r)
        }
      } catch {
        // kan ikke leses: lages på nytt
      }
    })()
    this.read.set(media, p)
    await p
  }

  private async missing(p: Project): Promise<{ media: string; s: Span }[]> {
    const want = needed(p)
    await Promise.all(Object.keys(want).map((m) => this.fromDisk(m)))
    return Object.entries(want).flatMap(([media, spans]) => lacking(spans, this.runs[media] ?? []).map((s) => ({ media, s })))
  }

  /** Prosjektet er åpnet eller endret: sjekk om noe mangler når det har vært rolig en stund. */
  changed(now = false): void {
    clearTimeout(this.timer)
    const p = this.d.project()
    if (!p || !usesPerson(p)) {
      this.cancel()
      this.held = false
      this.set(null)
      return
    }
    const want = needed(p)
    if (!this.state && Object.keys(want).some((m) => lacking(want[m] ?? [], this.runs[m] ?? []).length)) this.set({ at: 'wait' })
    this.timer = setTimeout(() => void this.check(), now ? 0 : WAIT)
  }

  private async check(): Promise<void> {
    const p = this.d.project()
    if (!p || !usesPerson(p) || this.job) return
    const lack = await this.missing(p)
    if (this.d.project() !== p || this.job) return
    const secs = Math.ceil(lack.reduce((n, x) => n + x.s.b - x.s.a, 0))
    if (!lack.length) this.set(null)
    else if (this.held || secs > (await hasWebGpu() ? AUTO_MAX : AUTO_MAX_CPU)) this.set(this.state?.at === 'err' ? this.state : { at: 'ask', secs })
    else await this.run().catch(() => undefined)
  }

  /** Lager det som mangler. Kaster «abort» når den avbrytes. */
  async run(): Promise<void> {
    if (this.job) return this.job.done
    this.held = false
    const job = { stop: false, halt: () => undefined as void, done: Promise.resolve() }
    this.job = job
    this.set({ at: 'load', pct: 0 })
    job.done = (async () => {
      const net = openNet((pct) => this.job === job && this.state?.at === 'load' && this.set({ at: 'load', pct }))
      job.halt = net.stop
      try {
        await net.load()
        for (;;) {
          const p = this.d.project()
          if (!p || job.stop) throw new Error('abort')
          const lack = (await this.missing(p)).flatMap(({ media, s }) => {
            const out: { media: string; s: Span }[] = []
            for (let a = s.a; a < s.b - 1e-6; a += CHUNK) out.push({ media, s: { a, b: Math.min(s.b, a + CHUNK) } })
            return out
          })
          if (!lack.length) return
          const all = lack.reduce((n, x) => n + Math.ceil((x.s.b - x.s.a) * MASK_FPS), 0)
          let before = 0
          for (const { media, s } of lack) {
            const blob = await this.d.getBlob(media)
            if (!blob) throw new Error('Filen mangler.')
            const image = p.media.find((m) => m.id === media)?.kind === 'image'
            const r = await trackPerson(blob, image, s, {
              net: net.run, side: net.side, aborted: () => job.stop,
              onFrame: (n) => this.job === job && this.set({ at: 'run', pct: Math.min(99, Math.floor((100 * (before + n)) / all)) }),
            })
            if (job.stop) throw new Error('abort')
            before += r.f.length
            ;(this.runs[media] ??= []).push(r)
            // uten plass på enheten virker maskene likevel til siden lukkes
            if (!localDataWiped()) await maskAdd(this.d.owner(), { media, blob: toBlob(r), at: Date.now() }).catch(() => undefined)
          }
        }
      } finally {
        net.stop()
      }
    })()
    let ok = false
    try {
      await job.done
      ok = true
    } catch (e) {
      if (this.job === job && !job.stop) this.set({ at: 'err' })
      if (!job.stop) this.held = true
      throw e
    } finally {
      if (this.job === job) this.job = null
      if (ok) {
        this.set(null)
        this.changed()
      }
    }
  }

  private cancel() {
    const j = this.job
    this.job = null
    if (!j) return
    j.stop = true
    j.halt()
  }

  /** «Avbryt». */
  stop(): void {
    this.held = true
    this.cancel()
    this.changed(true)
  }

  /** Før eksport: alt som skal ligge bak personen må være klart. */
  async ready(p: Project, o: { aborted: () => boolean; onPct: (pct: number) => void }): Promise<void> {
    if (!usesPerson(p) || !(await this.missing(p)).length) return
    const t = setInterval(() => {
      if (o.aborted()) this.stop()
      else o.onPct(this.state?.at === 'run' ? this.state.pct : 0)
    }, 300)
    try {
      await this.run()
    } catch (e) {
      if (o.aborted()) throw new Error('abort')
      throw new Error('Personen i videoen kunne ikke gjøres klar. Prøv igjen, eller legg teksten foran.', { cause: e })
    } finally {
      clearInterval(t)
    }
  }

  /** Prosjektet lukkes. */
  close(): void {
    clearTimeout(this.timer)
    this.cancel()
    this.held = false
    this.runs = {}
    this.read.clear()
    this.set(null)
  }

  /** Masker for filer som er borte, og masker eldre enn 60 dager som ikke er i bruk nå, slettes. */
  async tidy(exists: (media: string) => Promise<boolean>): Promise<void> {
    if (this.tidied || typeof indexedDB === 'undefined') return
    this.tidied = true
    try {
      const me = this.d.owner()
      if (!(await indexedDB.databases()).some((x) => x.name === maskDbName(me))) return
      const seen = new Map<string, number>()
      await maskTidy(me, (r) => { seen.set(r.media, Math.max(seen.get(r.media) ?? 0, r.at)); return false })
      const drop = new Set<string>()
      for (const [m, at] of seen) if (!this.runs[m] && (Date.now() - at > 60 * 864e5 || !(await exists(m)))) drop.add(m)
      if (drop.size) await maskTidy(me, (r) => drop.has(r.media))
    } catch {
      // prøves igjen neste gang
    }
  }
}
