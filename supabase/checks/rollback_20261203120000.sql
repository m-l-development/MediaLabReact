-- ConnectHub · TILBAKEFØRING av 20261203120000_brand_profile_admin.sql (merkevareprofil bare for Admin, L3).
-- Kjøres bare ved behov, manuelt, etter egen godkjenning. Gjenoppretter app.settings_admin_keys nøyaktig slik den ble
-- definert i 20261016100000_church_settings.sql. Ingen data endres: lagrede profiler (church_settings, 'brand:profile')
-- beholdes. Etter tilbakeføringen kan igjen alle aktive medlemmer lagre profilen (grensesnittet viser den fortsatt bare
-- som redigerbar for Admin). Fjern deretter raden 20261203120000 i supabase_migrations.schema_migrations hvis
-- migreringen skal kunne kjøres på nytt.
begin;
create or replace function app.settings_admin_keys(p_scope text) returns text[]
language sql immutable set search_path = '' as $$
  select case split_part(p_scope, ':', 1) when 'loopstudio' then array['imgRules'] else array[]::text[] end
$$;
revoke all on function app.settings_admin_keys(text) from public, anon, authenticated;
commit;
select jsonb_build_object(
  'brand_admin_keys', (select to_jsonb(app.settings_admin_keys('brand:profile'))),        -- forventet []
  'loopstudio_admin_keys', (select to_jsonb(app.settings_admin_keys('loopstudio:week'))), -- forventet ["imgRules"]
  'brand_profiles_kept', (select count(*) from public.church_settings where scope = 'brand:profile')
) as rollback_brand;
