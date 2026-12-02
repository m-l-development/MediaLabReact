-- ConnectHub · TILBAKEFØRING av 20261203100000_cloud_projects.sql (skyprosjekter og versjonshistorikk, L7).
-- Kjøres bare ved behov, manuelt, etter egen godkjenning.
-- Fjerner funksjonene, så appen ikke lenger kan lese eller lagre skyprosjekter (appen faller tilbake til lokal lagring).
-- Tabellene BEHOLDES (data slettes aldri her). Slett dem bare etter egen beslutning, med:
--   drop table public.cloud_project_versions; drop table public.cloud_projects;
-- og fjern deretter raden 20261203100000 i supabase_migrations.schema_migrations hvis migreringen skal kunne kjøres på nytt.
drop function if exists public.cloud_project_list(text), public.cloud_project_get(uuid),
  public.cloud_project_save(uuid, text, text, text, jsonb, int, uuid), public.cloud_project_share(uuid, boolean),
  public.cloud_project_delete(uuid), public.cloud_project_versions(uuid), public.cloud_project_version_save(uuid, text, text),
  public.cloud_project_version_get(uuid), public.cloud_project_usage(uuid);
drop function if exists app.cloud_meta(public.cloud_projects), app.cloud_can_read(public.cloud_projects);
drop function if exists app.cloud_quota_check(uuid, bigint, uuid, bigint), app.cloud_bytes_user(uuid), app.cloud_bytes_church(uuid),
  app.cloud_bytes_total(), app.cloud_limits();
select jsonb_build_object(
  'functions_left', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname like 'cloud\_project%') or (n.nspname = 'app' and p.proname in ('cloud_can_read', 'cloud_meta', 'cloud_limits', 'cloud_bytes_user', 'cloud_bytes_church', 'cloud_bytes_total', 'cloud_quota_check'))),
  'tables_kept', (select count(*) from pg_tables where schemaname = 'public' and tablename in ('cloud_projects', 'cloud_project_versions')),
  'projects_kept', (select count(*) from public.cloud_projects)
) as rollback_cloud;
