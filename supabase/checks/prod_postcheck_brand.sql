-- ConnectHub · BARE LESING. Etterkontroll etter 20261203120000_brand_profile_admin (merkevareprofil bare for Admin, L3).
-- Alle 'ok'-felt skal være true. Endrer ingenting. Kjøres som supabase_read_only_user: definisjonen leses, ikke kalles.
-- Forventet 'migrations': 53 hvis bare denne er kjørt; 55 med cloud_projects og dropbox_tokens (siste 20261203120000).
with f as (select p.oid, p.proconfig, pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname = 'settings_admin_keys')
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),
  'ok', jsonb_build_object(
    'applied', (select count(*) = 1 from supabase_migrations.schema_migrations where version = '20261203120000'),
    'one_function', (select count(*) = 1 from f),
    'brand_admin_keys', (select bool_and(def like '%p_scope = ''brand:profile''%' and def like '%array[''v'', ''logo'', ''colors'', ''fonts'', ''guide'']%'
      and def like '%''loopstudio''%' and def like '%array[''imgRules'']%') from f),
    'immutable_search_path', (select bool_and(array_to_string(proconfig, ',') like '%search_path=%') from f)
      and (select provolatile = 'i' from pg_proc where oid = (select oid from f)),
    'helper_not_callable', (select not has_function_privilege('authenticated', 'app.settings_admin_keys(text)', 'EXECUTE')
      and not has_function_privilege('anon', 'app.settings_admin_keys(text)', 'EXECUTE')),
    'save_get_members_only', has_function_privilege('authenticated', 'public.church_settings_save(uuid, text, jsonb, integer)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.church_settings_save(uuid, text, jsonb, integer)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.church_settings_get(uuid, text)', 'EXECUTE')
  ),
  'info', jsonb_build_object(
    'brand_profiles', (select count(*) from public.church_settings where scope = 'brand:profile'),  -- samme som i forhåndskontrollen
    'settings_rows', (select count(*) from public.church_settings)                                  -- samme som i forhåndskontrollen
  )
) as postcheck;
