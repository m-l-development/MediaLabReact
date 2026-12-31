const MAX = 2000
/** Er teksten kuttet av cleanPasted? (Et halvt tegn på slutten tas også bort.) */
export const wasCut = (s: string): boolean => s.length >= MAX - 1

/** Tekst fra utklippstavlen: like linjeskift, ingen usynlige tegn, og høyst 2000 tegn (et tekstlag, ikke et dokument). */
export function cleanPasted(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    // eslint-disable-next-line no-control-regex -- usynlige tegn fjernes med vilje
    .replace(/[\u200b\ufeff\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX)
    .replace(/[\ud800-\udbff]$/, '')
}

/** Deler lange linjer ved ordmellomrom, så ingen er lengre enn `max` tegn (ett langt ord får stå). */
export function wrapLines(s: string, max: number): string {
  return s.split('\n').map((line) => {
    if (line.length <= max) return line
    const out: string[] = []
    let cur = ''
    for (const w of line.split(/\s+/)) {
      if (cur && cur.length + 1 + w.length > max) {
        out.push(cur)
        cur = w
      } else cur = cur ? `${cur} ${w}` : w
    }
    return [...out, cur].join('\n')
  }).join('\n')
}

/** Tekstlag uten egen bredde (Photo): linjedeling og størrelse så hele teksten får plass i w × h. Kort tekst blir som «+ Tekst». */
export function fitPasted(s: string, w: number, h: number): { text: string; size: number } {
  const text = wrapLines(s, Math.max(24, Math.min(60, Math.round(Math.sqrt(s.length * 2.2 * (w / h))))))
  const lines = text.split('\n')
  const long = Math.max(1, ...lines.map((l) => l.length))
  return { text, size: Math.max(8, Math.floor(Math.min(Math.min(w, h) * 0.08, (w * 0.9) / (long * 0.6), (h * 0.9) / (lines.length * 1.15)))) }
}
