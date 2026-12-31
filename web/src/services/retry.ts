import { ServiceError } from './errors'

/** Forbigående feil: nettet falt ut, databasen eller serveren hadde for mye å gjøre. */
const PASSING = new Set(['network', 'overloaded', 'unavailable', 'upstream_timeout', 'http_502', 'http_503', 'http_504'])
export const isPassing = (e: unknown): boolean => e instanceof ServiceError && PASSING.has(e.code)

/**
 * Prøver et LESENDE kall på nytt ved forbigående feil. Ventetiden øker og er litt tilfeldig, så mange faner som feilet
 * samtidig, ikke kommer tilbake på samme tidspunkt. Brukes aldri på kall som lagrer, sender eller sletter noe.
 */
export async function retryRead<T>(fn: () => Promise<T>, tries = 3, base = 300, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (i >= tries || !isPassing(e) || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw e
      await sleep(base * 2 ** (i - 1) * (0.5 + Math.random()))
    }
  }
}
