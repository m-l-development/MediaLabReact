-- Dropbox som valgfri integrasjon per bruker (L9, docs/dropbox.md).
--
-- Bare tillegg: én ny tabell og nye funksjoner. Ingen eksisterende tabell eller funksjon endres.
-- Hver bruker kobler til SIN EGEN Dropbox (app-mappe). Fornyelsestokenet lagres KRYPTERT av serveren (AES-256-GCM, nøkkelen
-- finnes bare i servermiljøet som DROPBOX_TOKEN_KEY) – databasen ser aldri klartekst. Tabellen har ingen rettigheter for
-- nettleseren (anon/authenticated); lagring, lesing og sletting av tokenet går bare via funksjoner for serverrollen.
-- Brukeren ser bare om hun er koblet til (dropbox_status), aldri tokenet.
-- Menighetsbrukeren (felleskonto) kan ikke kobles til Dropbox: kontoen brukes av flere personer.

create table if not exists public.dropbox_links (
  user_id uuid primary key references public.app_users (id) on delete cascade,
  account_id text not null check (account_id ~ '^dbid:[A-Za-z0-9_-]{10,80}$'),
  account_name text check (char_length(account_name) <= 120),
  refresh_enc text not null check (refresh_enc ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$' and char_length(refresh_enc) between 60 and 2100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Idempotent: kan kjøres på nytt (f.eks. etter en delvis manuell kjøring) uten feil og uten å endre data.
drop trigger if exists dropbox_links_touch on public.dropbox_links;
create trigger dropbox_links_touch before update on public.dropbox_links for each row execute function app.touch_updated_at();
alter table public.dropbox_links enable row level security;
revoke all on public.dropbox_links from public, anon, authenticated;

-- Brukeren bak et verifisert token (iss/sub fra serveren). Samme regler som app.current_user_id() (aktiv bruker, osv.).
-- Gir null for Menighetsbrukeren.
create or replace function app.dropbox_user(p_issuer text, p_subject text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if p_issuer is null or p_subject is null then return null; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('iss', p_issuer, 'sub', p_subject)::text, true);
  v := app.current_user_id();
  perform set_config('request.jwt.claims', '', true);
  if v is not null and exists (select 1 from public.parish_accounts p where p.user_id = v) then return null; end if;
  return v;
end $$;
revoke all on function app.dropbox_user(text, text) from public, anon, authenticated;

-- Lagrer (eller erstatter) koblingen. Bare serveren.
create or replace function public.dropbox_link_store(p_issuer text, p_subject text, p_account_id text, p_account_name text, p_refresh_enc text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := app.dropbox_user(p_issuer, p_subject);
begin
  if v is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  insert into public.dropbox_links (user_id, account_id, account_name, refresh_enc)
  values (v, p_account_id, left(p_account_name, 120), p_refresh_enc)
  on conflict (user_id) do update set account_id = excluded.account_id, account_name = excluded.account_name, refresh_enc = excluded.refresh_enc;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id) values (v, 'dropbox.connect', 'app_users', v::text);
end $$;

-- Henter den krypterte koblingen for serveren (null uten kobling).
create or replace function public.dropbox_link_get(p_issuer text, p_subject text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := app.dropbox_user(p_issuer, p_subject);
begin
  if v is null then return null; end if;
  return (select jsonb_build_object('account_id', l.account_id, 'account_name', l.account_name, 'refresh_enc', l.refresh_enc)
          from public.dropbox_links l where l.user_id = v);
end $$;

-- Sletter koblingen. true = det fantes en kobling.
create or replace function public.dropbox_link_delete(p_issuer text, p_subject text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v uuid := app.dropbox_user(p_issuer, p_subject); n int;
begin
  if v is null then return false; end if;
  delete from public.dropbox_links where user_id = v; get diagnostics n = row_count;
  if n > 0 then insert into public.audit_logs (actor_user_id, action, target_type, target_id) values (v, 'dropbox.disconnect', 'app_users', v::text); end if;
  return n > 0;
end $$;

-- For innlogget bruker: status uten hemmeligheter.
create or replace function public.dropbox_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when u.uid is null then jsonb_build_object('connected', false, 'allowed', false)
    else jsonb_build_object(
      'allowed', not exists (select 1 from public.parish_accounts p where p.user_id = u.uid),
      'connected', l.user_id is not null,
      'account_name', l.account_name,
      'since', l.created_at)
    end
  from (select app.current_user_id() as uid) u left join public.dropbox_links l on l.user_id = u.uid
$$;

revoke all on function public.dropbox_link_store(text, text, text, text, text), public.dropbox_link_get(text, text),
  public.dropbox_link_delete(text, text), public.dropbox_status() from public, anon, authenticated;
grant execute on function public.dropbox_status() to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  execute 'grant execute on function public.dropbox_link_store(text, text, text, text, text), public.dropbox_link_get(text, text), public.dropbox_link_delete(text, text) to service_role';
end if; end $$;
