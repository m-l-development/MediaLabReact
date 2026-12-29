import { useT } from '../../shared/i18n/i18n'
import { setPersonalTemplateProfile, useTemplateProfile, type Personal } from './useTemplateProfile'

/**
 * Den personlige malprofil-innstillingen (bare denne brukeren i denne nettleseren). Vises bare når menigheten har en
 * profil og du kan bruke den: når den er på sentralt (da kan du slå den av for deg), eller når du er Admin/Designer
 * (da kan du slå den på for ditt eget designarbeid uten at den blir obligatorisk for alle).
 */
export function TemplateProfileSwitch() {
  const t = useT()
  const p = useTemplateProfile()
  if (!p.brand || !p.churchId || !(p.central || p.canEdit)) return null
  const church = p.churchId
  return (
    <label title={t('tpl.profileNote')} data-tpl-profile="" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
      <span>{t('tpl.profile')}</span>
      <select value={p.personal ?? ''} onChange={(e) => setPersonalTemplateProfile(church, (e.target.value || null) as Personal)} data-tpl-profile-select="">
        <option value="">{t('tpl.profileFollow', { state: t(p.central ? 'tpl.profileStateOn' : 'tpl.profileStateOff') })}</option>
        <option value="off">{t('tpl.profileOff')}</option>
        <option value="on">{t('tpl.profileOn')}</option>
      </select>
    </label>
  )
}
