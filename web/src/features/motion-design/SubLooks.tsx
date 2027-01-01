'use no memo'
// Komponentene leser fra kontrolleren (c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useRef } from 'react'
import type { MotionController } from './controller'
import { SUBSTYLE, type SubAt } from './engine/model'
import { drawSubSample } from './engine/render'
import { SUB_PLACES, SUBLOOKS, withLook, type SubLook } from './engine/subs'
import { loadFonts } from '../../shared/fonts/loader'
import type { Tx } from './texts'
import s from './MotionDesign.module.css'

/** Bildet på en stil: tegnet med den samme motoren som videoen. */
function Sample({ look, text }: { look: SubLook; text: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let on = true
    const st = withLook(SUBSTYLE, look.k)
    const draw = () => {
      const c = ref.current
      const g = on ? c?.getContext('2d') : null
      if (!c || !g) return
      const bg = g.createLinearGradient(0, 0, c.width, c.height)
      bg.addColorStop(0, '#5d6a72')
      bg.addColorStop(1, '#2b3136')
      g.fillStyle = bg
      g.fillRect(0, 0, c.width, c.height)
      drawSubSample(g, c.width, c.height, st, text)
    }
    draw()
    // tegnes på nytt når fonten er lastet
    void loadFonts([{ font: st.font, weight: st.weight }]).then(draw)
    return () => {
      on = false
    }
  }, [look, text])
  return <canvas ref={ref} className={s.lookCv} width={288} height={162} aria-hidden="true" />
}

/** De ferdige stilene: ett trykk bytter utseendet på alle undertekstene. */
export function SubLooks({ c, tx }: { c: MotionController; tx: Tx }) {
  const st = c.s.proj?.subStyle
  if (!st) return null
  const plain = !st.look && !st.textStyle && (Object.keys(SUBSTYLE) as (keyof typeof SUBSTYLE)[]).every((k) => st[k] === SUBSTYLE[k])
  const text = tx('Gud er god, hver dag')
  return (
    <>
      {([['classic', tx('Klassiske stiler')], ['modern', tx('Moderne stiler')]] as const).map(([g, title]) => (
        <div key={g} className={s.lookGroup}>
          <span className={s.eyebrowSm}>{title}</span>
          <div className={s.looks} role="group" aria-label={title}>
            {SUBLOOKS.filter((l) => l.group === g).map((l) => (
              <button key={l.k} type="button" className={s.look} data-md-sublook={l.k} aria-pressed={l.k === 'vanlig' ? plain : st.look === l.k} onClick={() => c.setSubLook(l.k)}>
                <Sample look={l} text={l.k === 'ettord' ? text.split(' ')[0] ?? text : text} />
                <span>{tx(l.name)}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

const NAMES = { tl: 'Oppe til venstre', tc: 'Oppe i midten', tr: 'Oppe til høyre', ml: 'Midt på til venstre', mc: 'Midt på skjermen', mr: 'Midt på til høyre', bl: 'Nede til venstre', bc: 'Nede i midten', br: 'Nede til høyre' } as const

/** Ni faste plasser. Er teksten dratt et annet sted, er ingen av dem valgt. */
export function SubPlace({ val, on, tx }: { val: SubAt; on: (a: SubAt) => void; tx: Tx }) {
  return (
    <div className={`${s.placeGrid} ${s.subPlace}`} role="group" aria-label={tx('Plassering')}>
      {SUB_PLACES.map(([k, a]) => {
        const name = tx(NAMES[k as keyof typeof NAMES])
        return <button key={k} type="button" data-md-subplace={k} title={name} aria-label={name} aria-pressed={a.pos === val.pos && a.align === val.align && Math.abs(a.x - val.x) < 0.005 && Math.abs(a.y - val.y) < 0.005} onClick={() => on(a)}><i /></button>
      })}
    </div>
  )
}
