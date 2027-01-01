-- Mistet autentiseringsapp · SUPABASE-SPESIFIKT (leser auth.sessions). Den leverandørnøytrale delen står i
-- 20270101230000_mfa_recovery.sql; ved bytte av innloggingsleverandør skrives denne om.
-- Uten session_id i kravene (serverens egne kall) er det ingen økt å kontrollere.
create or replace function app.session_live() returns boolean
language sql stable security definer set search_path = '' as $$
  select nullif(app.jwt_claims() ->> 'session_id', '') is null
    or exists (select 1 from auth.sessions s where s.id = (app.jwt_claims() ->> 'session_id')::uuid and (s.not_after is null or s.not_after > now()))
$$;
revoke all on function app.session_live() from public, anon, authenticated;
