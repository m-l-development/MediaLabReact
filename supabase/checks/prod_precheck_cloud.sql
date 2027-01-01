-- ConnectHub · BARE LESING. Forhåndskontroll før 20261203100000_cloud_projects (skyprosjekter, deling og versjoner, endret
-- i S5, plan-sky §7). Endrer ingenting. Alle felt under 'stopp' må være false/0, ellers stopper vi før noe kjøres.
-- Rekkefølge (B-25): C (20261203120000) og B (20261203110000) er kjørt først; A kjøres deretter med `db push --include-all`
-- fordi A har lavere versjonsnummer. 'c_missing' stopper derfor også.
-- 'already_applied' = 1 betyr at en ELDRE utgave av A er kjørt: da skal den endrede A IKKE kjøres som denne filen, men som
-- en ny migrering (2026121x…_cloud_projects_v2.sql) etter egen godkjenning (B11).
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),                 -- forventet 54 når B og C er kjørt (52 + 2)
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),          -- forventet 20261203120000 (C)
  'stopp', jsonb_build_object(
    'already_applied', (select count(*) from supabase_migrations.schema_migrations where version = '20261203100000'),
    'tables_exist', (select count(*) from pg_tables where schemaname = 'public'
      and tablename in ('cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members')),
    'functions_exist', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'cloud\_project%') or (n.nspname = 'app' and p.proname like 'cloud\_%')),
    'trigger_exists', (select count(*) from pg_trigger where tgname = 'memberships_cloud_members' and not tgisinternal),
    'helpers_missing', (select count(*) from (values ('current_user_id'), ('is_member'), ('is_church_admin'), ('member_label'),
        ('notify'), ('temp_membership_ended')) h(f)
      where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = h.f)),
    'c_missing', to_regprocedure('app.has_church_permission(uuid,text)') is null,
    'sha256_missing', to_regprocedure('pg_catalog.sha256(bytea)') is null,
    'db_over_guard', pg_database_size(current_database()) > 440401920                       -- vernet (420 MB) ville stoppet all lagring
  ),
  'info', jsonb_build_object(
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1),                 -- gratisplanen: 500 MB totalt; vernet 420 MB
    'room_before_guard_mb', round((440401920 - pg_database_size(current_database())) / 1048576.0, 1),
    'b_applied', (select count(*) from supabase_migrations.schema_migrations where version = '20261203110000'),
    'c_applied', (select count(*) from supabase_migrations.schema_migrations where version = '20261203120000'),
    'users', (select count(*) from public.app_users),
    'churches', (select count(*) from public.churches),
    'memberships_active', (select count(*) from public.memberships where status = 'active')
  )
) as precheck;
