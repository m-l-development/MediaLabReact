-- ConnectHub · TILBAKEFØRING av 20261203120000_brand_profile_designer.sql (merkevareprofil: Admin og Designer, L3).
-- Kjøres bare ved behov, manuelt, etter egen godkjenning.
-- Gjenoppretter church_settings_get og church_settings_save nøyaktig slik de ble definert i 20261016100000 (uten
-- can_edit og uten kontrollen av området), og fjerner Designer-funksjonene og utløseren. Etterpå kan igjen alle aktive
-- medlemmer lagre 'brand:profile' via API-et (grensesnittet viser fortsatt bare Admin redigering).
-- BEHOLDES: tabellen church_permissions med tildelingene (gir ingen tilgang uten funksjonene), alle profiler og all logg.
-- Slett tabellen bare etter egen beslutning: drop table public.church_permissions;
-- Fjern deretter raden 20261203120000 i supabase_migrations.schema_migrations hvis migreringen skal kunne kjøres på nytt.
begin;
drop trigger if exists memberships_church_permissions on public.memberships;
drop function if exists app.church_permissions_on_membership();
drop function if exists public.church_permission_set(uuid, uuid, text, boolean), public.church_permissions_list(uuid);
create or replace function public.church_settings_get(p_church uuid, p_scope text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.church_settings;
begin
  if app.current_user_id() is null or not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  select * into s from public.church_settings where church_id = p_church and scope = p_scope;
  if s.church_id is null then return null; end if;
  return jsonb_build_object('data', s.data, 'version', s.version, 'updated_at', s.updated_at,
    'updated_by_name', (select coalesce(u.full_name, u.email) from public.app_users u where u.id = s.updated_by),
    'can_admin', app.is_church_admin(p_church), 'admin_keys', to_jsonb(app.settings_admin_keys(p_scope)));
end $$;

-- Lagrer et nytt oppsett. p_version = versjonen klienten bygde på (0 = fantes ikke). Returnerer ny versjon.
create or replace function public.church_settings_save(p_church uuid, p_scope text, p_data jsonb, p_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); s public.church_settings; k text; v_new int; v_ref text;
begin
  if v_actor is null or not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p_scope is null or p_scope !~ '^[a-z][a-z0-9_-]{1,30}:[a-z0-9_-]{1,40}$' then raise exception 'Ugyldig område' using errcode = '22023'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 524288 then raise exception 'Ugyldig oppsett' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('settings:' || p_church::text || ':' || p_scope));
  select * into s from public.church_settings where church_id = p_church and scope = p_scope for update;
  if coalesce(s.version, 0) <> coalesce(p_version, -1) then
    raise exception 'Grunnoppsettet er endret av en annen bruker' using errcode = 'CH011'; end if;
  foreach k in array app.settings_admin_keys(p_scope) loop
    if (coalesce(s.data, '{}'::jsonb) -> k) is distinct from (p_data -> k) and not app.is_church_admin(p_church) then
      raise exception 'Bare Admin kan endre dette' using errcode = '42501'; end if;
  end loop;
  -- Bildereferanser må være menighetens egne felles filer (ikke private, ikke samarbeidskopier).
  for v_ref in select distinct m[1] from regexp_matches(p_data::text, 'ch:([0-9a-fA-F-]{36})', 'g') m loop
    if not exists (select 1 from public.files f where f.id = v_ref::uuid and f.church_id = p_church and f.visibility = 'church' and f.folder <> 'samarbeid') then
      raise exception 'Bildet tilhører ikke menigheten' using errcode = '42501'; end if;
  end loop;
  if s.church_id is null then
    insert into public.church_settings (church_id, scope, data, version, updated_by) values (p_church, p_scope, p_data, 1, v_actor);
    v_new := 1;
  else
    update public.church_settings set data = p_data, version = s.version + 1, updated_by = v_actor, updated_at = now()
      where church_id = p_church and scope = p_scope;
    v_new := s.version + 1;
  end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'settings.update', 'church_settings', p_scope, p_church, jsonb_build_object('scope', p_scope, 'version', v_new));
  return jsonb_build_object('version', v_new, 'updated_at', now());
end $$;
drop function if exists app.settings_can_write(uuid, text), app.has_church_permission(uuid, text);
commit;
select jsonb_build_object(
  'save_restored', (select pg_get_functiondef('public.church_settings_save(uuid, text, jsonb, integer)'::regprocedure) not like '%settings_can_write%'),
  'get_restored', (select pg_get_functiondef('public.church_settings_get(uuid, text)'::regprocedure) not like '%can_edit%'),
  'functions_left', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.proname in ('church_permission_set', 'church_permissions_list', 'settings_can_write', 'has_church_permission', 'church_permissions_on_membership')),
  'table_kept', to_regclass('public.church_permissions') is not null,
  'permissions_kept', (select count(*) from public.church_permissions),
  'brand_profiles_kept', (select count(*) from public.church_settings where scope = 'brand:profile')
) as rollback_brand;
