import { docFonts } from '../photo-design/engine/render'
import { textBox, textLayer, type PdDoc, type TextLayer } from '../photo-design/engine/model'
import { uid } from '../photo-design/engine/model'
import { copyPage, MAX_PAGES, newPage, type Page } from './model'

/** Sider laget av tekst: sangtekst til lysbilder, og en start på et hefte. */

export interface SlideText { name: string; text: string }

/** En linje som bare sier hvilken del av sangen som kommer («Vers 2», «Refreng:», «[Bro]»). */
const PART = /^[[(]?\s*(vers|verse|refreng|omkved|kor|chorus|bro|bridge|mellomspill|intro|outro|avslutning)\s*(\d{0,2})\s*[:.\])]*\s*(?:\(?(?:x\s*\d|\d\s*x)\)?)?[:.\])]*$/i

/** Delene som gjentas i en sang. */
const REPEAT = /^(refreng|omkved|kor|chorus)/i

/**
 * Deler teksten i lysbilder: en tom linje gir nytt lysbilde, og lange vers deles jevnt på høyst `max` linjer. «Vers 1» og
 * «Refreng» på en egen linje blir navn på lysbildet. Står «Refreng» igjen uten tekst, settes refrenget inn på nytt.
 */
export function splitSlides(text: string, max: number, title = ''): SlideText[] {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length)
  const seen = new Map<string, string[]>()
  const out: SlideText[] = []
  let pending: string | null = null
  const add = (part: string | null, lines: string[]) => {
    const n = Math.ceil(lines.length / max)
    const per = Math.ceil(lines.length / n)
    for (let i = 0; i < lines.length; i += per) {
      const label = [part, n > 1 ? `${i / per + 1}/${n}` : ''].filter(Boolean).join(' ')
      out.push({ name: [title, label || (part ? '' : String(out.length + 1))].filter(Boolean).join(' – ').slice(0, 80), text: lines.slice(i, i + per).join('\n') })
    }
  }
  const again = (part: string) => {
    const old = seen.get(part.toLowerCase())
    if (old) add(part, old)
  }
  for (const b of blocks) {
    const m = PART.exec(b[0] as string)
    if (!m) {
      const old = pending ? seen.get(pending.toLowerCase()) : undefined
      // «Refreng» alene og så en ny tekst uten navn: først refrenget på nytt, så den nye teksten for seg
      // (ikke vers: der er en ny tekst et nytt vers; og ikke et refreng som er skrevet ut på nytt med små forskjeller)
      if (pending && REPEAT.test(pending) && old && old[0]?.toLowerCase().replace(/[^\p{L}\d]/gu, '') !== b[0]?.toLowerCase().replace(/[^\p{L}\d]/gu, '')) {
        add(pending, old)
        pending = null
      }
      if (pending) seen.set(pending.toLowerCase(), b)
      add(pending, b)
      pending = null
      continue
    }
    if (pending) again(pending)
    const part = `${(m[1] as string).charAt(0).toUpperCase()}${(m[1] as string).slice(1).toLowerCase()}${m[2] ? ` ${m[2]}` : ''}`
    if (b.length === 1) {
      pending = part
      continue
    }
    pending = null
    seen.set(part.toLowerCase(), b.slice(1))
    add(part, b.slice(1))
  }
  if (pending) again(pending)
  return out
}

/** Den største teksten på siden (den som byttes ut med sangteksten). */
export function mainText(d: PdDoc): TextLayer | null {
  let best: TextLayer | null = null
  for (const l of d.layers) if (l.type === 'text' && !l.hidden && (!best || sizeOf(l) > sizeOf(best))) best = l
  return best
}
const sizeOf = (l: TextLayer) => (l.textStyle?.size || l.size) * (l.tsy || 1)

const withSize = (l: TextLayer, size: number): TextLayer => ({ ...l, size, ...(l.textStyle ? { textStyle: { ...l.textStyle, size } } : {}) })

/** Største felles skriftstørrelse der alle tekstene får plass i feltet (samme størrelse på alle lysbildene i sangen). */
export function fitSize(l: TextLayer, texts: readonly string[], maxW: number, maxH: number, from: number, min: number): number {
  let size = Math.round(from)
  for (const text of texts) {
    while (size > min) {
      const b = textBox(withSize({ ...l, text }, size))
      if (b.h <= maxH && b.w <= maxW + 1) break
      size -= 2
    }
  }
  return Math.max(size, min)
}

export type SlideLook = 'dark' | 'light' | { page: Page }

/** Lysbildene som sider i 16:9, eller som kopier av en side med teksten byttet ut. */
export async function slidePages(slides: readonly SlideText[], look: SlideLook, groupId: string): Promise<Page[]> {
  const list = slides.slice(0, MAX_PAGES)
  const texts = list.map((x) => x.text)
  if (typeof look === 'object') {
    const d0 = look.page.stored.doc
    const m = mainText(d0)
    if (!m) return []
    await docFonts(d0)
    // teksten får bredden den har plass til rundt sitt eget midtpunkt, og blir aldri større enn på siden den kopieres fra
    const maxW = Math.max(d0.w * 0.3, 2 * Math.min(m.x, d0.w - m.x) * 0.92)
    const maxH = Math.max(d0.h * 0.2, 2 * Math.min(m.y, d0.h - m.y) * 0.88)
    const base: TextLayer = { ...m, bw: Math.round(maxW / (m.tsx || 1)) }
    const from = m.textStyle?.size || m.size
    const size = fitSize(base, texts, maxW, maxH, from, Math.min(from, d0.h * 0.03))
    return list.map((x) => {
      const p = copyPage(look.page, x.name)
      const { [m.id]: _b, ...binds } = p.binds
      const { [m.id]: _a, ...applied } = p.applied
      const doc = { ...p.stored.doc, name: x.name, layers: p.stored.doc.layers.map((l) => (l.id === m.id ? withSize({ ...base, text: x.text }, size) : l)) }
      return { ...p, groupId, binds, applied, stored: { ...p.stored, doc, thumb: '' } }
    })
  }
  const W = 1920
  const H = 1080
  const dark = look === 'dark'
  const l = textLayer({ x: W / 2, y: H / 2, color: dark ? '#ffffff' : '#111111', weight: 600, size: 110, lh: 1.25, bw: 1720 })
  const blank = (name: string, layers: TextLayer[]): PdDoc => ({ id: uid('p'), name, w: W, h: H, bg: dark ? '#000000' : '#ffffff', layers, created: Date.now(), updated: Date.now() })
  await docFonts(blank('', [l]))
  const size = fitSize(l, texts, 1720, 940, 110, 40)
  return list.map((x) => newPage(blank(x.name, [{ ...l, id: uid('t'), text: x.text, size }]), x.name, { groupId, layout: { themeId: null, layoutId: null, source: 'blank', slots: {}, base: {} } }))
}

/** Et hefte i A5: forside med tittel, sider med overskrift og brødtekst, og bakside. */
export async function bookletPages(n: number, title: string, t: { cover: string; page: (n: number) => string; back: string; head: string; body: string }, groupId: string): Promise<Page[]> {
  const W = 1748
  const H = 2480
  const M = 170
  const ink = '#1c1c1c'
  const box = (o: Partial<TextLayer>) => textLayer({ color: ink, x: W / 2, bw: W - 2 * M, align: 'left', lh: 1.4, ...o })
  const head = box({ text: t.head, size: 96, weight: 700, lh: 1.1, y: 0 })
  const body = box({ text: t.body, size: 46, weight: 400, y: 0 })
  const cover = box({ text: title, size: 190, weight: 700, lh: 1.05, align: 'center', y: H * 0.42 })
  const num = textLayer({ color: '#6b6b6b', size: 38, weight: 400, x: W / 2, y: H - 120 })
  const doc = (name: string, layers: TextLayer[]): PdDoc => ({ id: uid('p'), name, w: W, h: H, bg: '#ffffff', layers: layers.map((l) => ({ ...l, id: uid('t') })), created: Date.now(), updated: Date.now() })
  await docFonts(doc('', [head, body, cover, num]))
  const top = (l: TextLayer, y: number): TextLayer => ({ ...l, y: Math.round(y + textBox(l).h / 2) })
  return Array.from({ length: n }, (_, i) => {
    const name = i === 0 ? t.cover : i === n - 1 ? t.back : t.page(i + 1)
    const layers = i === 0
      ? [withSize(cover, fitSize(cover, [title], W - 2 * M, H * 0.6, 190, 60))]
      : i === n - 1
        ? [top({ ...body, align: 'center' }, H * 0.75)]
        : [top(head, M), top(body, M + 190), { ...num, text: String(i + 1) }]
    return newPage(doc(name, layers), name, { groupId, layout: { themeId: null, layoutId: null, source: 'blank', slots: {}, base: {} } })
  })
}
