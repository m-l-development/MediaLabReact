-- Tilbakeføring av 20261230190000_many_users.sql: funksjonene og policyene slik de var. Ingen data endres.
-- Kjør som én transaksjon: psql -1 -v ON_ERROR_STOP=1 -f …
CREATE OR REPLACE FUNCTION app.current_user_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select u.id
  from public.user_identities i
  join public.app_users u on u.id = i.user_id
  where i.provider = app.jwt_claims() ->> 'iss'
    and i.subject = app.jwt_claims() ->> 'sub'
    and u.status = 'active'
    and not exists (select 1 from public.parish_accounts p where p.user_id = u.id
                    and (p.status <> 'active' or app.parish_pw_due(p.pw_changed_at) or not app.parish_auth_ok(u.id)))
$function$;
CREATE OR REPLACE FUNCTION app.has_global_role(p_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app.mfa_ok() and exists (
    select 1 from public.user_roles r
    where r.user_id = app.current_user_id() and r.role = p_role and r.church_id is null and r.revoked_at is null)
$function$;
CREATE OR REPLACE FUNCTION app.is_member(p_church uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.memberships m join public.churches c on c.id = m.church_id
    where m.user_id = app.current_user_id() and m.church_id = p_church and m.status = 'active' and c.status = 'active')
    and not app.temp_membership_ended(app.current_user_id(), p_church)
$function$;
CREATE OR REPLACE FUNCTION app.is_church_admin(p_church uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.user_roles r
    join public.memberships m on m.user_id = r.user_id and m.church_id = r.church_id and m.status = 'active'
    join public.churches c on c.id = r.church_id and c.status = 'active'
    where r.user_id = app.current_user_id() and r.role = 'church_admin' and r.church_id = p_church
      and r.revoked_at is null and (r.expires_at is null or r.expires_at > now()))
$function$;
CREATE OR REPLACE FUNCTION app.visible_file_keys(p_ids uuid[])
 RETURNS TABLE(id uuid, storage_key text, mime_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select f.id, f.storage_key, f.mime_type from public.files f
  where f.id = any (p_ids)
    and (app.can_see_file(f.church_id, f.folder, f.visibility, f.uploaded_by, f.link_id)
         or exists (select 1 from public.churches c where c.logo_file_id = f.id and c.id = f.church_id
                    and (app.is_member(c.id) or app.is_church_admin(c.id) or app.is_staff())))
$function$;
CREATE OR REPLACE FUNCTION public.church_settings_save(p_church uuid, p_scope text, p_data jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;
CREATE OR REPLACE FUNCTION public.loop_disk_save(p_church uuid, p_id uuid, p_name text, p_base text, p_data jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.current_user_id(); r public.loop_disk; v_ref text; v_id uuid; v_ver int; v_name text := btrim(coalesce(p_name, ''));
begin
  if v_actor is null or not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if length(v_name) < 1 or length(v_name) > 60 then raise exception 'Ugyldig navn' using errcode = '22023'; end if;
  if p_base is null or p_base not in ('week', 'sunday', 'youth', 'blank') then raise exception 'Ugyldig mal' using errcode = '22023'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 524288 then raise exception 'Ugyldig innhold' using errcode = '22023'; end if;
  -- video og musikk deles aldri; lokale filer (bare på én PC) kan ikke deles
  if p_data::text ~ '"(vid-|aud-|img-|blob:|data:)' then raise exception 'Video, musikk og lokale filer kan ikke deles' using errcode = '22023'; end if;
  for v_ref in select distinct m[1] from regexp_matches(p_data::text, 'ch:([0-9a-fA-F-]{36})', 'g') m loop
    if not exists (select 1 from public.files f where f.id = v_ref::uuid and f.church_id = p_church and f.visibility = 'church' and f.folder <> 'samarbeid') then
      raise exception 'Bildet tilhører ikke menigheten' using errcode = '42501'; end if;
  end loop;
  perform pg_advisory_xact_lock(hashtext('loopdisk:' || p_church::text));
  if p_id is null then
    if (select count(*) from public.loop_disk where church_id = p_church) >= 30 then raise exception 'Menighetens disk er full (30)' using errcode = '54000'; end if;
    insert into public.loop_disk (church_id, name, base, data, created_by, updated_by) values (p_church, v_name, p_base, p_data, v_actor, v_actor)
      returning id, version into v_id, v_ver;
  else
    select * into r from public.loop_disk where id = p_id for update;
    if r.id is null or r.church_id <> p_church then raise exception 'Fant ikke loopen' using errcode = '22023'; end if;
    if r.version <> coalesce(p_version, -1) then raise exception 'Loopen er endret av en annen bruker' using errcode = 'CH011'; end if;
    update public.loop_disk set name = v_name, base = p_base, data = p_data, version = r.version + 1, updated_by = v_actor, updated_at = now()
      where id = p_id returning id, version into v_id, v_ver;
  end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'loopdisk.save', 'loop_disk', v_id::text, p_church, jsonb_build_object('version', v_ver, 'name', v_name));
  return jsonb_build_object('id', v_id, 'version', v_ver);
end $function$;
CREATE OR REPLACE FUNCTION public.delete_file(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.current_user_id(); f public.files; ok boolean;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into f from public.files where id = p_id for update;
  if not found then raise exception 'Fant ikke filen' using errcode = '22023'; end if;
  ok := case
    when f.visibility = 'private' then f.uploaded_by = v_actor and not app.removed_from(f.church_id)
    when f.folder = 'bilder' then (f.uploaded_by = v_actor and not app.removed_from(f.church_id)) or app.is_church_admin(f.church_id)
    when f.folder = 'samarbeid' then app.group_access(f.link_id) and app.group_member_ok(f.link_id, f.church_id)
      and (app.is_church_admin(f.church_id) or (f.link_upload and f.uploaded_by = v_actor and app.is_member(f.church_id)))
    else app.is_church_admin(f.church_id) end;    -- Faste
  if not coalesce(ok, false) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if f.visibility = 'church' and f.folder <> 'samarbeid' and (
       exists (select 1 from public.church_settings s where s.church_id = f.church_id and position(('ch:' || f.id::text) in lower(s.data::text)) > 0)
    or exists (select 1 from public.churches c where c.logo_file_id = f.id)) then
    raise exception 'Filen er i bruk i menighetens grunnoppsett eller som logo' using errcode = 'CH012';
  end if;
  delete from public.files where id = p_id;
  return f.storage_key;
end $function$;
alter policy app_users_update_self on public.app_users using ((id = app.current_user_id())) with check ((id = app.current_user_id()));
alter policy app_users_select on public.app_users using (app.can_see_user(id));
alter policy user_identities_select_own on public.user_identities using ((user_id = app.current_user_id()));
alter policy files_select on public.files using (app.can_see_file(church_id, folder, visibility, uploaded_by, link_id));
alter policy invitations_select on public.invitations using ((app.is_staff() OR ((church_id IS NOT NULL) AND app.is_church_admin(church_id)) OR (created_by = app.current_user_id())));
alter policy memberships_select on public.memberships using (((user_id = app.current_user_id()) OR app.is_church_admin(church_id) OR app.is_staff()));
alter policy audit_logs_select on public.audit_logs using ((app.is_staff() OR ((church_id IS NOT NULL) AND app.is_church_admin(church_id))));
alter policy church_subscriptions_select on public.church_subscriptions using ((app.is_church_admin(church_id) OR app.is_staff()));
alter policy subscription_requests_select on public.subscription_requests using ((app.is_church_admin(church_id) OR app.is_staff()));
alter policy churches_select on public.churches using ((app.is_member(id) OR app.is_church_admin(id) OR app.is_staff()));
alter policy notifications_select_own on public.notifications using ((user_id = app.current_user_id()));
alter policy user_roles_select on public.user_roles using (((user_id = app.current_user_id()) OR ((church_id IS NOT NULL) AND app.is_church_admin(church_id)) OR app.is_staff()));
alter policy loop_disk_select_member on public.loop_disk using (app.is_member(church_id));
drop function if exists public.church_settings_head(uuid, text);
drop function if exists app.lock_church_refs(uuid, text);
drop function if exists app.my_admin_people();
drop function if exists app.my_admin_churches();
drop function if exists app.my_churches();
drop index if exists public.audit_logs_created_idx;
drop index if exists public.audit_logs_actor_idx;
drop function if exists app.file_in_cloud_project(uuid, uuid);
