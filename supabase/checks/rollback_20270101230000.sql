-- Tilbakerulling av 20270101230000_mfa_recovery.sql og 20270101230100_supabase_mfa_session.sql (bare etter egen godkjenning). Loggradene beholdes; utsendingsloggen kan ha
-- rader av typen mfa_reset, så de utvidede kontrollene på email_outbox blir stående (de slipper bare gjennom mer).
begin;
-- som i 20261230190000_many_users.sql
create or replace function app.has_global_role(p_role text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.mfa_ok() then return false; end if;
  return exists (
    select 1 from public.user_roles r
    where r.user_id = (select app.current_user_id()) and r.role = p_role and r.church_id is null and r.revoked_at is null);
end $$;
drop function if exists public.mfa_recovery_state(), app.mfa_reset_step(uuid), app.mfa_reset_mark(uuid, uuid), app.amr_has(text, timestamptz), app.session_live();
drop table if exists public.mfa_resets;
drop function if exists public.recovery_codes_replace(text[]), public.recovery_codes_left(), public.recovery_code_use(text, text, text, uuid), public.recovery_code_finish(text, text, uuid);
drop table if exists public.recovery_codes;
drop function if exists public.mfa_reset_finish(uuid), public.mfa_reset_start(uuid), public.mfa_reset_check(uuid), public.mfa_reset_pending(uuid), app.mfa_reset_subject(uuid), app.role_rank(uuid);
commit;
