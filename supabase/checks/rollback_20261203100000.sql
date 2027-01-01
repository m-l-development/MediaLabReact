-- ConnectHub · TILBAKEFØRING av 20261203100000_cloud_projects.sql (skyprosjekter, deling og versjoner, endret i S5).
-- Kjøres bare ved behov, manuelt, etter egen godkjenning. Tåler å kjøres flere ganger og etter en delvis kjøring.
-- Fjerner alle funksjonene og utløseren på memberships, så appen ikke lenger kan lese eller lagre skyprosjekter
-- (probe() i appen gir da «unavailable», og sky-knappene skjules; lokal lagring virker som før).
-- Tabellene BEHOLDES med alle data (prosjekter, versjoner, deler, tilgangslister). Slett dem bare etter egen beslutning:
--   drop table public.cloud_project_members, public.cloud_project_parts, public.cloud_project_versions, public.cloud_projects;
-- og fjern deretter raden 20261203100000 i supabase_migrations.schema_migrations hvis migreringen skal kunne kjøres på nytt.
-- Merk: tilbakeføring av migrering C (rollback_20261203120000.sql) mens A finnes, gjør bare rollegruppen «Designere»
-- virkningsløs (A tåler at app.has_church_permission mangler); resten av A virker.
drop trigger if exists memberships_cloud_members on public.memberships;
drop function if exists app.cloud_members_on_membership();
drop function if exists public.cloud_project_list(text, boolean), public.cloud_project_get(uuid), public.cloud_project_parts_get(uuid, text[]),
  public.cloud_project_head(uuid[]), public.cloud_project_save(uuid, text, text, text, jsonb, jsonb, int, uuid, boolean),
  public.cloud_project_share(uuid, boolean, text), public.cloud_project_members(uuid), public.cloud_project_member_set(uuid, uuid, text, text),
  public.cloud_project_leave(uuid), public.cloud_project_transfer(uuid, uuid), public.cloud_project_delete(uuid),
  public.cloud_project_undelete(uuid), public.cloud_project_purge(uuid), public.cloud_project_versions(uuid),
  public.cloud_project_version_save(uuid, text, text, boolean), public.cloud_project_version_delete(uuid),
  public.cloud_project_version_get(uuid), public.cloud_project_restore(uuid, uuid, int), public.cloud_project_usage(uuid),
  public.cloud_project_church_usage(uuid);
-- signaturene fra første utkast av A (aldri kjørt; fjernes også om de mot formodning finnes)
drop function if exists public.cloud_project_list(text), public.cloud_project_save(uuid, text, text, text, jsonb, int, uuid),
  public.cloud_project_share(uuid, boolean), public.cloud_project_version_save(uuid, text, text),
  app.cloud_quota_check(uuid, bigint, uuid, bigint), app.cloud_bytes_total();
drop function if exists app.cloud_meta(public.cloud_projects), app.cloud_can_read(public.cloud_projects), app.cloud_can_write(public.cloud_projects),
  app.cloud_role(public.cloud_projects), app.cloud_shared(public.cloud_projects), app.cloud_has_perm(uuid, text),
  app.cloud_quota_check(uuid, bigint, uuid, bigint, uuid), app.cloud_parts_after(uuid, jsonb, jsonb), app.cloud_parts_gc(uuid),
  app.cloud_check_refs(uuid, text), app.cloud_members_json(uuid), app.cloud_project_bytes(uuid),
  app.cloud_bytes_user(uuid), app.cloud_bytes_church(uuid), app.cloud_db_bytes(), app.cloud_limits();
-- Radtellinger bare for tabeller som finnes (tåler tilbakeføring etter en delvis eller avbrutt kjøring)
select jsonb_build_object(
  'functions_left', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname like 'cloud\_project%') or (n.nspname = 'app' and p.proname like 'cloud\_%')),
  'trigger_left', (select count(*) from pg_trigger where tgname = 'memberships_cloud_members' and not tgisinternal),
  'tables_kept', (select count(*) from pg_tables where schemaname = 'public'
    and tablename in ('cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members')),
  'rows_kept', (select jsonb_object_agg(t, case when to_regclass('public.' || t) is null then null
      else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.' || t, false, true, '')))[1]::text::bigint end)
    from unnest(array['cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members']) t)
) as rollback_cloud;
