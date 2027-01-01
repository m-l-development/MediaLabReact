import { useT } from '../i18n/i18n'
import { Icon } from '../ui/Icon'
import s from './Templates.module.css'

/** Stjernen øverst på et malkort. Ligger ved siden av kortets knapp (en knapp kan ikke ligge i en knapp). */
export function FavStar({ id, name, on, onToggle }: { id: string; name: string; on: boolean; onToggle: (id: string) => void }) {
  const t = useT()
  const label = t(on ? 'tpl.favOff' : 'tpl.favOn')
  return (
    <button type="button" className={s.fav} aria-pressed={on} aria-label={`${label}: ${name}`} title={label} data-tpl-fav={id} onClick={() => onToggle(id)}>
      <Icon name="star" size={18} />
    </button>
  )
}
