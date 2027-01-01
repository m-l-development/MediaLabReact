/**
 * Leser MP4/MOV/M4A bit for bit, uten å hente hele filen inn i minnet: først innholdsfortegnelsen (moov), så bare de
 * delene som trengs. Brukes til lange opptak, der `decodeAudioData` på hele filen ville sprengt minnet (engine/long.ts, engine/proxy.ts).
 * Delte filer (moof, direktesending) og kodeker som ikke er kjent her, gir null; da brukes nettleserens vanlige vei.
 */
export interface Mp4Track {
  kind: 'video' | 'audio'
  codec: string
  description: Uint8Array
  n: number
  /** Visningstid og varighet i sekunder, etter redigeringslisten (kan være negativ for prøver som er klippet bort). */
  pts: Float64Array
  len: Float32Array
  off: Float64Array
  size: Uint32Array
  /** 1 = kan dekodes uten prøvene før. */
  key: Uint8Array
  w: number
  h: number
  /** Rotasjon med klokken (mobilvideo): 0, 90, 180 eller 270. */
  rot: number
  sr: number
  ch: number
}
/** `otherAudio`: filen har lyd i et format som ikke leses her. */
export interface Mp4 { video: Mp4Track | null; audio: Mp4Track | null; otherAudio: boolean; dur: number }

class Box {
  readonly v: DataView
  readonly a: number
  readonly b: number
  constructor(v: DataView, a: number, b: number) {
    this.v = v
    this.a = a
    this.b = b
  }
  kids(from = this.a): Map<string, Box[]> {
    const out = new Map<string, Box[]>()
    let o = from
    while (o + 8 <= this.b) {
      let n = this.v.getUint32(o)
      let h = 8
      if (n === 1) {
        n = Number(this.v.getBigUint64(o + 8))
        h = 16
      } else if (n === 0) n = this.b - o
      if (n < h || o + n > this.b) break
      const t = cc(this.v, o + 4)
      const l = out.get(t)
      const x = new Box(this.v, o + h, o + n)
      if (l) l.push(x)
      else out.set(t, [x])
      o += n
    }
    return out
  }
  bytes(from = this.a, to = this.b): Uint8Array {
    return new Uint8Array(this.v.buffer, this.v.byteOffset + from, to - from).slice()
  }
}
const cc = (v: DataView, o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
const hex = (n: number) => n.toString(16).padStart(2, '0')

async function readMoov(blob: Blob): Promise<Box | null> {
  let o = 0
  for (let i = 0; i < 200 && o + 8 <= blob.size; i++) {
    const v = new DataView(await blob.slice(o, o + 16).arrayBuffer())
    if (v.byteLength < 8) return null
    let n = v.getUint32(0)
    const t = cc(v, 4)
    let h = 8
    if (n === 1 && v.byteLength >= 16) {
      n = Number(v.getBigUint64(8))
      h = 16
    } else if (n === 0) n = blob.size - o
    if (n < h || (i === 0 && !/^(ftyp|moov|mdat|wide|free|skip|pnot)$/.test(t))) return null
    if (t === 'moov') {
      if (n > 200e6 || o + n > blob.size) return null
      const d = new DataView(await blob.slice(o, o + n).arrayBuffer())
      return new Box(d, h, d.byteLength)
    }
    o += n
  }
  return null
}

/** Finner innholdet i en underboks hvor som helst i en prøvebeskrivelse (MOV pakker «esds» inn i «wave»). */
function deep(b: Box, name: string): Box | null {
  for (let o = b.a; o + 8 <= b.b; o++) {
    if (cc(b.v, o + 4) !== name) continue
    const n = b.v.getUint32(o)
    if (n >= 8 && o + n <= b.b) return new Box(b.v, o + 8, o + n)
  }
  return null
}

/** AudioSpecificConfig fra esds (tag 5), når lyden er AAC. */
function aacConfig(b: Box): Uint8Array | null {
  const { v } = b
  let o = b.a + 4
  const tag = (want: number): number => {
    if (o >= b.b || v.getUint8(o) !== want) return -1
    o++
    let n = 0
    for (let i = 0; i < 4 && o < b.b; i++) {
      const x = v.getUint8(o++)
      n = (n << 7) | (x & 127)
      if (!(x & 128)) break
    }
    return n
  }
  if (tag(3) < 0) return null
  const f = v.getUint8(o + 2)
  o += 3 + (f & 128 ? 2 : 0) + (f & 32 ? 2 : 0)
  if (f & 64) o += 1 + v.getUint8(o)
  if (tag(4) < 0 || v.getUint8(o) !== 0x40) return null
  o += 13
  const n = tag(5)
  return n >= 2 && o + n <= b.b ? b.bytes(o, o + n) : null
}

function hevcCodec(d: Uint8Array): string {
  const x = d[1] ?? 0
  let compat = 0
  const raw = (((d[2] ?? 0) << 24) | ((d[3] ?? 0) << 16) | ((d[4] ?? 0) << 8) | (d[5] ?? 0)) >>> 0
  for (let i = 0; i < 32; i++) if (raw & (1 << i)) compat |= 1 << (31 - i)
  const cons = [...d.subarray(6, 12)]
  while (cons.length && !cons[cons.length - 1]) cons.pop()
  return `hvc1.${['', 'A', 'B', 'C'][x >> 6] ?? ''}${x & 31}.${(compat >>> 0).toString(16)}.${x & 32 ? 'H' : 'L'}${d[12] ?? 0}${cons.map((c) => `.${c.toString(16)}`).join('')}`
}

function parseTrack(trak: Box, movieScale: number): Mp4Track | null {
  const k = trak.kids()
  const mdia = k.get('mdia')?.[0]?.kids()
  const tkhd = k.get('tkhd')?.[0]
  const hdlr = mdia?.get('hdlr')?.[0]
  const mdhd = mdia?.get('mdhd')?.[0]
  const stbl = mdia?.get('minf')?.[0]?.kids().get('stbl')?.[0]?.kids()
  if (!hdlr || !mdhd || !stbl || !tkhd) return null
  const { v } = trak
  const type = cc(v, hdlr.a + 8)
  if (type !== 'vide' && type !== 'soun') return null
  const scale = v.getUint32(mdhd.a + (v.getUint8(mdhd.a) ? 20 : 12))
  const get = (n: string) => stbl.get(n)?.[0]
  const stsd = get('stsd')
  const [stts, stsz, stsc] = [get('stts'), get('stsz'), get('stsc')]
  const co = get('stco') ?? get('co64')
  if (!scale || !stsd || !stts || !stsz || !stsc || !co) return null
  // prøvebeskrivelsen: bare filer med én, og bare H.264, HEVC og AAC
  if (v.getUint32(stsd.a + 4) !== 1) return null
  const eo = stsd.a + 8
  const fmt = cc(v, eo + 4)
  const ent = new Box(v, eo + 8, Math.min(stsd.b, eo + v.getUint32(eo)))
  let codec: string
  let description: Uint8Array
  let [w, h, sr, ch, rot] = [0, 0, 0, 0, 0]
  if (type === 'vide') {
    w = v.getUint16(ent.a + 24)
    h = v.getUint16(ent.a + 26)
    const box = deep(new Box(v, ent.a + 70, ent.b), /^avc/.test(fmt) ? 'avcC' : 'hvcC')
    if (!/^(avc1|avc3|hvc1|hev1)$/.test(fmt) || !box) return null
    description = box.bytes()
    codec = /^avc/.test(fmt) ? `avc1.${hex(description[1] ?? 0)}${hex(description[2] ?? 0)}${hex(description[3] ?? 0)}` : hevcCodec(description)
    const m = tkhd.a + (v.getUint8(tkhd.a) ? 52 : 40)
    const [a, b] = [v.getInt32(m), v.getInt32(m + 4)]
    rot = ((Math.round((Math.atan2(b, a) * 180) / Math.PI / 90) * 90) + 360) % 360
  } else {
    const es = fmt === 'mp4a' ? deep(new Box(v, ent.a + 20, ent.b), 'esds') : null
    const asc = es ? aacConfig(es) : null
    if (!asc) return null
    description = asc
    const aot = (asc[0] ?? 0) >> 3
    codec = `mp4a.40.${aot === 31 ? 32 + ((((asc[0] ?? 0) & 7) << 3) | ((asc[1] ?? 0) >> 5)) : aot}`
    ch = v.getUint16(ent.a + 16)
    sr = v.getUint16(ent.a + 24)
  }
  const n = v.getUint32(stsz.a + 8)
  if (!n) return null
  const one = v.getUint32(stsz.a + 4)
  const size = new Uint32Array(n)
  for (let i = 0; i < n; i++) size[i] = one || v.getUint32(stsz.a + 12 + i * 4)
  // redigeringslisten: hvor visningen starter i sporet (AAC har noen tomme prøver først)
  let shift = 0
  const elst = k.get('edts')?.[0]?.kids().get('elst')?.[0]
  if (elst) {
    const v1 = v.getUint8(elst.a) === 1
    for (let i = 0, o = elst.a + 8; i < v.getUint32(elst.a + 4); i++, o += v1 ? 20 : 12) {
      const d = v1 ? Number(v.getBigUint64(o)) : v.getUint32(o)
      const mt = v1 ? Number(v.getBigInt64(o + 8)) : v.getInt32(o + 4)
      if (mt < 0) shift += d / movieScale
      else {
        shift -= mt / scale
        break
      }
    }
  }
  const pts = new Float64Array(n)
  const len = new Float32Array(n)
  let t = 0
  for (let i = 0, e = 0; e < v.getUint32(stts.a + 4); e++) {
    const c = v.getUint32(stts.a + 8 + e * 8)
    const d = v.getUint32(stts.a + 12 + e * 8)
    for (let j = 0; j < c && i < n; j++, i++) {
      pts[i] = t / scale + shift
      len[i] = d / scale
      t += d
    }
  }
  const ctts = get('ctts')
  if (ctts) {
    for (let i = 0, e = 0; e < v.getUint32(ctts.a + 4); e++) {
      const c = v.getUint32(ctts.a + 8 + e * 8)
      const d = v.getInt32(ctts.a + 12 + e * 8)
      for (let j = 0; j < c && i < n; j++, i++) pts[i] = (pts[i] as number) + d / scale
    }
  }
  const key = new Uint8Array(n)
  const stss = get('stss')
  if (stss) for (let i = 0; i < v.getUint32(stss.a + 4); i++) key[v.getUint32(stss.a + 8 + i * 4) - 1] = 1
  else key.fill(1)
  const off = new Float64Array(n)
  const nc = v.getUint32(co.a + 4)
  const wide = !get('stco')
  const nr = v.getUint32(stsc.a + 4)
  for (let c = 0, r = 0, i = 0; c < nc && i < n; c++) {
    while (r + 1 < nr && v.getUint32(stsc.a + 8 + (r + 1) * 12) <= c + 1) r++
    let o = wide ? Number(v.getBigUint64(co.a + 8 + c * 8)) : v.getUint32(co.a + 8 + c * 4)
    for (let j = v.getUint32(stsc.a + 12 + r * 12); j > 0 && i < n; j--, i++) {
      off[i] = o
      o += size[i] as number
    }
  }
  return { kind: type === 'vide' ? 'video' : 'audio', codec, description, n, pts, len, off, size, key, w, h, rot, sr, ch }
}

export async function openMp4(blob: Blob): Promise<Mp4 | null> {
  try {
    const moov = await readMoov(blob)
    if (!moov) return null
    const k = moov.kids()
    if (k.has('mvex')) return null
    const mvhd = k.get('mvhd')?.[0]
    if (!mvhd) return null
    const long = moov.v.getUint8(mvhd.a) === 1
    const scale = moov.v.getUint32(mvhd.a + (long ? 20 : 12)) || 1000
    const dur = (long ? Number(moov.v.getBigUint64(mvhd.a + 24)) : moov.v.getUint32(mvhd.a + 16)) / scale
    const tr = (k.get('trak') ?? []).map((t) => parseTrack(t, scale))
    const audio = tr.find((t) => t?.kind === 'audio') ?? null
    const sound = (k.get('trak') ?? []).some((t) => {
      const h = t.kids().get('mdia')?.[0]?.kids().get('hdlr')?.[0]
      return !!h && cc(h.v, h.a + 8) === 'soun'
    })
    return { video: tr.find((t) => t?.kind === 'video') ?? null, audio, otherAudio: sound && !audio, dur }
  } catch {
    return null // skadet innholdsfortegnelse
  }
}

/** Prøvene [i0, i1) i dekoderekkefølge. Nabodeler leses sammen, men aldri mer enn et par MB om gangen. */
export async function* samples(blob: Blob, t: Mp4Track, i0: number, i1: number): AsyncGenerator<{ i: number; data: Uint8Array }> {
  let i = i0
  while (i < i1) {
    const a = t.off[i] as number
    let b = a + (t.size[i] as number)
    let j = i + 1
    while (j < i1) {
      const o = t.off[j] as number
      const e = o + (t.size[j] as number)
      if (o < b || o - b > 65536 || e - a > 2e6) break
      b = e
      j++
    }
    const buf = new Uint8Array(await blob.slice(a, b).arrayBuffer())
    if (buf.length < b - a) throw new Error('Filen er ikke hel.')
    for (; i < j; i++) {
      const s = (t.off[i] as number) - a
      yield { i, data: buf.subarray(s, s + (t.size[i] as number)) }
    }
  }
}

/** Første prøve som må dekodes for å vise tiden `s` (nærmeste nøkkelbilde før, eller lydprøven). */
export function sampleAt(t: Mp4Track, s: number): number {
  let lo = 0
  let hi = t.n - 1
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1
    if ((t.pts[m] as number) <= s) lo = m
    else hi = m - 1
  }
  while (lo > 0 && !t.key[lo]) lo--
  return lo
}
