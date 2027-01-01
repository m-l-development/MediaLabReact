import { describe, expect, it } from 'vitest'
import { contain, imposition, pagesPdf, sheetsOf } from './pages-pdf'
import { pptx } from './pptx'

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

describe('hefte og samlet PDF', () => {
  it('8 sider: rekkefølgen gir riktig bretting', () => {
    expect(imposition(8)).toEqual([[7, 0], [1, 6], [5, 2], [3, 4]])
  })
  it('for få sider: blanke bakerst, hver side nøyaktig én gang', () => {
    expect(imposition(1)).toEqual([[null, 0], [null, null]])
    for (const n of [1, 3, 5, 6, 13]) {
      const all = imposition(n).flat()
      expect(all.length % 4).toBe(0)
      expect(all.filter((x) => x !== null).sort((a, b) => a! - b!)).toEqual(Array.from({ length: n }, (_, i) => i))
    }
  })
  it('hefteark er dobbelt så brede, og høyre side starter på midten', () => {
    const s = sheetsOf(Array.from({ length: 4 }, () => ({ w: 1748, h: 2480 })), [148, 210], true)
    expect(s).toHaveLength(2)
    expect(s[0]).toMatchObject({ w: 296, h: 210, items: [{ img: 3, x: 0 }, { img: 0, x: 148, w: 148, h: 210 }] })
  })
  it('annet format strekkes ikke', () => {
    expect(contain(100, 100, 0, 0, 200, 100)).toEqual({ x: 50, y: 0, w: 100, h: 100 })
  })
  it('PDF: riktig antall sider og gyldig xref', async () => {
    const pages = [1, 2, 3].map(() => ({ jpeg, w: 1748, h: 2480 }))
    const txt = new TextDecoder('latin1').decode(await pagesPdf(pages, sheetsOf(pages, [148, 210], false)).arrayBuffer())
    expect(txt).toContain('/Count 3')
    const at = Number(/startxref\n(\d+)/.exec(txt)![1])
    expect(txt.slice(at, at + 4)).toBe('xref')
    for (const m of [...txt.slice(at).matchAll(/^(\d{10}) 00000 n/gm)].entries()) expect(txt.slice(Number(m[1][1])).startsWith(`${m[0] + 1} 0 obj`)).toBe(true)
  })
})

it('PowerPoint: tegn som ikke er lov i XML, ødelegger ikke filen', async () => {
  const b = await pptx([{ jpeg, w: 1920, h: 1080, name: 'A & "B" <c>', text: 'Linje 1\nLinje\u0001 2' }], { w: 1920, h: 1080 }).arrayBuffer()
  const t = new TextDecoder().decode(b)
  // stiene må stå nøyaktig slik (mapper og «.rels»), ellers åpnes ikke filen
  for (const n of ['_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/_rels/slide1.xml.rels']) expect(t).toContain(n)
  expect(t).toContain('A &amp; &quot;B&quot; &lt;c&gt;')
  expect(t).toContain('<a:t>Linje 2</a:t>')
  expect(t).toContain('cx="12192000" cy="6858000"')
})
