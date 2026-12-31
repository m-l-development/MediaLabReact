/**
 * Klonepensel: kopierer piksler fra et sted i bildet til et annet. Kilden er bildet slik det var da strøket startet, så et
 * strøk aldri kopierer seg selv. Strøket bygges i et eget lerret, så gjennomsiktigheten er lik der strøket krysser seg selv.
 */
export interface CloneBrush { size: number; hard: number; op: number }
export interface Rect { x: number; y: number; w: number; h: number }

const mk = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) })
const ctx = (c: HTMLCanvasElement) => {
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('canvas')
  return g
}

/** Rektangelet rundt en pensel, begrenset til bildet (hele piksler). null = helt utenfor. */
export function dabRect(x: number, y: number, r: number, W: number, H: number): Rect | null {
  const x0 = Math.max(0, Math.floor(x - r - 1))
  const y0 = Math.max(0, Math.floor(y - r - 1))
  const x1 = Math.min(W, Math.ceil(x + r + 1))
  const y1 = Math.min(H, Math.ceil(y + r + 1))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}
export const union = (a: Rect | null, b: Rect): Rect => {
  if (!a) return b
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

const UNDO = 20

export class CloneSession {
  readonly canvas: HTMLCanvasElement
  private snap: HTMLCanvasElement
  private stroke: HTMLCanvasElement
  private tip: HTMLCanvasElement | null = null
  private box: Rect | null = null
  private last: { x: number; y: number } | null = null
  private off = { x: 0, y: 0 }
  private brush: CloneBrush = { size: 60, hard: 0.5, op: 1 }
  private undoList: { r: Rect; px: ImageData }[] = []

  constructor(image: HTMLCanvasElement) {
    const W = image.width
    const H = image.height
    this.canvas = mk(W, H)
    this.snap = mk(W, H)
    this.stroke = mk(W, H)
    ctx(this.canvas).drawImage(image, 0, 0)
    ctx(this.snap).drawImage(image, 0, 0)
  }

  private strokes = 0

  /** Er det noen strøk i bildet? (Angrelisten holder bare de siste.) */
  get changed(): boolean {
    return this.strokes > 0
  }

  get canUndo(): boolean {
    return this.undoList.length > 0
  }

  /** Penselspissen: full i midten, myk mot kanten. */
  private makeTip(): HTMLCanvasElement {
    const r = Math.max(0.5, this.brush.size / 2)
    const d = Math.ceil(r) * 2 + 2
    const c = mk(d, d)
    const g = ctx(c)
    const gr = g.createRadialGradient(d / 2, d / 2, 0, d / 2, d / 2, r)
    gr.addColorStop(0, '#000')
    gr.addColorStop(Math.min(0.98, Math.max(0, this.brush.hard)), '#000')
    gr.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = gr
    g.fillRect(0, 0, d, d)
    return c
  }

  begin(at: { x: number; y: number }, off: { x: number; y: number }, brush: CloneBrush): void {
    this.brush = brush
    this.off = { x: Math.round(off.x), y: Math.round(off.y) }
    this.tip = this.makeTip()
    this.box = null
    this.last = at
    this.dab(at.x, at.y)
  }

  move(p: { x: number; y: number }): void {
    const a = this.last
    if (!a) return
    const st = Math.max(1, this.brush.size * 0.12)
    const dist = Math.hypot(p.x - a.x, p.y - a.y)
    const n = Math.floor(dist / st)
    if (!n) return
    for (let i = 1; i <= n; i++) this.dab(a.x + ((p.x - a.x) * i * st) / dist, a.y + ((p.y - a.y) * i * st) / dist)
    this.last = { x: a.x + ((p.x - a.x) * n * st) / dist, y: a.y + ((p.y - a.y) * n * st) / dist }
  }

  private dab(x: number, y: number): void {
    const tip = this.tip
    if (!tip) return
    const { width: W, height: H } = this.canvas
    const r = dabRect(x, y, tip.width / 2, W, H)
    if (!r) return
    // strøkets dekning (alfa) samles; pikslene hentes fra øyeblikksbildet når området settes sammen
    ctx(this.stroke).drawImage(tip, x - tip.width / 2, y - tip.height / 2)
    this.box = union(this.box, r)
    this.compose(r)
  }

  /** Setter sammen et område: bildet før strøket med de kopierte pikslene over, etter strøkets dekning. */
  private compose(r: Rect): void {
    const t = mk(r.w, r.h)
    const tg = ctx(t)
    tg.drawImage(this.snap, -r.x + this.off.x * -1, -r.y + this.off.y * -1)
    tg.globalCompositeOperation = 'destination-in'
    tg.drawImage(this.stroke, -r.x, -r.y)
    const g = ctx(this.canvas)
    g.save()
    g.beginPath()
    g.rect(r.x, r.y, r.w, r.h)
    g.clip()
    g.clearRect(r.x, r.y, r.w, r.h)
    g.drawImage(this.snap, 0, 0)
    g.globalAlpha = this.brush.op
    g.drawImage(t, r.x, r.y)
    g.restore()
    t.width = 0
  }

  end(): void {
    const b = this.box
    this.last = null
    this.box = null
    if (!b) return
    this.strokes++
    this.undoList.push({ r: b, px: ctx(this.snap).getImageData(b.x, b.y, b.w, b.h) })
    if (this.undoList.length > UNDO) this.undoList.shift()
    this.sync(b)
    ctx(this.stroke).clearRect(b.x, b.y, b.w, b.h)
  }

  /** Øyeblikksbildet følger bildet etter et strøk eller en angring. */
  private sync(b: Rect): void {
    const g = ctx(this.snap)
    g.clearRect(b.x, b.y, b.w, b.h)
    g.drawImage(this.canvas, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h)
  }

  undo(): void {
    if (this.last) this.end()
    const u = this.undoList.pop()
    if (!u) return
    this.strokes--
    ctx(this.canvas).putImageData(u.px, u.r.x, u.r.y)
    this.sync(u.r)
  }

  /** Frigjør hjelpelerretene (Safari holder ellers på minnet). */
  free(): void {
    for (const c of [this.snap, this.stroke, this.canvas]) c.width = 0
  }
}

/** Har bildet gjennomsiktige deler? (Da må det lagres som PNG.) */
export function hasAlpha(c: HTMLCanvasElement): boolean {
  // alle pikslene, i striper: et lite hull forsvinner i en nedskalert kopi
  const g = ctx(c)
  for (let y = 0; y < c.height; y += 256) {
    const d = g.getImageData(0, y, c.width, Math.min(256, c.height - y)).data
    for (let i = 3; i < d.length; i += 4) if ((d[i] ?? 255) < 250) return true
  }
  return false
}
