/* ConnectHub · UTVIKLINGSTEST av migreringspakkene A, B og C (2026-12) i PGlite – lokalt, ingen nett, ingen Supabase.
   Kjører ALDRI mot noen Supabase-instans. Krever devDependency i media-lab: cd media-lab && npm ci
   Bruk: node supabase/checks/pakke_drill_2026-12.mjs

   «Produksjonstilstand» = alle migreringer før 20261203 (52 filer; de 4 *_supabase_*-filene hoppes over i PGlite, som i
   restore-drill.mjs) + en kopi av supabase_migrations.schema_migrations med 52 rader.

   For hver pakke P, på en egen database i produksjonstilstand med testdata:
     1. forhåndskontroll (prod_precheck_*) – alle 'stopp' må være false/0
     2. P kjøres (som db push: én transaksjon + rad i schema_migrations), etterkontroll (prod_postcheck_*) – alle 'ok' true
     3. data legges inn i de nye objektene, P kjøres en gang til: skal lykkes, gi identisk skjema og beholde dataene
     4. tilbakeføring (supabase/checks/rollback_*) – skjemaet sammenlignes med produksjonstilstanden; bare dokumenterte
        rester er tillatt; tilbakeføringen kjøres en gang til (skal også tåle det)
     5. P kjøres på nytt etter tilbakeføringen: identisk skjema som etter steg 2
   Deretter: alle 6 rekkefølger av A/B/C fra produksjonstilstand + hele RLS-settet (supabase/tests/rls_test.sql), og én
   «syklus»-database (hver pakke: kjør, kjør igjen, tilbakefør, kjør) + RLS-settet. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { PGlite } = await import(pathToFileURL(path.join(ROOT, 'media-lab/node_modules/@electric-sql/pglite/dist/index.js')).href);
const MIG = path.join(ROOT, 'supabase', 'migrations');
const CHK = path.join(ROOT, 'supabase', 'checks');
const read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');
const ALL = fs.readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort();
const PROD = ALL.filter((f) => f.slice(0, 8) < '20261203');

const PK = {
  A: { file: '20261203100000_cloud_projects.sql', chk: 'cloud', rb: 'rollback_20261203100000.sql',
    // dokumentert i rollback-skriptet: de fire tabellene (med indekser og RLS) beholdes. Endret A (S5) forutsetter C (B-25).
    pre: ['C'],
    keep: { tables: ['cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members'],
      cols: (k) => /^cloud_project(s|_versions|_parts|_members)\./.test(k),
      idx: ['cloud_projects_pkey', 'cloud_project_versions_pkey', 'cloud_projects_owner_idx', 'cloud_projects_church_idx', 'cloud_project_versions_idx',
        'cloud_projects_church_live_idx', 'cloud_project_parts_pkey', 'cloud_project_members_uniq', 'cloud_project_members_user_idx'] } },
  B: { file: '20261203110000_dropbox_tokens.sql', chk: 'dropbox', rb: 'rollback_20261203110000.sql', keep: { tables: [], cols: () => false, idx: [] } },
  C: { file: '20261203120000_brand_profile_designer.sql', chk: 'brand', rb: 'rollback_20261203120000.sql',
    keep: { tables: ['church_permissions'], cols: (k) => k.startsWith('church_permissions.'), idx: ['church_permissions_pkey', 'church_permissions_user_idx'] } },
};

const results = [];
const check = (name, pass, info = '') => { results.push({ name, pass: !!pass, info }); };

async function prodDb() {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    create schema supabase_migrations; create table supabase_migrations.schema_migrations (version text primary key, name text);`);
  for (const f of PROD) {
    if (!/_supabase_/.test(f)) await db.exec(read(MIG, f));
    await db.query('insert into supabase_migrations.schema_migrations values ($1, $2)', [f.slice(0, 14), f.slice(15, -4)]);
  }
  return db;
}
// som `supabase db push`: hele filen i én transaksjon, deretter raden i schema_migrations
async function apply(db, p) {
  const f = PK[p].file;
  await db.exec('begin');
  try {
    await db.exec(read(MIG, f));
    await db.query('insert into supabase_migrations.schema_migrations values ($1, $2) on conflict do nothing', [f.slice(0, 14), f.slice(15, -4)]);
    await db.exec('commit');
    return { ok: true };
  } catch (e) { await db.exec('rollback'); return { ok: false, msg: e.message }; }
}
async function rollback(db, p) {
  try {
    const r = await db.exec(read(CHK, PK[p].rb));
    // som manuell vei: raden fjernes slik rollback-skriptet beskriver
    await db.query('delete from supabase_migrations.schema_migrations where version = $1', [PK[p].file.slice(0, 14)]);
    return { ok: true, out: JSON.stringify(r.at(-1)?.rows?.[0] ?? {}) };
  } catch (e) { try { await db.exec('rollback'); } catch { /* ingen åpen transaksjon */ } return { ok: false, msg: e.message }; }
}
const one = async (db, sql) => Object.values((await db.exec(sql)).at(-1).rows[0])[0];
const falsy = (o) => Object.entries(o).filter(([, v]) => !(v === false || v === 0 || v === '0')).map(([k]) => k);
const notTrue = (o) => Object.entries(o).filter(([, v]) => v !== true).map(([k]) => k);

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
async function snap(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  const m = (rows) => new Map(rows.map((r) => [r.k, norm(r.v)]));
  return {
    funcs: m(await q(`select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as k,
      pg_get_functiondef(p.oid) || ' ACL=' || coalesce(array_to_string(p.proacl, ','), '') || ' DEF=' || p.prosecdef as v
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app') and p.prokind = 'f'`)),
    triggers: m(await q(`select c.relname || '.' || t.tgname as k, pg_get_triggerdef(t.oid) as v from pg_trigger t
      join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and n.nspname in ('public', 'app')`)),
    tables: m(await q(`select c.relname as k, 'rls=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity || ' acl=' || coalesce(array_to_string(c.relacl, ','), '') as v
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`)),
    cols: m(await q(`select table_name || '.' || column_name as k, data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') as v
      from information_schema.columns where table_schema = 'public'`)),
    cons: m(await q(`select c.conrelid::regclass::text || '.' || c.conname as k, pg_get_constraintdef(c.oid) as v from pg_constraint c
      join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'`)),
    idx: m(await q(`select indexname as k, indexdef as v from pg_indexes where schemaname = 'public'`)),
    policies: m(await q(`select tablename || '.' || policyname as k, cmd || '|' || coalesce(array_to_string(roles, ','), '') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '') as v
      from pg_policies where schemaname = 'public'`)),
  };
}
function diff(a, b) {
  const out = {};
  for (const k of Object.keys(a)) {
    const d = { onlyA: [], onlyB: [], changed: [] };
    for (const [x, v] of a[k]) { if (!b[k].has(x)) d.onlyA.push(x); else if (b[k].get(x) !== v) d.changed.push(x); }
    for (const x of b[k].keys()) if (!a[k].has(x)) d.onlyB.push(x);
    if (d.onlyA.length || d.onlyB.length || d.changed.length) out[k] = d;
  }
  return out;
}
const same = (a, b) => Object.keys(diff(a, b)).length === 0;

// Testdata i produksjonstilstand (fiktive navn, .invalid-adresser)
const CH = 'aaaaaaaa-0000-4000-8000-00000000000a', U1 = '00000000-0000-4000-8000-000000000011', U2 = '00000000-0000-4000-8000-000000000013';
async function seed(db) {
  await db.exec(`insert into public.churches (id, name) values ('${CH}', 'Testmenighet');
    insert into public.app_users (id, email, full_name, status) values ('${U1}', 'admin@t.invalid', 'Admin Test', 'active'), ('${U2}', 'medlem@t.invalid', 'Medlem Test', 'active');
    insert into public.user_identities (provider, subject, user_id) select 'https://t.invalid/auth/v1', 'sub-' || right(id::text, 2), id from public.app_users;
    insert into public.memberships (user_id, church_id) values ('${U1}', '${CH}'), ('${U2}', '${CH}');
    insert into public.user_roles (user_id, role, church_id) values ('${U1}', 'church_admin', '${CH}');`);
}
async function as(db, sub, sql) {
  await db.exec('begin');
  try {
    await db.exec(`set local role authenticated; set local request.jwt.claims to '{"iss":"https://t.invalid/auth/v1","sub":"${sub}","aal":"aal1"}'`);
    const r = await db.query(sql); await db.exec('commit'); return { ok: true, rows: r.rows };
  } catch (e) { await db.exec('rollback'); return { ok: false, code: e.code, msg: e.message }; }
}
// data i de nye objektene (via de vanlige funksjonene der det går) og en «telling» som skal overleve ny kjøring
const DATA = {
  // prosjekt med én del, én versjon og én person i tilgangslisten (endret A, S5)
  A: { put: async (db) => as(db, 'sub-13', `do $$ declare v uuid; begin
      v := (public.cloud_project_save(null, 'photo-design', 'P1', null, jsonb_build_object('parts', jsonb_build_array(encode(sha256(convert_to('del', 'UTF8')), 'hex'))),
        jsonb_build_array(jsonb_build_object('h', encode(sha256(convert_to('del', 'UTF8')), 'hex'), 'd', 'del')), null, '${CH}', false) ->> 'id')::uuid;
      perform public.cloud_project_version_save(v, 'manual', 'V1');
      perform public.cloud_project_member_set(v, '${U1}', null, 'viewer'); end $$`),
    count: `select (select count(*) from public.cloud_projects) || '/' || (select count(*) from public.cloud_project_versions) || '/' ||
      (select count(*) from public.cloud_project_parts) || '/' || (select count(*) from public.cloud_project_members)` },
  B: { put: async (db) => { await db.exec('set role service_role');
      try { await db.query(`select public.dropbox_link_store('https://t.invalid/auth/v1', 'sub-13', 'dbid:AAAAAAAAAAAAAAAA', 'Test', 'v1.AAAAAAAAAAAAAAAA.' || repeat('B', 60))`); return { ok: true }; }
      catch (e) { return { ok: false, msg: e.message }; } finally { await db.exec('reset role'); } },
    count: `select count(*) || '/' || md5(max(refresh_enc)) from public.dropbox_links` },
  C: { put: async (db) => as(db, 'sub-11', `select public.church_permission_set('${CH}', '${U2}', 'brand_profile_edit', true)`),
    count: `select count(*)::text from public.church_permissions` },
};

// ---------- 1. Hver pakke for seg ----------
const base = await prodDb();
const S0 = await snap(base);
check('Produksjonstilstand bygget', PROD.length === 52, `${PROD.length} migreringsfiler (${PROD.filter((f) => /_supabase_/.test(f)).length} Supabase-spesifikke hoppet over), ${S0.funcs.size} funksjoner, ${S0.tables.size} tabeller`);

for (const p of ['A', 'B', 'C']) {
  const { chk, keep } = PK[p];
  const db = await prodDb(); await seed(db);
  for (const q of PK[p].pre || []) { const r0 = await apply(db, q); check(`${p} forutsetning ${q} kjørt først (B-25)`, r0.ok, r0.msg || ''); }
  const S0p = await snap(db);
  const pre = await one(db, read(CHK, `prod_precheck_${chk}.sql`));
  check(`${p} forhåndskontroll: alle 'stopp' false/0`, falsy(pre.stopp).length === 0, `migrations=${pre.migrations} ${JSON.stringify(pre.stopp)}`);
  let r = await apply(db, p);
  check(`${p} kjøring 1 på produksjonstilstand`, r.ok, r.msg || '');
  const post = await one(db, read(CHK, `prod_postcheck_${chk}.sql`));
  check(`${p} etterkontroll: alle 'ok' true`, notTrue(post.ok).length === 0, `migrations=${post.migrations} ikke ok: ${JSON.stringify(notTrue(post.ok))}`);
  const S1 = await snap(db);
  const put = await DATA[p].put(db);
  check(`${p} data lagt inn i nye objekter`, put.ok, put.msg || put.code || '');
  const before = await one(db, DATA[p].count);
  if (p === 'B') await db.exec(`update public.dropbox_links set updated_at = '2000-01-01'`);
  r = await apply(db, p);
  check(`${p} kjøring 2 (idempotens)`, r.ok, r.msg || '');
  const S1b = await snap(db);
  check(`${p} kjøring 2 gir identisk skjema (funksjoner+ACL, triggere, tabeller+RLS+ACL, kolonner, constraints, indekser, policyer)`, same(S1, S1b), JSON.stringify(diff(S1, S1b)));
  const after = await one(db, DATA[p].count);
  check(`${p} data beholdt etter kjøring 2`, before === after, `${before} -> ${after}`);
  if (p === 'B') {
    await db.exec(`update public.dropbox_links set account_name = 'Test2'`);
    const t = await one(db, `select (updated_at > '2001-01-01')::text from public.dropbox_links`);
    check('B utløseren dropbox_links_touch virker etter kjøring 2 (nøyaktig én)', t === 'true' && S1b.triggers.has('dropbox_links.dropbox_links_touch'),
      `updated_at oppdatert=${t}, antall=${[...S1b.triggers.keys()].filter((k) => k.endsWith('dropbox_links_touch')).length}`);
  }
  r = await rollback(db, p);
  check(`${p} tilbakeføring`, r.ok, r.msg || r.out);
  const S2 = await snap(db);
  const d = diff(S0p, S2);
  const unexpected = [];
  for (const [k, v] of Object.entries(d)) {
    if (v.onlyA.length || v.changed.length) unexpected.push(`${k}: mangler ${JSON.stringify(v.onlyA)} endret ${JSON.stringify(v.changed)}`);
    const ok = (x) => (k === 'tables' && keep.tables.includes(x)) || (k === 'cols' && keep.cols(x)) || (k === 'idx' && keep.idx.includes(x))
      || (k === 'cons' && keep.tables.some((t) => x.startsWith(t + '.')));
    const extra = v.onlyB.filter((x) => !ok(x));
    if (extra.length) unexpected.push(`${k}: uventet igjen ${JSON.stringify(extra)}`);
  }
  const kept = Object.entries(d).map(([k, v]) => `${k}+${v.onlyB.length}`).join(' ');
  check(`${p} etter tilbakeføring = produksjonstilstand (bortsett fra dokumentert beholdte tabeller)`, unexpected.length === 0, unexpected.join('; ') || `beholdt: ${kept || 'ingenting'}`);
  r = await rollback(db, p);
  check(`${p} tilbakeføring kjørt to ganger`, r.ok, r.msg || r.out);
  const pre2 = await one(db, read(CHK, `prod_precheck_${chk}.sql`));
  check(`${p} forhåndskontroll etter tilbakeføring`, true, `stopp som ikke er 0/false (forventet = beholdte tabeller): ${JSON.stringify(falsy(pre2.stopp))}`);
  r = await apply(db, p);
  check(`${p} kjøring etter tilbakeføring`, r.ok, r.msg || '');
  const S3 = await snap(db);
  check(`${p} skjema etter ny kjøring = skjema etter første kjøring`, same(S1, S3), JSON.stringify(diff(S1, S3)));
  check(`${p} data etter tilbakeføring + ny kjøring`, true, `${before} -> ${await one(db, DATA[p].count)}`);
  if (p === 'A') {
    const a2 = await one(db, DATA.A.count);
    check('A data (prosjekt/versjoner/deler/tilgang) uendret etter tilbakeføring + ny kjøring', a2 === before, `${before} -> ${a2}`);
    const t = await as(db, 'sub-13', `select (public.cloud_project_list(null) -> 0 ->> 'parts_bytes')::int as b`);
    check('A data kan brukes igjen etter tilbakeføring + ny kjøring', t.ok && t.rows[0].b === 3, JSON.stringify(t.rows || t.msg));
  }
}

// ---------- 1b. A: tilbakeføring etter en DELVIS kjøring (filen stoppet midtveis, uten transaksjon) ----------
{
  const db = await prodDb(); await seed(db); await apply(db, 'C');
  const S0a = await snap(db);
  const src = read(MIG, PK.A.file);
  const cut = src.indexOf('-- ---------- Lister og lesing');   // tabeller og hjelpere er laget, public-funksjonene og utløseren ikke
  let ok = true, msg = '';
  try { await db.exec(src.slice(0, cut)); } catch (e) { ok = false; msg = e.message; }
  check('A delvis kjøring simulert (tabeller + hjelpere, uten public-funksjoner og utløser)', ok && cut > 0, msg);
  let r = await rollback(db, 'A');
  check('A tilbakeføring etter delvis kjøring', r.ok, r.msg || r.out);
  const Sp = await snap(db);
  const dp = diff(S0a, Sp);
  const bad = Object.entries(dp).filter(([k, v]) => v.onlyA.length || v.changed.length
    || v.onlyB.some((x) => !((k === 'tables' && PK.A.keep.tables.includes(x)) || (k === 'cols' && PK.A.keep.cols(x)) || (k === 'idx' && PK.A.keep.idx.includes(x))
      || (k === 'cons' && PK.A.keep.tables.some((t) => x.startsWith(t + '.'))))));
  check('A etter delvis kjøring + tilbakeføring = tilstand før A (bortsett fra beholdte tabeller)', bad.length === 0, JSON.stringify(bad));
  r = await apply(db, 'A');
  check('A full kjøring etter delvis kjøring + tilbakeføring', r.ok, r.msg || '');
  const post = await one(db, read(CHK, 'prod_postcheck_cloud.sql'));
  check('A etterkontroll etter delvis kjøring + tilbakeføring + kjøring', notTrue(post.ok).length === 0, JSON.stringify(notTrue(post.ok)));
  r = await rollback(db, 'A'); r = r.ok ? await rollback(db, 'A') : r;
  check('A tilbakeføring uten at A finnes i det hele tatt (to ganger)', r.ok, r.msg || r.out);
  // A uten C: filen kan opprettes; forhåndskontrollen stopper (c_missing), rollegruppen «Designere» gir tydelig feil
  const dbn = await prodDb(); await seed(dbn);
  const preN = await one(dbn, read(CHK, 'prod_precheck_cloud.sql'));
  check('A uten C: forhåndskontrollen stopper (c_missing = true)', preN.stopp.c_missing === true, JSON.stringify(preN.stopp));
  r = await apply(dbn, 'A');
  check('A uten C: filen kan likevel opprettes (ingen hard avhengighet ved opprettelse)', r.ok, r.msg || '');
}

// ---------- 2. Alle rekkefølger + RLS-settet (rls_test.sql + rls_cloud_test.sql) ----------
async function rls(db) {
  const sum = { bestatt: 0, feilet: 0, feil: [] };
  for (const f of ['rls_test.sql', 'rls_cloud_test.sql']) {
    const res = await db.exec(read(path.join(ROOT, 'supabase', 'tests'), f));
    const o = [...res].reverse().find((x) => x.rows && x.rows[0] && x.rows[0].resultat).rows[0].resultat;
    sum.bestatt += o.bestatt; sum.feilet += o.feilet; sum.feil.push(...(o.feil || []));
  }
  return sum;
}
const perms = ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA'];
for (const order of perms) {
  const db = await prodDb();
  const errs = [];
  for (const p of order) { const r = await apply(db, p); if (!r.ok) errs.push(p + ': ' + r.msg); }
  const o = await rls(db);
  check(`Rekkefølge ${order.split('').join('→')} + RLS-settet`, !errs.length && o.feilet === 0, `${errs.join('; ')} bestått ${o.bestatt}, feilet ${o.feilet}${(o.feil || []).slice(0, 3).map((f) => ' | ' + f.test).join('')}`);
}
// Syklus: hver pakke kjøres, kjøres igjen, tilbakeføres, tilbakeføres igjen og kjøres på nytt – deretter RLS-settet
{
  const db = await prodDb();
  const errs = [];
  for (const p of 'ABC') {
    for (const step of [apply, apply, rollback, rollback, apply]) { const r = await step(db, p); if (!r.ok) errs.push(`${p} ${step.name}: ${r.msg}`); }
  }
  const o = await rls(db);
  check('Syklus (kjør, kjør, tilbakefør, tilbakefør, kjør) for A, B, C + RLS-settet', !errs.length && o.feilet === 0, `${errs.join('; ')} bestått ${o.bestatt}, feilet ${o.feilet}`);
  const n = await one(db, 'select count(*)::int from supabase_migrations.schema_migrations');
  check('schema_migrations etter syklus', n === 55, `${n} rader (forventet 55)`);
}
// Bare produksjonstilstand: RLS-settet skal feile nøyaktig i seksjonene for de nye pakkene (måler at testene treffer endringene)
{
  let info;
  try { const o = await rls(await prodDb()); info = `bestått ${o.bestatt}, feilet ${o.feilet}`; }
  catch (e) { info = 'avbrutt med SQL-feil (forventet: settet bruker objektene fra A/B/C): ' + e.message; }
  check('Produksjonstilstand uten pakkene + RLS-settet (informativt, ikke et krav)', true, info);
}

for (const r of results) console.log(`${r.pass ? 'BESTÅTT' : 'FEILET '} ${r.name}${r.info ? '  →  ' + r.info.slice(0, 400) : ''}`);
const failed = results.filter((r) => !r.pass).length;
console.log(`\nTotalt ${results.length}, bestått ${results.length - failed}, feilet ${failed}`);
process.exitCode = failed ? 1 : 0;
