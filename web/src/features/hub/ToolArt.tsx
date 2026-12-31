import type { ToolId } from '../../domain/tool'
import s from './ToolArt.module.css'

/** Bildene er laget av gratis arkivbilder (se media-lab/public/images/hub/kilder.json). */
const IMG = (n: string) => `/images/hub/${n}.webp`
const Pic = ({ n, className }: { n: string; className?: string | undefined }) => <img className={className} src={IMG(n)} alt="" loading="lazy" draggable={false} />

/** Bildet på hvert verktøykort: noe som er laget, satt inn i det verktøyet gjør. Bevegelsen er ren CSS (transform og opacity). */
export function ToolArt({ id }: { id: ToolId }) {
  if (id === 'motion-design') {
    return (
      <span className={s.art} data-art="motion" aria-hidden="true">
        <span className={s.ruler} />
        <span className={s.clips}>
          {['leir', 'konsert', 'kaffe', 'paske', 'middag'].map((n) => <Pic key={n} n={n} />)}
        </span>
        <span className={s.sound}><svg viewBox="0 0 400 24" preserveAspectRatio="none"><path d={WAVE} /></svg></span>
        <span className={s.head} />
      </span>
    )
  }
  if (id === 'photo-design') {
    return (
      <span className={s.art} data-art="photo" aria-hidden="true">
        <Pic n="mikbg" className={s.fill} />
        <span className={s.layer}><Pic n="miktittel" /><i /><i /><i /><i /></span>
        <Pic n="mikrofon" className={s.fill} />
      </span>
    )
  }
  if (id === 'loop-studio') return <span className={s.art} data-art="loop" aria-hidden="true">{['loop1', 'loop2', 'loop3'].map((n) => <Pic key={n} n={n} className={s.fill} />)}<span className={s.dots}><i /><i /><i /></span></span>
  if (id === 'thumbnail-studio') return <span className={s.art} data-art="thumb" aria-hidden="true"><Pic n="sang" className={s.fill} /><span className={s.wide}><svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z" /></svg><em>32:10</em></span></span>
  if (id === 'campaign-studio') return <span className={s.art} data-art="campaign" aria-hidden="true"><Pic n="paske169" /><Pic n="paske" /><Pic n="paske916" /></span>
  if (id === 'isolate-subject') return <span className={s.art} data-art="isolate" aria-hidden="true"><Pic n="kopp" /></span>
  if (id === 'mockups') return <span className={s.art} data-art="mockup" aria-hidden="true"><Pic n="imac" className={s.fill} /></span>
  return null
}

const WAVE = Array.from({ length: 100 }, (_, i) => { const h = 2 + Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.31)) * 9; return `M${i * 4 + 2} ${(12 - h).toFixed(1)}v${(h * 2).toFixed(1)}` }).join('')
