-- ConnectHub · TILBAKEFØRING av 20261203110000_dropbox_tokens.sql (Dropbox, L9). Kjøres bare ved behov, manuelt, etter
-- egen godkjenning. Ingen andre tabeller eller funksjoner berøres (migreringen endret ingen eksisterende).
--
-- VIKTIG FØR KJØRING: tabellen dropbox_links inneholder krypterte fornyelsestokener. Slettes tabellen, kan MediaLab ikke
-- lenger trekke tilbake tilgangen hos Dropbox. Anbefalt rekkefølge:
--   1) Fjern DROPBOX_APP_KEY i Vercel (funksjonen skjules; serveren svarer dropbox_not_configured).
--   2) Be brukerne trykke «Koble fra Dropbox» FØR nøkkelen fjernes, eller la dem fjerne appen selv under
--      dropbox.com → Innstillinger → Tilkoblede apper.
--   3) Kjør dette skriptet.
-- Kontroll før: select count(*) from public.dropbox_links;
begin;
-- (drop function fjerner også rettighetene; en egen revoke ville feilet ved ny kjøring når funksjonen alt er borte)
drop function if exists public.dropbox_status();
drop function if exists public.dropbox_link_delete(text, text);
drop function if exists public.dropbox_link_get(text, text);
drop function if exists public.dropbox_link_store(text, text, text, text, text);
drop function if exists app.dropbox_user(text, text);
drop table if exists public.dropbox_links;
-- Loggrader (audit_logs: dropbox.connect / dropbox.disconnect) beholdes.
commit;
-- Kontroll etter: select to_regclass('public.dropbox_links') is null as tabell_borte,
--   not exists (select 1 from pg_proc where proname like 'dropbox_%') as funksjoner_borte;
