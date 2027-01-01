/**
 * Venting på video- og lydkoderen i eksporten. Koderen kan slutte å svare uten å melde feil (sett i Safari på iOS). En
 * vanlig venteløkke står da for alltid, og «Avbryt» virker ikke. Her stoppes ventingen av avbrudd, av feil fra
 * koderen, og når koderen ikke har gjort noe på lenge.
 */
export const ENCODER_STALL_MS = 45000
export const ENCODER_STALLED = 'Enheten klarte ikke å lage videoen, fordi videokoderen sluttet å svare. Lukk andre faner og apper, og prøv igjen.'

interface Coder {
  readonly encodeQueueSize: number
  flush(): Promise<void>
}

export interface EncoderWatch {
  aborted: () => boolean
  /** Feilen koderen har meldt, ellers null. */
  error: () => unknown
  /** Antall ferdige biter så langt. Øker tallet, arbeider koderen. */
  done: () => number
  stallMs?: number
}

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)))

async function waitFor(enc: Coder, ready: () => boolean, w: EncoderWatch, pause: number): Promise<void> {
  const limit = w.stallMs ?? ENCODER_STALL_MS
  let queue = enc.encodeQueueSize
  let out = w.done()
  let idle = 0
  let last = performance.now()
  for (;;) {
    if (w.aborted()) throw new Error('abort')
    const err = w.error()
    if (err) throw asError(err)
    if (ready()) return
    await new Promise((r) => setTimeout(r, pause))
    const now = performance.now()
    if (enc.encodeQueueSize !== queue || w.done() !== out) {
      queue = enc.encodeQueueSize
      out = w.done()
      idle = 0
    } else {
      // tid der siden lå i bakgrunnen og sto stille, teller ikke som at koderen har stoppet
      idle += Math.min(now - last, 1000)
    }
    last = now
    if (idle > limit) throw new Error(ENCODER_STALLED)
  }
}

/** Venter til køen har høyst `max` bilder igjen. */
export function drainEncoder(enc: Coder, max: number, w: EncoderWatch): Promise<void> {
  return enc.encodeQueueSize > max ? waitFor(enc, () => enc.encodeQueueSize <= max, w, 2) : Promise.resolve()
}

/** `flush()` som kan avbrytes, og som gir opp når koderen ikke svarer. */
export async function flushEncoder(enc: Coder, w: EncoderWatch): Promise<void> {
  let ended = false
  let failed: unknown = null
  const flushed = enc.flush().then(() => { ended = true }, (e: unknown) => { failed = e ?? new Error('flush') })
  await Promise.race([flushed, waitFor(enc, () => ended || failed !== null, w, 20)])
  const err = w.error() ?? failed
  if (err) throw asError(err)
}
