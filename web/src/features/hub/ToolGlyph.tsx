import type { ToolId } from '../../domain/tool'
import styles from './ToolGlyph.module.css'

/* Formene bygger på Fluent UI System Icons (MIT, © Microsoft Corporation); materialet (svart og klart glass) er vårt eget.
   Hvert ikon er lag bakfra og fram: «ink» er svart glass, «clear» er klart, matt glass. hsl: står fast i lys modus. */
type Layer = readonly [kind: 'ink' | 'clear', d: string, transform?: string]
const GLYPHS: Record<ToolId, { box: number; layers: readonly Layer[] }> = {
  'motion-design': { box: 48, layers: [
    ['clear', 'm22.5 24 16.23-11.33A3.35 3.35 0 0 1 44 15.42v17.16c0 2.7-3.05 4.3-5.27 2.75z'],
    ['ink', 'M4 16.25C4 12.8 6.8 10 10.25 10h14.5C28.2 10 31 12.8 31 16.25v15.5C31 35.2 28.2 38 24.75 38h-14.5A6.25 6.25 0 0 1 4 31.75z'],
  ] },
  'photo-design': { box: 48, layers: [
    ['ink', 'M6 12.25C6 8.8 8.8 6 12.25 6h23.5C39.2 6 42 8.8 42 12.25v23.5C42 39.2 39.2 42 35.75 42h-23.5A6.25 6.25 0 0 1 6 35.75z'],
    ['clear', 'M40.83 39.39 26.47 25.03a3.5 3.5 0 0 0-4.94 0L7.16 39.39A6.2 6.2 0 0 0 12.25 42h23.5c2.1 0 3.95-1.03 5.08-2.62'],
    ['clear', 'M27 17a4 4 0 1 1 8 0 4 4 0 0 1-8 0'],
  ] },
  'loop-studio': { box: 48, layers: [
    ['ink', 'M6 12.25C6 8.8 8.8 6 12.25 6h23.5C39.2 6 42 8.8 42 12.25v23.5C42 39.2 39.2 42 35.75 42h-23.5A6.25 6.25 0 0 1 6 35.75z'],
    ['clear', 'm14.71 2.29-.08-.08a1 1 0 0 0-1.33.08l-.08.09a1 1 0 0 0 .08 1.32L14.6 5H8.76a7 7 0 0 0-5.57 10.9 1 1 0 0 0 1.63-1.17l-.14-.22A5 5 0 0 1 9 7h5.6l-1.3 1.3-.08.08a1 1 0 0 0 1.5 1.33l3-3 .08-.1a1 1 0 0 0-.08-1.32zm6.08 5.77a1 1 0 0 0-1.62 1.18A5 5 0 0 1 15 16.99H9.41l1.3-1.3.08-.09a1 1 0 0 0 0-1.23l-.08-.09-.1-.08a1 1 0 0 0-1.23 0l-.09.08-3 3-.08.1a1 1 0 0 0 0 1.23l.08.09 3 3 .1.09a1 1 0 0 0 1.4-1.41l-.08-.09-1.3-1.3h5.83A7 7 0 0 0 20.8 8.05', 'translate(7.8 7.8) scale(1.35)'],
  ] },
  'thumbnail-studio': { box: 48, layers: [
    ['ink', 'M3 15.25C3 11.8 5.8 9 9.25 9h29.5C42.2 9 45 11.8 45 15.25v17.5C45 36.2 42.2 39 38.75 39H9.25A6.25 6.25 0 0 1 3 32.75z'],
    ['clear', 'M19 17.6c0-1.95 2.1-3.15 3.78-2.2l9.7 5.4a2.52 2.52 0 0 1 0 4.4l-9.7 5.4A2.52 2.52 0 0 1 19 28.4z'],
  ] },
  'campaign-studio': { box: 48, layers: [
    ['clear', 'M41 17.2a7 7 0 0 1 0 12.6z'],
    ['ink', 'M12.6 30h7.2l1.9 9a2.8 2.8 0 0 1-2.75 3.4h-2.3A2.8 2.8 0 0 1 13.9 40z'],
    ['clear', 'M10.7 16H17v15h-6.3A6.7 6.7 0 0 1 4 24.3v-1.6A6.7 6.7 0 0 1 10.7 16z'],
    ['ink', 'M15.5 16 34.9 7.4A3 3 0 0 1 39 10.2v26.6a3 3 0 0 1-4.1 2.8L15.5 31z'],
  ] },
  'isolate-subject': { box: 48, layers: [
    ['clear', 'M10.25 6.5a3.75 3.75 0 0 0-3.75 3.75v5.5a1.25 1.25 0 1 1-2.5 0v-5.5C4 6.8 6.8 4 10.25 4h5.5a1.25 1.25 0 1 1 0 2.5zm0 35q-.3 0-.57-.04l-.04-.01a3.75 3.75 0 0 1-3.14-3.7v-5.5a1.25 1.25 0 1 0-2.5 0v5.5C4 41.2 6.8 44 10.25 44h5.5a1.25 1.25 0 0 0 0-2.5zM41.5 10.25a3.75 3.75 0 0 0-3.75-3.75h-5.5a1.25 1.25 0 1 1 0-2.5h5.5C41.2 4 44 6.8 44 10.25v5.5a1.25 1.25 0 1 1-2.5 0zM37.75 41.5q.27 0 .52-.04h.04a3.75 3.75 0 0 0 3.19-3.71v-5.5a1.25 1.25 0 1 1 2.5 0v5.5C44 41.2 41.2 44 37.75 44h-5.5a1.25 1.25 0 0 1 0-2.5z'],
    ['ink', 'M24 31c8.2 0 13.4 3.3 13.4 7.8 0 1.2-.9 2.2-2.1 2.2H12.7c-1.2 0-2.1-1-2.1-2.2 0-4.5 5.2-7.8 13.4-7.8'],
    ['ink', 'M24 29a9.5 9.5 0 1 0 0-19 9.5 9.5 0 0 0 0 19'],
  ] },
  mockups: { box: 32, layers: [
    ['ink', 'M4 9.25C4 7.45 5.46 6 7.25 6h17.5C26.55 6 28 7.46 28 9.25v9.5c0 1.8-1.46 3.25-3.25 3.25H7.25A3.25 3.25 0 0 1 4 18.75z'],
    ['ink', 'M3 23.4a1.3 1.3 0 1 0 0 2.6h26a1.3 1.3 0 1 0 0-2.6z'],
    ['clear', 'M2 14a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z'],
  ] },
}

/** Verktøyets ikon i svart og klart glass. */
export function ToolGlyph({ id }: { id: ToolId }) {
  const { box, layers } = GLYPHS[id]
  const ref = (part: string) => `glyph-${id}-${part}`
  return (
    <svg className={styles.glyph} viewBox={`0 0 ${box} ${box}`} aria-hidden="true">
      <defs>
        <linearGradient id={ref('ink')} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--ink-top, hsl(0 0% 9%))' }} />
          <stop offset="0.25" style={{ stopColor: 'var(--ink, hsl(0 0% 0%))' }} />
          <stop offset="1" style={{ stopColor: 'var(--ink-end, hsl(0 0% 0%))' }} />
        </linearGradient>
        <linearGradient id={ref('clear')} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="hsl(0 0% 100%)" stopOpacity="0.92" />
          <stop offset="1" stopColor="hsl(214 20% 90%)" stopOpacity="0.62" />
        </linearGradient>
        <linearGradient id={ref('rim')} x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0" stopColor="hsl(0 0% 100%)" stopOpacity="0.95" />
          <stop offset="0.45" stopColor="hsl(0 0% 100%)" stopOpacity="0.12" />
          <stop offset="1" stopColor="hsl(0 0% 100%)" stopOpacity="0.6" />
        </linearGradient>
        {layers.map(([, d], i) => <clipPath key={d} id={ref(`clip${i}`)}><path d={d} clipRule="evenodd" /></clipPath>)}
      </defs>
      {layers.map(([kind, d, transform], i) => (
        <path
          key={d} d={d} transform={transform} fillRule="evenodd" clipPath={`url(#${ref(`clip${i}`)})`}
          fill={`url(#${ref(kind)})`} stroke={`url(#${ref('rim')})`} strokeWidth={box / 28}
        />
      ))}
    </svg>
  )
}
