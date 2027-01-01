// Kjører navngitte migreringer i ÉN transaksjon med kort låsetid: alt eller ingenting. Endrer databasen.
//   node supabase/checks/migrate.mjs <project-ref> <forventet siste versjon> <antall kjørt fra før> <migrering.sql> [flere …] [--produksjon-godkjent]
// Stopper uten å endre noe hvis historikken ikke er som forventet, eller hvis en lås ikke er ledig innen 5 sekunder.
// Mot produksjonen bare etter eierens uttrykkelige ja, og rett etter en kontrollert sikkerhetskopi (backup.mjs).
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PROD = 'cmuienhheklcgtfmpvbe'
const [ref, last, count, ...files] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const stop = (t) => { console.error('STOPP: ' + t); process.exit(2) }
if (!files.length || !/^([a-z]{20}|postgres.*)$/.test(ref) || !/^\d{14}$/.test(last) || !/^\d+$/.test(count)) stop('se bruken øverst i filen')
if (ref === PROD && !process.argv.includes('--produksjon-godkjent')) stop('produksjonen krever uttrykkelig godkjenning og --produksjon-godkjent')
const q = (s) => { const t = '$mig' + createHash('sha256').update(s).digest('hex').slice(0, 12) + '$'; return t + s + t }
const list = files.map((f) => {
  const m = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(path.basename(f)) ?? stop('ugyldig filnavn: ' + f)
  const sql = fs.readFileSync(f, 'utf8')
  if (/^\s*(begin|commit|rollback)\s*;/im.test(sql)) stop('migreringen styrer transaksjonen selv: ' + f)
  console.log(`${path.basename(f)}  md5 ${createHash('md5').update(sql).digest('hex')}`)
  return { v: m[1], name: m[2], sql }
})
// Alt ligger i én DO-setning, så databasen selv ruller tilbake hele kjøringen ved enhver feil.
const body = `begin
  perform set_config('lock_timeout', '5s', true);
  if (select count(*) from supabase_migrations.schema_migrations) <> ${count} or (select max(version) from supabase_migrations.schema_migrations) <> '${last}'
    or exists (select 1 from supabase_migrations.schema_migrations where version in (${list.map((x) => `'${x.v}'`).join(',')})) then
    raise exception 'historikken er ikke som forventet';
  end if;
${list.map((x) => `  execute ${q(x.sql)};\n  insert into supabase_migrations.schema_migrations (version, name, statements) values ('${x.v}', '${x.name}', array[${q(x.sql)}]);`).join('\n')}
end`
const sql = `do ${q(body)};`
const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mig-')), 'alt.sql')
fs.writeFileSync(f, sql)
const query = (...args) => spawnSync('npx', ['--yes', 'supabase@3.8.0', '--agent', 'no', '--yes', 'db', 'query', `--remote=${ref}`, ...args, '-o', 'json'], { encoding: 'utf8', input: '', maxBuffer: 1e8, env: { ...process.env, DO_NOT_TRACK: '1' } })
const r = query('-f', f)
fs.rmSync(path.dirname(f), { recursive: true, force: true })
if (r.status !== 0) stop('ingenting skal være endret (kontroller historikken likevel): ' + (r.stderr || r.stdout).slice(-400))
const h = query('--read-only', 'select count(*)::int as antall, max(version) as siste from supabase_migrations.schema_migrations')
console.log('Kjørt. Historikken nå:', h.stdout.replace(/\s+/g, ' ').trim())
