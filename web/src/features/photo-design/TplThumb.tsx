import { thumbUrl } from './engine/templates'

/** Ferdig miniatyr av en fotomal (hentes først når den er synlig). */
export function TplThumb({ id, w, h }: { id: string; w: number; h: number }) {
  return <img src={thumbUrl(id)} width={w} height={h} alt="" loading="lazy" decoding="async" draggable={false} data-tpl-thumb={id} style={{ width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: '100%', margin: 'auto', objectFit: 'contain' }} />
}
