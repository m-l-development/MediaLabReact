import type { Paint, Stop } from '../../features/thumbnail-studio/engine/paint'
import { format, useLang, type Lang } from '../i18n/i18n'
import { addStop, alphaOf, angleOf, convert, hexOf, lengthOf, MAX_PAINTS, MAX_STOPS, moveStop, newGrad, setLine, withAlpha, withHex, type Grad, type GradKind } from './paint-edit'
import { Slide } from './Slide'
import s from './PaintEditor.module.css'

const TEXT = {
  title: { no: 'Rediger fargeovergangen', en: 'Edit the gradient' },
  add: { no: '+ Fargeovergang', en: '+ Gradient' },
  grain: { no: '+ Korn', en: '+ Grain' },
  layer: { no: 'Fargeovergang {n}', en: 'Gradient {n}' },
  grainLayer: { no: 'Korn', en: 'Grain' },
  kind: { no: 'Type', en: 'Type' },
  lin: { no: 'Rett', en: 'Linear' },
  rad: { no: 'Rund', en: 'Radial' },
  con: { no: 'Kjegle', en: 'Conic' },
  angle: { no: 'Retning', en: 'Direction' },
  length: { no: 'Lengde', en: 'Length' },
  cx: { no: 'Midtpunkt vannrett', en: 'Centre, horizontal' },
  cy: { no: 'Midtpunkt loddrett', en: 'Centre, vertical' },
  rx: { no: 'Bredde', en: 'Width' },
  ry: { no: 'Høyde', en: 'Height' },
  repeat: { no: 'Gjenta', en: 'Repeat' },
  tile: { no: 'Avstand i mønsteret', en: 'Pattern spacing' },
  scale: { no: 'Størrelse på kornene', en: 'Grain size' },
  color: { no: 'Farge {n}', en: 'Colour {n}' },
  place: { no: 'Plassering, farge {n}', en: 'Position, colour {n}' },
  alpha: { no: 'Dekkevne, farge {n}', en: 'Opacity, colour {n}' },
  addColor: { no: '+ Farge', en: '+ Colour' },
  del: { no: 'Fjern farge {n}', en: 'Remove colour {n}' },
  up: { no: 'Legg foran', en: 'Bring forward' },
  down: { no: 'Legg bak', en: 'Send back' },
  remove: { no: 'Fjern', en: 'Remove' },
} as const
type Key = keyof typeof TEXT
const t = (lang: Lang, k: Key, v?: Record<string, number>) => format(TEXT[k][lang], v)

export interface PaintEditorProps {
  value: readonly Paint[]
  /** Lagets størrelse; malingen står i lagets egne koordinater. */
  w: number
  h: number
  /** Fargen en ny overgang starter med. */
  color: string
  /** `key`: endringer av samme verdi slås sammen til ett angresteg. */
  onChange: (v: Paint[], key?: string) => void
}

/** Full redigering av fargeoverganger og korn i et lag (F-05): type, retning, farger, plassering, gjentakelse og rekkefølge. */
export function PaintEditor({ value, w, h, color, onChange }: PaintEditorProps) {
  const lang = useLang()
  const put = (i: number, p: Paint, key?: string) => onChange(value.map((x, j) => (j === i ? p : x)), key && `pe-${i}-${key}`)
  const move = (i: number, d: number) => {
    const n = [...value]
    const [x] = n.splice(i, 1)
    n.splice(i + d, 0, x as Paint)
    onChange(n)
  }
  let no = 0
  return (
    <details className={s.root} data-paint-editor="">
      <summary>{t(lang, 'title')}</summary>
      {value.map((p, i) => (
        <fieldset key={i} className={s.layer} data-paint-layer={p.k}>
          <legend>{p.k === 'grain' ? t(lang, 'grainLayer') : t(lang, 'layer', { n: ++no })}</legend>
          {p.k === 'grain'
            ? <Slide label={t(lang, 'scale')} val={p.sc} min={0.1} max={10} step={0.1} show={`${Math.round(p.sc * 100)} %`} on={(v) => put(i, { ...p, sc: v }, 'sc')} />
            : <GradFields p={p} w={w} h={h} lang={lang} put={(x, key) => put(i, x, key)} />}
          <div className={s.row}>
            {value.length > 1 && <button type="button" disabled={i === 0} onClick={() => move(i, -1)}>{t(lang, 'up')}</button>}
            {value.length > 1 && <button type="button" disabled={i === value.length - 1} onClick={() => move(i, 1)}>{t(lang, 'down')}</button>}
            <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} data-paint-remove="">{t(lang, 'remove')}</button>
          </div>
        </fieldset>
      ))}
      {value.length < MAX_PAINTS && (
        <div className={s.row}>
          <button type="button" onClick={() => onChange([newGrad(hexOf(color), w, h), ...value])} data-paint-add="">{t(lang, 'add')}</button>
          <button type="button" onClick={() => onChange([{ k: 'grain', sc: Math.max(0.5, w / 1280) }, ...value])} data-paint-grain="">{t(lang, 'grain')}</button>
        </div>
      )}
    </details>
  )
}

function GradFields({ p, w, h, lang, put }: { p: Grad; w: number; h: number; lang: Lang; put: (p: Paint, key?: string) => void }) {
  const [W, H] = p.tile ?? [w, h]
  const stops = (st: Stop[], key?: string) => put({ ...p, st }, key)
  const pct = (v: number) => `${Math.round(v * 100)} %`
  const len = lengthOf(p, w, h)
  return (
    <>
      <label className={s.line}>
        <span>{t(lang, 'kind')}</span>
        <select value={p.k} onChange={(e) => put(convert(p, e.target.value as GradKind, w, h))} data-paint-kind="">
          {(['lin', 'rad', 'con'] as const).map((k) => <option key={k} value={k}>{t(lang, k)}</option>)}
        </select>
      </label>
      {p.k !== 'rad' && <Slide label={t(lang, 'angle')} val={angleOf(p)} min={0} max={360} step={1} show={`${Math.round(angleOf(p))}°`} on={(a) => put(p.k === 'lin' ? setLine(p, w, h, { angle: a }) : { ...p, a: (a * Math.PI) / 180 }, 'a')} />}
      {p.k === 'lin' && <Slide label={t(lang, 'length')} val={len} min={0.01} max={Math.max(2, len)} step={0.01} show={pct(len)} on={(v) => put(setLine(p, w, h, { length: v }), 'len')} />}
      {p.k !== 'lin' && <>
        <Slide label={t(lang, 'cx')} val={p.cx / W} min={Math.min(-0.5, p.cx / W)} max={Math.max(1.5, p.cx / W)} step={0.01} show={pct(p.cx / W)} on={(v) => put({ ...p, cx: v * W }, 'cx')} />
        <Slide label={t(lang, 'cy')} val={p.cy / H} min={Math.min(-0.5, p.cy / H)} max={Math.max(1.5, p.cy / H)} step={0.01} show={pct(p.cy / H)} on={(v) => put({ ...p, cy: v * H }, 'cy')} />
      </>}
      {p.k === 'rad' && <>
        <Slide label={t(lang, 'rx')} val={(p.rx * 2) / W} min={0.01} max={Math.max(3, (p.rx * 2) / W)} step={0.01} show={pct((p.rx * 2) / W)} on={(v) => put({ ...p, rx: (v * W) / 2 }, 'rx')} />
        <Slide label={t(lang, 'ry')} val={(p.ry * 2) / H} min={0.01} max={Math.max(3, (p.ry * 2) / H)} step={0.01} show={pct((p.ry * 2) / H)} on={(v) => put({ ...p, ry: (v * H) / 2 }, 'ry')} />
      </>}
      <label className={s.line}><span>{t(lang, 'repeat')}</span><input type="checkbox" checked={!!p.rep} onChange={(e) => { const { rep: _rep, ...x } = p; put(e.target.checked ? { ...x, rep: true } : x) }} data-paint-repeat="" /></label>
      {p.tile && <Slide label={t(lang, 'tile')} val={p.tile[0]} min={2} max={Math.max(200, Math.round(w / 2), p.tile[0])} step={1} show={`${Math.round(p.tile[0])} px`} on={(v) => put(scaleTile(p, v / (p.tile as number[])[0]!), 'tile')} />}
      {p.st.map((x, j) => {
        const n = { n: j + 1 }
        return (
          <div key={j} className={s.stop} data-paint-stop="">
            <input type="color" value={hexOf(x[1])} aria-label={t(lang, 'color', n)} onChange={(e) => stops(p.st.map((q, i) => (i === j ? [q[0], withHex(q[1], e.target.value)] : q)), `c${j}`)} />
            <div>
              <Slide label={t(lang, 'place', n)} val={x[0]} min={Math.min(0, x[0])} max={Math.max(1, x[0])} step={0.01} show={pct(x[0])} on={(v) => stops(moveStop(p.st, j, v), `p${j}`)} />
              <Slide label={t(lang, 'alpha', n)} val={alphaOf(x[1])} min={0} max={1} step={0.01} show={pct(alphaOf(x[1]))} on={(v) => stops(p.st.map((q, i) => (i === j ? [q[0], withAlpha(q[1], v)] : q)), `o${j}`)} />
            </div>
            <button type="button" disabled={p.st.length <= 2} aria-label={t(lang, 'del', n)} onClick={() => stops(p.st.filter((_, i) => i !== j))}>×</button>
          </div>
        )
      })}
      {p.st.length < MAX_STOPS && <button type="button" className={s.add} onClick={() => stops(addStop(p.st))} data-paint-addstop="">{t(lang, 'addColor')}</button>}
    </>
  )
}

/** Tettere eller mer åpent mønster: ruten og overgangen i den skaleres likt. */
function scaleTile(p: Grad, k: number): Paint {
  const tile = (p.tile as number[]).map((v) => v * k) as [number, number, number, number]
  if (p.k === 'lin') return { ...p, x1: p.x1 * k, y1: p.y1 * k, x2: p.x2 * k, y2: p.y2 * k, tile }
  if (p.k === 'rad') return { ...p, cx: p.cx * k, cy: p.cy * k, rx: p.rx * k, ry: p.ry * k, tile }
  return { ...p, cx: p.cx * k, cy: p.cy * k, tile }
}
