import { format, useLang, type Lang } from '../i18n/i18n'
import { alphaOf, hexOf, withAlpha, withHex } from './paint-edit'
import { Slide } from './Slide'
import s from './PaintEditor.module.css'

const TEXT = {
  color: { no: 'Skyggefarge', en: 'Shadow colour' },
  alpha: { no: 'Styrke på skyggen', en: 'Shadow strength' },
  x: { no: 'Skygge sidelengs', en: 'Shadow, horizontal' },
  y: { no: 'Skygge nedover', en: 'Shadow, vertical' },
  b: { no: 'Uskarp skygge', en: 'Shadow blur' },
  s: { no: 'Større skygge', en: 'Shadow spread' },
  inset: { no: 'Innvendig skygge', en: 'Inner shadow' },
} as const
const t = (lang: Lang, k: keyof typeof TEXT) => format(TEXT[k][lang])

export interface ShadowValue { x: number; y: number; b: number; s?: number; c: string; inset?: boolean }

/** Farge, styrke, plassering og uskarphet for den første skyggen på laget (G14). Flere skygger fra en mal røres ikke. */
export function ShadowFields({ value, shape, onChange }: { value: readonly ShadowValue[]; /** Formlag kan også ha spredning og innvendig skygge. */ shape?: boolean; onChange: (v: ShadowValue[], key?: string) => void }) {
  const lang = useLang()
  const v = value[0]
  if (!v) return null
  const put = (p: Partial<ShadowValue>, key?: string) => onChange([{ ...v, ...p }, ...value.slice(1)], key && `shadow-${key}`)
  const px = (n: number) => `${Math.round(n)} px`
  const lim = (n: number, m: number) => Math.max(m, Math.ceil(Math.abs(n)))
  return (
    <div className={s.group} data-shadow-fields="">
      <label className={s.line}><span>{t(lang, 'color')}</span><input type="color" className={s.color} value={hexOf(v.c)} onChange={(e) => put({ c: withHex(v.c, e.target.value) }, 'c')} data-shadow-color="" /></label>
      <Slide label={t(lang, 'alpha')} val={alphaOf(v.c)} min={0} max={1} step={0.01} show={`${Math.round(alphaOf(v.c) * 100)} %`} on={(n) => put({ c: withAlpha(v.c, n) }, 'a')} />
      <Slide label={t(lang, 'x')} val={v.x} min={-lim(v.x, 100)} max={lim(v.x, 100)} step={1} show={px(v.x)} on={(n) => put({ x: n }, 'x')} />
      <Slide label={t(lang, 'y')} val={v.y} min={-lim(v.y, 100)} max={lim(v.y, 100)} step={1} show={px(v.y)} on={(n) => put({ y: n }, 'y')} />
      <Slide label={t(lang, 'b')} val={v.b} min={0} max={lim(v.b, 200)} step={1} show={px(v.b)} on={(n) => put({ b: n }, 'b')} />
      {shape && <>
        <Slide label={t(lang, 's')} val={v.s ?? 0} min={-lim(v.s ?? 0, 50)} max={lim(v.s ?? 0, 100)} step={1} show={px(v.s ?? 0)} on={(n) => put({ s: n }, 's')} />
        <label className={s.line}><span>{t(lang, 'inset')}</span><input type="checkbox" checked={!!v.inset} onChange={(e) => { const { inset: _i, ...x } = v; onChange([e.target.checked ? { ...x, inset: true } : x, ...value.slice(1)]) }} /></label>
      </>}
    </div>
  )
}
