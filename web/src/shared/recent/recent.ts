import { use, useEffect, useState } from 'react'
import { WorkspaceContext } from '../../app/workspace-factory'
import type { ToolId } from '../../domain/tool'

/** Et prosjekt brukeren nylig arbeidet med: til «Fortsett der du slapp» på forsiden og den bevegelige bakgrunnen. */
export interface Recent {
  id: string
  tool: ToolId
  name: string
  updated: number
  thumb: string
  query: Record<string, string>
}

type Row = { id: string; name: string; updatedAt: number; doc: unknown }
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const img = (v: unknown): string => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(v) ? v : '')

/** Bildet og adressen til et lagret prosjekt. Uten bilde er det ikke noe å vise, og prosjektet utelates. */
export function toRecent(tool: ToolId, r: Row): Recent | null {
  const d = rec(r.doc)
  let thumb = ''
  let query: Record<string, string> = {}
  if (tool === 'motion-design') {
    thumb = img(rec(d.project).thumb)
    query = { p: r.id }
  } else if (tool === 'photo-design') {
    if (d.tpl) return null // egne maler er ikke påbegynt arbeid
    thumb = img(d.thumb)
    query = { p: r.id }
  } else if (tool === 'thumbnail-studio') {
    thumb = img(d.thumb)
    if (typeof d.catId === 'string') query = { cat: d.catId, tpl: r.id }
  } else if (tool === 'campaign-studio') {
    const pages = Array.isArray(d.pages) ? d.pages : []
    thumb = pages.map((p) => img(rec(rec(p).stored).thumb)).find(Boolean) ?? ''
    query = { p: r.id }
  }
  return thumb ? { id: r.id, tool, name: r.name, updated: r.updatedAt, thumb, query } : null
}

const TOOLS: ToolId[] = ['motion-design', 'photo-design', 'thumbnail-studio', 'campaign-studio']

/** De siste prosjektene på tvers av verktøyene, nyeste først. Bare lokale data; ingen forespørsler. */
export function useRecent(limit: number, active = true): Recent[] {
  // uten arbeidsområde (før det er åpnet) er listen tom
  const projects = use(WorkspaceContext)?.projects
  const [list, setList] = useState<Recent[]>([])
  useEffect(() => {
    if (!active || !projects) return
    let live = true
    void Promise.all(TOOLS.map(async (tool) => {
      const rows = await projects.list(tool).catch(() => [])
      return rows.map((r) => toRecent(tool, r)).filter((x): x is Recent => !!x).slice(0, limit)
    })).then((all) => {
      if (live) setList(all.flat().sort((a, b) => b.updated - a.updated).slice(0, limit))
    })
    return () => { live = false }
  }, [projects, limit, active])
  return list
}
