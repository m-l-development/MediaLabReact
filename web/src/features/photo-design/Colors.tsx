'use no memo'
import { useEffect, useRef, useState } from 'react'
import { assignRole, BRAND_K, brandScheme, liveScheme, lowContrast, ORDERS, paletteOf, ROLES, rolesOf, schemeOfTheme, STARTER, themeOf, type Role } from './engine/palette'
import type { Scheme } from './engine/model'
import { ThemePicker } from '../../shared/templates/ThemePicker'
import { useTemplateProfile } from '../brand/useTemplateProfile'
import type { Phrase, Tx } from './texts'
import s from './PhotoDesign.module.css'

const ROLE_NAME: Record<Role, Phrase> = { bg: 'Bakgrunn', text: 'Tekst', off: 'Støttefarge' }
const HEX = /^#[0-9a-f]{6}$/i

/** Lukker når du klikker utenfor eller trykker Escape. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', out)
      document.removeEventListener('keydown', esc)
    }
  }, [open, ref, close])
}

/** Heksadesimal verdi. Startes på nytt (key = fargen) når fargen endres utenfra; ellers holdes det du skriver. */
function HexInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [txt, setTxt] = useState(value)
  return (
    <input
      type="text"
      value={txt}
      aria-label={`${label} (hex)`}
      maxLength={7}
      spellCheck={false}
      onChange={(e) => {
        const v = e.target.value.trim()
        setTxt(v)
        const h = v.startsWith('#') ? v : `#${v}`
        if (HEX.test(h)) onChange(h.toLowerCase())
      }}
    />
  )
}

/** Så lenge (ms) uten ny bevegelse før valget lagres mens fargevelgeren fortsatt er åpen. */
const IDLE_MS = 350

/**
 * Fargefelt med vanlig fargevelger og heksadesimal verdi. Mens du drar, går fargen bare til feltet selv og til lerretene
 * (`onLive`, ingen React-oppdatering av siden); valget lagres (`onChange`) når du slipper/lukker fargevelgeren
 * (change/blur) eller holder stille et øyeblikk. Profilen viste at hver bevegelse ellers rendret hele startsiden eller
 * editoren og alle miniatyrene på nytt, så fargevelgeren hakket – mest på tregere maskiner.
 */
function ColorField({ label, value, onChange, onLive, testId }: { label: string; value: string; onChange: (v: string) => void; onLive: (v: string) => void; testId: string }) {
  const [drag, setDrag] = useState<string | null>(null)
  const el = useRef<HTMLInputElement>(null)
  const q = useRef<{ timer: number | undefined; pending: string | null; cb: (v: string) => void }>({ timer: undefined, pending: null, cb: onChange })
  useEffect(() => {
    q.current.cb = onChange
  })
  const commit = () => {
    const t = q.current
    if (t.timer !== undefined) window.clearTimeout(t.timer)
    t.timer = undefined
    const v = t.pending
    t.pending = null
    if (v) t.cb(v)
    setDrag(null)
  }
  const move = (v: string) => {
    const t = q.current
    t.pending = v
    setDrag(v)
    onLive(v)
    if (t.timer !== undefined) window.clearTimeout(t.timer)
    t.timer = window.setTimeout(commit, IDLE_MS)
  }
  // fargevelgeren sender «change» når du slipper/lukker den: lagre med en gang
  useEffect(() => {
    const i = el.current
    if (!i) return
    const end = () => {
      if (q.current.pending) commit()
    }
    i.addEventListener('change', end)
    return () => i.removeEventListener('change', end)
  })
  // ved lukking av popupen: lagre det siste valget
  useEffect(() => () => {
    const t = q.current
    if (t.timer !== undefined) window.clearTimeout(t.timer)
    if (t.pending) t.cb(t.pending)
  }, [])
  return (
    <div className={s.schemeColor}>
      <input ref={el} type="color" value={drag ?? value} aria-label={label} data-pd-color={testId} onChange={(e) => move(e.target.value)} onBlur={() => { if (q.current.pending) commit() }} />
      <HexInput key={value} label={label} value={value} onChange={onChange} />
    </div>
  )
}

/**
 * Malfarger: ferdige kombinasjoner («Velg farge», som i Thumbnail Studio) og tre egne farger. Et klikk på de tre
 * fargene åpner en liten popup der du velger fargene og hvilken som er bakgrunn, tekst og støttefarge (eller tar et
 * hurtigvalg for rekkefølgen). Endringene vises med en gang. `value` null = malens egne farger.
 */
export function ColorBar({ value, onChange, tx, scope }: { value: Scheme | null; onChange: (v: Scheme | null) => void; tx: Tx; scope: 'home' | 'doc' }) {
  const [pop, setPop] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(pop, ref, () => setPop(false))
  const cur = value ?? null
  const edit = cur ?? STARTER
  // «Menighetens profil» (L3): fargene fra merkevareprofilen som et vanlig fargevalg (egne farger). Vises bare når
  // malprofilen er på (sentralt eller for deg – av som standard), og brukes bare når du velger den.
  const { profile } = useTemplateProfile()
  // skånsomt: malens bakgrunn og nøytrale farger beholdes, bare de mettede fargene får profilens farger (palette.ts)
  const brand: Scheme | null = profile ? brandScheme(profile.colors) : null
  const brandOn = !!brand && cur?.k === BRAND_K && brand.c.every((x, i) => cur.c[i] === x)
  const withColor = (i: number, v: string): Scheme => {
    const c = [...edit.c] as Scheme['c']
    c[i] = v
    return { ...edit, k: 'custom', c }
  }
  // dragging: høyst én live-oppdatering av lerretene per bilde
  const raf = useRef(0)
  const nextLive = useRef<Scheme | null>(null)
  const liveColor = (i: number, v: string) => {
    nextLive.current = withColor(i, v)
    if (!raf.current) raf.current = requestAnimationFrame(() => {
      raf.current = 0
      if (nextLive.current) liveScheme.set(scope, nextLive.current)
    })
  }
  const setColor = (i: number, v: string) => {
    if (raf.current) cancelAnimationFrame(raf.current)
    raf.current = 0
    nextLive.current = null
    onChange(withColor(i, v))
    liveScheme.set(scope, undefined)
  }
  return (
    <div className={s.schemeBar} ref={ref} data-pd-scheme={scope}>
      {/* den felles fargevelgeren (shared/templates, som i Thumbnail/Motion/Loop): Standard, de ti temaene og egne farger */}
      <ThemePicker value={themeOf(cur)} std={paletteOf('default').sw as [string, string, string]} stdLabel={tx('Standard (malens farger)')}
        onChange={(v) => onChange(schemeOfTheme(v, cur))}
        onLive={(v) => liveScheme.set(scope, v === undefined ? undefined : schemeOfTheme(v, cur))} />
      {brand && (
        <button type="button" className={s.schemeBrand} aria-pressed={brandOn} data-pd-brand-scheme="" title={tx('Bruk fargene fra menighetens merkevareprofil')} onClick={() => onChange(brand)}>
          {brand.c.map((col, i) => <i key={i} style={{ background: col }} />)}
          <span>{tx('Menighetens profil')}</span>
        </button>
      )}
      <button type="button" className={s.schemeTrio} aria-expanded={pop} aria-haspopup="dialog" data-pd-roles-btn="" title={tx('Velg farger og rekkefølge')} onClick={() => { if (!cur) onChange(STARTER); setPop((v) => !v) }}>
        {ROLES.map((r) => (
          <span key={r} className={s.schemeChip}>
            <i style={{ background: rolesOf(edit)[r] }} />
            <span>{tx(ROLE_NAME[r])}</span>
          </span>
        ))}
      </button>
      {pop && (
        <div className={s.schemePop} role="dialog" aria-label={tx('Farger i malen')} data-pd-roles="">
          <div className={s.schemeHead}>
            <span className={s.eyebrowSm}>{tx('Farger i malen')}</span>
            <button type="button" className={s.schemeX} aria-label={tx('Lukk')} onClick={() => setPop(false)}>×</button>
          </div>
          <div className={s.schemeColors}>
            {edit.c.map((col, i) => <ColorField key={i} label={tx('Farge {n}', { n: i + 1 })} value={col} testId={String(i)} onChange={(v) => setColor(i, v)} onLive={(v) => liveColor(i, v)} />)}
          </div>
          <div className={s.schemeRoles}>
            {ROLES.map((r) => (
              <div key={r} className={s.schemeRole} role="radiogroup" aria-label={tx(ROLE_NAME[r])}>
                <span>{tx(ROLE_NAME[r])}</span>
                <div>
                  {edit.c.map((col, i) => (
                    <button key={i} type="button" role="radio" aria-checked={rolesOf(edit)[r] === col && edit.r[ROLES.indexOf(r)] === i} aria-label={`${tx(ROLE_NAME[r])}: ${tx('Farge {n}', { n: i + 1 })}`} data-pd-role={`${r}-${i}`} style={{ background: col }} onClick={() => onChange(assignRole(edit, r, i))} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <span className={s.eyebrowSm}>{tx('Hurtigvalg')}</span>
          <div className={s.schemeOrders}>
            {ORDERS.map((o) => {
              const on = o.every((v, i) => edit.r[i] === v)
              const [b, t, f] = o.map((i) => edit.c[i]) as [string, string, string]
              return (
                <button key={o.join('')} type="button" aria-pressed={on} data-pd-order={o.join('')} aria-label={tx('Bakgrunn {a}, tekst {b}, støtte {c}', { a: o[0] + 1, b: o[1] + 1, c: o[2] + 1 })} style={{ background: b, color: t }} onClick={() => onChange({ ...edit, k: 'custom', r: o })}>
                  <b>Aa</b>
                  <i style={{ background: f }} />
                </button>
              )
            })}
          </div>
          {lowContrast(edit) && <span className={s.schemeWarn}>{tx('Lav kontrast mellom tekst og bakgrunn. Tekst som ikke syns, får automatisk en farge som skiller seg mer ut.')}</span>}
          <div className={s.schemeFoot}>
            <button type="button" className={s.schemeBtn} onClick={() => { onChange(null); setPop(false) }}>{tx('Standard (malens farger)')}</button>
            <button type="button" className={s.schemeBtn} data-pd-roles-done="" onClick={() => setPop(false)}>{tx('Ferdig')}</button>
          </div>
          {scope === 'doc' && <span className={s.note}>{tx('Fargene lagres med prosjektet og huskes for malen.')}</span>}
        </div>
      )}
    </div>
  )
}
