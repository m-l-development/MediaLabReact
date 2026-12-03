import { useT } from '../i18n/i18n'
import s from './Templates.module.css'

/**
 * «Bruk malens originale design» i malvelgerne (Photo, Thumbnail): ett klikk tar bort fargevalget, så malene vises og
 * brukes slik de er laget. Aktiv (aria-pressed) når ingen farger overstyrer malene – det er standard.
 */
export function OriginalDesignButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  const t = useT()
  return (
    <button type="button" className={s.palBtn} aria-pressed={on} title={t('tpl.originalTitle')} data-tpl-original={on ? 'on' : 'off'} onClick={onClick}>
      <span aria-hidden="true">{on ? '✓' : '↺'}</span>
      <span className={s.palName}>{t(on ? 'tpl.originalOn' : 'tpl.original')}</span>
    </button>
  )
}
