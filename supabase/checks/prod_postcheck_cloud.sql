-- ConnectHub · BARE LESING. Etterkontroll etter 20261203100000_cloud_projects (endret i S5). Alle 'ok'-felt skal være true.
-- Endrer ingenting.
select jsonb_build_object(
  'migrations', (select count(*) from supabase_migrations.schema_migrations),                 -- forventet 55 når B og C var kjørt
  'last_migration', (select max(version) from supabase_migrations.schema_migrations),          -- fortsatt 20261203120000 (A har lavere nummer)
  'ok', jsonb_build_object(
    'applied', (select count(*) = 1 from supabase_migrations.schema_migrations where version = '20261203100000'),
    'tables_rls_no_client_grants', (select count(*) = 4 and bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname in ('cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members'))
      and (select count(*) = 0 from information_schema.role_table_grants where table_schema = 'public'
        and table_name in ('cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members') and grantee in ('anon', 'authenticated')),
    'no_policies', (select count(*) = 0 from pg_policies where schemaname = 'public'
      and tablename in ('cloud_projects', 'cloud_project_versions', 'cloud_project_parts', 'cloud_project_members')),
    'functions', (select count(distinct p.proname) = 20 and count(*) = 20 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'cloud\_project%'),
    'helpers', (select count(*) = 17 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname like 'cloud\_%'),
    'no_old_signatures', to_regprocedure('public.cloud_project_save(uuid,text,text,text,jsonb,integer,uuid)') is null
      and to_regprocedure('public.cloud_project_list(text)') is null and to_regprocedure('app.cloud_bytes_total()') is null,
    'security_definer_search_path', (select bool_and(p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=%') from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'cloud\_project%') or (n.nspname = 'app' and p.proname like 'cloud\_%' and p.proname <> 'cloud_limits')),
    'authenticated_only', (select bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE'))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'cloud\_project%'),
    'helpers_not_callable', (select bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE'))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname like 'cloud\_%'),
    'trigger', (select count(*) = 1 from pg_trigger where tgname = 'memberships_cloud_members' and not tgisinternal),
    'quota_limits', app.cloud_limits() = '{"user_bytes":26214400,"church_bytes":62914560,"db_soft_bytes":440401920,"project_bytes":16777216,"keep_versions":30}'::jsonb,
    'db_size_readable', app.cloud_db_bytes() > 0,
    'db_under_guard', app.cloud_db_bytes() < 440401920,
    'sha256_works', encode(sha256(convert_to('hei æøå', 'UTF8')), 'hex') = '459c02659f3f4e5bef791e035e37d5a9ca5cb2b0d9557c59e01f62bc4a5ea0d5',
    'c_present', to_regprocedure('app.has_church_permission(uuid,text)') is not null,
    'empty', (select count(*) = 0 from public.cloud_projects) and (select count(*) = 0 from public.cloud_project_versions)
      and (select count(*) = 0 from public.cloud_project_parts) and (select count(*) = 0 from public.cloud_project_members)
  ),
  'info', jsonb_build_object(
    'db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1),
    'users', (select count(*) from public.app_users),
    'churches', (select count(*) from public.churches)
  )
) as postcheck;
