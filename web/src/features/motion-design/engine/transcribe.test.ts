import { describe, expect, it } from 'vitest'
import { asr, asrChunks } from './transcribe'

describe('Undertekster med AI: fremdrift', () => {
  it('antall biter er det samme som Whisper-kjøringen deler lyden i', () => {
    const loop = (len: number) => {
      let n = 0
      for (let at = 0; ; at += 320_000) { n++; if (at + 480_000 >= len) return n }
    }
    for (const s of [1, 29.9, 30, 30.1, 50, 50.1, 95, 600]) expect(asrChunks(s * 16000)).toBe(loop(s * 16000))
  })
  it('viser prosent etter hver bit', async () => {
    const seen: number[] = []
    const pipe = async () => async (_a: Float32Array, o: { streamer: { end(): void } }) => { o.streamer.end(); o.streamer.end(); return { chunks: [] } }
    await asr(pipe as unknown as Parameters<typeof asr>[0], new Float32Array(16000 * 50), 'norwegian', 'm', () => undefined, (p) => seen.push(p), false)
    expect(seen).toEqual([0, 50, 100])
  })
})
