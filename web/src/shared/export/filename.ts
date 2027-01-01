/**
 * Filnavn for eksport (uten filtype): aksenter fjernes (å → a), æ → ae, ø → o, andre tegn enn a–z/0–9 blir «-»,
 * små bokstaver. Tomt → «bilde». Idempotent.
 */
export function fileSlug(name: string): string {
  return String(name || 'bilde').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/æ/gi, 'ae').replace(/ø/gi, 'o').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'bilde'
}
