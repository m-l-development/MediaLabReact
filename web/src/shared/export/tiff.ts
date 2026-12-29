/**
 * Liten TIFF-koder i ren TypeScript (baseline TIFF 6.0, little-endian): RGBA med 8 bit per kanal, ukomprimert eller
 * PackBits. Alfa lagres som «unassociated alpha» (ExtraSamples = 2), samme form som lerretets getImageData gir.
 * Bildet leses i striper (ROWS_PER_STRIP rader om gangen), så hele bildet aldri ligger dobbelt i minnet.
 */

export type TiffCompression = 'none' | 'packbits'

/** Leser rader [y, y + h) som RGBA (w × h × 4 byte). */
export type RowReader = (y: number, h: number) => Uint8ClampedArray | Uint8Array

export interface TiffOptions {
  /** 'packbits' (standard) faller tilbake til ukomprimert hvis komprimeringen ikke gjør filen mindre. */
  compression?: TiffCompression
  /** Oppløsning i punkter per tomme (standard 72). */
  dpi?: number
  /** Kalles etter hver stripe med andel ferdig (0–1). */
  onProgress?: (p: number) => void
  /** Avbryter mellom stripene. */
  signal?: AbortSignal
}

const ROWS_PER_STRIP = 64

/** PackBits (Apple/TIFF-komprimering 32773): gjentatte byte som (1 − n, b), ellers bokstavelige løp (n − 1, …). */
export function packBits(src: Uint8Array): Uint8Array {
  const n = src.length
  const out = new Uint8Array(n + Math.ceil(n / 128) + 1)
  let o = 0
  let i = 0
  while (i < n) {
    // gjentakelse: minst 3 like byte (maks 128); kortere gjentakelser går i bokstavelige løp, så filen aldri vokser mer enn 1/128
    let run = 1
    while (i + run < n && run < 128 && src[i + run] === src[i]) run++
    if (run >= 3) {
      out[o++] = (257 - run) & 0xff
      out[o++] = src[i] as number
      i += run
      continue
    }
    // bokstavelig løp til neste tre like byte (maks 128)
    const start = i
    i++
    while (i < n && i - start < 128 && !(i + 2 < n && src[i] === src[i + 1] && src[i] === src[i + 2])) i++
    out[o++] = i - start - 1
    out.set(src.subarray(start, i), o)
    o += i - start
  }
  return out.slice(0, o)
}

/** Pakker ut PackBits (til tester og kontroll). */
export function unpackBits(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size)
  let i = 0
  let o = 0
  while (i < src.length && o < size) {
    const h = src[i++] as number
    if (h < 128) {
      out.set(src.subarray(i, i + h + 1), o)
      i += h + 1
      o += h + 1
    } else if (h > 128) {
      out.fill(src[i++] as number, o, o + 257 - h)
      o += 257 - h
    }
  }
  return out
}

const SHORT = 3
const LONG = 4
const RATIONAL = 5

interface Entry { tag: number; type: number; values: number[] }

const abortError = () => new DOMException('Avbrutt', 'AbortError')

/** Lager en TIFF-fil (image/tiff) av RGBA-rader. */
export function encodeTiff(width: number, height: number, read: RowReader, opt: TiffOptions = {}): Blob {
  if (!(width > 0 && height > 0)) throw new Error('tiff: tom størrelse')
  const wantPack = (opt.compression ?? 'packbits') === 'packbits'
  const rowLen = width * 4
  const strip = (y: number, h: number, pack: boolean): Uint8Array => {
    const px = read(y, h)
    if (px.length < rowLen * h) throw new Error('tiff: for få bildepunkter')
    const bytes = new Uint8Array(px.buffer, px.byteOffset, rowLen * h)
    if (!pack) return bytes.slice()
    // TIFF 6.0: hver rad pakkes for seg (løpene krysser ikke radgrenser)
    const rows: Uint8Array[] = []
    let n = 0
    for (let r = 0; r < h; r++) {
      const p = packBits(bytes.subarray(r * rowLen, (r + 1) * rowLen))
      rows.push(p)
      n += p.length
    }
    const out = new Uint8Array(n)
    let o = 0
    for (const p of rows) {
      out.set(p, o)
      o += p.length
    }
    return out
  }
  const all = (pack: boolean, from: number, span: number): Uint8Array[] => {
    const res: Uint8Array[] = []
    for (let y = 0; y < height; y += ROWS_PER_STRIP) {
      if (opt.signal?.aborted) throw abortError()
      const h = Math.min(ROWS_PER_STRIP, height - y)
      res.push(strip(y, h, pack))
      opt.onProgress?.(from + span * Math.min(1, (y + h) / height))
    }
    return res
  }
  let pack = wantPack
  let data = all(pack, 0, wantPack ? 0.9 : 1)
  if (pack && data.reduce((a, d) => a + d.length, 0) >= rowLen * height) {
    // PackBits gjorde filen større (vanlig for fotografier): lagres ukomprimert
    pack = false
    data = all(false, 0.9, 0.1)
  }
  const counts = data.map((d) => d.length)

  const dpi = Math.max(1, Math.round(opt.dpi ?? 72))
  const entries: Entry[] = [
    { tag: 256, type: LONG, values: [width] }, // ImageWidth
    { tag: 257, type: LONG, values: [height] }, // ImageLength
    { tag: 258, type: SHORT, values: [8, 8, 8, 8] }, // BitsPerSample
    { tag: 259, type: SHORT, values: [pack ? 32773 : 1] }, // Compression
    { tag: 262, type: SHORT, values: [2] }, // PhotometricInterpretation = RGB
    { tag: 273, type: LONG, values: counts.map(() => 0) }, // StripOffsets (fylles ut under)
    { tag: 277, type: SHORT, values: [4] }, // SamplesPerPixel
    { tag: 278, type: LONG, values: [ROWS_PER_STRIP] }, // RowsPerStrip
    { tag: 279, type: LONG, values: counts }, // StripByteCounts
    { tag: 282, type: RATIONAL, values: [dpi, 1] }, // XResolution
    { tag: 283, type: RATIONAL, values: [dpi, 1] }, // YResolution
    { tag: 284, type: SHORT, values: [1] }, // PlanarConfiguration = chunky
    { tag: 296, type: SHORT, values: [2] }, // ResolutionUnit = tomme
    { tag: 338, type: SHORT, values: [2] }, // ExtraSamples = unassociated alpha
  ]
  const size = (e: Entry) => (e.type === SHORT ? 2 : 4) * e.values.length
  const ifdOff = 8
  const ifdLen = 2 + entries.length * 12 + 4
  // verdier som ikke får plass i 4 byte, legges etter IFD-en (på partall-adresser)
  let extra = ifdOff + ifdLen
  const extOff = new Map<Entry, number>()
  for (const e of entries) {
    if (size(e) > 4) {
      extOff.set(e, extra)
      extra += size(e) + (size(e) & 1)
    }
  }
  let off = extra
  const offsets = entries.find((e) => e.tag === 273) as Entry
  offsets.values = counts.map((c) => {
    const o = off
    off += c
    return o
  })

  const head = new ArrayBuffer(extra)
  const v = new DataView(head)
  v.setUint8(0, 0x49)
  v.setUint8(1, 0x49) // «II» = little-endian
  v.setUint16(2, 42, true)
  v.setUint32(4, ifdOff, true)
  v.setUint16(ifdOff, entries.length, true)
  const put = (at: number, e: Entry) => {
    e.values.forEach((x, i) => {
      if (e.type === SHORT) v.setUint16(at + i * 2, x, true)
      else v.setUint32(at + i * 4, x, true)
    })
  }
  entries.forEach((e, i) => {
    const p = ifdOff + 2 + i * 12
    v.setUint16(p, e.tag, true)
    v.setUint16(p + 2, e.type, true)
    v.setUint32(p + 4, e.type === RATIONAL ? e.values.length / 2 : e.values.length, true)
    const at = extOff.get(e)
    if (at != null) {
      v.setUint32(p + 8, at, true)
      put(at, e)
    } else put(p + 8, e)
  })
  v.setUint32(ifdOff + 2 + entries.length * 12, 0, true) // ingen flere IFD-er
  return new Blob([head, ...data.map((d) => d as Uint8Array<ArrayBuffer>)], { type: 'image/tiff' })
}
