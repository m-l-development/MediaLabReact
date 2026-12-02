-- ConnectHub · Merkevareprofil: bare Admin eller «Designer» i menigheten kan endre den (L3). Vanlig PostgreSQL.
-- Pakke C i docs/migreringer-2026-12.md. Tilbakeføring: supabase/checks/rollback_20261203120000.sql.
--
--   - Ny tillatelse per menighet: «Designer» (brand_profile_edit) i en egen tabell, church_permissions. Den er ikke en rolle
--     i user_roles (der er church_admin én per menighet, og rollene styrer mye annet). Designer gir bare rett til å
--     opprette og endre merkevareprofilen i DEN menigheten, ingen andre Admin-rettigheter.
--   - Admin i menigheten (app.is_church_admin) gir og fjerner tillatelsen (church_permission_set). Designer kan ikke gi
--     den videre. Bare aktive medlemmer kan få den; Menighetsbrukeren (felleskonto) kan ikke få den.
--   - Tillatelsen virker bare mens brukeren er aktivt medlem (app.is_member). Når medlemskapet fjernes (status 'removed'
--     eller raden slettes), slettes tillatelsen og det loggføres. Midlertidig deaktivering beholder den (virker ikke imens).
--   - church_settings_save avviser ALL lagring i området 'brand:profile' (også tom profil og andre nøkler) fra andre enn
--     Admin og Designer i menigheten (42501). Andre områder er uendret (Faste bilder i Loop Studio er fortsatt bare Admin).
--   - church_settings_get viser i tillegg 'can_edit' (kan innlogget bruker lagre området). Lesing er uendret.
--   - Gi og fjerne loggføres i audit_logs ('church_permission.grant' / 'church_permission.revoke', mål = brukeren).
--
-- Endrer to eksisterende funksjoner (church_settings_save og church_settings_get, samme signatur, create or replace);
-- ellers bare tillegg. Ingen eksisterende rader endres. app.settings_admin_keys er uendret.

create table if not exists public.church_permissions (
  church_id uuid not null references public.churches (id) on delete cascade,
  user_id uuid not null references public.app_users (id) on delete cascade,
  permission text not null check (permission in ('brand_profile_edit')),
  granted_by uuid references public.app_users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (church_id, user_id, permission)
);
create index if not exists church_permissions_user_idx on public.church_permissions (user_id);
alter table public.church_permissions enable row level security;
revoke all on public.church_permissions from public, anon, authenticated;

-- Har innlogget bruker tillatelsen i menigheten (og er aktivt medlem der)?
create or replace function app.has_church_permission(p_church uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.current_user_id() is not null and app.is_member(p_church) and exists (
    select 1 from public.church_permissions p where p.church_id = p_church and p.user_id = app.current_user_id() and p.permission = p_permission)
$$;
revoke all on function app.has_church_permission(uuid, text) from public, anon, authenticated;

-- Kan innlogget bruker lagre området? 'brand:profile': Admin eller Designer i menigheten. Andre områder: alle medlemmer
-- (Admin-feltene i app.settings_admin_keys kontrolleres i tillegg, som før).
create or replace function app.settings_can_write(p_church uuid, p_scope text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_scope = 'brand:profile'
    then app.is_church_admin(p_church) or app.has_church_permission(p_church, 'brand_profile_edit')
    else true end
$$;
revoke all on function app.settings_can_write(uuid, text) from public, anon, authenticated;

-- Som i 20261016100000, med can_edit i svaret.
create or replace function public.church_settings_get(p_church uuid, p_scope text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.church_settings;
begin
  if app.current_user_id() is null or not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  select * into s from public.church_settings where church_id = p_church and scope = p_scope;
  if s.church_id is null then return null; end if;
  return jsonb_build_object('data', s.data, 'version', s.version, 'updated_at', s.updated_at,
    'updated_by_name', (select coalesce(u.full_name, u.email) from public.app_users u where u.id = s.updated_by),
    'can_admin', app.is_church_admin(p_church), 'admin_keys', to_jsonb(app.settings_admin_keys(p_scope)),
    'can_edit', app.settings_can_write(p_church, p_scope));
end $$;

-- Som i 20261016100000, med kontrollen av området (app.settings_can_write) før noe lagres.
create or replace function public.church_settings_save(p_church uuid, p_scope text, p_data jsonb, p_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); s public.church_settings; k text; v_new int; v_ref text;
begin
  if v_actor is null or not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p_scope is null or p_scope !~ '^[a-z][a-z0-9_-]{1,30}:[a-z0-9_-]{1,40}$' then raise exception 'Ugyldig område' using errcode = '22023'; end if;
  if not app.settings_can_write(p_church, p_scope) then raise exception 'Bare Admin eller Designer kan endre merkevareprofilen' using errcode = '42501'; end if;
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

-- Gi (p_on = true) eller fjerne (false) en tillatelse. Bare Admin i menigheten. → { user_id, permission, granted, changed }
create or replace function public.church_permission_set(p_church uuid, p_user uuid, p_permission text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); n int;
begin
  if v_actor is null or p_church is null or not app.is_church_admin(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p_permission is null or p_permission not in ('brand_profile_edit') or p_user is null or p_on is null then
    raise exception 'Ugyldig tillatelse' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('churchperm:' || p_church::text || ':' || p_user::text));
  if p_on then
    if not exists (select 1 from public.memberships m where m.user_id = p_user and m.church_id = p_church and m.status = 'active') then
      raise exception 'Bare aktive medlemmer kan få tillatelsen' using errcode = '22023'; end if;
    if exists (select 1 from public.parish_accounts a where a.user_id = p_user) then
      raise exception 'Menighetsbrukeren kan ikke få tillatelsen' using errcode = '22023'; end if;
    insert into public.church_permissions (church_id, user_id, permission, granted_by) values (p_church, p_user, p_permission, v_actor)
      on conflict do nothing;
  else
    delete from public.church_permissions where church_id = p_church and user_id = p_user and permission = p_permission;
  end if;
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
    values (v_actor, case when p_on then 'church_permission.grant' else 'church_permission.revoke' end, 'app_users', p_user::text, p_church,
      jsonb_build_object('permission', p_permission));
  end if;
  return jsonb_build_object('user_id', p_user, 'permission', p_permission, 'granted', p_on, 'changed', n > 0);
end $$;

-- Tillatelser innlogget bruker kan se: alle i menigheter der brukeren er Admin, alle for Developer/Moderator, og sine
-- egne. p_church null = alle synlige. → [{ church_id, user_id, permission, granted_at, granted_by_name }]
create or replace function public.church_permissions_list(p_church uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); v_staff boolean := app.is_staff();
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('church_id', p.church_id, 'user_id', p.user_id, 'permission', p.permission, 'granted_at', p.granted_at,
      'granted_by_name', (select coalesce(u.full_name, u.email) from public.app_users u where u.id = p.granted_by)) order by p.granted_at)
    from public.church_permissions p
    where (p_church is null or p.church_id = p_church)
      and (p.user_id = v_actor or v_staff or app.is_church_admin(p.church_id))), '[]'::jsonb);
end $$;

-- Fjernet medlemskap fjerner tillatelsene i menigheten (loggført). Deaktivering beholder dem.
create or replace function app.church_permissions_on_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'UPDATE' and (new.status is not distinct from old.status or new.status <> 'removed') then return null; end if;
  for r in delete from public.church_permissions where church_id = old.church_id and user_id = old.user_id returning permission loop
    insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
    values (app.current_user_id(), 'church_permission.revoke', 'app_users', old.user_id::text, old.church_id,
      jsonb_build_object('permission', r.permission, 'auto', 'membership_removed'));
  end loop;
  return null;
end $$;
revoke all on function app.church_permissions_on_membership() from public, anon, authenticated;
drop trigger if exists memberships_church_permissions on public.memberships;
create trigger memberships_church_permissions after update of status or delete on public.memberships
  for each row execute function app.church_permissions_on_membership();

revoke all on function public.church_permission_set(uuid, uuid, text, boolean), public.church_permissions_list(uuid) from public, anon;
grant execute on function public.church_permission_set(uuid, uuid, text, boolean), public.church_permissions_list(uuid) to authenticated;
