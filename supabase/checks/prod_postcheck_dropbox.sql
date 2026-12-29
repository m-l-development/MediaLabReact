-- ConnectHub · BARE LESING. Etterkontroll etter 20261203110000_dropbox_tokens (Dropbox, L9). Alle 'ok'-felt skal være
-- true. Endrer ingenting.
-- Forventet 'migrations': 53 hvis denne er kjørt alene; 54 med cloud_projects før.
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),
  'ok', jsonb_build_object(
    'applied', (select count(*) = 1 from supabase_migrations.schema_migrations where version = '20261203110000'),
    'table_rls_no_client_grants', (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.dropbox_links'))
      and (select count(*) = 0 from information_schema.role_table_grants where table_schema = 'public'
        and table_name = 'dropbox_links' and grantee in ('anon', 'authenticated')),
    'no_policies', (select count(*) = 0 from pg_policies where schemaname = 'public' and tablename = 'dropbox_links'),
    'trigger', (select count(*) = 1 from pg_trigger where not tgisinternal and tgname = 'dropbox_links_touch'),
    'functions', (select count(*) = 5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname in ('dropbox_link_store', 'dropbox_link_get', 'dropbox_link_delete', 'dropbox_status'))
         or (n.nspname = 'app' and p.proname = 'dropbox_user')),
    'security_definer_search_path', (select bool_and(p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=%') from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname like 'dropbox\_%') or (n.nspname = 'app' and p.proname = 'dropbox_user')),
    'status_authenticated_only', has_function_privilege('authenticated', 'public.dropbox_status()', 'EXECUTE')
      and not has_function_privilege('anon', 'public.dropbox_status()', 'EXECUTE'),
    'token_functions_server_only', (select bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')
        and has_function_privilege('service_role', p.oid, 'EXECUTE'))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('dropbox_link_store', 'dropbox_link_get', 'dropbox_link_delete')),
    'helper_not_callable', (select not has_function_privilege('authenticated', 'app.dropbox_user(text, text)', 'EXECUTE')
      and not has_function_privilege('anon', 'app.dropbox_user(text, text)', 'EXECUTE')),
    'empty', (select count(*) = 0 from public.dropbox_links)
  ),
  'info', jsonb_build_object(
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1),
    'users', (select count(*) from public.app_users)
  )
) as postcheck;
