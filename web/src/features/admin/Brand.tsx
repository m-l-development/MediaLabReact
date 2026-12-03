import { useEffect, useMemo, useRef, useState } from 'react'
import { useServices } from '../../app/services'
import { BRAND_COLOR_KEYS, BRAND_GUIDE_MAX, brandLogoId, brandTrio, defaultBrand, type BrandColorKey, type BrandProfile } from '../../domain/brand'
import { isDesigner, type Church } from '../../services/admin'
import { brandCache, createBrandService } from '../../services/brand'
import { FONT_CATALOG, FONT_STYLES, type FontStyle } from '../../shared/fonts/catalog'
import { loadFont } from '../../shared/fonts/loader'
import { ChurchLogo } from './common'
import { useAdmin } from './context'
import { errText, fmt, useLogos } from './lib'
import { Badge, Btn, Card, Field } from './ui'

const COLOR_NAME: Record<BrandColorKey, string> = { primary: 'Hovedfarge', secondary: 'Sekundærfarge', accent: 'Aksentfarge', dark: 'Mørk', light: 'Lys' }
const HEX = /^#[0-9a-f]{6}$/i

/** Fargefelt: vanlig fargevelger og heksadesimal verdi. */
function ColorRow({ k, value, disabled, onChange }: { k: BrandColorKey; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const { t } = useAdmin()
  return (
    <Field label={COLOR_NAME[k]}>
      <span className="ch-row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <input type="color" value={value} disabled={disabled} aria-label={t(COLOR_NAME[k])} data-ch-brand-color={k} onChange={(e) => onChange(e.target.value.toLowerCase())} style={{ width: 44, height: 36, padding: 0, border: 0, background: 'none' }} />
        {/* startes på nytt (key) når fargen endres utenfra; ellers holdes det du skriver */}
        <HexInput key={value} label={t(COLOR_NAME[k]) + ' (hex)'} value={value} disabled={disabled} onChange={onChange} />
      </span>
    </Field>
  )
}

function HexInput({ label, value, disabled, onChange }: { label: string; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const [txt, setTxt] = useState(value)
  return (
    <input className="ch-input" value={txt} disabled={disabled} maxLength={7} spellCheck={false} aria-label={label} style={{ width: 100 }}
      onChange={(e) => {
        const v = e.target.value.trim()
        setTxt(v)
        const h = v.startsWith('#') ? v : '#' + v
        if (HEX.test(h)) onChange(h.toLowerCase())
      }} />
  )
}

/** Enkel fontliste fra det felles fontbiblioteket, gruppert etter stil. */
function FontSelect({ label, value, disabled, onChange, testId }: { label: string; value: string | null; disabled: boolean; onChange: (v: string | null) => void; testId: string }) {
  const { t } = useAdmin()
  const groups = useMemo(() => {
    const m = new Map<FontStyle, string[]>()
    for (const f of FONT_CATALOG) m.set(f.style, [...(m.get(f.style) ?? []), f.name])
    return [...m.entries()]
  }, [])
  useEffect(() => { if (value) void loadFont(value, 700).catch(() => undefined) }, [value])
  return (
    <Field label={label}>
      <select className="ch-select" value={value ?? ''} disabled={disabled} data-ch-brand-font={testId} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{t('Ingen (verktøyets standard)')}</option>
        {groups.map(([st, names]) => (
          <optgroup key={st} label={FONT_STYLES[st]}>
            {names.map((n) => <option key={n} value={n}>{n}</option>)}
          </optgroup>
        ))}
      </select>
      {value && <span style={{ fontFamily: `"${value}", system-ui`, fontSize: 18, fontWeight: 600, color: 'var(--text)' }}>Aa Bb Cc Æ Ø Å</span>}
    </Field>
  )
}

/**
 * Merkevareprofil (L3): én profil per menighet i `church_settings` (scope `brand:profile`). Admin og «Designer» i
 * menigheten redigerer; medlemmene ser profilen. Verktøyene (Photo Design, Campaign Studio) bruker den som forslag.
 * Databasen håndhever det samme (church_settings_save, migreringen 20261203120000); her skjules bare knappene.
 */
export function BrandCard({ church }: { church: Church }) {
  const { t, say, adminOf, files, d: adm, me } = useAdmin()
  const { churchSettings } = useServices()
  const svc = useMemo(() => createBrandService(churchSettings), [churchSettings])
  const isAdmin = adminOf.includes(church.id)
  const designer = isDesigner(adm.perms, church.id, me.id)
  // uten backend finnes ingen profil å hente
  const [row, setRow] = useState<{ saved: BrandProfile | null; canEdit?: boolean; by?: string; at?: string } | undefined>(() => (churchSettings.available() ? undefined : { saved: null }))
  const [draft, setDraft] = useState<BrandProfile>(defaultBrand)
  const [err, setErr] = useState<string | null>(null)
  const [rev, setRev] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!svc.available()) return
    let live = true
    svc.get(church.id).then((r) => {
      if (!live) return
      setRow({ saved: r.profile, canEdit: r.canEdit, ...(r.by ? { by: r.by } : {}), ...(r.at ? { at: r.at } : {}) })
      setDraft(r.profile ?? defaultBrand())
      brandCache.put(church.id, r.profile)
    }, (e: unknown) => { if (live) { setRow({ saved: null }); setErr(errText(e, t)) } })
    return () => { live = false }
  }, [svc, church.id, t, rev])

  const logoId = brandLogoId(draft)
  const logos = useLogos(files, [logoId])
  const set = (p: Partial<BrandProfile>) => setDraft((d) => ({ ...d, ...p }))
  const dirty = !!row && JSON.stringify(draft) !== JSON.stringify(row.saved ?? null)
  // Admin eller Designer i menigheten (fra listen over tillatelser, eller can_edit fra databasen når profilen finnes)
  const canEdit = (isAdmin || designer || !!row?.canEdit) && svc.available()

  const save = async () => {
    setErr(null)
    try {
      // lagres som helhet: Admin ser og redigerer hele profilen
      await svc.mutate(church.id, () => draft)
      say(t('Merkevareprofilen er lagret.'))
      setRev((r) => r + 1)
    } catch (e) { setErr(errText(e, t)) }
  }
  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setErr(null)
    try {
      const f = await files.upload(file, { churchId: church.id, folder: 'logoer' })
      set({ logo: 'ch:' + f.id })
    } catch (er) { setErr(errText(er, t)) }
  }

  if (row === undefined) return <Card title="Merkevareprofil"><p className="ch-muted">…</p></Card>
  const trio = brandTrio(draft)
  return (
    <Card title="Merkevareprofil" sub={row.saved ? null : t('ikke satt opp')}>
      <div data-ch-brand-card={church.id} className="ch-form" style={{ gridTemplateColumns: 'minmax(0,1fr)', alignItems: 'start' }}>
        <p className="ch-muted">{t('Farger, fonter, logo og en kort profilguide for menigheten. Verktøyene foreslår profilen for nye design (f.eks. «Menighetens profil» i fargevalget i Photo Design). Eksisterende design endres aldri, og alt kan overstyres.')}</p>
        {!canEdit && <p className="ch-note" data-ch-brand-readonly="">{t('Merkevareprofilen redigeres av menighetens Admin og Designer.')}</p>}
        {canEdit && !isAdmin && <p className="ch-muted" data-ch-brand-designer="">{t('Du er Designer i menigheten og kan redigere merkevareprofilen.')}</p>}

        <div className="ch-logo-preview">
          <ChurchLogo url={logoId ? logos[logoId] : null} name={church.name} size={72} />
          <div>
            <b>{t('Logo')}</b>
            <div className="ch-muted">{t(logoId ? 'Logoen ligger i menighetens bibliotek (Faste → Logoer).' : 'Ingen logo i profilen.')}</div>
          </div>
        </div>
        {canEdit && (
          <div className="ch-row">
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" style={{ display: 'none' }} onChange={(e) => void upload(e)} data-ch-brand-logoinput="" aria-label={t('Last opp logo')} />
            <Btn small onClick={() => input.current?.click()}>{t('Last opp logo')}</Btn>
            {church.logo_file_id && draft.logo !== 'ch:' + church.logo_file_id && <Btn small onClick={() => set({ logo: 'ch:' + church.logo_file_id })} data-ch-brand-uselogo="">{t('Bruk menighetens logo')}</Btn>}
            {draft.logo && <Btn small onClick={() => set({ logo: null })}>{t('Fjern logo')}</Btn>}
          </div>
        )}

        <div className="ch-form">
          {BRAND_COLOR_KEYS.map((k) => <ColorRow key={k} k={k} value={draft.colors[k]} disabled={!canEdit} onChange={(v) => set({ colors: { ...draft.colors, [k]: v } })} />)}
        </div>
        <div className="ch-row" aria-label={t('Forhåndsvisning')} data-ch-brand-preview="">
          {BRAND_COLOR_KEYS.map((k) => <span key={k} title={t(COLOR_NAME[k])} style={{ width: 28, height: 28, borderRadius: 8, background: draft.colors[k], border: '1px solid var(--line2)' }} />)}
          <span style={{ padding: '6px 14px', borderRadius: 10, background: trio[0], color: trio[1], fontFamily: draft.fonts.heading ? `"${draft.fonts.heading}", system-ui` : undefined, fontWeight: 700, borderBottom: `4px solid ${trio[2]}` }}>{church.name}</span>
        </div>

        <div className="ch-form">
          <FontSelect label="Font for overskrifter" value={draft.fonts.heading} disabled={!canEdit} testId="heading" onChange={(v) => set({ fonts: { ...draft.fonts, heading: v } })} />
          <FontSelect label="Font for brødtekst" value={draft.fonts.body} disabled={!canEdit} testId="body" onChange={(v) => set({ fonts: { ...draft.fonts, body: v } })} />
        </div>

        <Field label="Profilguide">
          <textarea className="ch-input" style={{ height: 'auto', minHeight: 110, padding: 10 }} value={draft.guide} disabled={!canEdit} maxLength={BRAND_GUIDE_MAX} data-ch-brand-guide=""
            placeholder={t('F.eks. tone, hvordan logoen skal brukes, hvilke farger som hører sammen …')} onChange={(e) => set({ guide: e.target.value.slice(0, BRAND_GUIDE_MAX) })} />
          <span className="ch-muted">{draft.guide.length} / {BRAND_GUIDE_MAX}</span>
        </Field>

        {/* egen fieldset (ikke Field/label): radioknapper i en ytre <label> ville alltid velge den første */}
        <fieldset className="ch-field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ padding: 0 }}><span>{t('Malprofil')}</span></legend>
          <div role="radiogroup" aria-label={t('Malprofil')} data-ch-brand-templates={draft.templates ? 'on' : 'off'} style={{ display: 'grid', gap: 6 }}>
            <label className="ch-row" style={{ gap: 8 }}><input type="radio" name="ch-brand-templates" checked={!draft.templates} disabled={!canEdit} onChange={() => set({ templates: false })} data-ch-brand-templates-off="" />{t('Av – bruk malenes originale design (standard)')}</label>
            <label className="ch-row" style={{ gap: 8 }}><input type="radio" name="ch-brand-templates" checked={draft.templates} disabled={!canEdit} onChange={() => set({ templates: true })} data-ch-brand-templates-on="" />{t('På – bruk menighetens designprofil der det er relevant')}</label>
          </div>
          <span className="ch-muted">{t('Gjelder hele menigheten: fargevalget «Menighetens profil», designforslag og font på nye tekster. Malene endres aldri automatisk, og hver bruker kan slå profilen av for seg selv. Bare Admin og Designer kan endre denne innstillingen.')}</span>
        </fieldset>

        {row.at && <p className="ch-muted">{t('Sist endret')} {fmt(row.at)}{row.by ? ' · ' + row.by : ''}</p>}
        {err && <p className="ch-note warn" role="alert">{err}</p>}
        {canEdit && (
          <div className="ch-row">
            <Btn kind="primary" onClick={save} disabled={!dirty} data-ch-brand-save="">{t(row.saved ? 'Lagre profilen' : 'Opprett profilen')}</Btn>
            {dirty && <Btn onClick={() => { setDraft(row.saved ?? defaultBrand()); setErr(null) }}>{t('Angre endringene')}</Btn>}
            {dirty && <Badge tone="warn">{t('Ikke lagret')}</Badge>}
          </div>
        )}
      </div>
    </Card>
  )
}
