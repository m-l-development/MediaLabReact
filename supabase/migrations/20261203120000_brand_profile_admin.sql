-- ConnectHub · Merkevareprofil (L3): bare Admin i menigheten kan endre profilen i church_settings (scope 'brand:profile').
-- Vanlig PostgreSQL. Bare tillegg, kan kjøres flere ganger (create or replace). Ingen tabeller, kolonner eller data endres.
--   - app.settings_admin_keys(text) får Admin-feltene for 'brand:profile': v, logo, colors, fonts, guide (hele profilen
--     slik appen lagrer den, web/src/domain/brand.ts). church_settings_save avviser da med 42501 når et medlem uten
--     Admin-rolle endrer ett av disse feltene (samme mekanisme som imgRules i Loop Studio, 20261016100000).
--   - Lesing er uendret: alle aktive medlemmer kan lese profilen (church_settings_get), og svaret viser admin_keys.
--   - Andre områder er uendret: 'loopstudio:*' har fortsatt bare imgRules, alle andre har ingen Admin-felt.
--   - Bare det eksakte området 'brand:profile' berøres (ikke andre 'brand:*'-områder).
-- Tilbakeføring: supabase/checks/rollback_20261203120000.sql (gjenoppretter funksjonen slik den var).

create or replace function app.settings_admin_keys(p_scope text) returns text[]
language sql immutable set search_path = '' as $$
  select case
    when p_scope = 'brand:profile' then array['v', 'logo', 'colors', 'fonts', 'guide']
    when split_part(p_scope, ':', 1) = 'loopstudio' then array['imgRules']
    else array[]::text[]
  end
$$;
revoke all on function app.settings_admin_keys(text) from public, anon, authenticated;
