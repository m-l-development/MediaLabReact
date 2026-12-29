// Sammenligner to hash-filer fra regresjonsporten (REG_HASH_OUT): grunnlag (connecthub) og treet som testes.
// Bruk: node delta.mjs <grunnlag.json> <tre.json> [rapport.txt]. Exit 0 = ingen nye avvik, 1 = nye avvik, 2 = feil input.
import fs from 'node:fs'
const [a, b, out] = process.argv.slice(2)
let A, B
try {
  A = JSON.parse(fs.readFileSync(a, 'utf8'))
  B = JSON.parse(fs.readFileSync(b, 'utf8'))
} catch (e) {
  console.error(`DELTA: kan ikke lese hash-filene (${e.message}). Porten kjørte ikke ferdig.`)
  process.exit(2)
}
const lines = []
for (const k of Object.keys(A)) if (!(k in B)) lines.push(`${k}: finnes i grunnlaget, mangler i treet`)
for (const [k, y] of Object.entries(B)) {
  const x = A[k]
  if (!x) { lines.push(`${k}: nytt dokument (finnes ikke i grunnlaget)`); continue }
  const w = []
  if (x[0] !== y[0] || x[1] !== y[1]) w.push(`format ${x[0]}×${x[1]} → ${y[0]}×${y[1]}`)
  if (x[2] !== y[2]) w.push('skala 1')
  if (x[3] !== y[3]) w.push('skala 0,25')
  if (x[4].length !== y[4].length) w.push(`antall lag ${x[4].length} → ${y[4].length}`)
  for (let i = 0; i < Math.min(x[4].length, y[4].length); i++) {
    const d = []
    if (x[4][i][2] !== y[4][i][2]) d.push('data')
    if (x[4][i][3] !== y[4][i][3] && x[4][i][3] !== '-' && y[4][i][3] !== '-') d.push('tegning')
    if (d.length) w.push(`lag ${i} «${y[4][i][0] || x[4][i][0]}» (${y[4][i][1]}): ${d.join(' + ')}`)
  }
  if (w.length) lines.push(`${k}: ${w.join('; ')}`)
}
const head = `DELTA mot grunnlaget: ${Object.keys(B).length} dokumenter, ${lines.length} nye avvik`
const text = [head, ...lines].join('\n') + '\n'
if (out) fs.writeFileSync(out, text)
console.log(lines.length > 80 ? [head, ...lines.slice(0, 80), `… (${lines.length - 80} til, se ${out ?? 'rapporten'})`].join('\n') : text)
process.exit(lines.length ? 1 : 0)
