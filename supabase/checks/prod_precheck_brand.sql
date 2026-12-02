-- ConnectHub · BARE LESING. Forhåndskontroll før 20261203120000_brand_profile_designer (merkevareprofil: Admin og
-- Designer, L3). Endrer ingenting. Alle felt under 'stopp' må være false/0, ellers stopper vi før noe kjøres.
-- Kjøres som supabase_read_only_user (db query --read-only): funksjoner leses (pg_get_functiondef), kalles ikke.
-- Forventet 'migrations': 52 hvis bare denne kjøres; 53 med én av A/B før; 54 med A og B før.
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),
  'stopp', jsonb_build_object(
    'already_applied', (select count(*) from supabase_migrations.schema_migrations where version = '20261203120000'),
    'table_exists', (select to_regclass('public.church_permissions') is not null),
    'functions_exist', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.proname in ('church_permission_set', 'church_permissions_list', 'settings_can_write', 'has_church_permission', 'church_permissions_on_membership')),
    'trigger_exists', (select count(*) from pg_trigger where not tgisinternal and tgname = 'memberships_church_permissions'),
    -- church_settings_save/get skal være de fra 20261016100000 (erstattes av migreringen)
    'save_not_original', (select pg_get_functiondef('public.church_settings_save(uuid, text, jsonb, integer)'::regprocedure) not like '%settings_admin_keys(p_scope)%'
      or pg_get_functiondef('public.church_settings_save(uuid, text, jsonb, integer)'::regprocedure) like '%settings_can_write%'),
    'get_not_original', (select pg_get_functiondef('public.church_settings_get(uuid, text)'::regprocedure) like '%can_edit%'),
    'admin_keys_changed', (select pg_get_functiondef('app.settings_admin_keys(text)'::regprocedure) like '%brand%'),
    'helpers_missing', (select count(*) from (values ('is_church_admin'), ('is_member'), ('is_staff'), ('current_user_id')) h(f)
      where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = h.f)),
    'parish_accounts_missing', (select to_regclass('public.parish_accounts') is null)
  ),
  'info', jsonb_build_object(
    'brand_profiles', (select count(*) from public.church_settings where scope = 'brand:profile'),
    -- profiler sist lagret av en som ikke er Admin: blir liggende; bare nye endringer krever Admin eller Designer
    'brand_profiles_last_saved_by_non_admin', (select count(*) from public.church_settings s where s.scope = 'brand:profile'
      and not exists (select 1 from public.user_roles r where r.church_id = s.church_id and r.user_id = s.updated_by
        and r.role = 'church_admin' and r.revoked_at is null)),
    'settings_rows', (select count(*) from public.church_settings),
    'memberships', (select count(*) from public.memberships),
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1)
  )
) as precheck;
