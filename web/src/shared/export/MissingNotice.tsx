import { useEffect, useState } from 'react'
import { useT } from '../i18n/i18n'
import { missingFonts, nameList, type FontUse, type Missing } from './missing'
import s from './MissingNotice.module.css'

/** Varselet i eksportpanelene om manglende bilder og fonter. Vises bare når noe mangler; eksporten kan alltid fortsette. */
export function MissingNotice({ missing, fonts }: { missing: Missing; fonts: readonly FontUse[] }) {
  const t = useT()
  const key = JSON.stringify(fonts.map((f) => [f.font, f.weight ?? 400, !!f.italic]))
  const [res, setRes] = useState<{ key: string; bad: string[] }>({ key: '', bad: [] })
  useEffect(() => {
    let live = true
    const list = (JSON.parse(key) as [string, number | string, boolean][]).map(([font, weight, italic]) => ({ font, weight, italic }))
    void missingFonts(list).then((bad) => { if (live) setRes({ key, bad }) }, () => undefined)
    return () => {
      live = false
    }
  }, [key])
  const bad = res.key === key ? res.bad : []
  // området finnes alltid, så skjermlesere leser opp varselet når det kommer etterpå
  return (
    <div role="status" data-export-missing="" className={missing.empty.length || missing.lost.length || bad.length ? s.box : s.none}>
      {missing.empty.length > 0 && <span data-export-empty="">{t('export.missing.empty', { names: nameList(missing.empty) })}</span>}
      {missing.lost.length > 0 && <span data-export-lost="">{t('export.missing.lost', { names: nameList(missing.lost) })}</span>}
      {bad.length > 0 && <span data-export-fonts="">{t('export.missing.fonts', { names: nameList(bad) })}</span>}
    </div>
  )
}
