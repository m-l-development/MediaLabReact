'use no memo'
import { sendTargets } from '../../app/send-targets'
import { toolTitleKey } from '../../shared/i18n/messages'
import type { ToolId } from '../../domain/tool'
import { useT } from '../../shared/i18n/i18n'
import P from './LoopStudio.module.css'

export interface LoopSend {
  /** Navnet på den siste ferdige videoen (null før noe er eksportert). */
  video: string | null
  /** Loopen er endret etter at videoen ble laget. */
  stale: boolean
  hasSlides: boolean
  disabled: boolean
  sendVideo(to?: ToolId): void
  sendStill(to?: ToolId): void
}

const row = { display: 'flex', gap: '8px', flexWrap: 'wrap' } as const
const btn = { minHeight: '36px', padding: '0 14px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-pill)', background: 'var(--color-surface-raised)', color: 'var(--color-text-strong)', font: 'inherit', fontSize: '13px', fontWeight: 600, cursor: 'pointer' } as const

/** «Lagre i Dine medier» og «Bruk i …» (SHR-02): videoen eller stillbildet åpnes i et annet studio uten ny opplasting. */
export function SendCard({ s, tx }: { s: LoopSend; tx: (x: unknown) => string }) {
  const t = useT()
  const list = (kind: 'video' | 'image', send: (to?: ToolId) => void) => (
    <div style={row}>
      <button type="button" disabled={s.disabled} onClick={() => send()} style={{ ...btn, opacity: s.disabled ? 0.4 : 1 }} className={P.scp1} data-loop-send={kind}>{tx('Lagre i Dine medier')}</button>
      {sendTargets('loop-studio', kind).map((x) => (
        <button key={x.id} type="button" disabled={s.disabled} onClick={() => send(x.id)} style={{ ...btn, opacity: s.disabled ? 0.4 : 1 }} className={P.scp1} data-loop-send={`${kind}-${x.id}`}>{t('share.useIn', { tool: t(toolTitleKey(x.id)) })}</button>
      ))}
    </div>
  )
  return (
    <div data-loop-send-card="" style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '16px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
      <div style={{ fontSize: '15px', fontWeight: 700 }}>{tx('Bruk i et annet studio')}</div>
      <div style={{ fontSize: '13px', fontWeight: 600 }}>{tx('Videoen')}</div>
      {s.video
        ? <><div style={{ fontSize: '12px', color: 'var(--color-text-muted)', overflowWrap: 'anywhere' }}>{s.video}</div>{s.stale && <div role="status" data-loop-send-stale="" style={{ fontSize: '12.5px', lineHeight: 1.5 }}>{tx('Loopen er endret etter at videoen ble laget. Lag videoen på nytt for å få med endringene.')}</div>}{list('video', s.sendVideo)}</>
        : <div style={{ fontSize: '13px', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>{tx('Lag en MP4 eller ta opp videoen først. Da kan den sendes videre herfra.')}</div>}
      <div style={{ fontSize: '13px', fontWeight: 600 }}>{tx('Stillbilde av forhåndsvisningen')}</div>
      {s.hasSlides ? list('image', s.sendStill) : <div style={{ fontSize: '13px', color: 'var(--color-text-muted)' }}>{tx('Legg til en slide først.')}</div>}
    </div>
  )
}
