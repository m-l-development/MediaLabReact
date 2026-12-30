-- ConnectHub · RLS- og tilgangstester for skyprosjekter (migrering A, 20261203100000_cloud_projects, endret i S5).
-- Flyttet ut av rls_test.sql (plan-sky §7/§10) og skrevet om for den endrede A: roller (eier, redigerer, leser, Admin,
-- rollegrupper, Menighetsbruker, midlertidig medlem, ikke-medlem, annen menighet, anonym), deler, versjoner, papirkurv,
-- eierskifte, utmelding, ch:-kontroll og kvoter (CH054–CH057). Krever migrering C (rollegruppen «Designere»).
-- Kjører i én transaksjon som rulles tilbake – ingen data blir igjen. Bare fiktive navn og .invalid-adresser.
-- Kjør lokalt: node media-lab/build/rls-run.mjs (PGlite). Mot dev bare etter godkjenning (S12):
--   supabase db query --linked --project-ref <utviklingsprosjekt> -f supabase/tests/rls_cloud_test.sql
begin;

create schema ch_test;
create table ch_test.res (n serial primary key, name text, ok boolean, info text);
grant usage on schema ch_test to anon, authenticated;
grant insert, select on ch_test.res to anon, authenticated;
grant usage on sequence ch_test.res_n_seq to anon, authenticated;

create function ch_test.cnt(p_name text, p_sql text, p_exp int) returns void language plpgsql as $$
declare v int;
begin
  execute format('select count(*) from (%s) q', p_sql) into v;
  insert into ch_test.res (name, ok, info) values (p_name, v = p_exp, format('fikk %s, forventet %s', v, p_exp));
exception when others then
  insert into ch_test.res (name, ok, info) values (p_name, p_exp = 0 and sqlstate = '42501', 'avvist ' || sqlstate || ': ' || left(sqlerrm, 90));
end $$;
create function ch_test.atleast(p_name text, p_sql text, p_min int) returns void language plpgsql as $$
declare v int;
begin
  execute format('select count(*) from (%s) q', p_sql) into v;
  insert into ch_test.res (name, ok, info) values (p_name, v >= p_min, format('fikk %s, minst %s', v, p_min));
exception when others then
  insert into ch_test.res (name, ok, info) values (p_name, false, 'feil ' || sqlstate || ': ' || left(sqlerrm, 90));
end $$;
create function ch_test.err(p_name text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  insert into ch_test.res (name, ok, info) values (p_name, false, 'ble IKKE avvist');
exception when others then
  insert into ch_test.res (name, ok, info) values (p_name, p_state is null or sqlstate = p_state, 'avvist ' || sqlstate || ': ' || left(sqlerrm, 90));
end $$;
-- Som err, men meldingen må også passe (like-mønster): «finnes ikke» og «ingen tilgang» skal gi samme svar.
create function ch_test.errmsg(p_name text, p_sql text, p_state text, p_like text) returns void language plpgsql as $$
begin
  execute p_sql;
  insert into ch_test.res (name, ok, info) values (p_name, false, 'ble IKKE avvist');
exception when others then
  insert into ch_test.res (name, ok, info) values (p_name, sqlstate = p_state and sqlerrm like p_like, 'avvist ' || sqlstate || ': ' || left(sqlerrm, 160));
end $$;
create function ch_test.ok(p_name text, p_sql text) returns void language plpgsql as $$
begin
  execute p_sql;
  insert into ch_test.res (name, ok, info) values (p_name, true, 'ok');
exception when others then
  insert into ch_test.res (name, ok, info) values (p_name, false, 'feil ' || sqlstate || ': ' || left(sqlerrm, 90));
end $$;
-- Deler: hash (sha256 heks av UTF-8-teksten, som klienten), del {h, d}, skjelett med deler.
create function ch_test.h(t text) returns text language sql immutable as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
create function ch_test.parts(variadic t text[]) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('h', ch_test.h(x), 'd', x)), '[]'::jsonb) from unnest(t) x $$;
create function ch_test.skel(variadic t text[]) returns jsonb language sql immutable as $$
  select jsonb_build_object('format', 'medialab.cloud', 'v', 1,
    'doc', jsonb_build_object('pages', coalesce((select jsonb_agg(jsonb_build_object('$part', ch_test.h(x))) from unnest(t) x), '[]'::jsonb)),
    'parts', coalesce((select jsonb_agg(ch_test.h(x)) from unnest(t) x), '[]'::jsonb)) $$;
grant execute on all functions in schema ch_test to anon, authenticated;

-- ---------- Testdata (bare i denne transaksjonen) ----------
insert into public.churches (id, name) values
  ('e1e1e1e1-0000-4000-8000-0000000000e1', 'Testmenighet E'), ('f1f1f1f1-0000-4000-8000-0000000000f1', 'Testmenighet F'),
  ('9a9a9a9a-0000-4000-8000-00000000009a', 'Testmenighet Q');
insert into public.app_users (id, email, full_name, status) values
  ('00000000-0000-4000-8000-0000000000e1', 'eiere@test.invalid', 'Eier E', 'active'),
  ('00000000-0000-4000-8000-0000000000e2', 'medleme@test.invalid', 'Medlem E', 'active'),
  ('00000000-0000-4000-8000-0000000000e3', 'admine@test.invalid', 'Admin E', 'active'),
  ('00000000-0000-4000-8000-0000000000e4', 'utenforsky@test.invalid', 'Utenfor Sky', 'active'),
  ('00000000-0000-4000-8000-0000000000e5', 'lesere@test.invalid', 'Leser E', 'active'),
  ('00000000-0000-4000-8000-0000000000e6', 'designere@test.invalid', 'Designer E', 'active'),
  ('00000000-0000-4000-8000-0000000000e7', 'uvalgte@test.invalid', 'Uvalgt E', 'active'),
  ('00000000-0000-4000-8000-0000000000e8', 'midlertidig@test.invalid', 'Midlertidig E', 'active'),
  ('00000000-0000-4000-8000-0000000000f1', 'medlemf@test.invalid', 'Medlem F', 'active'),
  ('00000000-0000-4000-8000-0000000000b7', 'kvote1@test.invalid', 'Kvote 1', 'active'),
  ('00000000-0000-4000-8000-0000000000b8', 'kvote2@test.invalid', 'Kvote 2', 'active'),
  ('00000000-0000-4000-8000-0000000000b9', 'kvote3@test.invalid', 'Kvote Admin', 'active');
insert into public.user_identities (provider, subject, user_id)
select 'https://test.invalid/auth/v1', 'sub-' || s, ('00000000-0000-4000-8000-0000000000' || s)::uuid
from unnest(array['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'f1', 'b7', 'b8', 'b9']) s;
insert into public.memberships (user_id, church_id)
select ('00000000-0000-4000-8000-0000000000' || s)::uuid, 'e1e1e1e1-0000-4000-8000-0000000000e1' from unnest(array['e1', 'e2', 'e3', 'e5', 'e6', 'e7', 'e8']) s;
insert into public.memberships (user_id, church_id) values ('00000000-0000-4000-8000-0000000000f1', 'f1f1f1f1-0000-4000-8000-0000000000f1');
insert into public.memberships (user_id, church_id)
select ('00000000-0000-4000-8000-0000000000' || s)::uuid, '9a9a9a9a-0000-4000-8000-00000000009a' from unnest(array['b7', 'b8', 'b9']) s;
insert into public.user_roles (user_id, role, church_id) values
  ('00000000-0000-4000-8000-0000000000e3', 'church_admin', 'e1e1e1e1-0000-4000-8000-0000000000e1'),
  ('00000000-0000-4000-8000-0000000000b9', 'church_admin', '9a9a9a9a-0000-4000-8000-00000000009a');
-- Designer (migrering C) og et midlertidig medlemskap (følger en midlertidig Admin-rolle som utløper)
insert into public.church_permissions (church_id, user_id, permission) values ('e1e1e1e1-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e6', 'brand_profile_edit');
insert into public.admin_access_requests (id, church_id, requester, requester_role, status, duration) values
  ('ae000000-0000-4000-8000-0000000000e8', 'e1e1e1e1-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e8', 'moderator', 'approved', '1d');
insert into public.user_roles (user_id, role, church_id, extra_admin, extra_membership, expires_at, duration, granted_via) values
  ('00000000-0000-4000-8000-0000000000e8', 'church_admin', 'e1e1e1e1-0000-4000-8000-0000000000e1', true, true, now() + interval '1 day', '1d', 'ae000000-0000-4000-8000-0000000000e8');
-- filer for ch:-kontrollen
insert into public.files (id, church_id, storage_key, file_name, mime_type, file_size, folder, visibility) values
  ('fe000000-0000-4000-8000-0000000000e1', 'e1e1e1e1-0000-4000-8000-0000000000e1', 'sky-test-e1', 'felles.png', 'image/png', 10, 'bilder', 'church'),
  ('fe000000-0000-4000-8000-0000000000e2', 'e1e1e1e1-0000-4000-8000-0000000000e1', 'sky-test-e2', 'privat.png', 'image/png', 10, 'bilder', 'private'),
  ('fe000000-0000-4000-8000-0000000000f1', 'f1f1f1f1-0000-4000-8000-0000000000f1', 'sky-test-f1', 'annen.png', 'image/png', 10, 'bilder', 'church');
-- Menighetsbrukeren i E (samme vei som i rls_test.sql: reservert, aktivert av serveren)
insert into public.parish_accounts (church_id, username, login_email, status, created_by) values
  ('e1e1e1e1-0000-4000-8000-0000000000e1', 'kontor-e', 'p-0e0e0e0e-0000-4000-8000-0000000000ee@menighetsbruker.invalid', 'pending', '00000000-0000-4000-8000-0000000000e3');
do $x$ begin
  if to_regclass('auth.users') is not null then
    insert into auth.users (id, email, encrypted_password) values ('0e0e0e0e-0000-4000-8000-0000000000ee', 'p-0e0e0e0e-0000-4000-8000-0000000000ee@menighetsbruker.invalid', 'rls-test-hash');
  end if;
end $x$;
select public.parish_activate((select id from public.parish_accounts where username = 'kontor-e'), 'https://test.invalid/auth/v1', '0e0e0e0e-0000-4000-8000-0000000000ee');
create temp table tcp (k text, id uuid);
grant select, insert on tcp to authenticated;
insert into tcp select 'parish', user_id from public.parish_accounts where username = 'kontor-e';

-- ---------- Struktur (som eier av databasen) ----------
select ch_test.cnt('Sky: de fire tabellene har RLS og ingen klientrettigheter', $q$select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members') and c.relrowsecurity and not exists (select 1 from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = c.relname and g.grantee in ('anon', 'authenticated'))$q$, 4);
select ch_test.cnt('Sky: ingen policyer (alt via funksjonene)', $q$select 1 from pg_policies where schemaname = 'public' and tablename like 'cloud\_project%'$q$, 0);
select ch_test.cnt('Sky: 17 hjelpere i app', $q$select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname like 'cloud\_%'$q$, 17);
select ch_test.cnt('Sky: ingen hjelper kan kalles av klienter', $q$select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname like 'cloud\_%' and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))$q$, 0);
select ch_test.cnt('Sky: 20 public-funksjoner, alle for innloggede og ingen for anonym', $q$select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'cloud\_project%' and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')$q$, 20);
select ch_test.cnt('Sky: alle funksjoner er SECURITY DEFINER med tom search_path (unntatt cloud_limits)', $q$select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ((n.nspname = 'public' and p.proname like 'cloud\_project%') or (n.nspname = 'app' and p.proname like 'cloud\_%' and p.proname <> 'cloud_limits')) and not (p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%')$q$, 0);
select ch_test.cnt('Sky: gamle signaturer fra første utkast finnes ikke', $q$select 1 where to_regprocedure('public.cloud_project_save(uuid,text,text,text,jsonb,integer,uuid)') is not null or to_regprocedure('app.cloud_bytes_total()') is not null or to_regprocedure('public.cloud_project_list(text)') is not null or to_regprocedure('app.cloud_quota_check(uuid,bigint,uuid,bigint)') is not null$q$, 0);
select ch_test.cnt('Sky: utløseren på memberships finnes', $q$select 1 from pg_trigger where tgname = 'memberships_cloud_members' and not tgisinternal$q$, 1);
select ch_test.cnt('Sky: standardgrensene 25 MB, 60 MB, vern 420 MB, 16 MB per prosjekt, 30 beskyttede', $q$select 1 where app.cloud_limits() = '{"user_bytes":26214400,"church_bytes":62914560,"db_soft_bytes":440401920,"project_bytes":16777216,"keep_versions":30}'::jsonb$q$, 1);
select ch_test.cnt('Sky: sha256 i databasen = klientens testvektor (hei æøå)', $q$select 1 where ch_test.h('hei æøå') = '459c02659f3f4e5bef791e035e37d5a9ca5cb2b0d9557c59e01f62bc4a5ea0d5'$q$, 1);
select ch_test.cnt('Sky: databasestørrelsen kan leses (vernet)', $q$select 1 where app.cloud_db_bytes() > 0$q$, 1);

-- ---------- Anonym ----------
set local role anon;
select ch_test.err('Sky: anonym kan ikke liste', $q$select public.cloud_project_list(null)$q$, '42501');
select ch_test.err('Sky: anonym kan ikke hente', $q$select public.cloud_project_get(gen_random_uuid())$q$, '42501');
select ch_test.err('Sky: anonym kan ikke lagre', $q$select public.cloud_project_save(null, 'photo-design', 'X', null, '{}'::jsonb, '[]'::jsonb, null, null, false)$q$, '42501');
select ch_test.err('Sky: anonym kan ikke polle', $q$select public.cloud_project_head(array[gen_random_uuid()])$q$, '42501');
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-ukjent","aal":"aal1"}';
select ch_test.err('Sky: ukjent innlogging får ikke liste', $q$select public.cloud_project_list(null)$q$, '42501');

-- ---------- Eier: lagre, deler, hente ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier lagrer nytt prosjekt med to deler i menigheten', $q$insert into tcp select 'p1', (public.cloud_project_save(null, 'photo-design', ' Plakat ', 'Påske', ch_test.skel('side-1', 'side-2'), ch_test.parts('side-1', 'side-2', 'ubrukt'), null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false) ->> 'id')::uuid$q$);
select ch_test.ok('Sky: eier lagrer personlig prosjekt (uten menighet, uten deler)', $q$insert into tcp select 'p2', (public.cloud_project_save(null, 'thumbnail-studio', 'Mitt', null, '{"a":1}'::jsonb, '[]'::jsonb, null, null, false) ->> 'id')::uuid$q$);
select ch_test.cnt('Sky: eier ser prosjektet i listen (uten innhold, rolle owner)', $q$select 1 from jsonb_array_elements(public.cloud_project_list('photo-design')) x where (x ->> 'id')::uuid = (select id from tcp where k = 'p1') and x ->> 'mine' = 'true' and x ->> 'role' = 'owner' and x ->> 'name' = 'Plakat' and x ->> 'folder' = 'Påske' and not x ? 'doc' and x ->> 'updated_by_name' = 'Eier E'$q$, 1);
select ch_test.cnt('Sky: listen filtrerer på verktøy', $q$select jsonb_array_elements(public.cloud_project_list('thumbnail-studio'))$q$, 1);
select ch_test.cnt('Sky: alle verktøy (null)', $q$select jsonb_array_elements(public.cloud_project_list(null))$q$, 2);
select ch_test.cnt('Sky: eier henter skjelettet og hash-listen', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) #>> '{doc,doc,pages,0,$part}' = ch_test.h('side-1') and (public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'version')::int = 1 and jsonb_array_length(public.cloud_project_get((select id from tcp where k = 'p1')) -> 'parts') = 2$q$, 1);
select ch_test.cnt('Sky: parts_bytes = de brukte delene (ubrukt del lagres ikke)', $q$select 1 where (public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'parts_bytes')::int = 12$q$, 1);
select ch_test.cnt('Sky: delene hentes, ukjent/ubrukt hash meldes som manglende', $q$select 1 where (select public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-1'), ch_test.h('side-2'), ch_test.h('ubrukt')])) @> jsonb_build_object('parts', jsonb_build_object(ch_test.h('side-1'), 'side-1', ch_test.h('side-2'), 'side-2'), 'rest', '[]'::jsonb, 'missing', jsonb_build_array(ch_test.h('ubrukt')))$q$, 1);
select ch_test.cnt('Sky: endring med riktig versjon; bare den nye delen sendes', $q$select 1 where (public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1', 'side-3'), ch_test.parts('side-3'), 1, null, false) ->> 'version')::int = 2$q$, 1);
select ch_test.cnt('Sky: del som ingen bruker lenger er ryddet (ingen foreldreløse deler)', $q$select 1 where public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-2')]) -> 'missing' = jsonb_build_array(ch_test.h('side-2')) and (public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'parts_bytes')::int = 12$q$, 1);
select ch_test.err('Sky: lagring mot eldre versjon avvises (CH050)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, '{"x":1}'::jsonb, '[]'::jsonb, 1, null, false)$q$, 'CH050');
select ch_test.err('Sky: lagring uten versjon mot eksisterende avvises (CH050)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, '{"x":1}'::jsonb, '[]'::jsonb, null, null, false)$q$, 'CH050');
select ch_test.cnt('Sky: avvist lagring endret ingenting', $q$select 1 where (public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'version')::int = 2 and public.cloud_project_get((select id from tcp where k = 'p1')) #>> '{doc,doc,pages,1,$part}' = ch_test.h('side-3')$q$, 1);
select ch_test.errmsg('Sky: manglende del avvises med listen (CH058)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, ch_test.skel('side-1', 'side-9'), '[]'::jsonb, 2, null, false)$q$, 'CH058', '%' || ch_test.h('side-9') || '%');
select ch_test.err('Sky: del med feil hash avvises (22023)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, ch_test.skel('side-1', 'side-4'), jsonb_build_array(jsonb_build_object('h', ch_test.h('side-4'), 'd', 'noe annet')), 2, null, false)$q$, '22023');
select ch_test.err('Sky: en kjent hash kan ikke få nytt innhold (feil hash avvises før noe skrives)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, ch_test.skel('side-1'), jsonb_build_array(jsonb_build_object('h', ch_test.h('side-1'), 'd', 'overskrevet')), 2, null, false)$q$, '22023');
select ch_test.ok('Sky: en kjent del sendt på nytt er uendret (on conflict do nothing)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1', 'side-3'), ch_test.parts('side-1'), 2, null, false)$q$);
select ch_test.cnt('Sky: delen er uendret etter ny sending', $q$select 1 where public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-1')]) #>> array['parts', ch_test.h('side-1')] = 'side-1' and (public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'version')::int = 3$q$, 1);
select ch_test.err('Sky: ugyldig hash-format i delene avvises', $q$select public.cloud_project_save(null, 'photo-design', 'X', null, '{}'::jsonb, '[{"h":"ABC","d":"x"}]'::jsonb, null, null, false)$q$, '22023');
select ch_test.err('Sky: delene må være en liste', $q$select public.cloud_project_save(null, 'photo-design', 'X', null, '{}'::jsonb, '{"h":"x"}'::jsonb, null, null, false)$q$, '22023');
select ch_test.err('Sky: skjelettets delliste må være heks-hasher', $q$select public.cloud_project_save(null, 'photo-design', 'X', null, '{"parts":["x"]}'::jsonb, '[]'::jsonb, null, null, false)$q$, '22023');
select ch_test.err('Sky: skjelett over 1 MB avvises (CH051)', $q$select public.cloud_project_save(null, 'photo-design', 'Stor', null, jsonb_build_object('mask', repeat('a', 1048576)), '[]'::jsonb, null, null, false)$q$, 'CH051');
select ch_test.err('Sky: del over 1 MB avvises (CH051)', $q$select public.cloud_project_save(null, 'photo-design', 'Stor', null, ch_test.skel(repeat('b', 1048577)), ch_test.parts(repeat('b', 1048577)), null, null, false)$q$, 'CH051');
select ch_test.err('Sky: menighet der du ikke er medlem avvises', $q$select public.cloud_project_save(null, 'photo-design', 'X', null, '{}'::jsonb, '[]'::jsonb, null, 'f1f1f1f1-0000-4000-8000-0000000000f1', false)$q$, '42501');
select ch_test.err('Sky: ukjent verktøy avvises', $q$select public.cloud_project_save(null, 'loop-studio', 'X', null, '{}'::jsonb, '[]'::jsonb, null, null, false)$q$, '22023');
select ch_test.err('Sky: tomt navn avvises', $q$select public.cloud_project_save(null, 'photo-design', '  ', null, '{}'::jsonb, '[]'::jsonb, null, null, false)$q$, '22023');
select ch_test.err('Sky: innhold må være et objekt', $q$select public.cloud_project_save(null, 'photo-design', 'X', null, '[1]'::jsonb, '[]'::jsonb, null, null, false)$q$, '22023');
select ch_test.err('Sky: annet verktøy på samme prosjekt avvises', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'campaign-studio', 'Plakat', null, '{}'::jsonb, '[]'::jsonb, 3, null, false)$q$, '22023');
select ch_test.err('Sky: personlig prosjekt kan ikke deles med menigheten', $q$select public.cloud_project_share((select id from tcp where k = 'p2'), true)$q$, '22023');
select ch_test.err('Sky: personlig prosjekt kan ikke deles med personer', $q$select public.cloud_project_member_set((select id from tcp where k = 'p2'), '00000000-0000-4000-8000-0000000000e2', null, 'viewer')$q$, '22023');
select ch_test.ok('Sky: eier lagrer privat prosjekt i menigheten', $q$insert into tcp select 'p3', (public.cloud_project_save(null, 'campaign-studio', 'Privat', null, '{}'::jsonb, '[]'::jsonb, null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false) ->> 'id')::uuid$q$);
select ch_test.ok('Sky: eier lagrer kampanje for rollegruppene', $q$insert into tcp select 'p4', (public.cloud_project_save(null, 'campaign-studio', 'Basar', null, '{}'::jsonb, '[]'::jsonb, null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false) ->> 'id')::uuid$q$);
select ch_test.err('Sky: tabellen kan ikke leses direkte', $q$select id from public.cloud_projects$q$, '42501');
select ch_test.err('Sky: versjonstabellen kan ikke leses direkte', $q$select id from public.cloud_project_versions$q$, '42501');
select ch_test.err('Sky: deltabellen kan ikke leses direkte', $q$select hash from public.cloud_project_parts$q$, '42501');
select ch_test.err('Sky: tilgangslisten kan ikke leses direkte', $q$select role from public.cloud_project_members$q$, '42501');
select ch_test.err('Sky: en del kan ikke skrives direkte', $q$insert into public.cloud_project_parts (project_id, hash, data, bytes) values ((select id from tcp where k = 'p1'), ch_test.h('x'), 'x', 1)$q$, '42501');
select ch_test.err('Sky: tilgang kan ikke gis direkte', $q$insert into public.cloud_project_members (project_id, user_id, role) values ((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000f1', 'editor')$q$, '42501');
-- store deler: svaret fra parts_get er ≤ 4 MB, resten hentes i neste kall
select ch_test.ok('Sky: prosjekt med fem deler på ca. 1 MB', $q$insert into tcp select 'p6', (public.cloud_project_save(null, 'photo-design', 'Store', null, ch_test.skel(repeat('A', 1000000), repeat('B', 1000000), repeat('C', 1000000), repeat('D', 1000000), repeat('E', 1000000)), ch_test.parts(repeat('A', 1000000), repeat('B', 1000000), repeat('C', 1000000), repeat('D', 1000000), repeat('E', 1000000)), null, null, false) ->> 'id')::uuid$q$);
select ch_test.cnt('Sky: parts_get gir fire deler og én i «rest» (≤ 4 MB per kall)', $q$select 1 from (select public.cloud_project_parts_get((select id from tcp where k = 'p6'), (select array_agg(x #>> '{}') from jsonb_array_elements(public.cloud_project_get((select id from tcp where k = 'p6')) -> 'parts') x)) r) q where (select count(*) from jsonb_object_keys(q.r -> 'parts')) = 4 and jsonb_array_length(q.r -> 'rest') = 1 and jsonb_array_length(q.r -> 'missing') = 0$q$, 1);
select ch_test.err('Sky: parts_get med over 2000 hash avvises', $q$select public.cloud_project_parts_get((select id from tcp where k = 'p6'), array_fill('x'::text, array[2001]))$q$, '22023');
select ch_test.ok('Sky: eier sletter og tømmer det store prosjektet', $q$select public.cloud_project_delete((select id from tcp where k = 'p6')); select public.cloud_project_purge((select id from tcp where k = 'p6'))$q$);

-- ---------- Før deling: ingen andre ser noe; «finnes ikke» = «ingen tilgang» ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e7","aal":"aal1"}';
select ch_test.cnt('Sky: medlem uten rolle ser ikke private prosjekter', $q$select jsonb_array_elements(public.cloud_project_list(null))$q$, 0);
select ch_test.errmsg('Sky: medlem uten rolle får «Ingen tilgang» på privat prosjekt', $q$select public.cloud_project_get((select id from tcp where k = 'p1'))$q$, '42501', 'Ingen tilgang');
select ch_test.errmsg('Sky: prosjekt som ikke finnes gir nøyaktig samme svar', $q$select public.cloud_project_get(gen_random_uuid())$q$, '42501', 'Ingen tilgang');
select ch_test.err('Sky: medlem uten rolle kan ikke lagre privat', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Kapret', null, '{}'::jsonb, '[]'::jsonb, 3, null, false)$q$, '42501');
select ch_test.err('Sky: medlem uten rolle kan ikke dele', $q$select public.cloud_project_share((select id from tcp where k = 'p1'), true)$q$, '42501');
select ch_test.err('Sky: medlem uten rolle kan ikke gi seg selv tilgang', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e7', null, 'editor')$q$, '42501');
select ch_test.err('Sky: medlem uten rolle ser ikke versjonene', $q$select public.cloud_project_versions((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: medlem uten rolle kan ikke lage versjon', $q$select public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'x')$q$, '42501');
select ch_test.err('Sky: medlem uten rolle kan ikke hente deler', $q$select public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-1')])$q$, '42501');
select ch_test.cnt('Sky: polling viser ikke prosjekter uten tilgang', $q$select jsonb_array_elements(public.cloud_project_head(array[(select id from tcp where k = 'p1'), (select id from tcp where k = 'p3')]))$q$, 0);

-- ---------- Deling: hele menigheten (bare «Kan se», B-16) og personer ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.err('Sky: hele menigheten kan ikke få «Kan redigere» (B-16, håndheves på serveren)', $q$select public.cloud_project_share((select id from tcp where k = 'p1'), true, 'editor')$q$, '22023');
select ch_test.err('Sky: ukjent rolle ved deling avvises', $q$select public.cloud_project_share((select id from tcp where k = 'p1'), true, 'admin')$q$, '22023');
select ch_test.cnt('Sky: eier deler med hele menigheten (Kan se)', $q$select 1 where public.cloud_project_share((select id from tcp where k = 'p1'), true) @> '{"shared":true,"share_role":"viewer"}'$q$, 1);
select ch_test.ok('Sky: eier gir Medlem E «Kan redigere»', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e2', null, 'editor')$q$);
select ch_test.ok('Sky: eier gir Leser E «Kan se»', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e5', null, 'viewer')$q$);
select ch_test.err('Sky: person i en annen menighet kan ikke få tilgang', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000f1', null, 'viewer')$q$, '42501');
select ch_test.err('Sky: person uten menighet kan ikke få tilgang', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e4', null, 'viewer')$q$, '42501');
select ch_test.err('Sky: eieren kan ikke legges til', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e1', null, 'viewer')$q$, '22023');
select ch_test.err('Sky: både person og gruppe avvises', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e2', 'role:church_admin', 'viewer')$q$, '22023');
select ch_test.err('Sky: verken person eller gruppe avvises', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), null, null, 'viewer')$q$, '22023');
select ch_test.err('Sky: ukjent gruppe avvises', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), null, 'role:developer', 'viewer')$q$, '22023');
select ch_test.err('Sky: ukjent rolle for person avvises', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e2', null, 'owner')$q$, '22023');
select ch_test.cnt('Sky: tilgangslisten har to personer med navn, uten e-post', $q$select 1 from jsonb_array_elements(public.cloud_project_members((select id from tcp where k = 'p1'))) x where x ->> 'name' in ('Medlem E', 'Leser E') and not x::text like '%@%'$q$, 2);
set local role postgres;
select ch_test.cnt('Sky: mottakerne er varslet med lenke til prosjektet', $q$select 1 from public.notifications where user_id in ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000e5') and title = 'Et prosjekt er delt med deg' and link = '/app/photo-design?cloud=' || (select id from tcp where k = 'p1')::text$q$, 2);
select ch_test.cnt('Sky: tilgangene er loggført', $q$select 1 from public.audit_logs where action = 'cloud.member.add' and target_id = (select id::text from tcp where k = 'p1')$q$, 2);
set local role authenticated;

-- Redigerer (personlig rad)
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.cnt('Sky: redigerer ser prosjektet med rolle editor og eierens navn', $q$select 1 from jsonb_array_elements(public.cloud_project_list('photo-design')) x where (x ->> 'id')::uuid = (select id from tcp where k = 'p1') and x ->> 'role' = 'editor' and x ->> 'mine' = 'false' and x ->> 'owner_name' = 'Eier E'$q$, 1);
select ch_test.cnt('Sky: redigerer ser ikke de private', $q$select jsonb_array_elements(public.cloud_project_list(null))$q$, 1);
select ch_test.cnt('Sky: redigerer henter skjelett og deler', $q$select 1 where public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-3')]) #>> array['parts', ch_test.h('side-3')] = 'side-3'$q$, 1);
select ch_test.cnt('Sky: redigerer lagrer', $q$select 1 where (public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1', 'side-3', 'side-5'), ch_test.parts('side-5'), 3, null, false) ->> 'version')::int = 4$q$, 1);
select ch_test.cnt('Sky: updated_by er redigereren', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'updated_by_name' = 'Medlem E'$q$, 1);
select ch_test.ok('Sky: redigerer lager navngitt versjon', $q$insert into tcp select 've2', (public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'Redaktør') ->> 'id')::uuid$q$);
select ch_test.err('Sky: redigerer kan ikke dele med menigheten', $q$select public.cloud_project_share((select id from tcp where k = 'p1'), false)$q$, '42501');
select ch_test.err('Sky: redigerer kan ikke gi andre tilgang', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e7', null, 'editor')$q$, '42501');
select ch_test.err('Sky: redigerer kan ikke fjerne andre', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e5', null, null)$q$, '42501');
select ch_test.err('Sky: redigerer kan ikke slette prosjektet', $q$select public.cloud_project_delete((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: redigerer kan ikke gi prosjektet bort', $q$select public.cloud_project_transfer((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e2')$q$, '42501');
select ch_test.err('Sky: redigerer kan ikke flytte prosjektet til en annen menighet', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, ch_test.skel('side-1'), '[]'::jsonb, 4, '9a9a9a9a-0000-4000-8000-00000000009a', false)$q$, '42501');
select ch_test.cnt('Sky: redigerer ser tilgangslisten', $q$select jsonb_array_elements(public.cloud_project_members((select id from tcp where k = 'p1')))$q$, 2);

-- Leser (personlig rad) og medlem uten rolle (hele menigheten = Kan se)
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e5","aal":"aal1"}';
select ch_test.cnt('Sky: leser ser prosjektet med rolle viewer', $q$select 1 from jsonb_array_elements(public.cloud_project_list(null)) x where (x ->> 'id')::uuid = (select id from tcp where k = 'p1') and x ->> 'role' = 'viewer'$q$, 1);
select ch_test.cnt('Sky: leser henter prosjekt, deler, versjoner og tilgangsliste', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'role' = 'viewer' and public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-5')]) #>> array['parts', ch_test.h('side-5')] = 'side-5' and jsonb_array_length(public.cloud_project_versions((select id from tcp where k = 'p1'))) = 1 and jsonb_array_length(public.cloud_project_members((select id from tcp where k = 'p1'))) = 2$q$, 1);
select ch_test.errmsg('Sky: leser kan ikke lagre (42501)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, ch_test.skel('side-1'), '[]'::jsonb, 4, null, false)$q$, '42501', 'Du kan bare se%');
select ch_test.err('Sky: leser kan ikke lage versjon', $q$select public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'x')$q$, '42501');
select ch_test.err('Sky: leser kan ikke gjenopprette', $q$select public.cloud_project_restore((select id from tcp where k = 'p1'), (select id from tcp where k = 've2'), 4)$q$, '42501');
select ch_test.err('Sky: leser kan ikke slette versjoner', $q$select public.cloud_project_version_delete((select id from tcp where k = 've2'))$q$, '42501');
select ch_test.err('Sky: leser kan ikke slette prosjektet', $q$select public.cloud_project_delete((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: leser kan ikke dele', $q$select public.cloud_project_share((select id from tcp where k = 'p1'), true)$q$, '42501');
select ch_test.cnt('Sky: leser kan lagre en kopi som eget prosjekt', $q$select 1 where (public.cloud_project_save(null, 'photo-design', 'Kopi av Plakat', null, public.cloud_project_get((select id from tcp where k = 'p1')) -> 'doc', ch_test.parts('side-1', 'side-3', 'side-5'), null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false) ->> 'id') is not null$q$, 1);
select ch_test.cnt('Sky: polling viser prosjektet for leseren', $q$select 1 from jsonb_array_elements(public.cloud_project_head(array[(select id from tcp where k = 'p1')])) x where x ->> 'deleted' = 'false' and (x ->> 'version')::int = 4 and x ->> 'updated_by_name' = 'Medlem E'$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e7","aal":"aal1"}';
select ch_test.cnt('Sky: medlem uten personlig rolle får «Kan se» via hele menigheten', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'role' = 'viewer'$q$, 1);
select ch_test.err('Sky: hele menigheten (Kan se) kan ikke lagre', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, ch_test.skel('side-1'), '[]'::jsonb, 4, null, false)$q$, '42501');
select ch_test.cnt('Sky: medlem uten rolle ser fortsatt ikke private prosjekter', $q$select jsonb_array_elements(public.cloud_project_list(null))$q$, 1);

-- Annen menighet og utenforstående
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-f1","aal":"aal1"}';
select ch_test.cnt('Sky: annen menighet ser ikke delt prosjekt', $q$select jsonb_array_elements(public.cloud_project_list(null))$q$, 0);
select ch_test.errmsg('Sky: annen menighet kan ikke hente delt prosjekt', $q$select public.cloud_project_get((select id from tcp where k = 'p1'))$q$, '42501', 'Ingen tilgang');
select ch_test.err('Sky: annen menighet kan ikke lagre delt prosjekt', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'X', null, '{}'::jsonb, '[]'::jsonb, 4, null, false)$q$, '42501');
select ch_test.err('Sky: annen menighet ser ikke versjonene', $q$select public.cloud_project_versions((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke hente en versjon', $q$select public.cloud_project_version_get((select id from tcp where k = 've2'))$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke hente deler', $q$select public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-1')])$q$, '42501');
select ch_test.err('Sky: annen menighet ser ikke tilgangslisten', $q$select public.cloud_project_members((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke slette', $q$select public.cloud_project_delete((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke gjenopprette', $q$select public.cloud_project_restore((select id from tcp where k = 'p1'), (select id from tcp where k = 've2'), 4)$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke slette versjoner', $q$select public.cloud_project_version_delete((select id from tcp where k = 've2'))$q$, '42501');
select ch_test.cnt('Sky: polling viser ikke prosjektet for annen menighet', $q$select jsonb_array_elements(public.cloud_project_head(array[(select id from tcp where k = 'p1')]))$q$, 0);
select ch_test.err('Sky: annen menighet ser ikke forbruket i E', $q$select public.cloud_project_usage('e1e1e1e1-0000-4000-8000-0000000000e1')$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e4","aal":"aal1"}';
select ch_test.cnt('Sky: bruker uten menighet ser ingenting', $q$select jsonb_array_elements(public.cloud_project_list(null))$q$, 0);
select ch_test.err('Sky: bruker uten menighet kan ikke hente', $q$select public.cloud_project_get((select id from tcp where k = 'p1'))$q$, '42501');

-- Admin i menigheten
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e3","aal":"aal1"}';
select ch_test.cnt('Sky: Admin leser delt prosjekt', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'role' = 'viewer'$q$, 1);
select ch_test.err('Sky: Admin kan ikke endre innholdet uten egen rolle', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, ch_test.skel('side-1'), '[]'::jsonb, 4, null, false)$q$, '42501');
select ch_test.err('Sky: Admin kan ikke gi tilgang', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e7', null, 'viewer')$q$, '42501');
select ch_test.err('Sky: Admin kan ikke dele på nytt', $q$select public.cloud_project_share((select id from tcp where k = 'p1'), true)$q$, '42501');
select ch_test.err('Sky: Admin ser ikke private prosjekter', $q$select public.cloud_project_get((select id from tcp where k = 'p3'))$q$, '42501');
select ch_test.err('Sky: Admin kan ikke slette et privat prosjekt', $q$select public.cloud_project_delete((select id from tcp where k = 'p3'))$q$, '42501');
select ch_test.cnt('Sky: Admin ser menighetens forbruk per eier (bare tall og navn)', $q$select 1 from jsonb_array_elements(public.cloud_project_church_usage('e1e1e1e1-0000-4000-8000-0000000000e1')) x where x ->> 'owner_name' = 'Eier E' and (x ->> 'bytes')::int > 0 and (x ->> 'projects')::int = 1 and not x ? 'name'$q$, 1);
select ch_test.err('Sky: Admin ser ikke forbruket i en annen menighet', $q$select public.cloud_project_church_usage('f1f1f1f1-0000-4000-8000-0000000000f1')$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.err('Sky: vanlig medlem ser ikke menighetens forbruk per eier', $q$select public.cloud_project_church_usage('e1e1e1e1-0000-4000-8000-0000000000e1')$q$, '42501');

-- Rollegrupper: «Alle Designere» (migrering C) og «Alle Admin»
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier gir «Alle Designere» «Kan redigere»', $q$select public.cloud_project_member_set((select id from tcp where k = 'p4'), null, 'perm:brand_profile_edit', 'editor')$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e6","aal":"aal1"}';
select ch_test.cnt('Sky: Designer redigerer via rollegruppen', $q$select 1 where (public.cloud_project_save((select id from tcp where k = 'p4'), 'campaign-studio', 'Basar', null, '{"pages":[1]}'::jsonb, '[]'::jsonb, 1, null, false) ->> 'version')::int = 2$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e7","aal":"aal1"}';
select ch_test.err('Sky: medlem som ikke er Designer ser ikke prosjektet', $q$select public.cloud_project_get((select id from tcp where k = 'p4'))$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e3","aal":"aal1"}';
select ch_test.cnt('Sky: Admin ser prosjekt som er delt med en gruppe (rolle admin), men kan ikke endre', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p4')) ->> 'role' = 'admin'$q$, 1);
select ch_test.err('Sky: Admin med rolle admin kan ikke lagre', $q$select public.cloud_project_save((select id from tcp where k = 'p4'), 'campaign-studio', 'Basar', null, '{}'::jsonb, '[]'::jsonb, 2, null, false)$q$, '42501');
select ch_test.ok('Sky: Admin trekker tilbake Designer-tillatelsen (migrering C)', $q$select public.church_permission_set('e1e1e1e1-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e6', 'brand_profile_edit', false)$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e6","aal":"aal1"}';
select ch_test.err('Sky: uten Designer-tillatelsen forsvinner tilgangen', $q$select public.cloud_project_get((select id from tcp where k = 'p4'))$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier gir «Alle Admin» «Kan redigere»', $q$select public.cloud_project_member_set((select id from tcp where k = 'p4'), null, 'role:church_admin', 'editor')$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e3","aal":"aal1"}';
select ch_test.cnt('Sky: Admin redigerer via rollegruppen «Alle Admin»', $q$select 1 where (public.cloud_project_save((select id from tcp where k = 'p4'), 'campaign-studio', 'Basar', null, '{"pages":[1,2]}'::jsonb, '[]'::jsonb, 2, null, false) ->> 'version')::int = 3$q$, 1);

-- Høyeste rolle vinner; rollebytte loggføres
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier gjør Leser E til redigerer', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e5', null, 'editor')$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e5","aal":"aal1"}';
select ch_test.cnt('Sky: personlig «Kan redigere» vinner over hele menighetens «Kan se»', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'role' = 'editor'$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier setter Leser E tilbake til «Kan se»', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e5', null, 'viewer')$q$);
set local role postgres;
select ch_test.cnt('Sky: rollebytte er loggført', $q$select 1 from public.audit_logs where action = 'cloud.member.role' and target_id = (select id::text from tcp where k = 'p1')$q$, 2);
set local role authenticated;

-- Midlertidig medlemskap som utløper
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier gir midlertidig medlem «Kan se»', $q$select public.cloud_project_member_set((select id from tcp where k = 'p3'), '00000000-0000-4000-8000-0000000000e8', null, 'viewer')$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e8","aal":"aal1"}';
select ch_test.cnt('Sky: midlertidig medlem leser mens tilgangen varer', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p3')) ->> 'role' = 'viewer'$q$, 1);
set local role postgres;
update public.user_roles set expires_at = now() - interval '1 minute' where user_id = '00000000-0000-4000-8000-0000000000e8' and extra_membership;
set local role authenticated;
select ch_test.err('Sky: utløpt midlertidig medlemskap gir ingen tilgang (før oppryddingen)', $q$select public.cloud_project_get((select id from tcp where k = 'p3'))$q$, '42501');
select ch_test.cnt('Sky: utløpt midlertidig medlem ser ingenting i listen', $q$select jsonb_array_elements(public.cloud_project_list(null))$q$, 0);

-- Menighetsbrukeren (felleskonto) er et vanlig medlem
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier gir Menighetsbrukeren «Kan redigere»', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), (select id from tcp where k = 'parish'), null, 'editor')$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"0e0e0e0e-0000-4000-8000-0000000000ee","aal":"aal1"}';
select ch_test.cnt('Sky: Menighetsbrukeren ser prosjektet', $q$select 1 from jsonb_array_elements(public.cloud_project_list('photo-design')) x where (x ->> 'id')::uuid = (select id from tcp where k = 'p1') and x ->> 'role' = 'editor'$q$, 1);
select ch_test.cnt('Sky: Menighetsbrukeren kan lagre som redigerer', $q$select 1 where (public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1', 'side-3', 'side-5'), '[]'::jsonb, 4, null, false) ->> 'version')::int = 5$q$, 1);
select ch_test.ok('Sky: Menighetsbrukeren lagrer eget prosjekt i menigheten', $q$select public.cloud_project_save(null, 'photo-design', 'Kontor', null, '{}'::jsonb, '[]'::jsonb, null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false)$q$);
select ch_test.err('Sky: Menighetsbrukeren kan ikke slette andres delte prosjekt', $q$select public.cloud_project_delete((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: Menighetsbrukeren kan ikke bruke en annen menighet', $q$select public.cloud_project_save(null, 'photo-design', 'X', null, '{}'::jsonb, '[]'::jsonb, null, 'f1f1f1f1-0000-4000-8000-0000000000f1', false)$q$, '42501');

-- ---------- Versjoner, beskyttede versjoner og atomisk gjenoppretting ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.cnt('Sky: lagring med p_auto_version lager versjon av forrige tilstand', $q$select 1 where (public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1', 'side-3'), '[]'::jsonb, 5, null, true) ->> 'auto_version')::boolean$q$, 1);
select ch_test.cnt('Sky: den automatiske versjonen har forrige versjon og skjelett', $q$select 1 from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'kind' = 'auto' and (x ->> 'version')::int = 5 and x ->> 'keep' = 'false'$q$, 1);
select ch_test.cnt('Sky: delen som bare versjonen bruker, beholdes', $q$select 1 where public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-5')]) -> 'missing' = '[]'::jsonb$q$, 1);
select ch_test.cnt('Sky: høyst én automatisk versjon per 10 minutter (også via lagring)', $q$select 1 where (public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1'), '[]'::jsonb, 6, null, true) ->> 'auto_version')::boolean = false$q$, 1);
select ch_test.cnt('Sky: automatisk versjon via version_save strupes også', $q$select 1 where public.cloud_project_version_save((select id from tcp where k = 'p1'), 'auto', null) ->> 'created' = 'false'$q$, 1);
select ch_test.ok('Sky: beskyttet versjon (keep)', $q$insert into tcp select 'vk', (public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'Valgt bort', true) ->> 'id')::uuid$q$);
select ch_test.cnt('Sky: versjonslisten viser beskyttet, uten innhold', $q$select 1 from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'keep' = 'true' and x ->> 'name' = 'Valgt bort' and not x ? 'doc'$q$, 1);
set local role postgres;
update public.cloud_project_versions set created_at = now() - interval '11 minutes' where project_id = (select id from tcp where k = 'p1') and kind = 'auto';
insert into public.cloud_project_versions (project_id, version, kind, doc, created_at)
select (select id from tcp where k = 'p1'), 100 + g, 'auto', '{}'::jsonb, now() - interval '1 day' - g * interval '1 minute' from generate_series(1, 25) g;
insert into public.cloud_project_versions (project_id, version, kind, name, doc, created_at)
select (select id from tcp where k = 'p1'), 1000 + g, 'manual', 'Gammel ' || g, '{}'::jsonb, now() - interval '2 days' - g * interval '1 minute' from generate_series(1, 48) g;
set local role authenticated;
select ch_test.ok('Sky: eier lagrer (versjon 8)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1'), '[]'::jsonb, 7, null, false)$q$);
select ch_test.cnt('Sky: ny automatisk versjon etter 10 minutter',$q$select 1 where public.cloud_project_version_save((select id from tcp where k = 'p1'), 'auto', null) ->> 'created' = 'true'$q$, 1);
select ch_test.cnt('Sky: de 20 nyeste automatiske versjonene beholdes', $q$select x from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'kind' = 'auto'$q$, 20);
select ch_test.cnt('Sky: rydding rører ikke beskyttede versjoner', $q$select x from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'keep' = 'true'$q$, 1);
select ch_test.cnt('Sky: navngitt versjon nr. 50 godtas (beskyttede teller ikke)', $q$select 1 where public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', '  ') ->> 'created' = 'true'$q$, 1);
select ch_test.err('Sky: høyst 50 navngitte versjoner (CH053)', $q$select public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'En til')$q$, 'CH053');
select ch_test.cnt('Sky: beskyttet versjon går selv når 50-grensen er nådd', $q$select 1 where public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'Beskyttet 2', true) ->> 'created' = 'true'$q$, 1);
set local role postgres;
insert into public.cloud_project_versions (project_id, version, kind, keep, name, doc)
select (select id from tcp where k = 'p1'), 200 + g, 'manual', true, 'Beskyttet fyll ' || g, '{}'::jsonb from generate_series(1, 28) g;
set local role authenticated;
select ch_test.err('Sky: høyst 30 beskyttede versjoner (CH059)', $q$select public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'Nr 31', true)$q$, 'CH059');
select ch_test.ok('Sky: eier lagrer (versjon 9, som ikke er en versjon ennå)', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', 'Påske', ch_test.skel('side-1', 'side-3'), '[]'::jsonb, 8, null, false)$q$);
select ch_test.err('Sky: gjenoppretting som trenger en ny beskyttet versjon stopper ved 30 (CH059)', $q$select public.cloud_project_restore((select id from tcp where k = 'p1'), (select id from tcp where k = 've2'), 9)$q$, 'CH059');
select ch_test.ok('Sky: eier sletter en beskyttet versjon (sletteknappen)', $q$select public.cloud_project_version_delete((select id from tcp where k = 'vk'))$q$);
select ch_test.err('Sky: gjenoppretting mot eldre versjon avvises (CH050)', $q$select public.cloud_project_restore((select id from tcp where k = 'p1'), (select id from tcp where k = 've2'), 1)$q$, 'CH050');
create temp table ch_vcount as select jsonb_array_length(public.cloud_project_versions((select id from tcp where k = 'p1'))) n;
select ch_test.cnt('Sky: gjenoppretting i én transaksjon tar vare på nåværende som «Før gjenoppretting»', $q$select 1 where public.cloud_project_restore((select id from tcp where k = 'p1'), (select id from tcp where k = 've2'), 9) ->> 'kept_version_id' is not null$q$, 1);
select ch_test.cnt('Sky: «Før gjenoppretting» er beskyttet og alle andre versjoner finnes (+1)', $q$select 1 where jsonb_array_length(public.cloud_project_versions((select id from tcp where k = 'p1'))) = (select n from ch_vcount) + 1 and exists (select 1 from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Før gjenoppretting' and x ->> 'keep' = 'true' and (x ->> 'version')::int = 9)$q$, 1);
select ch_test.cnt('Sky: innholdet er versjonens, og versjonen økte', $q$select 1 where (public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'version')::int = 10 and jsonb_array_length(public.cloud_project_get((select id from tcp where k = 'p1')) -> 'parts') = 3$q$, 1);
select ch_test.cnt('Sky: delene i den gjenopprettede versjonen kan hentes', $q$select 1 where public.cloud_project_parts_get((select id from tcp where k = 'p1'), array[ch_test.h('side-1'), ch_test.h('side-3'), ch_test.h('side-5')]) -> 'missing' = '[]'::jsonb$q$, 1);
select ch_test.ok('Sky: eier sletter en navngitt versjon og lagrer nåværende som versjon', $q$select public.cloud_project_version_delete((select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Gammel 2')); select public.cloud_project_version_save((select id from tcp where k = 'p1'), 'manual', 'Nr 50 igjen')$q$);
select ch_test.cnt('Sky: når nåværende allerede er en versjon, lages ingen ny ved gjenoppretting', $q$select 1 where public.cloud_project_restore((select id from tcp where k = 'p1'), (select id from tcp where k = 've2'), 10) ->> 'kept_version_id' is null$q$, 1);
-- sletting av versjoner etter regler
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.err('Sky: redigerer kan ikke slette eierens versjon', $q$select public.cloud_project_version_delete((select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Før gjenoppretting'))$q$, '42501');
select ch_test.err('Sky: redigerer kan ikke slette automatiske versjoner', $q$select public.cloud_project_version_delete((select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'kind' = 'auto' limit 1))$q$, '42501');
select ch_test.ok('Sky: redigerer sletter egen navngitt versjon', $q$select public.cloud_project_version_delete((select id from tcp where k = 've2'))$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e3","aal":"aal1"}';
select ch_test.ok('Sky: Admin sletter en versjon av et delt prosjekt', $q$select public.cloud_project_version_delete((select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Gammel 1'))$q$);
set local role postgres;
select ch_test.cnt('Sky: sletting av versjoner er loggført', $q$select 1 from public.audit_logs where action = 'cloud.version.delete' and target_id = (select id::text from tcp where k = 'p1')$q$, 4);
set local role authenticated;
-- rydding av deler etter versjonssletting
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: prosjekt med delen X', $q$insert into tcp select 'p7', (public.cloud_project_save(null, 'photo-design', 'Rydd', null, ch_test.skel('del-x', 'del-y'), ch_test.parts('del-x', 'del-y'), null, null, false) ->> 'id')::uuid$q$);
select ch_test.ok('Sky: versjon som bruker X, og ny lagring uten X', $q$insert into tcp select 'v7', (public.cloud_project_version_save((select id from tcp where k = 'p7'), 'manual', 'Med X') ->> 'id')::uuid; select public.cloud_project_save((select id from tcp where k = 'p7'), 'photo-design', 'Rydd', null, ch_test.skel('del-y'), '[]'::jsonb, 1, null, false)$q$);
select ch_test.cnt('Sky: X beholdes så lenge versjonen bruker den (parts_bytes 10)', $q$select 1 where (public.cloud_project_get((select id from tcp where k = 'p7')) ->> 'parts_bytes')::int = 10 and public.cloud_project_parts_get((select id from tcp where k = 'p7'), array[ch_test.h('del-x')]) -> 'missing' = '[]'::jsonb$q$, 1);
select ch_test.ok('Sky: eier sletter versjonen', $q$select public.cloud_project_version_delete((select id from tcp where k = 'v7'))$q$);
select ch_test.cnt('Sky: X er ryddet etter versjonssletting og parts_bytes stemmer (5)', $q$select 1 where (public.cloud_project_get((select id from tcp where k = 'p7')) ->> 'parts_bytes')::int = 5 and public.cloud_project_parts_get((select id from tcp where k = 'p7'), array[ch_test.h('del-x')]) -> 'missing' = jsonb_build_array(ch_test.h('del-x'))$q$, 1);
set local role postgres;
select ch_test.cnt('Sky: parts_bytes = summen av lagrede deler for alle prosjekter', $q$select 1 from public.cloud_projects p where p.parts_bytes <> coalesce((select sum(x.bytes) from public.cloud_project_parts x where x.project_id = p.id), 0)$q$, 0);
select ch_test.cnt('Sky: ingen foreldreløse deler', $q$select 1 from public.cloud_project_parts x where not exists (select 1 from public.cloud_projects p where p.id = x.project_id and p.doc -> 'parts' ? x.hash) and not exists (select 1 from public.cloud_project_versions v where v.project_id = x.project_id and v.doc -> 'parts' ? x.hash)$q$, 0);
set local role authenticated;

-- ---------- ch:-referanser ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: felles fil i prosjektets menighet godtas', $q$select public.cloud_project_save(null, 'photo-design', 'Ref', null, '{"src":"ch:fe000000-0000-4000-8000-0000000000e1"}'::jsonb, '[]'::jsonb, null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false)$q$);
select ch_test.err('Sky: fil fra en annen menighet avvises (42501)', $q$select public.cloud_project_save(null, 'photo-design', 'Ref', null, '{"src":"ch:fe000000-0000-4000-8000-0000000000f1"}'::jsonb, '[]'::jsonb, null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false)$q$, '42501');
select ch_test.err('Sky: privat fil avvises', $q$select public.cloud_project_save(null, 'photo-design', 'Ref', null, '{"src":"ch:fe000000-0000-4000-8000-0000000000e2"}'::jsonb, '[]'::jsonb, null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false)$q$, '42501');
select ch_test.err('Sky: fil fra en annen menighet i en ny del avvises', $q$select public.cloud_project_save(null, 'photo-design', 'Ref', null, ch_test.skel('{"src":"ch:fe000000-0000-4000-8000-0000000000f1"}'), ch_test.parts('{"src":"ch:fe000000-0000-4000-8000-0000000000f1"}'), null, 'e1e1e1e1-0000-4000-8000-0000000000e1', false)$q$, '42501');
select ch_test.ok('Sky: personlig prosjekt kan bruke felles filer i egne menigheter', $q$select public.cloud_project_save(null, 'photo-design', 'Ref', null, '{"src":"ch:fe000000-0000-4000-8000-0000000000e1"}'::jsonb, '[]'::jsonb, null, null, false)$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e4","aal":"aal1"}';
select ch_test.err('Sky: bruker uten medlemskap kan ikke bruke menighetens filer', $q$select public.cloud_project_save(null, 'photo-design', 'Ref', null, '{"src":"ch:fe000000-0000-4000-8000-0000000000e1"}'::jsonb, '[]'::jsonb, null, null, false)$q$, '42501');

-- ---------- Polling (head) ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.cnt('Sky: polling viser egne prosjekter og utelater ukjente', $q$select jsonb_array_elements(public.cloud_project_head(array[(select id from tcp where k = 'p1'), (select id from tcp where k = 'p3'), gen_random_uuid()]))$q$, 2);
select ch_test.err('Sky: polling med over 200 id-er avvises', $q$select public.cloud_project_head(array_fill(gen_random_uuid(), array[201]))$q$, '22023');

-- ---------- Papirkurv: myk sletting, gjenoppretting, sletting for godt ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e3","aal":"aal1"}';
select ch_test.ok('Sky: Admin i menigheten sletter delt prosjekt (papirkurv)', $q$select public.cloud_project_delete((select id from tcp where k = 'p1'))$q$);
set local role postgres;
select ch_test.cnt('Sky: eieren varsles når Admin sletter', $q$select 1 from public.notifications where user_id = '00000000-0000-4000-8000-0000000000e1' and title = 'Et prosjekt er lagt i papirkurven'$q$, 1);
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.err('Sky: slettet prosjekt kan ikke hentes', $q$select public.cloud_project_get((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: slettet prosjekt kan ikke lagres', $q$select public.cloud_project_save((select id from tcp where k = 'p1'), 'photo-design', 'Plakat', null, '{}'::jsonb, '[]'::jsonb, 8, null, false)$q$, '42501');
select ch_test.cnt('Sky: polling melder sletting med navn til den som hadde tilgang', $q$select 1 from jsonb_array_elements(public.cloud_project_head(array[(select id from tcp where k = 'p1')])) x where x ->> 'deleted' = 'true' and x ->> 'deleted_by_name' = 'Admin E'$q$, 1);
select ch_test.err('Sky: redigerer kan ikke gjenopprette fra papirkurven', $q$select public.cloud_project_undelete((select id from tcp where k = 'p1'))$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-f1","aal":"aal1"}';
select ch_test.cnt('Sky: polling røper ikke slettingen for andre', $q$select jsonb_array_elements(public.cloud_project_head(array[(select id from tcp where k = 'p1')]))$q$, 0);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e3","aal":"aal1"}';
select ch_test.err('Sky: Admin kan ikke gjenopprette (bare eieren)', $q$select public.cloud_project_undelete((select id from tcp where k = 'p1'))$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.cnt('Sky: slettet prosjekt er borte fra listen', $q$select 1 from jsonb_array_elements(public.cloud_project_list(null)) x where (x ->> 'id')::uuid = (select id from tcp where k = 'p1')$q$, 0);
select ch_test.cnt('Sky: papirkurven viser prosjektet med hvem som slettet og frist', $q$select 1 from jsonb_array_elements(public.cloud_project_list(null, true)) x where (x ->> 'id')::uuid = (select id from tcp where k = 'p1') and x ->> 'deleted_by_name' = 'Admin E' and x ->> 'purge_at' is not null$q$, 1);
select ch_test.ok('Sky: eier gjenoppretter fra papirkurven', $q$select public.cloud_project_undelete((select id from tcp where k = 'p1'))$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.cnt('Sky: etter gjenoppretting har redigereren tilgang igjen', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'role' = 'editor'$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.err('Sky: kan ikke slette for godt uten å legge i papirkurven først', $q$select public.cloud_project_purge((select id from tcp where k = 'p2'))$q$, '42501');
select ch_test.ok('Sky: eier sletter eget prosjekt', $q$select public.cloud_project_delete((select id from tcp where k = 'p2'))$q$);
set local role postgres;
select ch_test.cnt('Sky: sletting er myk (raden finnes)', $q$select 1 from public.cloud_projects p where p.id = (select id from tcp where k = 'p2') and p.deleted_at is not null and p.deleted_by = '00000000-0000-4000-8000-0000000000e1'$q$, 1);
set local role authenticated;
select ch_test.ok('Sky: eier sletter for godt fra papirkurven', $q$select public.cloud_project_purge((select id from tcp where k = 'p2'))$q$);
set local role postgres;
select ch_test.cnt('Sky: slettet for godt (rad, versjoner, deler og tilgang borte)', $q$select 1 from public.cloud_projects where id = (select id from tcp where k = 'p2')$q$, 0);
select ch_test.atleast('Sky: deling, sletting, gjenoppretting og tømming loggføres', $q$select 1 from public.audit_logs where action in ('cloud.share', 'cloud.delete', 'cloud.undelete', 'cloud.purge') and target_id in (select id::text from tcp where k in ('p1', 'p2'))$q$, 5);
-- grense per bruker (200) og rydding etter 30 dager
insert into public.cloud_projects (owner, tool, name, doc) select '00000000-0000-4000-8000-0000000000e4', 'photo-design', 'Fyll ' || g, '{}'::jsonb from generate_series(1, 199) g;
insert into public.cloud_projects (owner, tool, name, doc, deleted_at) values ('00000000-0000-4000-8000-0000000000e4', 'photo-design', 'Slettet', '{}'::jsonb, now() - interval '31 days');
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e4","aal":"aal1"}';
select ch_test.ok('Sky: prosjekt nummer 200 godtas (slettede teller ikke)', $q$select public.cloud_project_save(null, 'photo-design', 'Nr 200', null, '{}'::jsonb, '[]'::jsonb, null, null, false)$q$);
select ch_test.err('Sky: høyst 200 prosjekter per bruker (CH052)', $q$select public.cloud_project_save(null, 'photo-design', 'Nr 201', null, '{}'::jsonb, '[]'::jsonb, null, null, false)$q$, 'CH052');
set local role postgres;
select ch_test.cnt('Sky: papirkurven ryddes etter 30 dager ved ny lagring', $q$select 1 from public.cloud_projects where owner = '00000000-0000-4000-8000-0000000000e4' and name = 'Slettet'$q$, 0);
set local role authenticated;

-- ---------- Forlate og eierskifte ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e5","aal":"aal1"}';
select ch_test.ok('Sky: leser forlater prosjektet', $q$select public.cloud_project_leave((select id from tcp where k = 'p1'))$q$);
select ch_test.cnt('Sky: etter å ha forlatt gjelder bare hele menighetens «Kan se»', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'role' = 'viewer' and jsonb_array_length(public.cloud_project_members((select id from tcp where k = 'p1'))) = 2$q$, 1);
select ch_test.err('Sky: kan ikke forlate uten personlig rad', $q$select public.cloud_project_leave((select id from tcp where k = 'p1'))$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.err('Sky: eierskifte til en i en annen menighet avvises', $q$select public.cloud_project_transfer((select id from tcp where k = 'p4'), '00000000-0000-4000-8000-0000000000f1')$q$, '42501');
select ch_test.cnt('Sky: eier gir kampanjen til Medlem E', $q$select 1 where public.cloud_project_transfer((select id from tcp where k = 'p4'), '00000000-0000-4000-8000-0000000000e2') ->> 'owner' = '00000000-0000-4000-8000-0000000000e2'$q$, 1);
select ch_test.cnt('Sky: forrige eier beholder «Kan redigere»', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p4')) ->> 'role' = 'editor'$q$, 1);
select ch_test.err('Sky: forrige eier kan ikke gi prosjektet bort igjen', $q$select public.cloud_project_transfer((select id from tcp where k = 'p4'), '00000000-0000-4000-8000-0000000000e1')$q$, '42501');
set local role postgres;
select ch_test.cnt('Sky: ny eier er varslet og eierskiftet loggført', $q$select 1 where exists (select 1 from public.notifications where user_id = '00000000-0000-4000-8000-0000000000e2' and title = 'Du har fått et prosjekt') and exists (select 1 from public.audit_logs where action = 'cloud.transfer' and target_id = (select id::text from tcp where k = 'p4'))$q$, 1);

-- ---------- Utmelding fjerner tilgangen ----------
update public.memberships set status = 'removed' where user_id = '00000000-0000-4000-8000-0000000000e5' and church_id = 'e1e1e1e1-0000-4000-8000-0000000000e1';
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier gir Uvalgt E «Kan redigere» i det private prosjektet', $q$select public.cloud_project_member_set((select id from tcp where k = 'p3'), '00000000-0000-4000-8000-0000000000e7', null, 'editor')$q$);
set local role postgres;
update public.memberships set status = 'removed' where user_id = '00000000-0000-4000-8000-0000000000e7' and church_id = 'e1e1e1e1-0000-4000-8000-0000000000e1';
select ch_test.cnt('Sky: utmelding fjerner personens roller i menighetens prosjekter', $q$select 1 from public.cloud_project_members where user_id = '00000000-0000-4000-8000-0000000000e7'$q$, 0);
select ch_test.cnt('Sky: fjerningen er loggført (membership_removed)', $q$select 1 from public.audit_logs where action = 'cloud.member.remove' and meta ->> 'auto' = 'membership_removed' and meta ->> 'user_id' = '00000000-0000-4000-8000-0000000000e7'$q$, 1);
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e7","aal":"aal1"}';
select ch_test.err('Sky: utmeldt medlem har ikke tilgang', $q$select public.cloud_project_get((select id from tcp where k = 'p3'))$q$, '42501');
select ch_test.err('Sky: utmeldt medlem ser ikke det delte prosjektet heller', $q$select public.cloud_project_get((select id from tcp where k = 'p1'))$q$, '42501');

-- ---------- Andre enn eieren: papirkurv, forlate, eierskifte; Admin trekker tilbake deling ----------
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-f1","aal":"aal1"}';
select ch_test.err('Sky: annen menighet kan ikke tømme fra papirkurven', $q$select public.cloud_project_purge((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke gjenopprette fra papirkurven', $q$select public.cloud_project_undelete((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke forlate', $q$select public.cloud_project_leave((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke gi tilgang', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000f1', null, 'viewer')$q$, '42501');
select ch_test.err('Sky: annen menighet kan ikke gi prosjektet bort', $q$select public.cloud_project_transfer((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000f1')$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.err('Sky: redigerer kan ikke tømme fra papirkurven', $q$select public.cloud_project_purge((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.cnt('Sky: redigerer henter en versjon med skjelett og hash-liste', $q$select 1 where public.cloud_project_version_get((select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Før gjenoppretting')) ? 'parts'$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e3","aal":"aal1"}';
select ch_test.err('Sky: Admin kan ikke tømme fra papirkurven', $q$select public.cloud_project_purge((select id from tcp where k = 'p1'))$q$, '42501');
select ch_test.err('Sky: Admin kan ikke gi prosjektet bort', $q$select public.cloud_project_transfer((select id from tcp where k = 'p1'), '00000000-0000-4000-8000-0000000000e3')$q$, '42501');
select ch_test.ok('Sky: Admin trekker tilbake en persons tilgang', $q$select public.cloud_project_member_set((select id from tcp where k = 'p1'), (select id from tcp where k = 'parish'), null, null)$q$);
select ch_test.cnt('Sky: Admin trekker tilbake delingen med hele menigheten', $q$select 1 where public.cloud_project_share((select id from tcp where k = 'p1'), false) ->> 'shared' = 'false'$q$, 1);
set local role postgres;
select ch_test.cnt('Sky: Admins tilbaketrekking er loggført', $q$select 1 from public.audit_logs where target_id = (select id::text from tcp where k = 'p1') and ((action = 'cloud.unshare' and meta ->> 'by_admin' = 'true') or (action = 'cloud.member.remove' and meta ->> 'by_admin' = 'true'))$q$, 2);
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"0e0e0e0e-0000-4000-8000-0000000000ee","aal":"aal1"}';
select ch_test.err('Sky: etter tilbaketrekking har Menighetsbrukeren ikke tilgang', $q$select public.cloud_project_get((select id from tcp where k = 'p1'))$q$, '42501');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.cnt('Sky: personlig «Kan redigere» gjelder fortsatt etter at hele menigheten er trukket tilbake', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p1')) ->> 'role' = 'editor'$q$, 1);
select ch_test.err('Sky: redigerer slipper gjennom tilgangskontrollen ved gjenoppretting (stopper ved 30 beskyttede, CH059)', $q$select public.cloud_project_restore((select id from tcp where k = 'p1'), (select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Før gjenoppretting'), 11)$q$, 'CH059');
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.ok('Sky: eier sletter en beskyttet versjon', $q$select public.cloud_project_version_delete((select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Beskyttet fyll 1'))$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e2","aal":"aal1"}';
select ch_test.cnt('Sky: redigerer gjenoppretter en versjon (atomisk, med «Før gjenoppretting»)', $q$select 1 where public.cloud_project_restore((select id from tcp where k = 'p1'), (select (x ->> 'id')::uuid from jsonb_array_elements(public.cloud_project_versions((select id from tcp where k = 'p1'))) x where x ->> 'name' = 'Før gjenoppretting' limit 1), 11) ->> 'kept_version_id' is not null$q$, 1);

-- ---------- Kvoter (CH054 eier, CH057 annen, CH055 menighet, CH056 vern, CH051 logisk) ----------
-- Grensene settes lavt (app.cloud_limits() og app.cloud_db_bytes() erstattes i transaksjonen, som rulles tilbake).
-- Testmenighet Q er ny, så menighetens forbruk starter på 0. Kvote 1 og 2 er medlemmer, Kvote Admin er Admin.
set local role postgres;
create or replace function app.cloud_limits() returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('user_bytes', 1000, 'church_bytes', 900, 'db_soft_bytes', 1000000, 'project_bytes', 16777216, 'keep_versions', 30) $$;
create or replace function app.cloud_db_bytes() returns bigint language sql stable security definer set search_path = '' as $$ select 0::bigint $$;
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b7","aal":"aal1"}';
select ch_test.cnt('Sky-kvote: forbruket regnes som octet_length(doc::text)', $q$select 1 where octet_length(jsonb_build_object('x', repeat('a', 391))::text) = 400$q$, 1);
select ch_test.ok('Sky-kvote: første prosjekt (400 byte) under grensen', $q$insert into tcp select 'qa', (public.cloud_project_save(null, 'photo-design', 'QA', null, jsonb_build_object('x', repeat('a', 391)), '[]'::jsonb, null, '9a9a9a9a-0000-4000-8000-00000000009a', false) ->> 'id')::uuid$q$);
select ch_test.ok('Sky-kvote: andre prosjekt (800 byte totalt)', $q$insert into tcp select 'qb', (public.cloud_project_save(null, 'photo-design', 'QB', null, jsonb_build_object('x', repeat('b', 391)), '[]'::jsonb, null, null, false) ->> 'id')::uuid$q$);
select ch_test.err('Sky-kvote: tredje prosjekt over brukerens grense (CH054)', $q$select public.cloud_project_save(null, 'photo-design', 'QC', null, jsonb_build_object('x', repeat('c', 391)), '[]'::jsonb, null, null, false)$q$, 'CH054');
select ch_test.err('Sky-kvote: navngitt versjon teller og avvises over grensen (CH054)', $q$select public.cloud_project_version_save((select id from tcp where k = 'qa'), 'manual', 'V')$q$, 'CH054');
select ch_test.cnt('Sky-kvote: automatisk versjon over grensen hoppes over uten feil', $q$select 1 where public.cloud_project_version_save((select id from tcp where k = 'qa'), 'auto', null) @> '{"created":false,"quota":true}'$q$, 1);
select ch_test.cnt('Sky-kvote: automatisk versjon ved lagring hoppes over, lagringen går', $q$select 1 where public.cloud_project_save((select id from tcp where k = 'qa'), 'photo-design', 'QA', null, jsonb_build_object('x', repeat('a', 391)), '[]'::jsonb, 1, null, true) @> '{"version":2,"auto_version":false}'$q$, 1);
select ch_test.cnt('Sky-kvote: forbruk, grense, vern og papirkurv vises', $q$select 1 where public.cloud_project_usage('9a9a9a9a-0000-4000-8000-00000000009a') @> '{"user_bytes":800,"user_limit":1000,"church_bytes":0,"church_limit":900,"db_ok":true,"trash_bytes":0}' and public.cloud_project_usage(null) ->> 'church_limit' is null$q$, 1);
select ch_test.err('Sky-kvote: forbruk for en annen menighet avvises', $q$select public.cloud_project_usage('f1f1f1f1-0000-4000-8000-0000000000f1')$q$, '42501');
select ch_test.err('Sky-kvote: endring som øker over grensen avvises (CH054)', $q$select public.cloud_project_save((select id from tcp where k = 'qa'), 'photo-design', 'QA', null, jsonb_build_object('x', repeat('a', 691)), '[]'::jsonb, 2, null, false)$q$, 'CH054');
select ch_test.ok('Sky-kvote: endring som minsker prosjektet går alltid', $q$select public.cloud_project_save((select id from tcp where k = 'qa'), 'photo-design', 'QA', null, jsonb_build_object('x', repeat('a', 291)), '[]'::jsonb, 2, null, false)$q$);
select ch_test.ok('Sky-kvote: eier legger et prosjekt i papirkurven', $q$select public.cloud_project_delete((select id from tcp where k = 'qb'))$q$);
select ch_test.cnt('Sky-kvote: papirkurven teller med og vises', $q$select 1 where public.cloud_project_usage(null) @> '{"user_bytes":700,"trash_bytes":400}'$q$, 1);
select ch_test.err('Sky-kvote: ved grensen avvises lagringen (CH054) …', $q$select public.cloud_project_save(null, 'photo-design', 'QC', null, jsonb_build_object('x', repeat('c', 391)), '[]'::jsonb, null, null, false)$q$, 'CH054');
set local role postgres;
select ch_test.cnt('Sky-kvote: … og ingenting i papirkurven slettes stille', $q$select 1 from public.cloud_projects where id = (select id from tcp where k = 'qb') and deleted_at is not null$q$, 1);
set local role authenticated;
select ch_test.ok('Sky-kvote: eieren tømmer papirkurven selv', $q$select public.cloud_project_purge((select id from tcp where k = 'qb'))$q$);
select ch_test.ok('Sky-kvote: nå får nytt prosjekt plass (700)', $q$insert into tcp select 'qc', (public.cloud_project_save(null, 'photo-design', 'QC', null, jsonb_build_object('x', repeat('c', 391)), '[]'::jsonb, null, '9a9a9a9a-0000-4000-8000-00000000009a', false) ->> 'id')::uuid$q$);
select ch_test.ok('Sky-kvote: deling flytter prosjektet inn i menighetens kvote (menigheten 300)', $q$select public.cloud_project_share((select id from tcp where k = 'qa'), true)$q$);
-- CH057: en annen enn eieren lagrer, og eierens kvote er full (Kvote 1 bruker 700 av 1000)
select ch_test.ok('Sky-kvote: eier gir Kvote 2 «Kan redigere» i QA (allerede delt, ingen ny menighetsplass)', $q$select public.cloud_project_member_set((select id from tcp where k = 'qa'), '00000000-0000-4000-8000-0000000000b8', null, 'editor')$q$);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b8","aal":"aal1"}';
select ch_test.errmsg('Sky-kvote: redigerer som øker over eierens grense får CH057 (ikke CH054)', $q$select public.cloud_project_save((select id from tcp where k = 'qa'), 'photo-design', 'QA', null, jsonb_build_object('x', repeat('a', 691)), '[]'::jsonb, 3, null, false)$q$, 'CH057', 'Eierens skykvote er full');
select ch_test.ok('Sky-kvote: redigererens versjon akkurat på grensen godtas (eier 1000, menigheten 600)', $q$select public.cloud_project_version_save((select id from tcp where k = 'qa'), 'manual', 'Grense')$q$);
select ch_test.err('Sky-kvote: neste versjon fra redigereren gir CH057', $q$select public.cloud_project_version_save((select id from tcp where k = 'qa'), 'manual', 'Over')$q$, 'CH057');
-- CH055: menighetens delte prosjekter (900)
select ch_test.ok('Sky-kvote: Kvote 2 lager og deler QD (200, menigheten 800)', $q$insert into tcp select 'qd', (public.cloud_project_save(null, 'campaign-studio', 'QD', null, jsonb_build_object('x', repeat('d', 191)), '[]'::jsonb, null, '9a9a9a9a-0000-4000-8000-00000000009a', false) ->> 'id')::uuid; select public.cloud_project_share((select id from tcp where k = 'qd'), true)$q$);
select ch_test.err('Sky-kvote: endring av delt prosjekt over menighetens grense avvises (CH055)', $q$select public.cloud_project_save((select id from tcp where k = 'qd'), 'campaign-studio', 'QD', null, jsonb_build_object('x', repeat('d', 491)), '[]'::jsonb, 1, null, false)$q$, 'CH055');
select ch_test.ok('Sky-kvote: Kvote 2 lager privat prosjekt QE (200)', $q$insert into tcp select 'qe', (public.cloud_project_save(null, 'campaign-studio', 'QE', null, jsonb_build_object('x', repeat('e', 191)), '[]'::jsonb, null, '9a9a9a9a-0000-4000-8000-00000000009a', false) ->> 'id')::uuid$q$);
select ch_test.err('Sky-kvote: deling med hele menigheten over grensen avvises (CH055)', $q$select public.cloud_project_share((select id from tcp where k = 'qe'), true)$q$, 'CH055');
select ch_test.err('Sky-kvote: første deling med en person teller også i menigheten (CH055)', $q$select public.cloud_project_member_set((select id from tcp where k = 'qe'), '00000000-0000-4000-8000-0000000000b7', null, 'viewer')$q$, 'CH055');
select ch_test.cnt('Sky-kvote: menighetens forbruk vises (800 av 900)', $q$select 1 where public.cloud_project_usage('9a9a9a9a-0000-4000-8000-00000000009a') @> '{"church_bytes":800,"church_limit":900}'$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b9","aal":"aal1"}';
select ch_test.cnt('Sky-kvote: Admin ser forbruket per eier i menigheten', $q$select 1 where public.cloud_project_church_usage('9a9a9a9a-0000-4000-8000-00000000009a') = '[{"bytes":600,"owner_name":"Kvote 1","projects":1},{"bytes":200,"owner_name":"Kvote 2","projects":1}]'::jsonb$q$, 1);
-- gjenoppretting fra papirkurven kontrollerer menighetens kvote
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b8","aal":"aal1"}';
select ch_test.ok('Sky-kvote: QD i papirkurven (menigheten 600), QE deles (menigheten 800)', $q$select public.cloud_project_delete((select id from tcp where k = 'qd')); select public.cloud_project_share((select id from tcp where k = 'qe'), true)$q$);
select ch_test.err('Sky-kvote: gjenoppretting av delt prosjekt over menighetens grense avvises (CH055)', $q$select public.cloud_project_undelete((select id from tcp where k = 'qd'))$q$, 'CH055');
set local role postgres;
select ch_test.cnt('Sky-kvote: prosjektet ligger fortsatt i papirkurven', $q$select 1 from public.cloud_projects where id = (select id from tcp where k = 'qd') and deleted_at is not null$q$, 1);
-- vernet mot databasestørrelsen (CH056): ingen global lås, bare lesing av størrelsen
create or replace function app.cloud_db_bytes() returns bigint language sql stable security definer set search_path = '' as $$ select 1000000::bigint $$;
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b9","aal":"aal1"}';
select ch_test.err('Sky-kvote: vernet mot databasestørrelsen stopper økning for alle (CH056)', $q$select public.cloud_project_save(null, 'photo-design', 'Q6', null, '{"x":1}'::jsonb, '[]'::jsonb, null, null, false)$q$, 'CH056');
select ch_test.cnt('Sky-kvote: forbruket viser at vernet er nådd', $q$select 1 where public.cloud_project_usage(null) ->> 'db_ok' = 'false'$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b7","aal":"aal1"}';
select ch_test.ok('Sky-kvote: endring som minsker går også når vernet er nådd', $q$select public.cloud_project_save((select id from tcp where k = 'qc'), 'photo-design', 'QC', null, '{"x":1}'::jsonb, '[]'::jsonb, 1, null, false)$q$);
set local role postgres;
create or replace function app.cloud_db_bytes() returns bigint language sql stable security definer set search_path = '' as $$ select 0::bigint $$;
set local role authenticated;
-- delene teller i kvoten, og det logiske taket per prosjekt (CH051)
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b9","aal":"aal1"}';
select ch_test.cnt('Sky-kvote: lagring med en del på 500 byte', $q$select 1 where (public.cloud_project_save(null, 'photo-design', 'Med del', null, ch_test.skel(repeat('p', 500)), ch_test.parts(repeat('p', 500)), null, null, false) ->> 'parts_bytes')::int = 500$q$, 1);
select ch_test.cnt('Sky-kvote: delene teller i brukerens forbruk (skjelett + deler)', $q$select 1 where (public.cloud_project_usage(null) ->> 'user_bytes')::int = 500 + octet_length(ch_test.skel(repeat('p', 500))::text)$q$, 1);
set local role postgres;
create or replace function app.cloud_limits() returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('user_bytes', 100000, 'church_bytes', 100000, 'db_soft_bytes', 1000000, 'project_bytes', 500, 'keep_versions', 30) $$;
set local role authenticated;
select ch_test.err('Sky-kvote: logisk prosjekt over taket avvises (CH051)', $q$select public.cloud_project_save(null, 'photo-design', 'For stort', null, ch_test.skel(repeat('r', 450)), ch_test.parts(repeat('r', 450)), null, null, false)$q$, 'CH051');
-- eierskifte kontrollerer kvoten hos mottakeren: Kvote 2 bruker 400 (QD i papirkurven + QE), QA er 600 med versjonen
set local role postgres;
create or replace function app.cloud_limits() returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('user_bytes', 900, 'church_bytes', 100000, 'db_soft_bytes', 1000000, 'project_bytes', 16777216, 'keep_versions', 30) $$;
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-b7","aal":"aal1"}';
select ch_test.err('Sky-kvote: eierskifte til en med for lite kvote avvises (CH057)', $q$select public.cloud_project_transfer((select id from tcp where k = 'qa'), '00000000-0000-4000-8000-0000000000b8')$q$, 'CH057');
set local role postgres;

-- ---------- Migrering A uten C: rollegruppen «Designere» gir tydelig feil, resten virker ----------
drop function app.has_church_permission(uuid, text);
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e1","aal":"aal1"}';
select ch_test.errmsg('Sky uten C: «Alle Designere» avvises med henvisning til migrering C', $q$select public.cloud_project_member_set((select id from tcp where k = 'p3'), null, 'perm:brand_profile_edit', 'viewer')$q$, '22023', '%migrering C%');
select ch_test.cnt('Sky uten C: prosjekt med Designer-rad kan fortsatt leses (ingen feil)', $q$select 1 where public.cloud_project_get((select id from tcp where k = 'p4')) ->> 'role' = 'editor'$q$, 1);
set local request.jwt.claims to '{"iss":"https://test.invalid/auth/v1","sub":"sub-e6","aal":"aal1"}';
select ch_test.err('Sky uten C: Designer får ingen tilgang via gruppen', $q$select public.cloud_project_get((select id from tcp where k = 'p4'))$q$, '42501');
set local role postgres;

select json_build_object(
  'bestatt', (select count(*) from ch_test.res where ok),
  'feilet', (select count(*) from ch_test.res where not ok),
  'feil', (select coalesce(json_agg(json_build_object('test', name, 'info', info) order by n), '[]'::json) from ch_test.res where not ok),
  'alle', (select json_agg(name || ' — ' || case when ok then 'OK' else 'FEIL' end order by n) from ch_test.res)
) as resultat;
rollback;
