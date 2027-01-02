-- Tilbakerulling av 20270102100000_mfa_admin_rules.sql og 20270102100100_mfa_admin_required.sql (bare etter egen godkjenning).
-- Setter funksjonene tilbake slik de var. Ingen data endres.
begin;
create or replace function app.mfa_reset_step(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when h.strict and m.pw_hash is distinct from app.parish_pw_hash(p_user) then 'blocked'
    when h.strict and not app.amr_has('password') and m.keep_session is distinct from coalesce(app.jwt_claims() ->> 'session_id', '') then 'password'
    when not app.mfa_ok() or not app.amr_has('totp', m.created_at) then 'enroll'
    else 'done' end
  from public.mfa_resets m cross join lateral (select m.high and app.role_rank(p_user) >= 2 as strict) h where m.user_id = p_user   -- har brukeren mistet rollen siden, gjelder det vanlige
$$;
create or replace function app.mfa_reset_mark(p_user uuid, p_keep uuid default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.mfa_resets (user_id, high, pw_hash, keep_session) values (p_user, app.role_rank(p_user) >= 2, app.parish_pw_hash(p_user), p_keep::text)
  on conflict (user_id) do update set high = excluded.high, pw_hash = excluded.pw_hash, keep_session = excluded.keep_session, created_at = now()
$$;
create or replace function public.mfa_recovery_state() returns text
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := app.current_user_id(); v_step text;
begin
  if v_user is null then return 'ok'; end if;
  v_step := app.mfa_reset_step(v_user);
  if v_step is null then return 'ok'; end if;
  if v_step <> 'done' then return v_step; end if;
  if not app.session_live() then return 'password'; end if;
  delete from public.mfa_resets where user_id = v_user;
  return 'ok';
end $$;
create or replace function app.mfa_reset_subject(p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); v_rank int; v_subject text;
begin
  if v_actor is null or p_user is null or p_user = v_actor then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  v_rank := app.role_rank(p_user);
  if not (app.is_developer()
    or (app.is_moderator() and v_rank < 2)
    or (v_rank = 0 and exists (select 1 from public.memberships m where m.user_id = p_user and m.status = 'active' and app.is_church_admin(m.church_id))))
  then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if exists (select 1 from public.parish_accounts p where p.user_id = p_user) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  select i.subject into v_subject from public.user_identities i where i.user_id = p_user and i.provider = app.jwt_claims() ->> 'iss';
  if v_subject is null then raise exception 'Ukjent bruker' using errcode = '22023'; end if;
  return v_subject;
end $$;
create or replace function public.mfa_reset_pending(p_user uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mfa_reset_subject(p_user);
  return exists (select 1 from public.mfa_resets m where m.user_id = p_user);
end $$;
create or replace function public.recovery_codes_replace(p_hashes text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id();
begin
  if v_actor is null or not app.is_developer() then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p_hashes is null or cardinality(p_hashes) <> 10 or (select count(distinct h) from unnest(p_hashes) h) <> 10 then raise exception 'Ugyldig' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('mfa.codes:' || v_actor, 0));
  delete from public.recovery_codes where user_id = v_actor;
  insert into public.recovery_codes (user_id, code_hash) select v_actor, h from unnest(p_hashes) h;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, meta) values (v_actor, 'mfa.codes_create', 'app_users', v_actor::text, '{}'::jsonb);
  perform app.notify(v_actor, 'message', 'Nye reservekoder er laget', 'De gamle reservekodene virker ikke lenger. Var det ikke deg, bytt passord med en gang og lag nye koder.', null, null);
end $$;
create or replace function public.recovery_codes_left() returns int
language sql stable security definer set search_path = '' as $$
  select case when app.is_developer() then (select count(*)::int from public.recovery_codes c where c.user_id = app.current_user_id() and c.used_at is null) end
$$;
create or replace function public.recovery_code_use(p_issuer text, p_subject text, p_hash text, p_keep uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  select u.id into v_user from public.user_identities i join public.app_users u on u.id = i.user_id and u.status = 'active' where i.provider = p_issuer and i.subject = p_subject;
  if v_user is null or app.role_rank(v_user) <> 3 then return false; end if;
  update public.recovery_codes set used_at = now() where user_id = v_user and code_hash = p_hash and used_at is null;
  if not found then return false; end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, meta) values (v_user, 'mfa.code_used', 'app_users', v_user::text, '{}'::jsonb);
  perform app.mfa_reset_mark(v_user, p_keep);
  perform app.parish_revoke_sessions(v_user, p_keep);
  return true;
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
create or replace function app.may_invite(p_actor uuid, p_role text, p_church uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users u where u.id = p_actor and u.status = 'active') and case
    when p_role in ('developer', 'moderator') then p_church is null and exists (
      select 1 from public.user_roles r where r.user_id = p_actor and r.role = 'developer' and r.church_id is null and r.revoked_at is null)
    when p_role = 'church_admin' then p_church is not null and exists (
      select 1 from public.user_roles r where r.user_id = p_actor and r.role in ('developer', 'moderator') and r.church_id is null and r.revoked_at is null)
    when p_role = 'user' then p_church is not null and (
      exists (select 1 from public.user_roles r where r.user_id = p_actor and r.role in ('developer', 'moderator') and r.church_id is null and r.revoked_at is null)
      or exists (select 1 from public.user_roles r join public.memberships m on m.user_id = r.user_id and m.church_id = r.church_id and m.status = 'active'
                 where r.user_id = p_actor and r.role = 'church_admin' and r.church_id = p_church and r.revoked_at is null))
    else false end
$$;
create or replace function public.can_upload(p_church uuid, p_folder text, p_private boolean, p_size bigint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin perform app.upload_check(app.current_user_id(), p_church, p_folder, p_private, p_size); return true; end $$;
create or replace function app.transfer_check(p_actor uuid, p_file uuid, p_link uuid) returns public.files
language plpgsql stable security definer set search_path = '' as $$
declare f public.files; l public.church_links; used bigint; quota bigint;
begin
  if p_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into f from public.files where id = p_file;
  if f.id is null then raise exception 'Fant ikke filen' using errcode = '22023'; end if;
  if f.visibility <> 'church' or f.folder = 'samarbeid' then raise exception 'Bare fellesfiler fra Delt mappe eller Faste kan overføres' using errcode = '42501'; end if;
  select * into l from public.church_links where id = p_link;
  if l.id is null or l.status <> 'active' then raise exception 'Fant ingen aktiv samarbeidsgruppe' using errcode = '22023'; end if;
  if not exists (select 1 from public.church_link_members m where m.link_id = p_link and m.church_id = f.church_id and m.status = 'active') then
    raise exception 'Menigheten er ikke med i samarbeidsgruppen' using errcode = '42501'; end if;
  if not app.church_service_ok(f.church_id) then raise exception 'Samarbeid er ikke tilgjengelig nå' using errcode = '42501'; end if;
  if f.folder = 'bilder' then
    if not app.is_member(f.church_id) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  elsif not app.is_church_admin(f.church_id) then raise exception 'Bare admin kan overføre fra Faste' using errcode = '42501';
  end if;
  if exists (select 1 from public.files where link_id = p_link and source_file_id = p_file) then
    raise exception 'Bildet ligger allerede i Samarbeidsfiler' using errcode = '23505'; end if;
  select coalesce(sum(file_size), 0) into used from public.files where church_id = f.church_id;
  select storage_quota_mb::bigint * 1048576 into quota from public.churches where id = f.church_id;
  if used + f.file_size > quota then raise exception 'Menighetens lagringskvote er brukt opp' using errcode = '54000'; end if;
  perform app.total_check(f.file_size);
  return f;
end $$;
create or replace function public.can_transfer(p_file uuid, p_link uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare f public.files;
begin
  f := app.transfer_check(app.current_user_id(), p_file, p_link);
  return jsonb_build_object('storage_key', f.storage_key, 'church_id', f.church_id, 'mime_type', f.mime_type, 'file_size', f.file_size, 'sha256', f.sha256);
end $$;
create or replace function public.revoke_invitation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); i public.invitations; ok boolean;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into i from public.invitations where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Fant ikke ventende invitasjon' using errcode = '22023'; end if;
  ok := coalesce(app.is_staff(), false)
     or coalesce(i.created_by is not null and i.created_by = v_actor, false)
     or coalesce(i.role = 'user' and i.church_id is not null and app.is_church_admin(i.church_id), false);
  if not ok then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  update public.invitations set status = 'revoked' where id = p_id;
end $$;
drop function if exists app.role_session_ok(), app.church_admin_row(uuid, uuid);
commit;
