/** PDF med ferdige sidebilder (JPEG): én side per ark, eller hefte (to sider per ark, klart til å brettes). */
export interface PageImage { jpeg: Uint8Array; w: number; h: number }
export interface Placed { img: number; x: number; y: number; w: number; h: number }
export interface Sheet { w: number; h: number; items: Placed[] }

const PT = 72 / 25.4

/** Bildet midtstilt i feltet uten å strekkes (sider med et annet format får luft rundt). */
export function contain(iw: number, ih: number, x: number, y: number, w: number, h: number): Omit<Placed, 'img'> {
  const k = Math.min(w / iw, h / ih)
  // under en halv prosent avvik er bare avrunding av piksler: fyll feltet
  if (Math.abs((iw / ih) / (w / h) - 1) < 0.005) return { x, y, w, h }
  return { x: x + (w - iw * k) / 2, y: y + (h - ih * k) / 2, w: iw * k, h: ih * k }
}

/**
 * Rekkefølgen i et brettet hefte: hvert ark har [venstre, høyre] på forsiden og [venstre, høyre] på baksiden. Sidetallet
 * rundes opp til nærmeste fire; `null` = blank side (alltid bakerst).
 */
export function imposition(n: number): (number | null)[][] {
  const N = Math.max(4, Math.ceil(n / 4) * 4)
  const at = (i: number) => (i < n ? i : null)
  const out: (number | null)[][] = []
  for (let k = 0; k < N / 4; k++) {
    out.push([at(N - 1 - 2 * k), at(2 * k)])
    out.push([at(2 * k + 1), at(N - 2 - 2 * k)])
  }
  return out
}

/** Arkene (i mm) for ett oppsett. `mm` = størrelsen på den første siden. */
export function sheetsOf(pages: readonly { w: number; h: number }[], mm: readonly [number, number], booklet: boolean): Sheet[] {
  const [w, h] = mm
  const put = (i: number, x: number): Placed => ({ img: i, ...contain(pages[i]!.w, pages[i]!.h, x, 0, w, h) })
  if (!booklet) return pages.map((_, i) => ({ w, h, items: [put(i, 0)] }))
  return imposition(pages.length).map((s) => ({ w: 2 * w, h, items: s.flatMap((i, k) => (i === null ? [] : [put(i, k * w)])) }))
}

export function pagesPdf(images: readonly PageImage[], sheets: readonly Sheet[]): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const off: number[] = []
  let len = 0
  const push = (x: string | Uint8Array) => {
    const u = typeof x === 'string' ? enc.encode(x) : x
    parts.push(u)
    len += u.length
  }
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    off[n] = len
    push(`${n} 0 obj\n${body}`)
    if (stream) {
      push('\nstream\n')
      push(stream)
      push('\nendstream')
    }
    push('\nendobj\n')
  }
  const f = (v: number) => (v * PT).toFixed(2)
  const im0 = 3
  const pg0 = im0 + images.length
  push('%PDF-1.4\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_, i) => `${pg0 + i * 2} 0 R`).join(' ')}] >>`)
  images.forEach((m, i) => obj(im0 + i, `<< /Type /XObject /Subtype /Image /Width ${m.w} /Height ${m.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${m.jpeg.length} >>`, m.jpeg))
  sheets.forEach((s, i) => {
    const n = pg0 + i * 2
    const res = s.items.map((p) => `/I${p.img} ${im0 + p.img} 0 R`).join(' ')
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(s.w)} ${f(s.h)}] /Resources << /XObject << ${res} >> >> /Contents ${n + 1} 0 R >>`)
    const cs = enc.encode(s.items.map((p) => `q ${f(p.w)} 0 0 ${f(p.h)} ${f(p.x)} ${f(s.h - p.y - p.h)} cm /I${p.img} Do Q`).join('\n'))
    obj(n + 1, `<< /Length ${cs.length} >>`, cs)
  })
  const total = pg0 + sheets.length * 2
  const xref = len
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`
  for (let j = 1; j < total; j++) x += `${String(off[j] ?? 0).padStart(10, '0')} 00000 n \n`
  push(`${x}trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
