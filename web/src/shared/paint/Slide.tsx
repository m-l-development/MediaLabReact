import { NumField } from '../ui/NumField'
import s from './PaintEditor.module.css'

/** Glider med tall som kan skrives inn. */
export function Slide({ label, val, min, max, step, show, on }: { label: string; val: number; min: number; max: number; step: number; show: string; on: (v: number) => void }) {
  return (
    <div className={s.slide}>
      <span><span>{label}</span><NumField value={val} min={min} max={max} step={step} show={show} label={label} onCommit={on} /></span>
      <input type="range" min={min} max={max} step={step} value={val} aria-label={label} onChange={(e) => on(+e.target.value)} />
    </div>
  )
}
