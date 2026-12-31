import type { ReactNode } from 'react'
import s from './Start.module.css'

/** Overskriften på startsidene: navn og én setning til venstre, knappene til høyre (høyst én rød). */
export function StartHead({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className={s.head}>
      <div className={s.headText}>
        <h1 className={s.title} data-ml-title="">{title}</h1>
        {lead && <p className={s.lead}>{lead}</p>}
      </div>
      {children && <div className={s.actions}>{children}</div>}
    </header>
  )
}
