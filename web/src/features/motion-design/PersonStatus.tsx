import type { MotionController } from './controller'
import type { Tx } from './texts'
import s from './MotionDesign.module.css'

/** Hvor langt appen er kommet med å finne personen i videoen (under valget «Bak personen»). */
export function PersonStatus({ c, tx }: { c: MotionController; tx: Tx }) {
  const st = c.s.person
  const none = !st && c.personNowhere()
  return (
    <div className={s.replace} style={{ flexWrap: 'wrap' }} data-md-person={st?.at ?? (none ? 'none' : 'ok')} role="status">
      {none && <span>{tx('Legg teksten over en video eller et bilde med en person på videosporet.')}</span>}
      {!st && !none && <span>{tx('Personen er klar.')}</span>}
      {st?.at === 'wait' && <span>{tx('Gjør klar personen …')}</span>}
      {st?.at === 'load' && <span>{st.pct ? tx('Laster ned AI-modellen … {pct} %', { pct: st.pct }) : tx('Starter AI-modellen …')}</span>}
      {st?.at === 'run' && <span>{tx('Finner personen i videoen … {pct} %. Du kan jobbe videre imens.', { pct: st.pct })}</span>}
      {(st?.at === 'load' || st?.at === 'run') && <button type="button" className={s.linkBtn} onClick={() => c.stopPerson()}>{tx('Avbryt')}</button>}
      {st?.at === 'ask' && (
        <>
          <span>{tx('Teksten ligger foran til personen er funnet i {n} sekunder video.', { n: st.secs })}</span>
          <button type="button" className={s.mini} onClick={() => c.startPerson()}>{tx('Finn personen')}</button>
        </>
      )}
      {st?.at === 'err' && (
        <>
          <span>{tx('Klarte ikke å finne personen. Sjekk nettet og prøv igjen.')}</span>
          <button type="button" className={s.mini} onClick={() => c.startPerson()}>{tx('Prøv igjen')}</button>
        </>
      )}
    </div>
  )
}
