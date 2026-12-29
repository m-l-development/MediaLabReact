-- ConnectHub · BARE LESING. Etterkontroll etter 20261203120000_brand_profile_designer (merkevareprofil: Admin og
-- Designer, L3). Alle 'ok'-felt skal være true. Endrer ingenting. Funksjoner leses, kalles ikke.
-- Forventet 'migrations': 53 hvis bare denne er kjørt; 55 med A og B (siste 20261203120000).
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),
  'ok', jsonb_build_object(
    'applied', (select count(*) = 1 from supabase_migrations.schema_migrations where version = '20261203120000'),
    'table_rls_no_client_grants', (select relrowsecurity from pg_class where oid = to_regclass('public.church_permissions'))
      and (select count(*) = 0 from information_schema.role_table_grants where table_schema = 'public'
        and table_name = 'church_permissions' and grantee in ('anon', 'authenticated')),
    'no_policies', (select count(*) = 0 from pg_policies where schemaname = 'public' and tablename = 'church_permissions'),
    'functions', (select count(*) = 5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname in ('church_permission_set', 'church_permissions_list'))
         or (n.nspname = 'app' and p.proname in ('settings_can_write', 'has_church_permission', 'church_permissions_on_membership'))),
    'security_definer_search_path', (select bool_and(p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=%') from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace where p.proname in ('church_permission_set', 'church_permissions_list', 'settings_can_write',
        'has_church_permission', 'church_permissions_on_membership', 'church_settings_save', 'church_settings_get')),
    'save_checks_scope', (select pg_get_functiondef('public.church_settings_save(uuid, text, jsonb, integer)'::regprocedure) like '%settings_can_write(p_church, p_scope)%'),
    'get_has_can_edit', (select pg_get_functiondef('public.church_settings_get(uuid, text)'::regprocedure) like '%''can_edit''%'),
    'admin_keys_unchanged', (select pg_get_functiondef('app.settings_admin_keys(text)'::regprocedure) not like '%brand%'),
    'trigger', (select count(*) = 1 from pg_trigger where not tgisinternal and tgname = 'memberships_church_permissions'),
    'authenticated_only', has_function_privilege('authenticated', 'public.church_permission_set(uuid, uuid, text, boolean)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.church_permission_set(uuid, uuid, text, boolean)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.church_permissions_list(uuid)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.church_permissions_list(uuid)', 'EXECUTE'),
    'helpers_not_callable', (select bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE'))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname in ('settings_can_write', 'has_church_permission', 'church_permissions_on_membership')),
    'empty', (select count(*) = 0 from public.church_permissions)
  ),
  'info', jsonb_build_object(
    'brand_profiles', (select count(*) from public.church_settings where scope = 'brand:profile'),  -- samme som i forhåndskontrollen
    'settings_rows', (select count(*) from public.church_settings),                                  -- samme som i forhåndskontrollen
    'memberships', (select count(*) from public.memberships)                                         -- samme som i forhåndskontrollen
  )
) as postcheck;
