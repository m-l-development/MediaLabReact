// Designforslag (L8): kort utdrag av Photo-malenes katalog til appen (navn, kategori, format, stil, referanse, bruk og
// farger). Forslagene (src/shared/suggest) leser merkene ut av dette; hele katalogen (≈200 kB) lastes ikke i appen.
//
//   node tools/maler/suggest-catalog.mjs        (i web/)  → src/shared/suggest/photo-catalog.json
//
// Kjøres på nytt etter hver malbølge. Testen i src/shared/suggest/tags.test.ts sjekker at utdraget er à jour.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.resolve(HERE, '../..')
const OUT = path.join(WEB, 'src/shared/suggest/photo-catalog.json')
const catalog = JSON.parse(fs.readFileSync(path.join(WEB, '../docs/maler-katalog.json'), 'utf8')).photo

/** Samme utdrag som `catalogEntry` i src/shared/suggest/tags.ts (testen sammenligner dem). */
const entry = (e) => ({
  id: e.id,
  name: e.name,
  cat: e.cat,
  format: e.format,
  stil: e.spec?.Stil ?? '',
  ref: e.spec?.Referanse ?? '',
  bruk: e.spec?.Bruk ?? '',
  fonter: e.spec?.Fonter ?? '',
  farger: e.spec?.Farger ?? '',
  // innholdstypen for maler i anledningskategoriene (malbølge 2); utelates ellers
  ...(e.spec?.Innhold ? { innhold: e.spec.Innhold } : {}),
})

fs.writeFileSync(OUT, JSON.stringify(catalog.map(entry), null, 0).replace(/\},\{/g, '},\n{') + '\n')
console.log(`${catalog.length} maler → ${path.relative(WEB, OUT)}`)
