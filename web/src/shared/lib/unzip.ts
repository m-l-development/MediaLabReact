/**
 * Minimal ZIP-leser i nettleseren (motstykket til zip.ts): leser katalogen bakerst i arkivet og gir hver fil som Blob.
 * Støtter lagret (0) og deflate (8, via DecompressionStream('deflate-raw')). Ikke ZIP64, ikke kryptering.
 * Lagrede filer hentes som utsnitt av den opprinnelige filen, så store videoer ikke leses inn i minnet før de brukes.
 */
import { crc32 } from './zip'

export interface ZipEntry {
  name: string
  method: number
  crc: number
  compressedSize: number
  size: number
  /** Posisjonen til det lokale filhodet. */
  offset: number
  flags: number
}

/** Feil fra leseren: `not_zip` (ikke et ZIP-arkiv) eller `corrupt` (skadet / ikke støttet). */
export class ZipReadError extends Error {
  readonly code: 'not_zip' | 'corrupt'
  constructor(code: 'not_zip' | 'corrupt', message?: string) {
    super(message ?? code)
    this.name = 'ZipReadError'
    this.code = code
  }
}

const bytes = async (b: Blob, start: number, end: number) => new Uint8Array(await b.slice(start, end).arrayBuffer())

/** Leser katalogen (alle filene i arkivet). */
export async function listZip(file: Blob): Promise<ZipEntry[]> {
  if (file.size < 22) throw new ZipReadError('not_zip')
  const tailLen = Math.min(file.size, 22 + 0xffff)
  const tail = await bytes(file, file.size - tailLen, file.size)
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) {
    const head = await bytes(file, 0, 4)
    const isZip = head.length === 4 && new DataView(head.buffer).getUint32(0, true) === 0x04034b50
    throw new ZipReadError(isZip ? 'corrupt' : 'not_zip')
  }
  const count = tv.getUint16(eocd + 10, true)
  const cdSize = tv.getUint32(eocd + 12, true)
  const cdOffset = tv.getUint32(eocd + 16, true)
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ZipReadError('corrupt', 'zip64')
  if (cdOffset + cdSize > file.size) throw new ZipReadError('corrupt', 'katalog')
  const cd = await bytes(file, cdOffset, cdOffset + cdSize)
  const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength)
  const dec = new TextDecoder()
  const out: ZipEntry[] = []
  let p = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.length || v.getUint32(p, true) !== 0x02014b50) throw new ZipReadError('corrupt', 'katalog')
    const flags = v.getUint16(p + 8, true)
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true)
    if (p + 46 + nameLen > cd.length) throw new ZipReadError('corrupt', 'katalog')
    out.push({
      name: dec.decode(cd.subarray(p + 46, p + 46 + nameLen)),
      method: v.getUint16(p + 10, true),
      crc: v.getUint32(p + 16, true),
      compressedSize: v.getUint32(p + 20, true),
      size: v.getUint32(p + 24, true),
      offset: v.getUint32(p + 42, true),
      flags,
    })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new ZipReadError('corrupt', 'deflate')
  const src = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(data)
      c.close()
    },
  })
  const reader = src.pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  const chunks: Uint8Array[] = []
  let len = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    len += value.length
  }
  const out = new Uint8Array(len)
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

/**
 * Innholdet i én fil. `verifyUpTo`: filer opp til denne størrelsen kontrolleres mot CRC-32 (større lagrede filer
 * gis som utsnitt uten å leses inn).
 */
export async function readEntry(file: Blob, e: ZipEntry, opts: { type?: string; verifyUpTo?: number } = {}): Promise<Blob> {
  if (e.flags & 1) throw new ZipReadError('corrupt', 'kryptert')
  if (e.method !== 0 && e.method !== 8) throw new ZipReadError('corrupt', 'komprimering')
  const lh = await bytes(file, e.offset, e.offset + 30)
  const lv = new DataView(lh.buffer, lh.byteOffset, lh.byteLength)
  if (lh.length < 30 || lv.getUint32(0, true) !== 0x04034b50) throw new ZipReadError('corrupt', 'filhode')
  const start = e.offset + 30 + lv.getUint16(26, true) + lv.getUint16(28, true)
  const end = start + e.compressedSize
  if (end > file.size) throw new ZipReadError('corrupt', 'avkortet')
  const verifyUpTo = opts.verifyUpTo ?? 256 * 1024 * 1024
  const type = opts.type ?? ''
  if (e.method === 0) {
    if (e.compressedSize !== e.size) throw new ZipReadError('corrupt', 'størrelse')
    const slice = file.slice(start, end, type)
    if (e.size <= verifyUpTo && crc32(new Uint8Array(await slice.arrayBuffer())) !== e.crc) throw new ZipReadError('corrupt', 'crc')
    return slice
  }
  let data: Uint8Array
  try {
    data = await inflateRaw(await bytes(file, start, end))
  } catch (er) {
    throw er instanceof ZipReadError ? er : new ZipReadError('corrupt', 'deflate')
  }
  if (data.length !== e.size || crc32(data) !== e.crc) throw new ZipReadError('corrupt', 'crc')
  return new Blob([data as BlobPart], { type })
}
