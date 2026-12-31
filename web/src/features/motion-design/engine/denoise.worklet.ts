import { Denoiser } from './denoise'

/** Støyfjerning under avspilling: kjører i nettleserens lydtråd. Styrken 0 slipper lyden urørt gjennom. */
declare const sampleRate: number
declare const registerProcessor: (name: string, ctor: unknown) => void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

class DenoiseProcessor extends AudioWorkletProcessor {
  private readonly d = new Denoiser(sampleRate, 0)
  private live = true
  private readonly zero = [new Float32Array(128), new Float32Array(128)]

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<number | null>) => {
      if (e.data === null) this.live = false
      else this.d.strength = e.data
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
