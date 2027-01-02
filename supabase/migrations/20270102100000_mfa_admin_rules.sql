-- Totrinn for Admin, del 1 (kjøres FØR koden): hvem som kan nullstille, og reservekoder for alle roller med totrinn.
--   Totrinn gjelder Admin, Moderator og Developer. Vanlige brukere har det ikke.
--   Nullstille: Developer for alle andre, Moderator for Admin. Admin kan ikke lenger nullstille for noen.
--   (Har en vanlig bruker en app fra en rolle de hadde før, kan Developer og Moderator fjerne den.)
--   Reservekoder: Admin, Moderator og Developer har hver sine ti.
-- Del 2 (20270102100100_mfa_admin_required.sql) gjør totrinn påkrevd for Admin. Ingen rader endres.
-- Tilbakeføring: supabase/checks/rollback_20270102100000.sql.

-- Økten kan bruke rollene sine: totrinn er brukt, økten er ikke logget ut, og ingen nullstilling står ufullført.
create or replace function app.role_session_ok() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid;
begin
  if not app.mfa_ok() or not app.session_live() then return false; end if;
  v_me := app.current_user_id();
  return v_me is not null and not exists (select 1 from public.mfa_resets m where m.user_id = v_me and m.high and app.mfa_reset_step(v_me) <> 'done');
end $$;
revoke all on function app.role_session_ok() from public, anon, authenticated;

-- Som før, men de strenge kravene (uendret passord, så ny app) gjelder nå også Admin.
create or replace function app.mfa_reset_step(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when h.strict and m.pw_hash is distinct from app.parish_pw_hash(p_user) then 'blocked'
    when h.strict and not app.amr_has('password') and m.keep_session is distinct from coalesce(app.jwt_claims() ->> 'session_id', '') then 'password'
    when not app.mfa_ok() or not app.amr_has('totp', m.created_at) then 'enroll'
    else 'done' end
  from public.mfa_resets m cross join lateral (select m.high and app.role_rank(p_user) >= 1 as strict) h where m.user_id = p_user
$$;
create or replace function app.mfa_reset_mark(p_user uuid, p_keep uuid default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.mfa_resets (user_id, high, pw_hash, keep_session) values (p_user, app.role_rank(p_user) >= 1, app.parish_pw_hash(p_user), p_keep::text)
  on conflict (user_id) do update set high = excluded.high, pw_hash = excluded.pw_hash, keep_session = excluded.keep_session, created_at = now()
$$;

-- Som før, men en vanlig bruker skal ikke sette opp noe og går rett videre. Hadde brukeren en rolle da totrinn ble nullstilt
-- (high), beholdes merket, så kravene gjelder igjen hvis rollen gis tilbake: e-post alene er ikke nok da heller.
create or replace function public.mfa_recovery_state() returns text
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := app.current_user_id(); v_step text;
begin
  if v_user is null then return 'ok'; end if;
  v_step := app.mfa_reset_step(v_user);
  if v_step is null then return 'ok'; end if;
  if not app.session_live() then return 'password'; end if;
  if v_step <> 'done' and app.role_rank(v_user) > 0 then return v_step; end if;
  delete from public.mfa_resets m where m.user_id = v_user and (v_step = 'done' or not m.high);
  return 'ok';
end $$;

create or replace function app.mfa_reset_subject(p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); v_subject text;
begin
  if v_actor is null or p_user is null or p_user = v_actor then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if not (app.is_developer() or (app.is_moderator() and app.role_rank(p_user) < 2)) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if exists (select 1 from public.parish_accounts p where p.user_id = p_user) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  select i.subject into v_subject from public.user_identities i where i.user_id = p_user and i.provider = app.jwt_claims() ->> 'iss';
  if v_subject is null then raise exception 'Ukjent bruker' using errcode = '22023'; end if;
  return v_subject;
end $$;

-- Nullstilt, men ny app mangler (en vanlig bruker skal ikke ha noen ny).
create or replace function public.mfa_reset_pending(p_user uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mfa_reset_subject(p_user);
  return app.role_rank(p_user) > 0 and exists (select 1 from public.mfa_resets m where m.user_id = p_user);
end $$;

-- ---------- Reservekoder for Admin, Moderator og Developer ----------
create or replace function public.recovery_codes_replace(p_hashes text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id();
begin
  if v_actor is null or app.role_rank(v_actor) < 1 or not app.role_session_ok() then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p_hashes is null or cardinality(p_hashes) <> 10 or (select count(distinct h) from unnest(p_hashes) h) <> 10 then raise exception 'Ugyldig' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('mfa.codes:' || v_actor, 0));
  delete from public.recovery_codes where user_id = v_actor;
  insert into public.recovery_codes (user_id, code_hash) select v_actor, h from unnest(p_hashes) h;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, meta) values (v_actor, 'mfa.codes_create', 'app_users', v_actor::text, '{}'::jsonb);
  perform app.notify(v_actor, 'message', 'Nye reservekoder er laget', 'De gamle reservekodene virker ikke lenger. Var det ikke deg, bytt passord med en gang og lag nye koder.', null, null);
end $$;

-- Antall ubrukte koder (null uten rolle eller uten totrinn i økten).
create or replace function public.recovery_codes_left() returns int
language sql stable security definer set search_path = '' as $$
  select case when app.role_rank(app.current_user_id()) >= 1 and app.role_session_ok()
    then (select count(*)::int from public.recovery_codes c where c.user_id = app.current_user_id() and c.used_at is null) end
$$;

create or replace function public.recovery_code_use(p_issuer text, p_subject text, p_hash text, p_keep uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  select u.id into v_user from public.user_identities i join public.app_users u on u.id = i.user_id and u.status = 'active' where i.provider = p_issuer and i.subject = p_subject;
  if v_user is null or app.role_rank(v_user) < 1 then return false; end if;
  update public.recovery_codes set used_at = now() where user_id = v_user and code_hash = p_hash and used_at is null;
  if not found then return false; end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, meta) values (v_user, 'mfa.code_used', 'app_users', v_user::text, '{}'::jsonb);
  perform app.mfa_reset_mark(v_user, p_keep);
  perform app.parish_revoke_sessions(v_user, p_keep);
  return true;
end $$;
