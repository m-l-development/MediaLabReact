'use no memo'
import { useEffect, useRef, useState } from 'react'
import { normalizeStyle, type TextStyle } from '../../components/fontpicker/TextStyle.jsx'
import { nearestWeight, styleWeight } from '../../components/text/legacy-style'
import { hasSnitt, weightsOf } from '../../shared/fonts/catalog'
import { fillPaint, groupHex, recolorGroup, scalePaintsXY, solidHex, stableGroups, stopGroups, stopHex, type Paint } from '../thumbnail-studio/engine/paint'
import type { ImageLayer, PdLayer, ShapeLayer, TextLayer } from './engine/model'
import { loadPresets, type Presets } from './engine/presets'
import type { Phrase, Tx } from './texts'
import { Range } from './Ui'
import s from './PhotoDesign.module.css'

/**
 * F-05: egenskapene malene bruker, kan endres og lages i editoren – forløpsfarger, tykkelse på skriften, egne hjørner,
 * slitt tekst, og forløp, former og klippformer hentet fra malene. Alt skriver til feltene malene allerede bruker.
 */
type Patch<L> = (o: Partial<L>, key?: string) => void
type P = Patch<PdLayer>

/** Én fargeknapp per farge i forløpet (gjennomsiktighet, plassering og type røres ikke). */
export function GradColors({ id, paint, tx, set }: { id: string; paint: Paint[]; tx: Tx; set: (p: Paint[]) => void }) {
  return (
    <div role="group" aria-label={tx('Forløpsfarger')} data-pd-gradcolors="">
      <span className={s.eyebrowSm}>{tx('Forløpsfarger')}</span>
      <div className={s.swatches}>
        {stableGroups(id, paint).map((g, i) => <input key={i} type="color" className={s.colorInput} value={groupHex(paint, g)} aria-label={tx('Farge {n} i forløpet', { n: i + 1 })} onChange={(e) => set(recolorGroup(paint, g, e.target.value))} />)}
      </div>
    </div>
  )
}

const WEIGHTS: Record<number, Phrase> = { 100: 'Tynn', 200: 'Ekstra lett', 300: 'Lett', 400: 'Vanlig', 500: 'Medium', 600: 'Halvfet', 700: 'Fet', 800: 'Ekstra fet', 900: 'Svart' }

/** Tykkelsene fonten har (400, 500, 600 …). Skrives til stilen når laget har fontpopupens stil, ellers til laget. */
export function WeightSelect({ L, tx, P: put }: { L: TextLayer; tx: Tx; P: P }) {
  const have = weightsOf(L.font)
  if (!have || have.length < 2) return null
  const cur = nearestWeight(L.textStyle ? styleWeight(L.textStyle).weight : L.weight, have)
  const pick = (w: number) => {
    if (!L.textStyle) return put({ weight: w } as Partial<PdLayer>)
    // B i popupen er på når tykkelsen er fet (og fonten har et fett snitt)
    const ts: TextStyle = { ...normalizeStyle(L.textStyle), weight: w, bold: w >= 600 && hasSnitt(L.font, 'b') }
    put({ textStyle: ts, ...styleWeight(ts) } as Partial<PdLayer>)
  }
  return (
    <label className={s.colorRow} data-pd-weight="">
      <span>{tx('Tykkelse på skriften')}</span>
      <select value={cur} onChange={(e) => pick(+e.target.value)}>
        {have.map((w) => <option key={w} value={w}>{WEIGHTS[w] ? `${tx(WEIGHTS[w])} (${w})` : w}</option>)}
      </select>
    </label>
  )
}

/** Slitt overflate i bokstavene (malenes korn). Bare eldre tekstlag; lag med stil bruker popupens effekt «Slitt». */
export function Worn({ L, tx, P: put }: { L: TextLayer; tx: Tx; P: P }) {
  const v = L.grunge ?? 0
  return <Range label={tx('Slitt tekst')} min={0} max={1} step={0.01} val={v} show={`${Math.round(v * 100)} %`} on={(x) => put({ grunge: x } as Partial<PdLayer>, 'grunge')} def={0} reset={() => put({ grunge: 0 } as Partial<PdLayer>)} />
}

const CORNERS: Phrase[] = ['Øverst til venstre', 'Øverst til høyre', 'Nederst til høyre', 'Nederst til venstre']

/** Fire hjørner som kan rundes hver for seg (`radii`: rx, ry per hjørne). */
export function Corners({ L, tx, P: put }: { L: ShapeLayer | ImageLayer; tx: Tx; P: P }) {
  const on = L.radii?.length === 8
  const max = Math.max(1, Math.round(Math.min(L.w, L.h) / 2))
  const r0 = L.type === 'shape' ? Math.min(max, L.radius || 0) : 0
  return (
    <>
      <button type="button" role="switch" aria-checked={on} className={s.toggle} data-pd-corners="" onClick={() => put({ radii: on ? null : Array.from({ length: 8 }, () => r0) } as Partial<PdLayer>)}>
        <span>{tx('Egne hjørner')}</span>
        <i aria-hidden="true" />
      </button>
      {on && CORNERS.map((l, i) => {
        const radii = L.radii as number[]
        const v = radii[i * 2] ?? 0
        const go = (x: number, key?: string) => put({ radii: radii.map((q, j) => (j >> 1 === i ? x : q)) } as Partial<PdLayer>, key)
        return <Range key={l} label={tx(l)} min={0} max={Math.max(max, Math.round(v))} step={1} val={v} show={`${Math.round(v)} px`} on={(x) => go(x, `corner${i}`)} def={0} reset={() => go(0)} />
      })}
    </>
  )
}

/** Innholdet i en utfellbar liste lastes først når den åpnes (malene er en stor fil). */
function Fold({ label, attr, children }: { label: string; attr: string; children: (p: Presets) => React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const [p, setP] = useState<Presets | null>(null)
  useEffect(() => {
    let live = true
    if (open) void loadPresets().then((x) => live && setP(x), () => undefined)
    return () => {
      live = false
    }
  }, [open])
  return (
    <details className={s.fold} data-pd-presets={attr} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}</summary>
      {open && p && <div className={s.presetGrid}>{children(p)}</div>}
    </details>
  )
}

function PaintThumb({ paint }: { paint: Paint[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const g = ref.current?.getContext('2d')
    if (!g) return
    g.clearRect(0, 0, 80, 56)
    g.save()
    g.beginPath()
    g.rect(0, 0, 80, 56)
    g.clip()
    fillPaint(g, scalePaintsXY(paint, 80, 56, 1), 80, 56)
    g.restore()
  }, [paint])
  return <canvas ref={ref} width={80} height={56} aria-hidden="true" />
}

/** Forløpene malene bruker (også radiale og med mer enn to farger), skalert til formen. Fargene endres med «Forløpsfarger». */
export function GradPresets({ L, tx, P: put }: { L: ShapeLayer; tx: Tx; P: P }) {
  // gjennomsiktig fyll under et heldekkende forløp: formen får forløpets første farge, så den ikke forsvinner.
  // En gjennomsiktig toning (skygge over et bilde) fjernes helt, så den ikke dekker det som ligger under.
  const off = () => {
    const solid = solidHex(L.paint)
    const seen = !!L.fill2 || (stopHex(L.fill) !== null && !/,\s*0(\.0+)?\)$/.test(L.fill))
    put({ paint: null, ...(!seen && solid ? { fill: solid } : {}) } as Partial<PdLayer>)
  }
  return (
    <>
    <Fold label={tx('Forløp fra malene …')} attr="grad">
      {(p) => p.grads.map((x, i) => (
        <button key={i} type="button" aria-label={tx('Forløp {n}', { n: i + 1 })} onClick={() => put({ paint: scalePaintsXY(x, L.w, L.h, 1), pat: null } as Partial<PdLayer>)}><PaintThumb paint={x} /></button>
      ))}
    </Fold>
    {!L.pat && stopGroups(L.paint).length > 0 && <button type="button" className={s.smallBtn} data-pd-grad-off="" onClick={off}>{tx('Fjern forløp')}</button>}
    </>
  )
}

/** Frie former fra malene: formen beholder bredden, og høyden følger formens eget sideforhold. */
export function ShapePresets({ L, tx, P: put }: { L: ShapeLayer; tx: Tx; P: P }) {
  return (
    <Fold label={tx('Former fra malene …')} attr="shape">
      {(p) => p.shapes.map((x, i) => (
        <button key={i} type="button" aria-label={tx('Form {n}', { n: i + 1 })} onClick={() => put({ kind: 'path', path: { ...x.path }, h: Math.max(4, (L.w * x.h) / x.w), radii: null } as Partial<PdLayer>)}>
          <svg viewBox={`0 0 ${x.path.vw} ${x.path.vh}`} width="40" height="28" aria-hidden="true"><path d={x.path.d} fill="currentColor" fillRule={x.path.fillRule ?? 'nonzero'} /></svg>
        </button>
      ))}
    </Fold>
  )
}

/** Klippformene malene bruker på bilder og former. */
export function ClipPresets({ L, tx, P: put }: { L: PdLayer; tx: Tx; P: P }) {
  return (
    <>
      <Fold label={tx('Klippform fra malene …')} attr="clip">
        {(p) => p.clips.map((x, i) => (
          <button key={i} type="button" aria-label={tx('Klippform {n}', { n: i + 1 })} onClick={() => put({ poly: [...x] })}>
            <svg viewBox="0 0 1 1" width="40" height="28" preserveAspectRatio="none" aria-hidden="true"><polygon points={x.join(' ')} fill="currentColor" /></svg>
          </button>
        ))}
      </Fold>
      {!!L.poly?.length && <button type="button" className={s.smallBtn} data-pd-clip-off="" onClick={() => put({ poly: null })}>{tx('Fjern klippform')}</button>}
    </>
  )
}
