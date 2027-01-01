import { Denoiser } from './denoise'

/** Støyfjerning under avspilling: kjører i nettleserens lydtråd. Styrken 0 slipper lyden urørt gjennom. */
declare const sampleRate: number
declare const registerProcessor: (name: string, ctor: unknown) => void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

/** Siste støyprofil per fil: et opptak som er klippet i mange biter, spilles av mange elementer etter hverandre. */
const PROFILE = new Map<string, Denoiser>()

class DenoiseProcessor extends AudioWorkletProcessor {
  private readonly d = new Denoiser(sampleRate, 0)
  private live = true
  private readonly zero = [new Float32Array(128), new Float32Array(128)]

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<number | null | { file: string }>) => {
      if (e.data === null) this.live = false
      else if (typeof e.data === 'number') this.d.strength = e.data
      else {
        const o = PROFILE.get(e.data.file)
        if (o) this.d.adopt(o)
        PROFILE.delete(e.data.file)
        PROFILE.set(e.data.file, this.d)
        if (PROFILE.size > 8) PROFILE.delete(PROFILE.keys().next().value as string)
      }
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]
    if (!out?.[0]) return this.live
    const len = out[0].length
    const inp = inputs[0]
    const src = inp?.[0] ? [inp[0], inp[1] ?? inp[0]] : this.zero
    this.d.process(src, out, 0, len)
    return this.live
  }
}

registerProcessor('ml-denoise', DenoiseProcessor)
