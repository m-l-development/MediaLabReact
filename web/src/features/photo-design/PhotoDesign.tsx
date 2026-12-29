import type { ToolProps } from '../../app/tools'
import PhotoWorkspace from './PhotoWorkspace'

/** Photo Design som eget verktøy: hele arbeidsflaten med Photo Designs egne prosjekter (se PhotoWorkspace). */
export default function PhotoDesign({ query, registerLifecycle }: ToolProps) {
  return <PhotoWorkspace query={query} registerLifecycle={registerLifecycle} />
}
