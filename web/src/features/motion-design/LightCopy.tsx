import type { MotionController, MState } from './controller'
import type { Project } from './engine/model'
import type { Tx } from './texts'
import s from './MotionDesign.module.css'

/** Lett arbeidskopi av store videoer: tilbud, fremdrift og sletting (i mediepanelet). */
export function LightCopy({ c, S, p, tx }: { c: MotionController; S: MState; p: Project; tx: Tx }) {
  const making = S.light ? p.media.find((m) => m.id === S.light?.id) : undefined
  const offer = p.media.filter((m) => c.isHeavy(m) && !S.lightHave.includes(m.id) && m.id !== S.light?.id)
  const have = p.media.filter((m) => S.lightHave.includes(m.id))
  if (!S.light && !offer.length && !have.length) return null
  return (
    <div className={s.replace} style={{ flexWrap: 'wrap' }} data-md-light="">
      {S.light && (
        <>
          <span role="status">{tx('Lager arbeidskopi av {name} … {pct} %', { name: making?.name ?? '', pct: S.light.pct })}</span>
          <button type="button" className={s.linkBtn} onClick={() => c.stopLight()}>{tx('Avbryt')}</button>
        </>
      )}
      {!S.light && offer[0] && (
        <>
          <span>{tx('{name} er en stor video. Med en lett arbeidskopi går redigeringen jevnere. Eksporten bruker alltid originalen.', { name: offer[0].name })}</span>
          <button type="button" className={s.mini} data-md-light-make="" onClick={() => offer[0] && void c.makeLight(offer[0])}>{tx('Lag lett arbeidskopi')}</button>
        </>
      )}
      {!S.light && !offer.length && have.length > 0 && (
        <>
          <span>{tx(have.length === 1 ? 'Forhåndsvisningen bruker en lett arbeidskopi av {name}.' : 'Forhåndsvisningen bruker lette arbeidskopier av {n} videoer.', { name: have[0]?.name ?? '', n: have.length })}</span>
          <button type="button" className={s.linkBtn} data-md-light-del="" onClick={() => void c.deleteLight(have.map((m) => m.id))}>{tx(have.length === 1 ? 'Slett arbeidskopien' : 'Slett arbeidskopiene')}</button>
        </>
      )}
    </div>
  )
}
