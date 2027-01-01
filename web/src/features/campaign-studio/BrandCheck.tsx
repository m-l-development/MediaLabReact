import { useMemo, useState } from 'react'
import { TemplateProfileSwitch } from '../brand/TemplateProfileSwitch'
import { useTemplateProfile } from '../brand/useTemplateProfile'
import { brandPick } from './brand-pick'
import type { TplPick } from './compose'
import type { Tx } from './texts'
import s from './CampaignStudio.module.css'

/**
 * Valgt mal med menighetens farger og fonter. Gjelder bare når malprofilen er på (samme regel som i Photo og Thumbnail);
 * `box` er avkrysningen, tom uten profil.
 */
export function useBranded(tx: Tx, picked: TplPick | null) {
  const { profile, brand } = useTemplateProfile()
  const [on, setOn] = useState(true)
  const pick = useMemo(() => (picked && profile && on ? brandPick(picked, profile) : picked), [picked, profile, on])
  const box = brand ? (
    <div className={s.rowWrap}>
      {profile && <label className={s.check}><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-cs-brand="" /><span>{tx('Bruk menighetens farger og fonter')}</span></label>}
      <TemplateProfileSwitch />
    </div>
  ) : null
  return { pick, box }
}
