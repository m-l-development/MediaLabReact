/** Kapitler til YouTube fra markørene: én linje per markør («0:00 Navn»). Takt-markører er ikke kapitler. */
export interface ChapterList {
  text: string
  count: number
  /** YouTube krever minst tre kapitler med minst ti sekunder mellom. */
  ok: boolean
}

const stamp = (t: number): string => {
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

export function chapterList(markers: readonly { t: number; label: string }[], intro: string, unnamed: (n: number) => string): ChapterList {
  const list: { t: number; label: string }[] = []
  for (const m of [...markers].filter((k) => k.label !== 'Takt').sort((a, b) => a.t - b.t)) {
    const t = Math.floor(m.t + 1e-6)
    // to markører i samme sekund kan ikke være to kapitler
    if (list.at(-1)?.t !== t) list.push({ t, label: m.label.replace(/\s+/g, ' ').trim() })
  }
  if (!list.length) return { text: '', count: 0, ok: false }
  // det første kapitlet må begynne på 0:00
  if (list[0]!.t > 0) list.unshift({ t: 0, label: intro })
  return {
    text: list.map((k, i) => `${stamp(k.t)} ${k.label || unnamed(i + 1)}`).join('\n'),
    count: list.length,
    ok: list.length >= 3 && list.every((k, i) => i === 0 || k.t - list[i - 1]!.t >= 10),
  }
}
