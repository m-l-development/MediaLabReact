/**
 * Gjør et bilde klart for opplasting til ConnectHub: høyst 30 MB og PNG/JPEG/WebP/GIF. Større bilder skaleres ned
 * (lengste side 3200 px) og lagres som JPEG. Samme regler som media-lab/src/shared/upload-fit.js.
 *
 * `opt.keepAlpha` (Photo og Thumbnail, F-26): gjennomsiktighet bevares og vektorer rastres skarpt.
 * - SVG tegnes som vektor i målstørrelsen (lengste side 3200 px) og lagres som PNG – før ble den rastret i sin
 *   (ofte lille) naturlige størrelse og lagret som JPEG med svart bakgrunn.
 * - Bilder med gjennomsiktige piksler som må gjøres om (for store eller annet format), lagres som PNG (eller WebP hvis
 *   PNG blir for stor), ikke JPEG.
 * Uten `keepAlpha` er alt nøyaktig som før (Loop Studio bruker funksjonen uendret).
 */
export async function fitUpload(b: Blob, name: string, opt: { keepAlpha?: boolean } = {}): Promise<File> {
  const noControl = [...String(name || 'bilde')].map((c) => (c.charCodeAt(0) < 32 ? '_' : c)).join('')
  const safe = noControl.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'bilde'
  if (b.size <= 30 * 1048576 && /^image\/(png|jpeg|webp|gif)$/.test(b.type)) return new File([b], safe, { type: b.type })
  if (opt.keepAlpha) return fitKeepAlpha(b, safe)
  const bmp = await createImageBitmap(b)
  const k = Math.min(1, 3200 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k)
  c.height = Math.round(bmp.height * k)
  c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  const enc = (q: number) => new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q))
  let q = 0.88
  let out = await enc(q)
  while (out && out.size > 30 * 1048576 && q > 0.5) {
    q -= 0.12
    out = await enc(q)
  }
  if (!out) throw new Error('encode')
  return new File([out], safe.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
}

const MAX = 30 * 1048576

/** SVG: naturlig størrelse fra width/height eller viewBox (0 = ukjent). */
export function svgSize(text: string): { w: number; h: number } {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? ''
  const num = (a: string) => {
    const m = new RegExp(`\\s${a}\\s*=\\s*["']\\s*([\\d.]+)\\s*(px)?\\s*["']`, 'i').exec(tag)
    return m ? parseFloat(m[1] as string) : 0
  }
  let w = num('width')
  let h = num('height')
  const vb = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(tag)
  if (vb) {
    const vw = parseFloat(vb[1] as string)
    const vh = parseFloat(vb[2] as string)
    if (!w && !h) {
      w = vw
      h = vh
    } else if (!h && w) h = (w * vh) / vw
    else if (!w && h) w = (h * vw) / vh
  }
  return { w, h }
}

async function fitKeepAlpha(b: Blob, safe: string): Promise<File> {
  const base = safe.replace(/\.[^.]+$/, '')
  const c = document.createElement('canvas')
  const g = c.getContext('2d', { willReadFrequently: true })
  if (/svg/i.test(b.type)) {
    // vektoren tegnes direkte i målstørrelsen (ikke rastret i naturlig størrelse og så forstørret)
    const sz = svgSize(await b.text())
    const ar = sz.w > 0 && sz.h > 0 ? sz.w / sz.h : 1
    c.width = Math.round(ar >= 1 ? 3200 : 3200 * ar)
    c.height = Math.round(ar >= 1 ? 3200 / ar : 3200)
    const url = URL.createObjectURL(b)
    try {
      const im = new Image()
      im.width = c.width
      im.height = c.height
      im.src = url
      await im.decode()
      g?.drawImage(im, 0, 0, c.width, c.height)
    } finally {
      URL.revokeObjectURL(url)
    }
  } else {
    const bmp = await createImageBitmap(b)
    const k = Math.min(1, 3200 / Math.max(bmp.width, bmp.height))
    c.width = Math.round(bmp.width * k)
    c.height = Math.round(bmp.height * k)
    g?.drawImage(bmp, 0, 0, c.width, c.height)
    bmp.close()
  }
  const alpha = hasAlpha(c)
  const enc = (type: string, q?: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q))
  const done = (out: Blob, ext: string, type: string) => {
    c.width = 0
    c.height = 0
    return new File([out], `${base}.${ext}`, { type })
  }
  if (alpha) {
    const png = await enc('image/png')
    if (png && png.size <= MAX) return done(png, 'png', 'image/png')
    const webp = await enc('image/webp', 0.92)
    if (webp && webp.type === 'image/webp' && webp.size <= MAX) return done(webp, 'webp', 'image/webp')
  }
  let q = 0.88
  let out = await enc('image/jpeg', q)
  while (out && out.size > MAX && q > 0.5) {
    q -= 0.12
    out = await enc('image/jpeg', q)
  }
  if (!out) throw new Error('encode')
  return done(out, 'jpg', 'image/jpeg')
}

function hasAlpha(c: HTMLCanvasElement): boolean {
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g || !c.width || !c.height) return false
  const d = g.getImageData(0, 0, c.width, c.height).data
  for (let i = 3; i < d.length; i += 4) if ((d[i] ?? 255) < 255) return true
  return false
}
