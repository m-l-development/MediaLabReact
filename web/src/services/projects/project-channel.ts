import type { ToolId } from '../../domain/tool'

/**
 * Varsel mellom faner i samme nettleser når et prosjekt er lagret eller slettet (BroadcastChannel). Bare en forbedring:
 * uten BroadcastChannel (eldre nettlesere) hindrer revisjonskontrollen (`saveIfRev`) likevel at noe skrives over, og
 * fanen ser endringene når den lagrer eller blir synlig igjen.
 */
export interface ProjectChannelMsg { type: 'saved' | 'removed'; tool: ToolId; id: string; rev: number }

export interface ProjectChannel {
  /** Virker varslingen i denne nettleseren? */
  readonly live: boolean
  post(m: ProjectChannelMsg): void
  subscribe(fn: (m: ProjectChannelMsg) => void): () => void
  close(): void
}

export const PROJECT_CHANNEL = 'medialab-projects'

const isMsg = (x: unknown): x is ProjectChannelMsg => {
  const m = x as Partial<ProjectChannelMsg> | null
  return !!m && (m.type === 'saved' || m.type === 'removed') && typeof m.tool === 'string' && typeof m.id === 'string' && typeof m.rev === 'number'
}

export function createProjectChannel(name = PROJECT_CHANNEL): ProjectChannel {
  const BC = (globalThis as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel
  let ch: BroadcastChannel | null = null
  try {
    ch = BC ? new BC(name) : null
  } catch {
    ch = null
  }
  const subs = new Set<(m: ProjectChannelMsg) => void>()
  if (ch) {
    // Node (testene): kanalen skal ikke holde prosessen i live
    ;(ch as unknown as { unref?: () => void }).unref?.()
    ch.onmessage = (e: MessageEvent) => {
      if (!isMsg(e.data)) return
      for (const f of subs) f(e.data)
    }
  }
  return {
    live: !!ch,
    post(m) {
      try {
        ch?.postMessage(m)
      } catch {
        // varselet er bare en forbedring
      }
    },
    subscribe(fn) {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
    close() {
      subs.clear()
      ch?.close()
      ch = null
    },
  }
}
