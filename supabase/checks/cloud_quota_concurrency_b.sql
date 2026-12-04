-- ConnectHub · BARE connecthub-dev, og BARE etter eierens godkjenning (S12). IKKE KJØRT. Økt B (se cloud_quota_concurrency_a.sql).
-- Startes ca. 1 s etter økt A. Forventet:
--   1. annen eier (bruker 3), personlig prosjekt: venter IKKE på A (ingen global lås; vernet leser bare databasestørrelsen)
--   2. samme eier (bruker 1), annet prosjekt +598 byte: venter på eierlåsen til A er ferdig (ca. 5 s), avvises med CH054
--      (A tok 598 av de 1000 byte som var igjen)
--   3. annen eier (bruker 3), delt prosjekt i samme menighet +598 byte: avvises med CH055 (A tok 598 av menighetens 1000)
-- Med `set ch.skyvariant = 'kirke';` før filen kjøres trinn 3 før trinn 2, slik at det er menighetslåsen som måles.
-- Ingen vranglås: begge økter tar alltid eierlåsen før menighetslåsen. Til slutt fjernes alle testdata (CH-test Skykvote).
drop table if exists pg_temp.ch_conc;
create temporary table ch_conc (step text, started timestamptz, finished timestamptz, result text);
grant all on ch_conc to authenticated;
create or replace function pg_temp.ch_try(p_step text, p_sub text, p_id uuid, p_doc jsonb, p_church uuid) returns void language plpgsql as $f$
declare t0 timestamptz := clock_timestamp();
begin
  perform set_config('request.jwt.claims', '{"iss":"https://ch-test.invalid/auth/v1","sub":"' || p_sub || '","aal":"aal1"}', true);
  begin
    perform public.cloud_project_save(p_id, 'photo-design', 'CH-test ' || p_step, null, p_doc, '[]'::jsonb, case when p_id is null then null else 1 end, p_church, false);
    insert into ch_conc values (p_step, t0, clock_timestamp(), 'OK');
  exception when others then
    insert into ch_conc values (p_step, t0, clock_timestamp(), 'AVVIST ' || sqlstate || ': ' || sqlerrm);
  end;
end $f$;
grant execute on function pg_temp.ch_try(text, text, uuid, jsonb, uuid) to authenticated;
begin;
set local role authenticated;
select pg_temp.ch_try('1 annen eier, personlig', 'ch-test-skykvote-3', null, jsonb_build_object('x', repeat('n', 591)), null);
select case when coalesce(current_setting('ch.skyvariant', true), '') = 'kirke'
  then pg_temp.ch_try('3 annen eier, delt (menighetslås)', 'ch-test-skykvote-3', 'c5c00000-0000-4000-8000-0000000000cc', jsonb_build_object('x', repeat('c', 591)), null) end;
select pg_temp.ch_try('2 samme eier (eierlås)', 'ch-test-skykvote-1', 'c5b00000-0000-4000-8000-0000000000bb', jsonb_build_object('x', repeat('b', 591)), null);
select case when coalesce(current_setting('ch.skyvariant', true), '') <> 'kirke'
  then pg_temp.ch_try('3 annen eier, delt', 'ch-test-skykvote-3', 'c5c00000-0000-4000-8000-0000000000cc', jsonb_build_object('x', repeat('c', 591)), null) end;
commit;
select jsonb_build_object('session', 'B', 'steps', (select jsonb_agg(jsonb_build_object('step', step, 'result', result,
    'waited_seconds', round(extract(epoch from finished - started)::numeric, 1)) order by step) from ch_conc),
  'expected', jsonb_build_object('1', 'OK uten venting (< 1 s)', '2', 'AVVIST CH054 etter ca. 5 s venting', '3', 'AVVIST CH055'),
  'pass', (select count(*) = 3 from ch_conc where (step like '1%' and result = 'OK' and finished - started < interval '1 second')
      or (step like '2%' and result like 'AVVIST CH054%') or (step like '3%' and result like 'AVVIST CH055%')),
  -- bare meningsfull når B ble startet mens A sov (ekte samtidighet): det første låste trinnet ventet på A
  'waited_ok', (select bool_or(finished - started > interval '3 seconds') from ch_conc where step not like '1%')
) as concurrency;
-- opprydding: alle testdata fra økt A (prosjekter følger brukerne; tilgang, deler og versjoner følger prosjektene)
do $$ begin
  delete from public.cloud_projects where owner in ('c5000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000003');
  delete from public.memberships where church_id = 'c5c5c5c5-0000-4000-8000-0000000000c5';
  delete from public.app_users where id in ('c5000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000003');
  delete from public.churches where id = 'c5c5c5c5-0000-4000-8000-0000000000c5';
end $$;
select jsonb_build_object('cleanup', (select count(*) from public.churches where id = 'c5c5c5c5-0000-4000-8000-0000000000c5') = 0) as cleanup;
