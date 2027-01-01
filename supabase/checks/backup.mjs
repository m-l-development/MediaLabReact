// Full, privat sikkerhetskopi av et Supabase-prosjekt uten betalt plan, Docker eller databasepassord. Bare lesing.
// Kjøres på eierens egen maskin, aldri i CI eller en skyøkt: kopien har personopplysninger, passordhasher og MFA-hemmeligheter.
//   node supabase/checks/backup.mjs ta <project-ref> [--produksjon-godkjent]   tar kopien, prøver å gjenopprette den og krypterer
//   node supabase/checks/backup.mjs kontroller <mappe>                          prøver bare gjenoppretting av en utpakket kopi
// Krever «supabase login» og «npm ci» i media-lab (PGlite). Alle tabellene hentes i én spørring, så de er fra samme øyeblikk.
// På Mac legges kopien i ~/ConnectHub-sikkerhetskopi som en kryptert diskfil (AES-256). Passordet lages her og ligger i
// Nøkkelring («ConnectHub sikkerhetskopi»); det vises aldri. Den ukrypterte mellommappen slettes alltid.
// Skriver bare ut antall, aldri innhold. Migreringer i repoet som ikke er kjørt ennå, prøves på den gjenopprettede kopien.
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PROD = 'cmuienhheklcgtfmpvbe'
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCHEMAS = ['public', 'auth', 'storage', 'supabase_migrations']
const KEYCHAIN = 'ConnectHub sikkerhetskopi'
const qi = (s) => '"' + s.replace(/"/g, '""') + '"'
const ql = (s) => "'" + s.replace(/'/g, "''") + "'"
const sha = (b) => createHash('sha256').update(b).digest('hex')

function run(cmd, args, opt = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 2e9, input: '', env: { ...process.env, DO_NOT_TRACK: '1', SUPABASE_TELEMETRY_DISABLED: '1' }, ...opt })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`${cmd === 'npx' ? 'supabase ' + args.slice(4, 8).filter((a) => /^[a-z]+$/.test(a)).join(' ') : cmd + ' ' + args[0]} feilet: ${(r.stderr || '').slice(-400)}`)
  return r.stdout
}
const supabase = (args, opt) => run('npx', ['--yes', 'supabase@3.8.0', '--agent', 'no', ...args], opt)

function query(target, sql, dir) {
  const f = path.join(dir, '.q.sql')
  fs.writeFileSync(f, sql, { mode: 0o600 })
  try {
    const out = supabase(['db', 'query', `--remote=${target}`, '--read-only', '-f', f, '-o', 'json'])
    const j = JSON.parse(out.slice(out.search(/[[{]/)))
    return Array.isArray(j) ? j : j.rows
  } finally { fs.rmSync(f, { force: true }) }
}

const COLUMNS = `select n.nspname s, c.relname t, json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
    'enum', y.typtype = 'e', 'gen', a.attgenerated <> '') order by a.attname) cols
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  join pg_type y on y.oid = a.atttypid
  where c.relkind in ('r', 'p') and not c.relispartition and n.nspname in (${SCHEMAS.map(ql).join(',')}) group by 1, 2 order by 1, 2`
// Samme sum på begge sider: hver rad med kolonnene i navnerekkefølge, uavhengig av radrekkefølgen.
const sum = (s, t, cols) => `(select md5(coalesce(string_agg(h, '' order by h collate "C"), '')) from (select md5(concat_ws('|', ${cols.map((c) => `coalesce(md5(${qi(c.name)}::text), '-')`).join(',')})) h from ${qi(s)}.${qi(t)}) x)`
// Strukturen slik den faktisk er, som oppslag og til sammenligning med migreringene i repoet.
const STRUCTURE = `select json_build_object(
  'functions', (select json_agg(json_build_object('id', p.oid::regprocedure::text, 'def', pg_get_functiondef(p.oid), 'acl', p.proacl::text) order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app') and p.prokind in ('f', 'p') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
  'policies', (select json_agg(to_json(p) order by p.schemaname, p.tablename, p.policyname) from pg_policies p),
  'triggers', (select json_agg(json_build_object('on', t.tgrelid::regclass::text, 'def', pg_get_triggerdef(t.oid)) order by t.tgrelid::regclass::text, t.tgname) from pg_trigger t where not t.tgisinternal),
  'indexes', (select json_agg(i.indexdef order by i.indexdef) from pg_indexes i where i.schemaname in ('public', 'auth', 'storage')),
  'constraints', (select json_agg(json_build_object('on', c.conrelid::regclass::text, 'name', c.conname, 'def', pg_get_constraintdef(c.oid)) order by c.conrelid::regclass::text, c.conname) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public' and c.conrelid <> 0),
  'tables', (select json_agg(json_build_object('t', c.oid::regclass::text, 'rls', c.relrowsecurity, 'acl', c.relacl::text) order by c.oid::regclass::text) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')),
  'extensions', (select json_agg(extname || ' ' || extversion) from pg_extension))::text`

function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) }

function take(target, dir) {
  const tables = query(target, COLUMNS + ';', dir)
  if (!tables.length) throw new Error('fant ingen tabeller')
  // Alt i én setning = ett øyeblikksbilde. Radene er tekst hele veien, så store tall og tidspunkter ikke rundes av her.
  const snap = JSON.parse(query(target, `select json_build_object('at', now(), 'structure', (${STRUCTURE}), 'tables', json_build_array(${tables.map(({ s, t, cols }) =>
    `json_build_object('k', ${ql(s + '.' + t)}, 'n', (select count(*) from ${qi(s)}.${qi(t)}), 'md5', ${sum(s, t, cols)}, 'rows', (select coalesce(json_agg(x), '[]')::text from ${qi(s)}.${qi(t)} x))`).join(',\n')}))::text as snap;`, dir)[0].snap)
  fs.mkdirSync(path.join(dir, 'tabeller'))
  const meta = snap.tables.map((x, i) => {
    fs.writeFileSync(path.join(dir, 'tabeller', `${x.k}.json`), x.rows)
    return { s: tables[i].s, t: tables[i].t, cols: tables[i].cols, n: Number(x.n), md5: x.md5 }
  })
  fs.writeFileSync(path.join(dir, 'struktur.json'), snap.structure)
  const rows = (k) => JSON.parse(snap.tables.find((x) => x.k === k)?.rows ?? '[]')
  return { at: snap.at, target, migrations: rows('supabase_migrations.schema_migrations').map((m) => String(m.version)).sort(), tables: meta, objects: rows('storage.objects').map((o) => ({ bucket: o.bucket_id, name: o.name, size: Number(o.metadata?.size ?? -1) })), files: rows('public.files').map((f) => ({ key: f.storage_key, sha256: f.sha256 })) }
}

function takeFiles(target, dir, m) {
  const shas = new Map(m.files.map((f) => [f.key, f.sha256]))
  const bad = []
  for (const b of new Set(m.objects.map((o) => o.bucket))) {
    const to = path.join(dir, 'filer', b)
    fs.mkdirSync(to, { recursive: true })
    supabase(['--experimental', 'storage', 'cp', '-r', `ss:///${b}`, to, `--remote=${target}`, '-j', '4'])
    const got = walk(to)
    for (const o of m.objects.filter((x) => x.bucket === b)) {
      const f = got.find((p) => p.split(path.sep).join('/').endsWith('/' + o.name))
      const buf = f && fs.readFileSync(f)
      if (!buf || (o.size >= 0 && buf.length !== o.size) || (shas.get(o.name) && shas.get(o.name) !== sha(buf))) bad.push(o.name)
    }
  }
  if (bad.length) throw new Error(`${bad.length} av ${m.objects.length} filer mangler eller er ulike i kopien`)
  console.log(`Filer: ${m.objects.length} hentet og kontrollert`)
}

export async function check(dir) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const { PGlite } = await import(path.join(REPO, 'media-lab/node_modules/@electric-sql/pglite/dist/index.js'))
  const db = new PGlite()
  await db.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; grant usage on schema public to anon, authenticated, service_role;')
  const mig = path.join(REPO, 'supabase/migrations')
  const files = fs.readdirSync(mig).filter((f) => f.endsWith('.sql')).sort()
  const missing = m.migrations.filter((v) => !files.some((f) => f.startsWith(v)))
  if (missing.length) throw new Error('migreringer som ikke finnes i repoet: ' + missing.join(', '))
  for (const f of files) if (m.migrations.includes(f.split('_')[0]) && !/_supabase_/.test(f)) await db.exec(fs.readFileSync(path.join(mig, f), 'utf8'))
  const problems = []
  await db.exec("set session_replication_role = replica; set timezone = 'UTC'")
  for (const { s, t, cols, n, md5 } of m.tables) {
    const name = `${qi(s)}.${qi(t)}`
    // Tabellene Supabase selv eier (auth, storage) finnes ikke i en vanlig PostgreSQL: de lages med samme kolonner.
    if (s !== 'public') await db.exec(`create schema if not exists ${qi(s)}; create table ${name} (${cols.map((c) => `${qi(c.name)} ${c.enum || /^(auth|storage)\./.test(c.type) ? 'text' : c.type}`).join(',')})`)
    else await db.exec(`delete from ${name}`)
    const into = cols.filter((c) => !(c.gen && s === 'public')).map((c) => qi(c.name)).join(',')
    try {
      await db.query(`insert into ${name} (${into}) overriding system value select ${into} from json_populate_recordset(null::${name}, $1::json)`, [fs.readFileSync(path.join(dir, 'tabeller', `${s}.${t}.json`), 'utf8')])
      const r = (await db.query(`select count(*)::int n, ${sum(s, t, cols)} md5 from ${name}`)).rows[0]
      if (r.n !== n || r.md5 !== md5) problems.push(`${s}.${t}: ${r.n} av ${n} rader${r.n === n ? ', ulikt innhold' : ''}`)
    } catch (e) { problems.push(`${s}.${t}: ${e.message}`) }
  }
  const was = JSON.parse(fs.readFileSync(path.join(dir, 'struktur.json'), 'utf8'))
  const now = JSON.parse((await db.query(STRUCTURE.replace(/::text$/, '::text as x'))).rows[0].x)
  const norm = (x) => x.replace(/\s+/g, ' ')
  const diff = was.functions.filter((f) => !now.functions?.some((g) => g.id === f.id && norm(g.def) === norm(f.def))).map((f) => f.id)
  // Generalprøve: migreringene som står igjen, kjøres på den gjenopprettede kopien, og radene som var der fra før, skal være like.
  const pending = files.filter((f) => !m.migrations.includes(f.split('_')[0]) && !/_supabase_/.test(f))
  await db.exec('set session_replication_role = origin')
  const sql = async (what, f) => { try { await db.exec(fs.readFileSync(f, 'utf8')); console.log(`${what}: ${path.basename(f)}`) } catch (e) { problems.push(`${path.basename(f)}: ${e.message}`) } }
  const same = async (after) => { for (const { s, t, cols, md5 } of m.tables) if ((await db.query(`select ${sum(s, t, cols)} md5`)).rows[0].md5 !== md5) problems.push(`${s}.${t}: endret av ${after}`) }
  const functions = async () => JSON.stringify(JSON.parse((await db.query(STRUCTURE.replace(/::text$/, '::text as x'))).rows[0].x).functions)
  if (pending.length && !problems.length) {
    const before = await functions()
    for (const f of pending) await sql('Ny migrering prøvd på kopien', path.join(mig, f))
    await same('de nye migreringene')
    const after = await functions()
    const back = pending.map((f) => path.join(REPO, 'supabase/checks', `rollback_${f.split('_')[0]}.sql`)).reverse()
    if (back.every((f) => fs.existsSync(f))) {
      for (const f of back) await sql('Tilbakeføring prøvd på kopien', f)
      await same('tilbakeføringen')
      if ((await functions()) !== before) problems.push('funksjonene er ikke som før etter tilbakeføringen')
      for (const f of pending) await sql('Kjørt på nytt etter tilbakeføring', path.join(mig, f))
      if ((await functions()) !== after) problems.push('funksjonene er ulike når migreringene kjøres på nytt')
    } else problems.push('mangler tilbakeføring for en ny migrering')
  }
  await db.close()
  console.log(`Gjenopprettet i en tom database: ${m.tables.length} tabeller, ${m.tables.reduce((a, x) => a + x.n, 0)} rader, ${m.migrations.length} migreringer. Avvik: ${problems.length}`)
  for (const p of problems) console.log('  ✖ ' + p)
  if (diff.length) console.log(`Funksjoner som er annerledes enn i migreringene (Supabase-spesifikke er ventet): ${diff.join(', ')}`)
  return problems.length === 0
}

function encrypt(dir, out) {
  let pw = spawnSync('security', ['find-generic-password', '-s', KEYCHAIN, '-w'], { encoding: 'utf8' }).stdout.trim()
  if (!pw) {
    pw = randomBytes(24).toString('base64url')
    run('security', ['add-generic-password', '-a', 'connecthub', '-s', KEYCHAIN, '-w', pw])
  }
  run('hdiutil', ['create', '-srcfolder', dir, '-volname', 'ConnectHub', '-format', 'UDZO', '-encryption', 'AES-256', '-stdinpass', out], { input: pw })
  fs.chmodSync(out, 0o600)
  // Åpnes igjen, og hver fil sammenlignes før den ukrypterte mappen slettes.
  const mnt = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-'))
  run('hdiutil', ['attach', out, '-stdinpass', '-readonly', '-nobrowse', '-mountpoint', mnt], { input: pw })
  try {
    for (const f of walk(dir)) {
      const g = path.join(mnt, path.relative(dir, f))
      if (!fs.existsSync(g) || sha(fs.readFileSync(f)) !== sha(fs.readFileSync(g))) throw new Error('den krypterte kopien er ikke lik')
    }
  } finally { run('hdiutil', ['detach', mnt]); fs.rmSync(mnt, { recursive: true, force: true }) }
}

const [cmd, arg] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
if (cmd === 'kontroller' && arg) process.exitCode = (await check(path.resolve(arg))) ? 0 : 1
else if (cmd === 'ta' && arg) {
  const local = /^postgres/.test(arg) // bare til prøver mot en lokal database
  if (!local && !/^[a-z]{20}$/.test(arg)) { console.error('Ugyldig prosjekt-ID'); process.exit(2) }
  if (arg === PROD && !process.argv.includes('--produksjon-godkjent')) { console.error('Produksjonen krever uttrykkelig godkjenning og --produksjon-godkjent.'); process.exit(2) }
  if (!local && process.platform !== 'darwin') { console.error('Kopien krypteres med verktøyene på Mac. Kjør den der.'); process.exit(2) }
  const home = path.join(os.homedir(), 'ConnectHub-sikkerhetskopi')
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  const dir = fs.mkdtempSync(path.join(home, '.arbeid-'))
  try {
    const m = take(arg, dir)
    if (!local) takeFiles(arg, dir, m)
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 1))
    if (!(await check(dir))) throw new Error('kopien lot seg ikke gjenopprette likt')
    if (local) console.log('Lokal prøve: ikke kryptert, slettes nå')
    else {
      const out = path.join(home, `connecthub-${arg === PROD ? 'produksjon' : 'dev'}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.dmg`)
      encrypt(dir, out)
      console.log(`Ferdig: ${out} (${Math.round(fs.statSync(out).size / 1024)} kB, kryptert og åpnet igjen for kontroll)`)
    }
  } catch (e) { console.error('STOPP: ' + e.message); process.exitCode = 1 } finally { fs.rmSync(dir, { recursive: true, force: true }) }
} else { console.error('Bruk: node supabase/checks/backup.mjs ta <project-ref> | kontroller <mappe>'); process.exitCode = 2 }
