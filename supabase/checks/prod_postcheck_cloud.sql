-- ConnectHub · BARE LESING. Etterkontroll etter 20261203100000_cloud_projects (skyprosjekter, L7). Alle 'ok'-felt skal
-- være true. Endrer ingenting.
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),                 -- forventet 53 (uten andre nye migreringer)
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),          -- forventet 20261203100000
  'ok', jsonb_build_object(
    'applied', (select count(*) = 1 from supabase_migrations.schema_migrations where version = '20261203100000'),
    'tables_rls_no_client_grants', (select count(*) = 2 and bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname in ('cloud_projects', 'cloud_project_versions'))
      and (select count(*) = 0 from information_schema.role_table_grants where table_schema = 'public'
        and table_name in ('cloud_projects', 'cloud_project_versions') and grantee in ('anon', 'authenticated')),
    'no_policies', (select count(*) = 0 from pg_policies where schemaname = 'public' and tablename in ('cloud_projects', 'cloud_project_versions')),
    'functions', (select count(distinct p.proname) = 9 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in
      ('cloud_project_list', 'cloud_project_get', 'cloud_project_save', 'cloud_project_share', 'cloud_project_delete',
       'cloud_project_versions', 'cloud_project_version_save', 'cloud_project_version_get', 'cloud_project_usage')),
    'security_definer_search_path', (select bool_and(p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=%') from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname like 'cloud\_project%') or (n.nspname = 'app' and p.proname in ('cloud_can_read', 'cloud_meta'))),
    'authenticated_only', (select bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE'))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'cloud\_project%'),
    'helpers_not_callable', (select bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE'))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname in ('cloud_can_read', 'cloud_meta', 'cloud_limits', 'cloud_bytes_user', 'cloud_bytes_church', 'cloud_bytes_total', 'cloud_quota_check')),
    'quota_limits', (select pg_get_functiondef('app.cloud_limits()'::regprocedure) like '%26214400%104857600%209715200%'),
    'empty', (select count(*) = 0 from public.cloud_projects) and (select count(*) = 0 from public.cloud_project_versions)
  ),
  'info', jsonb_build_object(
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1),
    'users', (select count(*) from public.app_users),
    'churches', (select count(*) from public.churches)
  )
) as postcheck;
