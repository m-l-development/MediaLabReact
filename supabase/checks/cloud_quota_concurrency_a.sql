-- ConnectHub · BARE connecthub-dev, og BARE etter eierens godkjenning (S12, docs/migreringer-2026-12.md §A). IKKE KJØRT.
-- Samtidighetstest for skykvotene (migrering A), økt A. Kjøres SAMTIDIG med økt B (cloud_quota_concurrency_b.sql startes
-- ca. 1 s etter A, i en annen terminal). Forutsetter at den endrede A er kjørt i dev. PGlite kan ikke teste dette (én økt).
--   npx supabase@latest db query --linked --project-ref <dev> -f supabase/checks/cloud_quota_concurrency_a.sql
-- Del 1 (committes straks): syntetisk testmenighet «CH-test Skykvote» med tre syntetiske brukere (ch-test-skykvote-N@
-- example.invalid, uten innlogging) og fem prosjekter. Kvotene fylles med tall (parts_bytes), ikke med data, så testen
-- bruker nesten ingen plass: bruker 1 har 1000 byte igjen av 25 MB, menigheten 1000 byte igjen av 60 MB.
-- Del 2: A lagrer +600 byte i det delte prosjektet til bruker 1 (tar eierlåsen og menighetslåsen) og holder transaksjonen
-- åpen i 6 s. Fjernes av slutten av økt B.
do $$
declare c uuid := 'c5c5c5c5-0000-4000-8000-0000000000c5';
  u1 uuid := 'c5000000-0000-4000-8000-000000000001'; u2 uuid := 'c5000000-0000-4000-8000-000000000002'; u3 uuid := 'c5000000-0000-4000-8000-000000000003';
begin
  delete from public.cloud_projects where owner in (u1, u2, u3);
  insert into public.churches (id, name) values (c, 'CH-test Skykvote') on conflict (id) do nothing;
  insert into public.app_users (id, email, full_name, status) values
    (u1, 'ch-test-skykvote-1@example.invalid', 'CH-test Skykvote 1', 'active'),
    (u2, 'ch-test-skykvote-2@example.invalid', 'CH-test Skykvote 2', 'active'),
    (u3, 'ch-test-skykvote-3@example.invalid', 'CH-test Skykvote 3', 'active') on conflict (id) do nothing;
  insert into public.user_identities (provider, subject, user_id) values
    ('https://ch-test.invalid/auth/v1', 'ch-test-skykvote-1', u1), ('https://ch-test.invalid/auth/v1', 'ch-test-skykvote-2', u2),
    ('https://ch-test.invalid/auth/v1', 'ch-test-skykvote-3', u3) on conflict do nothing;
  insert into public.memberships (user_id, church_id) values (u1, c), (u2, c), (u3, c)
    on conflict (user_id, church_id) do update set status = 'active';
  -- PA: bruker 1, delt (A øker den); PB: bruker 1, personlig (B øker den); PC: bruker 3, delt (B øker den);
  -- fyll (røres aldri, så ryddingen av deler endrer dem ikke): bruker 1 har 1000 byte igjen; menigheten 1000 (fyll hos bruker 2, delt)
  insert into public.cloud_projects (id, church_id, owner, tool, name, shared, doc, doc_bytes, parts_bytes) values
    ('c5a00000-0000-4000-8000-0000000000aa', c, u1, 'photo-design', 'CH-test PA', true, '{}'::jsonb, 2, 0),
    ('c5b00000-0000-4000-8000-0000000000bb', null, u1, 'photo-design', 'CH-test PB', false, '{}'::jsonb, 2, 0),
    ('c5e00000-0000-4000-8000-0000000000ee', null, u1, 'photo-design', 'CH-test fyll 1', false, '{}'::jsonb, 2, 26214400 - 1000 - 6),
    ('c5c00000-0000-4000-8000-0000000000cc', c, u3, 'photo-design', 'CH-test PC', true, '{}'::jsonb, 2, 0),
    ('c5d00000-0000-4000-8000-0000000000dd', c, u2, 'photo-design', 'CH-test fyll', true, '{}'::jsonb, 2, 62914560 - 1000 - 6);
end $$;
select jsonb_build_object('fixture', 'CH-test Skykvote', 'user1_left', 26214400 - app.cloud_bytes_user('c5000000-0000-4000-8000-000000000001'),
  'church_left', 62914560 - app.cloud_bytes_church('c5c5c5c5-0000-4000-8000-0000000000c5')) as fixture;

begin;
set local role authenticated;
set local request.jwt.claims to '{"iss":"https://ch-test.invalid/auth/v1","sub":"ch-test-skykvote-1","aal":"aal1"}';
select jsonb_build_object('session', 'A', 'save', public.cloud_project_save('c5a00000-0000-4000-8000-0000000000aa', 'photo-design', 'CH-test PA', null,
  jsonb_build_object('x', repeat('a', 591)), '[]'::jsonb, 1, null, false), 'at', clock_timestamp()) as concurrency;   -- +598 byte
select pg_sleep(6);
commit;
select jsonb_build_object('session', 'A', 'result', 'committet etter 6 s', 'at', clock_timestamp()) as concurrency;
