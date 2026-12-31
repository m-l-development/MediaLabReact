import { useState } from 'react'
import st from '../../shared/ui/Start.module.css'
import { TemplateLibrary, TemplateModal } from '../../shared/templates/TemplateLibrary'
import { ThemePicker } from '../../shared/templates/ThemePicker'
import { cleanTheme, paletteOfTheme, themeToParam, type ThemeValue } from '../../shared/templates/theme'
import { readHomeData } from './home-controller'
import { BASE_CFG, DEF_PANELS } from './model'

type KV = { get(k: string): string | null; set(k: string, v: string): boolean | void }
const TK = 'loopstudio.tpltheme'

/** Standardfargene i Loop-malene (aksent og de fem fargepanelene), vist i fargevelgeren og forhåndsvisningen. */
const STD: [string, string, string] = ['#1e3566', '#ffffff', BASE_CFG.accent ?? '#f5b82c']

function readTheme(kv: KV): ThemeValue {
  try {
    return cleanTheme(JSON.parse(kv.get(TK) ?? 'null'))
  } catch {
    return null
  }
}

/** Forhåndsvisning av en Loop-mal: et lysbilde med tittelen i stor skrift, og ukelinjen med fargepanelene nederst. */
export function LoopPreview({ title, theme, tone = 0 }: { title: string; theme: ThemeValue; tone?: number }) {
  const P = paletteOfTheme(theme)
  const panels = P ? [P.bg, P.fill, P.bg2, P.acc, P.mid] : DEF_PANELS.map((p) => p.color)
  const bg = P ? P.bg : panels[tone % panels.length]
  return (
    <span style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', background: bg }} data-loop-tpl-preview="" data-keep-color="1">
      <span style={{ display: 'flex', flex: 1, flexDirection: 'column', justifyContent: 'flex-end', gap: 8, padding: '0 8% 6%', textAlign: 'left', minHeight: 0 }}>
        <span style={{ width: 32, height: 4, background: P ? P.acc : STD[2] }} />
        <span style={{ color: P ? P.fg : 'hsl(0 0% 100%)', fontFamily: 'Archivo, var(--font-sans)', fontStretch: '118%', fontWeight: 800, fontSize: 24, lineHeight: 1.05, overflowWrap: 'anywhere' }}>{title}</span>
      </span>
      <span style={{ display: 'flex', height: '14%' }}>{panels.map((c, i) => <span key={i} style={{ flex: 1, background: c, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.3)' }} />)}</span>
    </span>
  )
}

/**
 * Det felles malbiblioteket i Loop Studio: malkortene fra startsiden (egne kategorier beholdes) i samme popup som i
 * Thumbnail Studio, med «Alle maler», søk, sortering og felles fargevelger. Valgt tema følger med til editoren (`tema`),
 * som legger det på aksentfargen og fargepanelene i den nye serien. Standard = malens egne farger.
 */
export function LoopTemplates({ kv, tx, openEditor }: { kv: KV; tx: (s: string) => string; openEditor: (q: Record<string, string>) => void }) {
  const [open, setOpen] = useState(false)
  const [theme, setThemeState] = useState<ThemeValue>(() => readTheme(kv))
  const setTheme = (v: ThemeValue) => {
    setThemeState(v)
    try {
      kv.set(TK, JSON.stringify(v))
    } catch {
      // bare for denne økten
    }
  }
  const data = open ? readHomeData(kv) : null
  const cards = data?.cards ?? []
  const cats = [...new Set(cards.map((c) => c.cat || 'Mal'))]
  return (
    <>
      <button type="button" className={st.primary} data-loop-tpl-open="" onClick={() => setOpen(true)}>{tx('Alle maler …')}</button>
      {open && (
        <TemplateModal title={tx('Maler')} lead={tx('Velg en mal for en ny loop. Velg farger øverst; Standard beholder malens egne farger.')} onClose={() => setOpen(false)}
          head={<ThemePicker value={theme} onChange={setTheme} std={STD} />}>
          <TemplateLibrary items={cards.map((c, i) => ({ id: c.id, name: c.title || tx('Uten navn'), desc: c.desc, cat: c.cat || 'Mal', order: i, base: c.base }))} cats={cats}
            catLabel={(k) => tx(k)} minW={200}
            preview={(x) => <LoopPreview title={x.name} theme={theme} />}
            onPick={(x) => {
              setOpen(false)
              const t = themeToParam(theme)
              openEditor({ mal: x.base, id: x.id, ...(t ? { tema: t } : {}) })
            }} />
        </TemplateModal>
      )}
    </>
  )
}
