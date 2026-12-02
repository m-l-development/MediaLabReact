-- ConnectHub · BARE LESING. Forhåndskontroll før 20261203120000_brand_profile_admin (merkevareprofil bare for Admin, L3).
-- Endrer ingenting. Alle felt under 'stopp' må være false/0, ellers stopper vi før noe kjøres.
-- Kjøres som supabase_read_only_user (db query --read-only): app-funksjonen kalles derfor ikke, definisjonen leses.
-- Forventet 'migrations': 52 hvis bare denne kjøres; 53 med cloud_projects før; 54 med cloud_projects og dropbox_tokens før.
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),
  'stopp', jsonb_build_object(
    'already_applied', (select count(*) from supabase_migrations.schema_migrations where version = '20261203120000'),
    'function_missing', (select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'settings_admin_keys'),
    -- definisjonen skal være den fra 20261016100000 (bare imgRules for loopstudio, ingen brand)
    'function_changed', (select pg_get_functiondef(p.oid) not like '%''imgRules''%' or pg_get_functiondef(p.oid) like '%brand%'
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'settings_admin_keys'),
    'client_can_call_helper', (select has_function_privilege('authenticated', 'app.settings_admin_keys(text)', 'EXECUTE')
      or has_function_privilege('anon', 'app.settings_admin_keys(text)', 'EXECUTE')),
    'save_function_missing', (select to_regprocedure('public.church_settings_save(uuid, text, jsonb, integer)') is null)
  ),
  'info', jsonb_build_object(
    'brand_profiles', (select count(*) from public.church_settings where scope = 'brand:profile'),
    -- profiler sist lagret av en som ikke (lenger) er Admin i menigheten: blir liggende; bare nye endringer krever Admin
    'brand_profiles_last_saved_by_non_admin', (select count(*) from public.church_settings s where s.scope = 'brand:profile'
      and not exists (select 1 from public.user_roles r where r.church_id = s.church_id and r.user_id = s.updated_by
        and r.role = 'church_admin' and r.revoked_at is null)),
    'settings_rows', (select count(*) from public.church_settings),
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1)
  )
) as precheck;
