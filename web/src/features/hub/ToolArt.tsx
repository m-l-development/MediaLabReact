import type { ToolId } from '../../domain/tool'
import s from './ToolArt.module.css'

/** Små tegninger av hva verktøyene gjør: tidslinjen spilles av, laget flyttes, og bildene går i loop. Ren SVG og CSS. */
export function ToolArt({ id }: { id: ToolId }) {
  if (id === 'motion-design') {
    return (
      <svg className={s.art} viewBox="0 0 240 104" aria-hidden="true">
        <path className={s.tick} d="M4 6v5M34 6v5M64 6v5M94 6v5M124 6v5M154 6v5M184 6v5M214 6v5" />
        <rect className={s.c1} x="4" y="20" width="76" height="16" rx="4" />
        <rect className={s.c2} x="4" y="42" width="64" height="30" rx="4" />
        <rect className={s.c3} x="71" y="42" width="92" height="30" rx="4" />
        <rect className={s.c2} x="166" y="42" width="70" height="30" rx="4" />
        <rect className={s.c1} x="4" y="78" width="232" height="16" rx="4" />
        <path className={s.wave} d="M12 86h4M20 83v6M26 81v10M32 84v4M38 82v8M44 80v12M50 84v4M56 82v8M62 85v2M68 81v10M74 83v6M80 80v12M86 84v4M92 82v8M98 85v2M104 81v10M110 83v6M116 80v12M122 84v4M128 82v8M134 85v2M140 81v10M146 83v6M152 80v12M158 84v4M164 82v8M170 85v2M176 81v10M182 83v6M188 80v12M194 84v4M200 82v8M206 85v2M212 81v10M218 83v6M224 84v4" />
        <g className={s.head}><path d="M4 8v90" /><path className={s.knob} d="M0 2h8v5l-4 4-4-4z" /></g>
      </svg>
    )
  }
  if (id === 'photo-design') {
    return (
      <svg className={s.art} viewBox="0 0 240 104" aria-hidden="true">
        <rect className={s.c1} x="62" y="4" width="116" height="96" rx="4" />
        <path className={s.c2} d="M62 82l30-28 24 22 18-15 44 36a4 4 0 0 1-4 3H66a4 4 0 0 1-4-4z" />
        <g className={s.layer}>
          <circle className={s.c3} cx="142" cy="34" r="15" />
          <rect className={s.sel} x="124" y="16" width="36" height="36" />
          <path className={s.grip} d="M121 13h6v6h-6zM157 13h6v6h-6zM121 49h6v6h-6zM157 49h6v6h-6z" />
        </g>
      </svg>
    )
  }
  if (id !== 'loop-studio') return null
  return (
    <svg className={s.art} viewBox="0 0 240 104" aria-hidden="true">
      <g className={s.reel}>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i} transform={`translate(${i * 124 - 118} 0)`}>
            <rect className={i % 2 ? s.c2 : s.c1} x="4" y="16" width="116" height="66" rx="4" />
            <path className={s.text} d={i % 2 ? 'M16 54h56M16 66h34' : 'M16 54h40M16 66h64'} />
          </g>
        ))}
      </g>
      <path className={s.dots} d="M104 96h.01M112 96h.01M120 96h.01M128 96h.01M136 96h.01" />
    </svg>
  )
}
