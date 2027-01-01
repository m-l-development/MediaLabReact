import { useT, type Translate } from '../i18n/i18n'
import type { MessageKey } from '../i18n/messages'
import { no } from '../i18n/messages'
import { useStore } from '../lib/store'
import { downloadBlob } from './download'
import { exportQueue, type ExportJob, type ExportQueue } from './queue'
import s from './ExportQueuePanel.module.css'

/** Norske tekster i køen → nøkkelen, så de vises på brukerens språk. */
const KNOWN: MessageKey[] = ['export.err.canceled', 'export.err.generic', 'export.err.memory', 'export.note.webpFallback']
const say = (t: Translate, text: string) => {
  const k = KNOWN.find((x) => no[x] === text)
  return k ? t(k) : text
}

function status(t: Translate, j: ExportJob): string {
  switch (j.status) {
    case 'queued':
      return t('export.queue.queued')
    case 'running':
      return t('export.queue.running', { pct: Math.round(j.progress * 100) }) + (j.attempts > 1 ? ` · ${t('export.queue.attempt', { n: j.attempts })}` : '')
    case 'done':
      return t('export.queue.done')
    case 'canceled':
      return t('export.queue.canceled')
    case 'error':
      return t('export.queue.error')
  }
}

/**
 * Kompakt liste over eksportjobbene (nede til venstre), med last ned, avbryt og prøv igjen. Vises bare når køen har
 * jobber. Ferdige filer er allerede lastet ned av verktøyet; «Last ned» her henter dem igjen.
 * `flow`: på mobil står listen kompakt i sideflyten (rett over ikonlinjen, MobileDock), så den aldri dekker knappene.
 */
export function ExportQueuePanel({ queue = exportQueue, flow = false }: { queue?: ExportQueue; flow?: boolean }) {
  const t = useT()
  const jobs = useStore(queue.store)
  if (!jobs.length) return null
  const finished = jobs.some((j) => j.status === 'done' || j.status === 'error' || j.status === 'canceled')
  return (
    <section className={flow ? `${s.panel} ${s.flow}` : s.panel} aria-label={t('export.queue.title')} data-export-queue="" data-ml-solid="">
      <div className={s.head}>
        <span>{t('export.queue.title')}</span>
        {finished && <button type="button" className={s.btn} data-export-clear="" onClick={() => queue.clearFinished()}>{t('export.queue.clear')}</button>}
      </div>
      <ul className={s.list}>
        {jobs.map((j) => (
          <li key={j.id} className={s.job} data-export-job={j.status}>
            <div className={s.top}>
              <span className={s.name} title={j.name}>{j.name}</span>
              <span className={s.fmt}>{j.format}</span>
            </div>
            <span className={s.status} role={j.status === 'running' ? 'status' : undefined}>{status(t, j)}</span>
            {j.status === 'running' && <progress className={s.bar} max={1} value={j.progress} />}
            {j.status === 'error' && j.error && <span className={s.err} role="alert">{say(t, j.error)}</span>}
            {j.note && <span className={s.note}>{say(t, j.note)}</span>}
            <div className={s.btns}>
              {j.status === 'done' && j.result && <button type="button" className={s.btn} onClick={() => downloadBlob(j.result as Blob, j.name)}>{t('export.queue.download')}</button>}
              {(j.status === 'queued' || j.status === 'running') && <button type="button" className={s.btn} data-export-cancel="" onClick={() => queue.cancel(j.id)}>{t('export.queue.cancel')}</button>}
              {(j.status === 'error' || j.status === 'canceled') && <button type="button" className={s.btn} data-export-retry="" onClick={() => queue.retry(j.id)}>{t('export.queue.retry')}</button>}
              {j.status !== 'running' && j.status !== 'queued' && <button type="button" className={s.btn} onClick={() => queue.remove(j.id)}>{t('export.queue.remove')}</button>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
