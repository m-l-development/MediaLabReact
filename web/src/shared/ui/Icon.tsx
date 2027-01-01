import type { ToolId } from '../../domain/tool'

export type IconName =
  | ToolId
  | 'hub' | 'home' | 'folder' | 'cloud' | 'back' | 'external' | 'sun' | 'moon' | 'globe' | 'shield' | 'logout' | 'menu' | 'close'
  | 'alert' | 'refresh' | 'collab' | 'check' | 'trash' | 'trashRead' | 'download' | 'upload' | 'move' | 'library' | 'edit' | 'inbox' | 'plus' | 'text' | 'shapes' | 'star' | 'undo' | 'redo' | 'minus' | 'cut' | 'trimStart' | 'trimEnd' | 'left' | 'right' | 'up' | 'down' | 'toEnd' | 'swap' | 'subject' | 'copy' | 'duplicate' | 'marker' | 'color' | 'frame' | 'qr' | 'unlink' | 'link' | 'playhead'

const PATHS: Record<IconName, string> = {
  'loop-studio': 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  'thumbnail-studio': 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M8.5 8.5h.01',
  'motion-design': 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  'photo-design': 'M4 4h16v16H4zM4 15l4-4 5 5M14 14l2-2 4 4M15.5 8.5h.01',
  'campaign-studio': 'M3 5h8v6H3zM13 5h8v14h-8zM3 13h8v6H3z',
  'isolate-subject': 'M12 6a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM6 20a6 6 0 0 1 12 0M3 7V3h4M17 3h4v4M21 17v4h-4M7 21H3v-4',
  mockups: 'M3 4h18v12H3zM8 20h8M12 16v4',
  hub: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  home: 'M3 11l9-7 9 7M5 9.5V20h5v-6h4v6h5V9.5',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  cloud: 'M7 19a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 10.5a4.3 4.3 0 0 1-.5 8.5z',
  collab: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M17 11a3 3 0 1 0 0-6M21 20a6 6 0 0 0-4-5.7',
  back: 'M19 12H5M12 19l-7-7 7-7',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  sun: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  globe: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  logout: 'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l-5-5 5-5M5 12h11',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6L6 18',
  alert: 'M12 3l10 18H2zM12 10v4M12 17.5h.01',
  refresh: 'M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4',
  check: 'M4 12.5l5 5L20 6.5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  download: 'M12 4v11M7 10.5l5 5 5-5M4 20h16',
  upload: 'M12 16V5M7 9.5l5-5 5 5M4 20h16',
  move: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 13h7M12.5 10l3 3-3 3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  library: 'M4 5h12v12H4zM8 21h12V9M10 8v6M7 11h6',
  inbox: 'M3 13l3-8h12l3 8v6H3zM3 13h5l1.5 3h5L16 13h5',
  plus: 'M12 5v14M5 12h14',
  text: 'M5 6h14M12 6v13M9 19h6',
  shapes: 'M4 4h9v9H4zM16 10a5 5 0 1 1-5.500 5.500',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  minus: 'M5 12h14',
  cut: 'M6 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM6 15a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
  trimStart: 'M9 4H5v16h4M12 12h8M16 8l-4 4 4 4',
  trimEnd: 'M15 4h4v16h-4M12 12H4M8 8l4 4-4 4',
  left: 'M19 12H5M11 18l-6-6 6-6',
  right: 'M5 12h14M13 6l6 6-6 6',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  toEnd: 'M4 12h12M11 7l5 5-5 5M20 5v14',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  subject: 'M12 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM7 19a5 5 0 0 1 10 0M3 7V3h4M17 3h4v4M21 17v4h-4M7 21H3v-4',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  duplicate: 'M8 8h12v12H8zM16 4H4v12M14 11v6M11 14h6',
  marker: 'M12 3l8 9-8 9-8-9z',
  color: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z',
  frame: 'M3 5h18v14H3zM12 11h6v5h-6z',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2M20 14v2M14 20h2M18 18h2v2',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  unlink: 'M16 14l3-3a4 4 0 0 0-6-6l-1 1M8 10l-3 3a4 4 0 0 0 6 6l1-1M4 4l16 16',
  playhead: 'M8 3h8v5l-4 4-4-4zM12 12v9',
  trashRead: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M9.5 13.5l2 2 3.5-4',
}

interface IconProps {
  name: IconName
  size?: number
  className?: string
}

export function Icon({ name, size = 20, className }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
