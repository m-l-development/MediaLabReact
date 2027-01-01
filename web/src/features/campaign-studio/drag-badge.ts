import type { DragEvent } from 'react'
import s from './CampaignFiles.module.css'

/** Merket som følger pekeren når flere dras samtidig («3 kampanjer»). */
export function dragBadge(e: DragEvent, text: string): void {
  const el = document.createElement('div')
  el.className = s.badge ?? ''
  el.textContent = text
  document.body.appendChild(el)
  e.dataTransfer.setDragImage(el, 12, 12)
  setTimeout(() => el.remove())
}
