-- ConnectHub · BARE LESING. Forhåndskontroll før 20261203110000_dropbox_tokens (Dropbox, L9). Endrer ingenting.
-- Alle felt under 'stopp' må være false/0, ellers stopper vi før noe kjøres.
-- Forventet 'migrations': 52 hvis denne kjøres alene; 53 med cloud_projects før.
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),
  'stopp', jsonb_build_object(
    'already_applied', (select count(*) from supabase_migrations.schema_migrations where version = '20261203110000'),
    'table_exists', (select to_regclass('public.dropbox_links') is not null),
    'trigger_exists', (select count(*) from pg_trigger where not tgisinternal and tgname = 'dropbox_links_touch'),
    'functions_exist', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'dropbox\_%') or (n.nspname = 'app' and p.proname = 'dropbox_user')),
    'helpers_missing', (select count(*) from (values ('current_user_id'), ('touch_updated_at')) h(f)
      where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = h.f)),
    'parish_accounts_missing', (select to_regclass('public.parish_accounts') is null),
    'service_role_missing', (select count(*) = 0 from pg_roles where rolname = 'service_role')
  ),
  'info', jsonb_build_object(
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1),
    'users', (select count(*) from public.app_users)
  )
) as precheck;
