-- Mistet autentiseringsapp: Admin og høyere roller kan nullstille totrinnsbekreftelsen for en bruker, som setter opp en ny
-- ved neste innlogging. Databasen avgjør alltid hvem som kan gjøre det (med brukerens eget token); serveren fjerner
-- faktoren hos innloggingsleverandøren. Ingen får tilgang av nullstillingen alene: passordet kreves fortsatt, og rollene
-- Developer og Moderator virker ikke før en ny app er satt opp (app.mfa_ok).
--   Developer: alle andre (også andre Developere).
--   Moderator: Admin og vanlige brukere.
--   Admin: vanlige brukere som er aktive medlemmer i egen menighet.
-- Ingen kan nullstille for seg selv, for noen med høyere rolle, eller for Menighetsbrukeren (den styres av Admin for seg).
-- Developer har ingen over seg og får i tillegg reservekoder (nederst).
-- Ingen eksisterende rader endres.

-- ---------- Tilgang for Developer og Moderator etter en nullstilling ----------
-- Merke per nullstilt konto til en ny app er satt opp. For Developer og Moderator (high) gir rollen ingenting før brukeren
-- har logget inn med det samme passordet som da totrinn ble fjernet (pw_hash), og deretter brukt en ny app. En innlogging med
-- lenke fra e-post, eller et passord byttet med en slik lenke, er ikke nok: e-post alene er dermed aldri nok. Har brukeren
-- glemt også passordet, nullstiller en administrator på nytt etter passordbyttet. keep_session = økten der en reservekode
-- ble brukt (koden erstatter passordet der).
create table public.mfa_resets (
  user_id uuid primary key references public.app_users (id) on delete cascade,
  high boolean not null,
  pw_hash text,
  keep_session text,
  created_at timestamptz not null default now()
);
alter table public.mfa_resets enable row level security;
revoke all on public.mfa_resets from public, anon, authenticated;

-- Høyeste aktive rolle: 3 = Developer, 2 = Moderator, 1 = Admin, 0 = bruker. Uavhengig av MFA (det gjelder hvem brukeren ER).
create or replace function app.role_rank(p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(max(case when r.church_id is null and r.role = 'developer' then 3 when r.church_id is null and r.role = 'moderator' then 2
                           when r.role = 'church_admin' then 1 else 0 end), 0)
  from public.user_roles r where r.user_id = p_user and r.revoked_at is null and (r.expires_at is null or r.expires_at > now())
$$;

-- Økten i tokenet finnes fortsatt. Leverandørdelen står i 20270101230100_supabase_mfa_session.sql; vanlig PostgreSQL godtar alt.
create or replace function app.session_live() returns boolean
language sql stable security definer set search_path = '' as $$ select true $$;
-- Innloggingsmåten i denne økten: brukt p_method, eventuelt ikke før p_since (tidspunktet står i tokenet, i hele sekunder).
create or replace function app.amr_has(p_method text, p_since timestamptz default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(app.jwt_claims()::jsonb -> 'amr') = 'array' then app.jwt_claims()::jsonb -> 'amr' else '[]'::jsonb end) e
    where e ->> 'method' = p_method and (p_since is null or (e ->> 'timestamp')::numeric >= floor(extract(epoch from p_since))))
$$;
-- Hva mangler for innlogget bruker? null = ikke nullstilt, 'blocked' = passordet er byttet, 'password' = økten kommer ikke fra
-- en innlogging med passord, 'enroll' = ny app er ikke brukt etter nullstillingen, 'done' = alt er på plass.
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
revoke all on function app.session_live(), app.amr_has(text, timestamptz), app.mfa_reset_step(uuid), app.mfa_reset_mark(uuid, uuid) from public, anon, authenticated;

-- Som før, og i tillegg: en utlogget økt (mistet mobil) mister Developer/Moderator-rettighetene med en gang, ikke først når
-- tokenet utløper.
create or replace function app.has_global_role(p_role text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid;
begin
  if not app.mfa_ok() then return false; end if;
  v_me := app.current_user_id();
  if not exists (select 1 from public.user_roles r where r.user_id = v_me and r.role = p_role and r.church_id is null and r.revoked_at is null) then return false; end if;
  return app.session_live() and not exists (select 1 from public.mfa_resets m where m.user_id = v_me and m.high and app.mfa_reset_step(v_me) <> 'done');
end $$;

-- Kalles ved innlogging og etter ny app. 'ok' = ingenting mangler (merket fjernes når nullstillingen er fullført), ellers
-- 'enroll', 'password' eller 'blocked' som over.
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
revoke all on function public.mfa_recovery_state() from public, anon;
grant execute on function public.mfa_recovery_state() to authenticated;

-- Kan innlogget bruker nullstille for p_user? Gir brukerens id hos innloggingsleverandøren, ellers «Ingen tilgang».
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

-- For visningen: bare rettighetskontroll.
create or replace function public.mfa_reset_check(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$ select app.mfa_reset_subject(p_user) $$;

-- Nullstilt, men ny app er ikke satt opp: da kan det nullstilles på nytt (nødvendig når også passordet er byttet).
create or replace function public.mfa_reset_pending(p_user uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mfa_reset_subject(p_user);
  return exists (select 1 from public.mfa_resets m where m.user_id = p_user);
end $$;

-- Nullstillingen: rettighetskontroll, logg, merke, varsel og utlogging overalt i én transaksjon, før serveren fjerner faktoren. Stopper
-- noe etterpå, er en mistet mobil altså alt logget ut. Høyst 20 per time per administrator.
create or replace function public.mfa_reset_start(p_user uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); v_subject text := app.mfa_reset_subject(p_user);
begin
  perform pg_advisory_xact_lock(hashtextextended('mfa.reset:' || v_actor, 0));
  if (select count(*) from public.audit_logs l where l.actor_user_id = v_actor and l.action = 'mfa.reset' and l.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'For mange nullstillinger' using errcode = '54000'; end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'mfa.reset', 'app_users', p_user::text,
          (select m.church_id from public.memberships m where m.user_id = p_user and m.status = 'active' and app.is_church_admin(m.church_id) limit 1), '{}'::jsonb);
  perform app.mfa_reset_mark(p_user);
  delete from public.recovery_codes where user_id = p_user;
  perform app.parish_revoke_sessions(p_user, null);
  perform app.notify(p_user, 'message', 'Totrinnsbekreftelsen din er nullstilt',
    'En administrator har nullstilt totrinnsbekreftelsen din, og du ble logget ut på alle enheter. Har du ikke bedt om dette, bytt passord med en gang og si fra til administratoren.', null, null);
  return v_subject;
end $$;

-- Bare serveren, etter at faktoren er fjernet: innlogginger gjort mens den ble fjernet, logges ut.
create or replace function public.mfa_reset_finish(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.parish_revoke_sessions(p_user, null);
end $$;

revoke all on function app.role_rank(uuid), app.mfa_reset_subject(uuid), public.mfa_reset_check(uuid), public.mfa_reset_pending(uuid), public.mfa_reset_start(uuid), public.mfa_reset_finish(uuid) from public, anon, authenticated;
grant execute on function public.mfa_reset_check(uuid), public.mfa_reset_pending(uuid), public.mfa_reset_start(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'grant execute on function public.mfa_reset_finish(uuid) to service_role'; end if;
end $$;

-- ---------- Reservekoder (bare Developer) ----------
-- Øverste rolle har ingen over seg som kan nullstille. En Developer lager derfor ti engangskoder mens totrinn virker, og kan
-- bruke passord + én kode til å fjerne den tapte appen og sette opp en ny. Koden gir aldri aal2 eller tilgang av seg selv.
-- Bare SHA-256 av kodene lagres (80 tilfeldige biter per kode, blandet med brukerens id). Ingen leser tabellen direkte.
create table public.recovery_codes (
  user_id uuid not null references public.app_users (id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  used_at timestamptz,
  primary key (user_id, code_hash)
);
alter table public.recovery_codes enable row level security;
revoke all on public.recovery_codes from public, anon, authenticated;

-- Nye koder (Developer med totrinn i økten). De gamle slutter å virke. Brukeren varsles, så uventede koder oppdages.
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

-- Antall ubrukte koder (null for andre enn Developer med totrinn i økten).
create or replace function public.recovery_codes_left() returns int
language sql stable security definer set search_path = '' as $$
  select case when app.is_developer() then (select count(*)::int from public.recovery_codes c where c.user_id = app.current_user_id() and c.used_at is null) end
$$;

-- Bare serveren (etter kontroll av token og antall forsøk): bruker opp koden og logger ut alle andre økter. false = feil kode, brukt kode eller ikke Developer.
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

-- Bare serveren, etter at faktoren er fjernet: alle andre økter logges ut, og brukeren varsles.
create or replace function public.recovery_code_finish(p_issuer text, p_subject text, p_keep uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := (select i.user_id from public.user_identities i where i.provider = p_issuer and i.subject = p_subject);
begin
  perform app.parish_revoke_sessions(v_user, p_keep);
  perform app.notify(v_user, 'message', 'En reservekode er brukt', 'Den gamle autentiseringsappen er fjernet fra kontoen, og andre enheter er logget ut. Var det ikke deg, bytt passord med en gang.', null, null);
end $$;

revoke all on function public.recovery_codes_replace(text[]), public.recovery_codes_left(), public.recovery_code_use(text, text, text, uuid), public.recovery_code_finish(text, text, uuid) from public, anon, authenticated;
grant execute on function public.recovery_codes_replace(text[]), public.recovery_codes_left() to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.recovery_code_use(text, text, text, uuid), public.recovery_code_finish(text, text, uuid) to service_role'; end if;
end $$;

-- Utsendingsloggen godtar de nye sikkerhetsmeldingene (fast tekst i koden, kan ikke redigeres i Mail-fanen).
alter table public.email_outbox drop constraint email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check check (kind in ('invite', 'recovery', 'test', 'request_received', 'request_notify', 'mfa_reset', 'mfa_code_used', 'mfa_codes_new'));
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template is null or template in ('welcome', 'password', 'request_received', 'request_notify', 'mfa_reset', 'mfa_code_used', 'mfa_codes_new'));
