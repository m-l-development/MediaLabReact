import { dialogs } from '../../shared/ui/dialogs'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useStageNav } from '../../shared/lib/useStageNav'
import { CloneSession } from '../../shared/paint/clone'
import o from './CloneDialog.module.css'
import type { PhotoController } from './controller'
import s from './PhotoDesign.module.css'
import { useTx } from './texts'
import { Range } from './Ui'

type Pt = { x: number; y: number }

/** Klonepensel: velg et sted å kopiere fra (Alt + klikk eller «Velg kilde»), og mal over det som skal dekkes. */
export function CloneDialog({ c, image, busy }: { c: PhotoController; image: HTMLCanvasElement; busy: boolean }) {
  const tx = useTx()
  const ses = useMemo(() => {
    const x = new CloneSession(image)
    x.canvas.className = o.cv ?? ''
    return x
  }, [image])
  // lerretene er like store som bildet: frigjøres når dialogen er lukket (ikke ved en ren ny montering)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      setTimeout(() => { if (!alive.current) ses.free() }, 0)
    }
  }, [ses])
  /** Noe er endret i bildet, også når de eldste strøkene ikke lenger kan angres. */
  const [changed, setChanged] = useState(false)
  const W = image.width
  const H = image.height
  const stage = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(0.2)
  const [zoom, setZoom] = useState(1)
  const [size, setSize] = useState(() => Math.max(8, Math.round(Math.max(W, H) / 18)))
  const [hard, setHard] = useState(0.4)
  const [op, setOp] = useState(1)
  const [picking, setPicking] = useState(true)
  const [src, setSrc] = useState<Pt | null>(null)
  const [cur, setCur] = useState<Pt | null>(null)
  const [undo, setUndo] = useState(false)
  /** Avstanden fra målet til kilden. Settes ved første strøk etter at kilden er valgt, og holdes så («følger penselen»). */
  const off = useRef<Pt | null>(null)
  const [offUi, setOffUi] = useState<Pt | null>(null)
  const paint = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const m = () => setFit(Math.min((el.clientWidth - 24) / W, (el.clientHeight - 24) / H, 1))
    m()
    const ro = new ResizeObserver(m)
    ro.observe(el)
    return () => ro.disconnect()
  }, [W, H])
  // arbeidslerretet står rett i siden; strøkene vises med en gang, uten ny rendering
  useLayoutEffect(() => {
    const b = box.current
    if (!b) return
    b.prepend(ses.canvas)
    return () => ses.canvas.remove()
  }, [ses])
  const sync = () => {
    setUndo(ses.canUndo)
    setChanged(ses.changed)
  }
  const nav = useStageNav({ stage, content: box, zoom, setZoom, min: 1, max: 16 })
  const sc = fit * zoom
  const doUndo = () => {
    ses.undo()
    sync()
  }
  useEffect(() => {
    const key = async (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (!ses.changed || await dialogs.confirm(tx('Forkaste strøkene med klonepenselen?'))) c.closeClone()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.stopPropagation()
        ses.undo()
        setUndo(ses.canUndo)
        setChanged(ses.changed)
      } else if (e.key === '[' || e.key === ']') setSize((v) => Math.max(2, Math.min(Math.max(W, H) / 2, Math.round(v * (e.key === ']' ? 1.2 : 1 / 1.2)))))
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [c, ses, W, H, tx])
  const at = (e: PointerEvent): Pt => {
    const r = box.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || nav.space || busy || paint.current !== null) return
    const p = at(e)
    if (picking || e.altKey) {
      setSrc(p)
      setPicking(false)
      off.current = null
      setOffUi(null)
      return
    }
    if (!src) return
    e.currentTarget.setPointerCapture(e.pointerId)
    paint.current = e.pointerId
    off.current ??= { x: src.x - p.x, y: src.y - p.y }
    setOffUi(off.current)
    ses.begin(p, off.current, { size, hard, op })
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const p = at(e)
    setCur(p)
    if (paint.current === e.pointerId) for (const q of e.nativeEvent.getCoalescedEvents?.() ?? []) ses.move(at({ clientX: q.clientX, clientY: q.clientY } as PointerEvent))
    if (paint.current === e.pointerId) ses.move(p)
  }
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (paint.current !== e.pointerId) return
    paint.current = null
    ses.end()
    sync()
  }
  const from = cur && offUi ? { x: cur.x + offUi.x, y: cur.y + offUi.y } : src
  const px = (v: number) => `${Math.round(v)} px`
  const pc = (v: number) => `${Math.round(v * 100)} %`
  return (
    <div className={s.maskBack} role="dialog" aria-modal="true" aria-label={tx('Klonepensel')} data-pd-clone="">
      <div className={s.maskHead}>
        <strong>{tx('Klonepensel')}</strong>
        <span data-pd-clone-lead="">{tx(picking ? 'Klikk der du vil kopiere fra.' : 'Mal over det som skal dekkes. Alt + klikk velger et nytt sted å kopiere fra.')}</span>
      </div>
      <div className={o.tools}>
        <button type="button" className={picking ? s.smallBtnOn : s.smallBtn} aria-pressed={picking} data-pd-clone-pick="" onClick={() => setPicking(true)}>{tx('Velg kilde')}</button>
        <button type="button" className={s.smallBtn} disabled={!undo} data-pd-clone-undo="" onClick={doUndo}>{tx('Angre strøk')}</button>
        <div className={o.r}><Range label={tx('Størrelse')} min={2} max={Math.round(Math.max(W, H) / 2)} step={1} val={size} show={px(size)} on={setSize} /></div>
        <div className={o.r}><Range label={tx('Hardhet')} min={0} max={1} step={0.01} val={hard} show={pc(hard)} on={setHard} /></div>
        <div className={o.r}><Range label={tx('Dekkevne')} min={0.05} max={1} step={0.01} val={op} show={pc(op)} on={setOp} /></div>
        <div className={o.r}><Range label={tx('Zoom')} min={1} max={8} step={0.1} val={Math.min(8, zoom)} show={pc(sc)} on={setZoom} /></div>
      </div>
      <div ref={stage} className={o.stage}>
        <div ref={box} className={o.box} data-pd-clone-canvas="" style={{ width: W * sc, height: H * sc, cursor: nav.panning ? 'grabbing' : nav.space ? 'grab' : picking ? 'crosshair' : 'none' }}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => paint.current === null && setCur(null)}>
          {from && <span className={o.src} style={{ left: from.x * sc, top: from.y * sc }} data-pd-clone-src="" />}
          {cur && !picking && <span className={o.ring} style={{ left: cur.x * sc, top: cur.y * sc, width: size * sc, height: size * sc }} />}
        </div>
      </div>
      <div className={s.row2}>
        <button type="button" className={s.smallBtn} data-pd-clone-cancel="" onClick={() => c.closeClone()}>{tx('Avbryt')}</button>
        <button type="button" className={s.primary} disabled={!changed || busy} data-pd-clone-apply="" onClick={() => void c.applyClone(ses.canvas)}>{tx(busy ? 'Lagrer …' : 'Bruk')}</button>
      </div>
    </div>
  )
}
