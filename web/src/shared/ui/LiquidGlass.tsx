import { useEffect, useId, useRef, useState } from 'react'
import styles from './LiquidGlass.module.css'

/** Hvor bred den buede kanten er, og hvor mye den bøyer bildet bak (px). */
const BEZEL = 20
const BEND = 46

/**
 * Kart for linsen: hver piksel sier hvor langt bildet bak skal flyttes. Midten er rolig, og i den buede kanten hentes
 * bildet innenfra, slik tykt glass gjør. Rød = vannrett, grønn = loddrett, 128 = ingen flytting.
 */
export function lensMap(w: number, h: number, radius: number): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(w * h * 4)
  const r = Math.min(radius, w / 2, h / 2)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = x + 0.5 - w / 2, cy = y + 0.5 - h / 2
      const qx = Math.abs(cx) - w / 2 + r, qy = Math.abs(cy) - h / 2 + r
      const corner = qx > 0 && qy > 0
      const len = corner ? Math.hypot(qx, qy) : 1
      const depth = r - (corner ? len : Math.max(qx, qy))
      const k = depth < BEZEL ? (1 - Math.max(depth, 0) / BEZEL) ** 2 : 0
      const nx = corner ? qx / len : qx >= qy ? 1 : 0, ny = corner ? qy / len : qx >= qy ? 0 : 1
      const i = (y * w + x) * 4
      px[i] = 128 - Math.sign(cx) * nx * k * 127
      px[i + 1] = 128 - Math.sign(cy) * ny * k * 127
      px[i + 2] = 128
      px[i + 3] = 255
    }
  }
  return px
}

/** Bare Chromium (Chrome, Edge) kan bøye bildet bak et element. Safari og Firefox får samme glass uten bøyningen. */
const canBend = () => 'userAgentData' in navigator && matchMedia('(min-width: 901px)').matches

/** Glasset i et panel: gjennomsiktig, med bøyd kant og lys rand. Legges som første barn i et element med egen plassering. */
export function LiquidGlass() {
  const id = `glass-${useId().replace(/[^\w-]/g, '')}`
  const ref = useRef<HTMLSpanElement>(null)
  const [map, setMap] = useState<{ url: string; w: number; h: number } | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined' || !canBend()) return
    let timer = 0
    const draw = () => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight)
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = w && h ? canvas.getContext('2d') : null
      if (!ctx) return
      ctx.putImageData(new ImageData(lensMap(w, h, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0), w, h), 0, 0)
      setMap({ url: canvas.toDataURL(), w, h })
    }
    const ro = new ResizeObserver(() => { clearTimeout(timer); timer = window.setTimeout(draw, 80) })
    ro.observe(el)
    return () => { ro.disconnect(); clearTimeout(timer) }
  }, [])
  return (
    <>
      <span ref={ref} className={styles.glass} aria-hidden="true" style={map ? { backdropFilter: `url(#${id}) blur(var(--glass-soft)) saturate(1.5) brightness(var(--glass-dim))` } : undefined} />
      {map && (
        <svg className={styles.lens} width="0" height="0" aria-hidden="true">
          <filter id={id} x="0" y="0" width={map.w} height={map.h} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feImage href={map.url} x="0" y="0" width={map.w} height={map.h} preserveAspectRatio="none" result="map" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={BEND * 2} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
    </>
  )
}
