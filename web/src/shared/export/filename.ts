/**
 * Filnavn for eksport (uten filtype): aksenter fjernes (å → a), andre tegn enn a–z/0–9 (også æ, ø, «:») blir «-»,
 * små bokstaver. Tomt → «bilde». Samme regel som Photo Designs eksport har brukt hele tiden. Idempotent.
 */
export function fileSlug(name: string): string {
  return String(name || 'bilde').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'bilde'
}
