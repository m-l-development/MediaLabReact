-- ConnectHub · BARE LESING. Øyeblikksbilde før migreringene 2026-12 (20261203100000 cloud_projects, 20261203110000
-- dropbox_tokens, 20261203120000 brand_profile_designer). Endrer ingenting. Uten innhold/personopplysninger:
-- definisjonene som erstattes (church_settings_get/_save i C; A og B legger bare til), om de nye
-- objektene finnes fra før, og antall rader per tabell. Lagres utenfor repoet, f.eks.:
--   npx -y supabase@latest db query --remote=<ref> --read-only -f supabase/checks/snapshot_2026-12.sql > F:\ML-backup\<dato>\snapshot.json
select jsonb_build_object(
  'at', now(),
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),
  'functions_replaced', (select jsonb_object_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', pg_get_functiondef(p.oid))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('church_settings_get', 'church_settings_save')),
  'new_objects_present', jsonb_build_object(
    'cloud_projects', to_regclass('public.cloud_projects') is not null,
    'cloud_project_versions', to_regclass('public.cloud_project_versions') is not null,
    'dropbox_links', to_regclass('public.dropbox_links') is not null,
    'church_permissions', to_regclass('public.church_permissions') is not null),
  'settings_scopes', (select coalesce(jsonb_object_agg(scope, n), '{}') from (select scope, count(*) n from public.church_settings group by scope) x),
  'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1),
  'counts', (select jsonb_object_agg(schemaname || '.' || tablename,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint)
     from pg_tables where schemaname = 'public' or (schemaname = 'auth' and tablename in ('users', 'identities', 'sessions')) or (schemaname = 'storage' and tablename = 'objects'))
) as snapshot;
