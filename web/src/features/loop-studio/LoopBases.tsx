'use no memo'
/* Lagrede grunnoppsett på startsiden (media-lab/src/pages/loop-studio/bases.jsx): personlige og felles for menigheten.
   «Ny serie fra dette» lager et eget prosjekt fra grunnoppsettet (grunnoppsettet endres ikke). Sletting krever bekreftelse;
   et felles grunnoppsett slettes for hele menigheten. */
import { useEffect, useState } from 'react'
import { newBaseId, type BaseEntry } from './bases'
import type { HomeVals } from './home-controller'
import st from '../../shared/ui/Start.module.css'
import P from './Home.module.css'

const NAMES: Record<string, string> = { week: 'Ukeprogram', sunday: 'Søndagsmøte', youth: 'Ungdomsmøte', blank: 'Tom mal' }

export function LoopBases({ v, tx }: { v: HomeVals; tx: (s: unknown) => string }) {
  const B = v.bases
  const [s, setS] = useState<{ mine: BaseEntry[]; church: BaseEntry[]; loading: boolean; err: string }>(() => ({ mine: B.personal.list(), church: [], loading: !!B.central?.available(), err: '' }))
  const load = () => {
    if (!B.central?.available()) { setS((x) => ({ ...x, loading: false })); return }
    B.central.list().then(
      (church) => setS((x) => ({ ...x, church, loading: false })),
      () => setS((x) => ({ ...x, loading: false, err: 'Menighetens grunnoppsett kunne ikke hentes.' })),
    )
  }
  // hentes når siden åpnes, og på nytt når fanen blir synlig og hvert 30. sekund (TB-596FE4: grunnoppsett som andre
  // i menigheten lagret mens siden var åpen, kom ikke fram før siden ble åpnet på nytt) – som felles grunnoppsett ellers
  useEffect(() => {
    load()
    const tick = () => { if (document.visibilityState === 'visible') load() }
    const t = setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- load bruker bare stabile tjenester
  }, [])
  const del = async (e: BaseEntry, kind: 'f' | 'p') => {
    if (!await B.confirm(tx('Slette grunnoppsettet') + ' «' + e.name + '»?\n\n' + tx(kind === 'f' ? 'Det slettes for hele menigheten. Serier som allerede er laget fra det, beholdes.' : 'Serier som allerede er laget fra det, beholdes.'))) return
    try {
      if (kind === 'f' && B.central) { await B.central.remove(e.id); load() }
      else { B.personal.remove(e.id); setS((x) => ({ ...x, mine: B.personal.list() })) }
    } catch {
      setS((y) => ({ ...y, err: 'Grunnoppsettet kunne ikke slettes. Prøv igjen.' }))
    }
  }
  /**
   * «Del med menigheten» (TB-A43E52/TB-B4A133): et personlig grunnoppsett legges til i menighetens felles liste (kopi med
   * ny ID; det personlige beholdes). Egne bilder lastes opp til menighetens filer, så de andre ser dem.
   */
  const [sharing, setSharing] = useState('')
  const share = async (e: BaseEntry) => {
    if (!B.central || sharing) return
    setSharing(e.id)
    try {
      const p = B.prepare ? await B.prepare(e.data) : { data: e.data, failed: 0 }
      await B.central.add({ ...e, id: newBaseId(), data: p.data, savedAt: Date.now(), ...(B.by ? { by: B.by } : {}) })
      setS((x) => ({ ...x, err: p.failed ? String(p.failed) + ' ' + tx('bilder kunne ikke lastes opp og vises ikke for de andre.') : '' }))
      load()
    } catch {
      setS((y) => ({ ...y, err: 'Grunnoppsettet kunne ikke deles. Prøv igjen.' }))
    }
    setSharing('')
  }
  const all: ['f' | 'p', BaseEntry][] = [...s.church.map((e) => ['f', e] as ['f', BaseEntry]), ...s.mine.map((e) => ['p', e] as ['p', BaseEntry])]
  return (
    <section data-ch-loop-bases="1" className={st.section}>
      <h2 className={st.h2}>{tx('Lagrede grunnoppsett')}</h2>
      {s.err ? <p role="alert" style={{ margin: 0, color: 'var(--color-danger)', fontSize: '13px' }}>{tx(s.err)}</p> : null}
      {!all.length ? (
        <p data-ch-loop-bases-empty="1" className={st.note}>
          {tx(s.loading ? 'Laster …' : 'Ingen lagrede grunnoppsett ennå. Åpne demoen og trykk «Lagre som grunnoppsett», eller start med en tom mal over.')}
        </p>
      ) : (
        <div className={st.grid} data-size="l">
          {all.map(([k, e]) => {
            const q = { mal: e.base, grunn: k + '-' + e.id }
            return (
              <div key={k + e.id} data-ch-loop-base={e.name} className={P.setCard}>
                <span className={st.meta}>
                  {tx(k === 'f' ? 'Felles for menigheten' : 'Personlig – bare for deg')} · {tx(NAMES[e.base] ?? 'Egen')}
                </span>
                <b className={st.name}>{e.name}</b>
                <span className={st.meta}>{e.data.slides.length} {e.data.slides.length === 1 ? 'slide' : 'slides'}{k === 'f' && e.by ? ' · ' + tx('lagret av') + ' ' + e.by : ''}</span>
                <div className={P.setActions}>
                  <a
                    href={B.editorHref(q)}
                    data-ch-loop-base-open="1"
                    className={st.button}
                    onClick={(ev) => {
                      if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return
                      ev.preventDefault()
                      B.open(q)
                    }}
                  >
                    {tx('Ny serie fra dette')}
                  </a>
                  {k === 'p' && B.central?.available() && (
                    <button type="button" data-ch-loop-base-share="1" disabled={!!sharing} onClick={() => void share(e)} className={st.button}>{tx(sharing === e.id ? 'Deler …' : 'Del med menigheten')}</button>
                  )}
                  <button type="button" onClick={() => void del(e, k)} className={st.quiet}>{tx('Slett')}</button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
