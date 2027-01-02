'use no memo'
/* Menighetens disk på startsiden (TB-BB67CB): looper som alle i menigheten kan åpne og endre. Bare Admin ser
   «Slett» (databasen avviser sletting fra andre uansett). Listen hentes på nytt når fanen blir synlig og hvert 30. sekund,
   som felles grunnoppsett (TB-596FE4). Video og musikk følger ikke med en delt loop. */
import { useEffect, useState } from 'react'
import type { LoopDiskRow } from '../../services/loop-disk'
import type { HomeVals } from './home-controller'
import st from '../../shared/ui/Start.module.css'
import P from './Home.module.css'

const NAMES: Record<string, string> = { week: 'Ukeprogram', sunday: 'Søndagsmøte', youth: 'Ungdomsmøte', blank: 'Tom mal' }

export function LoopSharedDisk({ v, tx }: { v: HomeVals; tx: (s: unknown) => string }) {
  const D = v.sharedDisk
  const church = D?.churchId() ?? null
  const [s, setS] = useState<{ rows: LoopDiskRow[]; loading: boolean; err: string }>({ rows: [], loading: true, err: '' })
  const load = () => {
    const c = D?.churchId()
    if (!D || !c) return
    D.svc.list(c).then(
      (rows) => setS({ rows, loading: false, err: '' }),
      () => setS((x) => ({ ...x, loading: false, err: 'Menighetens disk kunne ikke hentes.' })),
    )
  }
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
  }, [church])
  if (!D || !church) return null
  const admin = D.isAdmin()
  const del = async (e: LoopDiskRow) => {
    if (!await v.bases.confirm(tx('Slette loopen') + ' «' + e.name + '»?\n\n' + tx('Den slettes fra menighetens disk for alle i menigheten.'))) return
    try {
      await D.svc.remove(e.id)
      load()
    } catch {
      setS((y) => ({ ...y, err: 'Loopen kunne ikke slettes. Bare Admin kan slette.' }))
    }
  }
  return (
    <section data-ch-loop-shared="1" className={st.section}>
      <h2 className={st.h2}>{tx('Menighetens disk')}</h2>
      {s.err ? <p role="alert" style={{ margin: 0, color: 'var(--color-danger)', fontSize: '13px' }}>{tx(s.err)}</p> : null}
      {!s.rows.length ? (
        <p data-ch-loop-shared-empty="1" className={st.note}>
          {tx(s.loading ? 'Laster …' : 'Ingen looper på menighetens disk ennå. Velg «Menighetens disk» når du lagrer en loop.')}
        </p>
      ) : (
        <div className={st.grid} data-size="l">
          {s.rows.map((e) => {
            const q = { mal: e.base, fdisk: e.id }
            const n = Array.isArray(e.data?.slides) ? e.data.slides.length : 0
            return (
              <div key={e.id} data-ch-loop-shared-item={e.name} className={P.setCard}>
                <span className={st.meta}>
                  {tx('Menighetens disk')} · {tx(NAMES[e.base] ?? 'Egen')}
                </span>
                <b className={st.name}>{e.name}</b>
                <span className={st.meta}>{n} {n === 1 ? 'slide' : 'slides'} · {new Date(e.updated_at).toLocaleDateString()}</span>
                <div className={P.setActions}>
                  <a
                    href={v.bases.editorHref(q)}
                    data-ch-loop-shared-open="1"
                    className={st.button}
                    onClick={(ev) => {
                      if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return
                      ev.preventDefault()
                      v.bases.open(q)
                    }}
                  >
                    {tx('Åpne')}
                  </a>
                  {admin ? <button type="button" data-ch-loop-shared-del="1" onClick={() => void del(e)} className={st.quiet}>{tx('Slett')}</button> : null}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
