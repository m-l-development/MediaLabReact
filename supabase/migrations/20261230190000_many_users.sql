-- MediaLab · Klar for mange samtidige brukere. Vanlig PostgreSQL. Ingen data endres eller slettes.
--
-- 1) Raskere tilgangskontroll. Reglene for hvem som ser hva er de SAMME som før. Før ble tilgangsfunksjonene kjørt på nytt
--    for hver rad (loggen med 50 000 hendelser tok over 20 sekunder, og databasen avbryter etter 8). Nå regnes brukerens
--    menigheter og roller ut én gang per spørring (app.my_churches(), app.my_admin_churches()), med de samme
--    grunnfunksjonene (app.is_member, app.is_church_admin). Grunnfunksjonene er skrevet i plpgsql, så databasen husker
--    planen mellom kallene; betingelsene er uendret.
-- 2) Indekser for loggen (nyeste først, og per bruker).
-- 3) church_settings_head: bare versjonsnummer og rettigheter, så åpne faner slipper å laste ned hele grunnoppsettet
--    (inntil 512 kB) hvert 30. sekund.
-- 4) Sletting mens andre bruker bildet: delete_file stopper også når bildet brukes i en loop på menighetens disk, og
--    lagring av grunnoppsett/loop låser bildene det viser til, så en samtidig sletting ikke kan gli imellom.
-- Tilbakeføring: supabase/checks/rollback_20261230190000.sql.

-- ---------- 1a) Grunnfunksjonene (samme betingelser, husket plan) ----------

create or replace function app.current_user_id() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c jsonb := app.jwt_claims();
begin
  return (
    select u.id
    from public.user_identities i
    join public.app_users u on u.id = i.user_id
    where i.provider = c ->> 'iss'
      and i.subject = c ->> 'sub'
      and u.status = 'active'
      and not exists (select 1 from public.parish_accounts p where p.user_id = u.id
                      and (p.status <> 'active' or app.parish_pw_due(p.pw_changed_at) or not app.parish_auth_ok(u.id))));
end $$;

create or replace function app.has_global_role(p_role text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.mfa_ok() then return false; end if;
  return exists (
    select 1 from public.user_roles r
    where r.user_id = (select app.current_user_id()) and r.role = p_role and r.church_id is null and r.revoked_at is null);
end $$;

create or replace function app.is_member(p_church uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := app.current_user_id();
begin
  return exists (
    select 1 from public.memberships m join public.churches c on c.id = m.church_id
    where m.user_id = v_me and m.church_id = p_church and m.status = 'active' and c.status = 'active')
    and not app.temp_membership_ended(v_me, p_church);
end $$;

create or replace function app.is_church_admin(p_church uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := app.current_user_id();
begin
  return exists (
    select 1 from public.user_roles r
    join public.memberships m on m.user_id = r.user_id and m.church_id = r.church_id and m.status = 'active'
    join public.churches c on c.id = r.church_id and c.status = 'active'
    where r.user_id = v_me and r.role = 'church_admin' and r.church_id = p_church
      and r.revoked_at is null and (r.expires_at is null or r.expires_at > now()));
end $$;

-- ---------- 1b) Brukerens menigheter, regnet ut én gang per spørring ----------

create or replace function app.my_churches() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.church_id), '{}'::uuid[]) from public.memberships m
  where m.user_id = (select app.current_user_id()) and m.status = 'active' and app.is_member(m.church_id)
$$;
create or replace function app.my_admin_churches() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct r.church_id), '{}'::uuid[]) from public.user_roles r
  where r.user_id = (select app.current_user_id()) and r.role = 'church_admin' and r.church_id is not null
    and r.revoked_at is null and app.is_church_admin(r.church_id)
$$;
-- Alle som er (eller har vært) knyttet til en menighet der innlogget er Admin (siste ledd i app.can_see_user).
create or replace function app.my_admin_people() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct m.user_id), '{}'::uuid[]) from public.memberships m
  where m.church_id = any ((select app.my_admin_churches())::uuid[])
$$;
revoke all on function app.my_churches(), app.my_admin_churches(), app.my_admin_people() from public, anon;
grant execute on function app.my_churches(), app.my_admin_churches(), app.my_admin_people() to authenticated;

-- ---------- 1c) Policyene: samme regler, men uten et funksjonskall per rad ----------

alter policy app_users_select on public.app_users using (
  id = (select app.current_user_id()) or (select app.is_staff()) or id = any ((select app.my_admin_people())::uuid[]));
alter policy app_users_update_self on public.app_users
  using (id = (select app.current_user_id())) with check (id = (select app.current_user_id()));
alter policy user_identities_select_own on public.user_identities using (user_id = (select app.current_user_id()));
alter policy churches_select on public.churches using (
  (select app.is_staff()) or id = any ((select app.my_churches())::uuid[]) or id = any ((select app.my_admin_churches())::uuid[]));
alter policy memberships_select on public.memberships using (
  user_id = (select app.current_user_id()) or (select app.is_staff()) or church_id = any ((select app.my_admin_churches())::uuid[]));
alter policy user_roles_select on public.user_roles using (
  user_id = (select app.current_user_id()) or (select app.is_staff()) or church_id = any ((select app.my_admin_churches())::uuid[]));
alter policy invitations_select on public.invitations using (
  (select app.is_staff()) or church_id = any ((select app.my_admin_churches())::uuid[]) or created_by = (select app.current_user_id()));
alter policy audit_logs_select on public.audit_logs using (
  (select app.is_staff()) or church_id = any ((select app.my_admin_churches())::uuid[]));
alter policy church_subscriptions_select on public.church_subscriptions using (
  (select app.is_staff()) or church_id = any ((select app.my_admin_churches())::uuid[]));
alter policy subscription_requests_select on public.subscription_requests using (
  (select app.is_staff()) or church_id = any ((select app.my_admin_churches())::uuid[]));
alter policy loop_disk_select_member on public.loop_disk using (church_id = any ((select app.my_churches())::uuid[]));
alter policy notifications_select_own on public.notifications using (user_id = (select app.current_user_id()));
-- Som app.can_see_file: private bare eieren, Samarbeidsfiler etter gruppereglene, ellers medlem eller Admin i menigheten.
alter policy files_select on public.files using (
  case
    when visibility = 'private' or folder = 'samarbeid' then app.can_see_file(church_id, folder, visibility, uploaded_by, link_id)
    else church_id = any ((select app.my_churches())::uuid[]) or church_id = any ((select app.my_admin_churches())::uuid[]) end);

-- Lenkene til bilder (inntil 100 om gangen): samme regler, regnet ut én gang.
create or replace function app.visible_file_keys(p_ids uuid[]) returns table (id uuid, storage_key text, mime_type text)
language sql stable security definer set search_path = '' as $$
  select f.id, f.storage_key, f.mime_type from public.files f
  where f.id = any (p_ids)
    and (case
           when f.visibility = 'private' or f.folder = 'samarbeid' then app.can_see_file(f.church_id, f.folder, f.visibility, f.uploaded_by, f.link_id)
           else f.church_id = any ((select app.my_churches())::uuid[]) or f.church_id = any ((select app.my_admin_churches())::uuid[]) end
         or exists (select 1 from public.churches c where c.logo_file_id = f.id and c.id = f.church_id
                    and (c.id = any ((select app.my_churches())::uuid[]) or c.id = any ((select app.my_admin_churches())::uuid[]) or (select app.is_staff()))))
$$;

-- ---------- 2) Indekser ----------
create index if not exists audit_logs_created_idx on public.audit_logs (created_at desc);
create index if not exists audit_logs_actor_idx on public.audit_logs (actor_user_id, created_at desc);

-- ---------- 3) Bare versjonen av grunnoppsettet ----------
-- Samme tilgang og samme rettighetsfelt som church_settings_get, uten innholdet. null = finnes ikke.
create or replace function public.church_settings_head(p_church uuid, p_scope text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_version int; v_at timestamptz; v_by uuid;
begin
  if app.current_user_id() is null or not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  select s.version, s.updated_at, s.updated_by into v_version, v_at, v_by from public.church_settings s where s.church_id = p_church and s.scope = p_scope;
  if v_version is null then return null; end if;
  return jsonb_build_object('version', v_version, 'updated_at', v_at,
    'updated_by_name', (select coalesce(u.full_name, u.email) from public.app_users u where u.id = v_by),
    'can_admin', app.is_church_admin(p_church), 'admin_keys', to_jsonb(app.settings_admin_keys(p_scope)),
    'can_edit', app.settings_can_write(p_church, p_scope));
end $$;
revoke all on function public.church_settings_head(uuid, text) from public, anon;
grant execute on function public.church_settings_head(uuid, text) to authenticated;

-- ---------- 4) Samtidig sletting og bruk av samme bilde ----------
-- Alle «ch:<id>» i teksten må være menighetens egne felles filer (som før), og radene låses til lagringen er ferdig, så
-- ingen kan slette bildet samtidig (delete_file venter, og ser deretter at bildet er i bruk).
create or replace function app.lock_church_refs(p_church uuid, p_text text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_ids uuid[]; n int;
begin
  select array_agg(distinct m[1]::uuid) into v_ids from regexp_matches(p_text, 'ch:([0-9a-fA-F-]{36})', 'g') m;
  if v_ids is null then return; end if;
  -- uvanlig plasserte bindestreker leses som samme id, men ville ikke blitt funnet av «i bruk»-kontrollen i delete_file
  if exists (select 1 from regexp_matches(p_text, 'ch:([0-9a-fA-F-]{36})', 'g') m where lower(m[1]) <> m[1]::uuid::text) then
    raise exception 'Ugyldig bildereferanse' using errcode = '22023'; end if;
  perform 1 from public.files f where f.id = any (v_ids) and f.church_id = p_church and f.visibility = 'church' and f.folder <> 'samarbeid'
    order by f.id for key share;
  get diagnostics n = row_count;
  if n <> cardinality(v_ids) then raise exception 'Bildet tilhører ikke menigheten' using errcode = '42501'; end if;
end $$;
revoke all on function app.lock_church_refs(uuid, text) from public, anon, authenticated;

-- Som i 20261203120000_brand_profile_designer.sql, men bildene låses (app.lock_church_refs).
CREATE OR REPLACE FUNCTION public.church_settings_save(p_church uuid, p_scope text, p_data jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.current_user_id(); s public.church_settings; k text; v_new int;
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
  perform app.lock_church_refs(p_church, p_data::text);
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

-- Som i 20261018130000_loop_shared_disk.sql, men bildene låses (app.lock_church_refs).
CREATE OR REPLACE FUNCTION public.loop_disk_save(p_church uuid, p_id uuid, p_name text, p_base text, p_data jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.current_user_id(); r public.loop_disk; v_id uuid; v_ver int; v_name text := btrim(coalesce(p_name, ''));
begin
  if v_actor is null or not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if length(v_name) < 1 or length(v_name) > 60 then raise exception 'Ugyldig navn' using errcode = '22023'; end if;
  if p_base is null or p_base not in ('week', 'sunday', 'youth', 'blank') then raise exception 'Ugyldig mal' using errcode = '22023'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 524288 then raise exception 'Ugyldig innhold' using errcode = '22023'; end if;
  -- video og musikk deles aldri; lokale filer (bare på én PC) kan ikke deles
  if p_data::text ~ '"(vid-|aud-|img-|blob:|data:)' then raise exception 'Video, musikk og lokale filer kan ikke deles' using errcode = '22023'; end if;
  perform app.lock_church_refs(p_church, p_data::text);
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

-- Som i 20261017100000_file_in_use.sql, men også bilder i menighetens disk (loop_disk) og i skyprosjekter
-- er «i bruk» (CH012).
-- Skyprosjekter: medieregisteret står i delene som "file":"<fil-id>". Tidligere versjoner og papirkurven (30 dager)
-- teller også, for de kan gjenopprettes. Personlige prosjekter uten menighet kan bruke bilder fra brukerens menigheter. Tabellene finnes bare der 20261203100000_cloud_projects.sql er kjørt; ellers er svaret nei.
create or replace function app.file_in_cloud_project(p_church uuid, p_file uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v boolean;
begin
  if to_regclass('public.cloud_projects') is null or to_regclass('public.cloud_project_parts') is null
     or to_regclass('public.cloud_project_versions') is null then return false; end if;
  execute $q$
    with p as (select id, doc from public.cloud_projects where (church_id = $1 or church_id is null)
      and (deleted_at is null or deleted_at >= now() - interval '30 days'))
    select exists (select 1 from p where strpos(p.doc::text, $2) > 0)
        or exists (select 1 from p join public.cloud_project_versions v on v.project_id = p.id where strpos(v.doc::text, $2) > 0)
        or exists (select 1 from p join public.cloud_project_parts x on x.project_id = p.id where strpos(x.data, $2) > 0)
  $q$ into v using p_church, p_file::text;
  return v;
end $$;
revoke all on function app.file_in_cloud_project(uuid, uuid) from public, anon, authenticated;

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
    or exists (select 1 from public.loop_disk l where l.church_id = f.church_id and position(('ch:' || f.id::text) in lower(l.data::text)) > 0)
    or exists (select 1 from public.churches c where c.logo_file_id = f.id)
    or app.file_in_cloud_project(f.church_id, f.id)) then
    raise exception 'Filen er i bruk' using errcode = 'CH012';
  end if;
  delete from public.files where id = p_id;
  return f.storage_key;
end $function$;
