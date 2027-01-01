import { zipParts } from '../../shared/lib/zip'

/** Hva som skjedde: antall som gikk bra, de som ble stående, og den første feilen. */
export interface OpResult { ok: number; kept: string[]; error: unknown }

/** Én om gangen. En som feiler (eller gir false), stopper ikke de andre, og navnet meldes. */
export async function each<R extends { name: string }>(rows: readonly R[], fn: (r: R) => Promise<boolean | void>): Promise<OpResult> {
  const out: OpResult = { ok: 0, kept: [], error: null }
  for (const r of rows) {
    try {
      if ((await fn(r)) === false) out.kept.push(r.name)
      else out.ok++
    } catch (e) {
      out.kept.push(r.name)
      out.error ??= e
    }
  }
  return out
}

/** Én fil som den er, flere som én ZIP (like navn får nummer). */
export async function bundle(files: readonly { name: string; blob: Blob }[], zipName: string): Promise<{ blob: Blob; name: string }> {
  const [one] = files
  if (files.length === 1 && one) return one
  const used = new Set<string>()
  const unique = (name: string) => {
    const [, base = name, ext = ''] = /^(.*?)(\.[^.]+)?$/.exec(name) ?? []
    let n = name
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base} (${i})${ext}`
    used.add(n.toLowerCase())
    return n
  }
  const parts = zipParts(await Promise.all(files.map(async (f) => ({ name: unique(f.name), data: new Uint8Array(await f.blob.arrayBuffer()) }))))
  return { blob: new Blob(parts as BlobPart[], { type: 'application/zip' }), name: zipName }
}

export function download(b: Blob, name: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(b)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
