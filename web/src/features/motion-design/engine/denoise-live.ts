// oxlint-disable-next-line import/default -- Vite lager adressen til den pakkede lydtråden
import workletUrl from './denoise.worklet.ts?worker&url'

/**
 * Støyfjerning i forhåndsvisningen. Et lyd- eller videoelement kobles til lydtråden første gang det trengs, og blir der
 * (nettleseren kan ikke koble det fra); uten støyfjerning går lyden urørt gjennom. Elementer kobles bare til når
 * lydmotoren faktisk går, så lyden aldri blir borte: feiler noe, spilles originalen.
 */
export class LiveDenoise {
  private ac: AudioContext | null = null
  private ready = false
  private failed = false
  private nodes = new Map<HTMLMediaElement, { src: MediaElementAudioSourceNode; node: AudioWorkletNode; gain: GainNode; v: number }>()

  /** Kalles når avspillingen starter (et trykk fra brukeren, som nettleseren krever for å slå på lyd). */
  start(): void {
    if (this.failed) return
    try {
      if (!this.ac) {
        const ac = new AudioContext()
        this.ac = ac
        if (!ac.audioWorklet) throw new Error('worklet')
        ac.audioWorklet.addModule(workletUrl).then(() => { this.ready = true }, () => { this.failed = true })
      }
      if (this.ac.state !== 'running') void this.ac.resume().catch(() => undefined)
    } catch {
      this.failed = true
    }
  }

  /**
   * Styrke (0 = av) og volum for elementet. Når det er koblet til, skrus volumet etter støyfjerningen: toning og demping
   * før den ville endret støynivået hele tiden, og eksporten gjør det i samme rekkefølge.
   */
  set(el: HTMLMediaElement, strength: number, vol: number): void {
    const hit = this.nodes.get(el)
    if (!hit) el.volume = vol
    if (hit) {
      hit.gain.gain.value = vol
      if (el.volume !== 1) el.volume = 1
      if (hit.v !== strength) {
        hit.v = strength
        hit.node.port.postMessage(strength)
      }
      return
    }
    if (!strength || this.failed) return
    if (!this.ac) this.start()
    const ac = this.ac
    if (!ac || !this.ready || ac.state !== 'running') return
    try {
      const node = new AudioWorkletNode(ac, 'ml-denoise', { outputChannelCount: [2] })
      const src = ac.createMediaElementSource(el)
      const gain = ac.createGain()
      gain.gain.value = vol
      el.volume = 1
      src.connect(node)
      node.connect(gain)
      gain.connect(ac.destination)
      if (el.dataset.m) node.port.postMessage({ file: el.dataset.m })
      node.port.postMessage(strength)
      this.nodes.set(el, { src, node, gain, v: strength })
    } catch {
      this.failed = true
    }
  }

  /** Noen elementer går gjennom lydmotoren (også med støyfjerningen av): da må den være i gang for at de skal høres. */
  get used(): boolean {
    return this.nodes.size > 0
  }

  drop(el: HTMLMediaElement): void {
    const x = this.nodes.get(el)
    if (!x) return
    x.src.disconnect()
    x.node.disconnect()
    x.gain.disconnect()
    x.node.port.postMessage(null)
    this.nodes.delete(el)
  }

  dispose(): void {
    for (const el of [...this.nodes.keys()]) this.drop(el)
    void this.ac?.close().catch(() => undefined)
    this.ac = null
    this.ready = false
  }
}
