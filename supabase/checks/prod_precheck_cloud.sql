-- ConnectHub · BARE LESING. Forhåndskontroll før 20261203100000_cloud_projects (skyprosjekter og versjonshistorikk, L7).
-- Endrer ingenting. Alle felt under 'stopp' må være false/0, ellers stopper vi før noe kjøres.
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),                 -- forventet 52 (uten andre nye migreringer)
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),          -- forventet 20261121100100
  'stopp', jsonb_build_object(
    'already_applied', (select count(*) from supabase_migrations.schema_migrations where version = '20261203100000'),
    'tables_exist', (select count(*) from pg_tables where schemaname = 'public' and tablename in ('cloud_projects', 'cloud_project_versions')),
    'functions_exist', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'cloud\_project%') or (n.nspname = 'app' and p.proname in ('cloud_can_read', 'cloud_meta', 'cloud_limits', 'cloud_bytes_user', 'cloud_bytes_church', 'cloud_bytes_total', 'cloud_quota_check'))),
    'helpers_missing', (select count(*) from (values ('current_user_id'), ('is_member'), ('is_church_admin'), ('member_label')) h(f)
      where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = h.f))
  ),
  'info', jsonb_build_object(
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1),                 -- gratisplanen: 500 MB totalt
    'users', (select count(*) from public.app_users),
    'churches', (select count(*) from public.churches),
    'memberships_active', (select count(*) from public.memberships where status = 'active')
  )
) as precheck;
