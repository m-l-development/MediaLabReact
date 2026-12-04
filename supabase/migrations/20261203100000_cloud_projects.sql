-- MediaLab · Skyprosjekter, deling og versjonshistorikk (fase 2, L7; endret i bølge 2 S5, plan-sky §7).
-- Prosjektdata (JSON, ikke originalfiler) som kan åpnes fra alle enheter. Menighetsbrukeren (felleskonto) er et vanlig
-- aktivt medlem her (kan eie, få roller og dele).
--
-- Bare tillegg: fire nye tabeller, nye funksjoner og én ny utløser på memberships. Ingen eksisterende tabell, kolonne,
-- rad, regel, utløser eller funksjon endres. Leverandørnøytral (kjøres også i PGlite).
-- Tilbakeføring: supabase/checks/rollback_20261203100000.sql (fjerner funksjonene og utløseren, beholder tabellene).
--
-- Skjelett (doc) ≤ 1 MB, del ≤ 1 MB, logisk prosjekt ≤ 16 MB (CH051). Innholdsadresserte deler (cloud_project_parts):
--   hash = sha256 av delens tekst (UTF-8, heks), kontrolleres av serveren; en del endres aldri (on conflict do nothing).
--   Skjelettet lister alle delene det bruker i doc.parts; mangler noen, avvises lagringen med CH058 og listen.
--   Deler som verken prosjektet eller noen versjon bruker, slettes i samme transaksjon (ingen foreldreløse deler).
-- Kvoter: per bruker 25 MB (CH054; CH057 når en annen enn eieren lagrer), per menighet 60 MB delt (CH055),
-- vern mot databasestørrelse 420 MB (CH056). Ingen stille sletting: papirkurven ryddes etter 30 dager.
-- Tilgang: eier, personlige roller (cloud_project_members), hele menigheten (shared + share_role), Admin (delte).
-- Krever migrering C (app.has_church_permission) – kjøres etter C (beslutning B-25: C → B → frontend → endret A,
-- med `db push --include-all` fordi A har lavere versjonsnummer). Filen kan likevel opprettes uten C (rollegruppen
-- «Designere» gir da en tydelig feil og ingen tilgang), så verktøy som kjører migreringene i nummerrekkefølge virker.
--
-- Andre grenser: 200 prosjekter per bruker (CH052); automatiske versjoner høyst én per 10 minutter og de 20 nyeste
-- beholdes; navngitte versjoner ≤ 50 per prosjekt (CH053); beskyttede versjoner (keep) ≤ 30 per prosjekt (CH059) og
-- teller ikke i de to andre grensene. Lagring mot en eldre versjon avvises (CH050), så en eldre kopi aldri overskriver
-- en nyere. Feilkodene i nettleseren: web/src/services/errors.ts; på serveren: media-lab/server/lib/http.js.
--
-- Roller (app.cloud_role): 'owner' | 'editor' | 'viewer' | 'admin' | null.
--   Lese/kopiere: alle roller. Endre innhold, lage versjoner, gjenopprette: owner, editor.
--   Dele og endre tilgang: owner (Admin kan bare trekke tilbake). Slette (papirkurv): owner, Admin for delte.
--   Alle unntatt eieren krever aktivt medlemskap i prosjektets menighet (app.is_member, også midlertidig medlemskap).
--   B-16: hele menigheten får bare «Kan se»; navngitte personer (og rollegrupper) kan få «Kan redigere».

create table if not exists public.cloud_projects (
  id uuid primary key default gen_random_uuid(),
  church_id uuid references public.churches (id) on delete cascade,
  owner uuid not null references public.app_users (id) on delete cascade,
  tool text not null check (tool in ('photo-design', 'thumbnail-studio', 'campaign-studio')),
  name text not null check (char_length(name) between 1 and 120),
  folder text check (folder is null or char_length(folder) between 1 and 120),
  shared boolean not null default false,
  share_role text not null default 'viewer' check (share_role in ('viewer', 'editor')),
  doc jsonb not null check (jsonb_typeof(doc) = 'object' and octet_length(doc::text) <= 1048576),
  doc_bytes int not null default 0,
  parts_bytes bigint not null default 0,          -- sum av unike deler prosjektet (med versjoner) bruker
  version int not null default 1,
  updated_by uuid references public.app_users (id) on delete set null,
  deleted_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (not shared or church_id is not null)
);
create index if not exists cloud_projects_owner_idx on public.cloud_projects (owner, tool, updated_at desc) where deleted_at is null;
create index if not exists cloud_projects_church_idx on public.cloud_projects (church_id, tool, updated_at desc) where shared and deleted_at is null;
-- alle levende prosjekter i en menighet (lister for medlemmer med personlig rolle, rollegruppe eller Admin)
create index if not exists cloud_projects_church_live_idx on public.cloud_projects (church_id) where deleted_at is null;

create table if not exists public.cloud_project_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.cloud_projects (id) on delete cascade,
  version int not null,
  kind text not null check (kind in ('auto', 'manual')),
  keep boolean not null default false,            -- beskyttet: «Før gjenoppretting», valgt bort i konflikt
  name text check (name is null or char_length(name) between 1 and 120),
  doc jsonb not null check (jsonb_typeof(doc) = 'object' and octet_length(doc::text) <= 1048576),   -- skjelettet; delene ligger i cloud_project_parts
  doc_bytes int not null default 0,
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cloud_project_versions_idx on public.cloud_project_versions (project_id, kind, created_at desc);

create table if not exists public.cloud_project_parts (
  project_id uuid not null references public.cloud_projects (id) on delete cascade,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  data text not null check (octet_length(data) <= 1048576),
  bytes int not null,
  created_at timestamptz not null default now(),
  primary key (project_id, hash)
);

create table if not exists public.cloud_project_members (
  project_id uuid not null references public.cloud_projects (id) on delete cascade,
  user_id uuid references public.app_users (id) on delete cascade,
  principal text check (principal in ('role:church_admin', 'perm:brand_profile_edit')),
  role text not null check (role in ('viewer', 'editor')),
  added_by uuid references public.app_users (id) on delete set null,
  added_at timestamptz not null default now(),
  check ((user_id is null) <> (principal is null))
);
create unique index if not exists cloud_project_members_uniq on public.cloud_project_members (project_id, coalesce(user_id::text, principal));
create index if not exists cloud_project_members_user_idx on public.cloud_project_members (user_id);

-- Ingen direkte tilgang (RLS uten policyer): alt går gjennom funksjonene under.
alter table public.cloud_projects enable row level security;
alter table public.cloud_project_versions enable row level security;
alter table public.cloud_project_parts enable row level security;
alter table public.cloud_project_members enable row level security;
revoke all on public.cloud_projects, public.cloud_project_versions, public.cloud_project_parts, public.cloud_project_members
  from public, anon, authenticated;

-- ---------- Hjelpere (kan ikke kalles av klienter) ----------

-- Tillatelse fra migrering C uten hard avhengighet når filen opprettes: kallet tolkes først når det nås, og bare når C finnes.
create or replace function app.cloud_has_perm(p_church uuid, p_perm text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regprocedure('app.has_church_permission(uuid,text)') is null then return false; end if;
  return coalesce(app.has_church_permission(p_church, p_perm), false);
end $$;

-- Delt med noen i menigheten (hele menigheten eller personer/rollegrupper)? Da teller prosjektet i menighetens kvote.
create or replace function app.cloud_shared(p public.cloud_projects) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p.shared, false) or exists (select 1 from public.cloud_project_members m where m.project_id = p.id)
$$;

-- Rolle for innlogget bruker: 'owner' | 'editor' | 'viewer' | 'admin' | null. Høyeste rolle vinner (editor > viewer).
create or replace function app.cloud_role(p public.cloud_projects) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := app.current_user_id(); v_view boolean := false; r record;
begin
  if p.id is null or p.deleted_at is not null or v_me is null then return null; end if;
  if p.owner = v_me then return 'owner'; end if;
  if p.church_id is null or not app.is_member(p.church_id) then return null; end if;
  for r in select m.user_id, m.principal, m.role from public.cloud_project_members m where m.project_id = p.id loop
    if r.user_id = v_me
       or (r.principal = 'role:church_admin' and app.is_church_admin(p.church_id))
       or (r.principal = 'perm:brand_profile_edit' and app.cloud_has_perm(p.church_id, 'brand_profile_edit')) then
      if r.role = 'editor' then return 'editor'; end if;
      v_view := true;
    end if;
  end loop;
  if p.shared then
    if p.share_role = 'editor' then return 'editor'; end if;
    v_view := true;
  end if;
  if v_view then return 'viewer'; end if;
  if app.is_church_admin(p.church_id) and app.cloud_shared(p) then return 'admin'; end if;
  return null;
end $$;

create or replace function app.cloud_can_read(p public.cloud_projects) returns boolean
language sql stable security definer set search_path = '' as $$ select app.cloud_role(p) is not null $$;
create or replace function app.cloud_can_write(p public.cloud_projects) returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(app.cloud_role(p) in ('owner', 'editor'), false) $$;

-- Prosjektet uten innholdet (lister, papirkurv).
create or replace function app.cloud_meta(p public.cloud_projects) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'church_id', p.church_id, 'owner', p.owner, 'owner_name', app.member_label(p.owner),
    'mine', p.owner = app.current_user_id(),
    'role', case when p.owner = app.current_user_id() then 'owner' else app.cloud_role(p) end,
    'tool', p.tool, 'name', p.name, 'folder', p.folder, 'shared', p.shared, 'share_role', p.share_role,
    'member_count', (select count(*) from public.cloud_project_members m where m.project_id = p.id),
    'doc_bytes', p.doc_bytes, 'parts_bytes', p.parts_bytes, 'version', p.version, 'created_at', p.created_at, 'updated_at', p.updated_at,
    'updated_by_name', case when p.updated_by is null then null else app.member_label(p.updated_by) end,
    'deleted_at', p.deleted_at, 'deleted_by_name', case when p.deleted_by is null then null else app.member_label(p.deleted_by) end,
    'purge_at', p.deleted_at + interval '30 days')
$$;

-- Grensene i byte. Endres bare med en ny, liten migrering (create or replace); testene overstyrer dem i transaksjonen.
create or replace function app.cloud_limits() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('user_bytes', 26214400, 'church_bytes', 62914560, 'db_soft_bytes', 440401920,
    'project_bytes', 16777216, 'keep_versions', 30)
$$;

-- Faktisk databasestørrelse (vernet, CH056). Egen funksjon så testene kan overstyre den (PGlite).
create or replace function app.cloud_db_bytes() returns bigint
language sql stable security definer set search_path = '' as $$ select pg_database_size(current_database()) $$;

-- Forbruk: brukerens prosjekter (også i papirkurven) med deler og versjoner / menighetens delte (levende) prosjekter.
-- Delene telles én gang per prosjekt (parts_bytes), versjonene bare med skjelettet.
create or replace function app.cloud_bytes_user(p_owner uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(p.doc_bytes + p.parts_bytes) from public.cloud_projects p where p.owner = p_owner), 0)
       + coalesce((select sum(v.doc_bytes) from public.cloud_project_versions v join public.cloud_projects p on p.id = v.project_id where p.owner = p_owner), 0)
$$;
create or replace function app.cloud_bytes_church(p_church uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(p.doc_bytes + p.parts_bytes) from public.cloud_projects p
                    where p.church_id = p_church and p.deleted_at is null and app.cloud_shared(p)), 0)
       + coalesce((select sum(v.doc_bytes) from public.cloud_project_versions v join public.cloud_projects p on p.id = v.project_id
                    where p.church_id = p_church and p.deleted_at is null and app.cloud_shared(p)), 0)
$$;
-- Hele prosjektet: skjelett + deler + versjonsskjeletter.
create or replace function app.cloud_project_bytes(p_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.doc_bytes + p.parts_bytes from public.cloud_projects p where p.id = p_id), 0)
       + coalesce((select sum(v.doc_bytes) from public.cloud_project_versions v where v.project_id = p_id), 0)
$$;

-- Avviser en økning som går over en kvote. p_user_add: ny plass for eieren; p_church/p_church_add: ny plass i menighetens
-- delte prosjekter; p_actor: den som lagrer (CH057 når det ikke er eieren). Lås per eier og per menighet (alltid i den
-- rekkefølgen), så samtidige lagringer ikke passerer grensen sammen. Ingen global lås: vernet leser databasestørrelsen.
create or replace function app.cloud_quota_check(p_owner uuid, p_user_add bigint, p_church uuid, p_church_add bigint, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l jsonb := app.cloud_limits();
begin
  if coalesce(p_user_add, 0) > 0 then
    perform pg_advisory_xact_lock(hashtext('cloudquota:' || p_owner::text));
    if app.cloud_bytes_user(p_owner) + p_user_add > (l ->> 'user_bytes')::bigint then
      if p_actor is distinct from p_owner then
        raise exception 'Eierens skykvote er full' using errcode = 'CH057'; end if;
      raise exception 'Skyprosjektene dine har nådd grensen (papirkurven teller med)' using errcode = 'CH054';
    end if;
    if app.cloud_db_bytes() + p_user_add > (l ->> 'db_soft_bytes')::bigint then
      raise exception 'Skylagringen for prosjekter er full' using errcode = 'CH056'; end if;
  end if;
  if p_church is not null and coalesce(p_church_add, 0) > 0 then
    perform pg_advisory_xact_lock(hashtext('cloudquota:church:' || p_church::text));
    if app.cloud_bytes_church(p_church) + p_church_add > (l ->> 'church_bytes')::bigint then
      raise exception 'Menighetens delte skyprosjekter har nådd grensen' using errcode = 'CH055'; end if;
  end if;
end $$;

-- Plassen delene vil ta etter en endring: delene som finnes + nye deler (p_in), men bare de som brukes av p_keep (hash-liste)
-- eller av en versjon av prosjektet.
create or replace function app.cloud_parts_after(p_id uuid, p_keep jsonb, p_in jsonb) returns bigint
language sql stable security definer set search_path = '' as $$
  with have as (select x.hash, x.bytes::bigint as bytes from public.cloud_project_parts x where x.project_id = p_id),
  incoming as (select distinct on (e ->> 'h') e ->> 'h' as hash, octet_length(e ->> 'd')::bigint as bytes
               from jsonb_array_elements(coalesce(p_in, '[]'::jsonb)) e),
  allp as (select h.hash, h.bytes from have h
           union all select i.hash, i.bytes from incoming i where not exists (select 1 from have h where h.hash = i.hash))
  select coalesce(sum(a.bytes), 0)::bigint from allp a
  where coalesce(p_keep, '[]'::jsonb) ? a.hash
     or exists (select 1 from public.cloud_project_versions v where v.project_id = p_id and v.doc -> 'parts' ? a.hash)
$$;

-- Sletter deler som verken prosjektet eller noen versjon bruker, og oppdaterer parts_bytes. → ny parts_bytes
create or replace function app.cloud_parts_gc(p_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  delete from public.cloud_project_parts x where x.project_id = p_id
    and not exists (select 1 from public.cloud_projects p where p.id = p_id and p.doc -> 'parts' ? x.hash)
    and not exists (select 1 from public.cloud_project_versions v where v.project_id = p_id and v.doc -> 'parts' ? x.hash);
  select coalesce(sum(bytes), 0) into v from public.cloud_project_parts where project_id = p_id;
  update public.cloud_projects set parts_bytes = v where id = p_id and parts_bytes is distinct from v;
  return v;
end $$;

-- ch:-referanser må være felles filer i prosjektets menighet (som church_settings_save); personlige prosjekter (p_church
-- null): felles filer i menigheter der innlogget bruker er aktivt medlem.
create or replace function app.cloud_check_refs(p_church uuid, p_text text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_ref text;
begin
  for v_ref in select distinct m[1] from regexp_matches(coalesce(p_text, ''), 'ch:([0-9a-fA-F-]{36})', 'g') m loop
    if not exists (select 1 from public.files f where f.id = v_ref::uuid and f.visibility = 'church' and f.folder <> 'samarbeid'
        and (case when p_church is null then app.is_member(f.church_id) else f.church_id = p_church end)) then
      raise exception 'Bildet tilhører ikke menigheten' using errcode = '42501'; end if;
  end loop;
end $$;

-- Tilgangslisten (uten e-post).
create or replace function app.cloud_members_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'principal', m.principal,
      'name', case when m.user_id is null then null else app.member_label(m.user_id) end,
      'role', m.role, 'added_at', m.added_at) order by m.added_at, m.user_id), '[]'::jsonb)
  from public.cloud_project_members m where m.project_id = p_id
$$;

revoke all on function app.cloud_has_perm(uuid, text), app.cloud_shared(public.cloud_projects), app.cloud_role(public.cloud_projects),
  app.cloud_can_read(public.cloud_projects), app.cloud_can_write(public.cloud_projects), app.cloud_meta(public.cloud_projects),
  app.cloud_limits(), app.cloud_db_bytes(), app.cloud_bytes_user(uuid), app.cloud_bytes_church(uuid), app.cloud_project_bytes(uuid),
  app.cloud_quota_check(uuid, bigint, uuid, bigint, uuid), app.cloud_parts_after(uuid, jsonb, jsonb), app.cloud_parts_gc(uuid),
  app.cloud_check_refs(uuid, text), app.cloud_members_json(uuid) from public, anon, authenticated;

-- ---------- Lister og lesing ----------

-- Egne prosjekter og prosjekter du har en rolle i (uten innholdet), nyeste først. p_tool null gir alle verktøy.
-- p_trash: eierens papirkurv (myk-slettede, ryddes 30 dager etter sletting).
create or replace function public.cloud_project_list(p_tool text, p_trash boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id();
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if coalesce(p_trash, false) then
    return coalesce((
      select jsonb_agg(app.cloud_meta(p) order by p.deleted_at desc)
      from public.cloud_projects p
      where p.owner = v_actor and p.deleted_at is not null and (p_tool is null or p.tool = p_tool)), '[]'::jsonb);
  end if;
  return coalesce((
    select jsonb_agg(app.cloud_meta(p) order by p.updated_at desc)
    from public.cloud_projects p
    where p.deleted_at is null and (p_tool is null or p.tool = p_tool)
      and (p.owner = v_actor
        or (p.church_id in (select m.church_id from public.memberships m where m.user_id = v_actor and m.status = 'active')
            and app.cloud_role(p) is not null))), '[]'::jsonb);
end $$;

-- Ett prosjekt med skjelettet og hash-listen. Innholdet i delene hentes med cloud_project_parts_get.
-- Finnes ikke / ingen tilgang gir samme feil (42501), så ingenting røpes.
create or replace function public.cloud_project_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.cloud_projects;
begin
  select * into p from public.cloud_projects where id = p_id;
  if app.cloud_role(p) is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return app.cloud_meta(p) || jsonb_build_object('doc', p.doc, 'parts', coalesce(p.doc -> 'parts', '[]'::jsonb));
end $$;

-- Innholdet i deler (også deler som bare versjoner bruker). Høyst 2000 hash per kall og ≤ 4 MB i svaret.
-- → { parts: { <hash>: <tekst> }, rest: [hash som ikke fikk plass – hent dem i et nytt kall], missing: [ukjente hash] }
create or replace function public.cloud_project_parts_get(p_id uuid, p_hashes text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.cloud_projects; r record; v_parts jsonb := '{}'::jsonb; v_rest jsonb := '[]'::jsonb; v_size bigint := 0;
begin
  if app.current_user_id() is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id;
  if app.cloud_role(p) is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p_hashes is null or cardinality(p_hashes) > 2000 then raise exception 'Ugyldig liste' using errcode = '22023'; end if;
  for r in select x.hash, x.data, x.bytes from public.cloud_project_parts x
           where x.project_id = p_id and x.hash = any(p_hashes) order by x.hash loop
    if v_size > 0 and v_size + r.bytes > 4194304 then
      v_rest := v_rest || to_jsonb(r.hash);
    else
      v_parts := v_parts || jsonb_build_object(r.hash, r.data);
      v_size := v_size + r.bytes;
    end if;
  end loop;
  return jsonb_build_object('parts', v_parts, 'rest', v_rest,
    'missing', coalesce((select jsonb_agg(distinct h) from unnest(p_hashes) h
      where not exists (select 1 from public.cloud_project_parts x where x.project_id = p_id and x.hash = h)), '[]'::jsonb));
end $$;

-- Billig polling: [{ id, version, updated_at, updated_by_name, deleted }] for prosjekter du har (eller hadde, når det er
-- slettet) tilgang til. Prosjekter uten tilgang er utelatt. Høyst 200 id-er.
create or replace function public.cloud_project_head(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.cloud_projects; q public.cloud_projects; v_out jsonb := '[]'::jsonb;
begin
  if app.current_user_id() is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if p_ids is null then return v_out; end if;
  if cardinality(p_ids) > 200 then raise exception 'For mange prosjekter' using errcode = '22023'; end if;
  for p in select * from public.cloud_projects where id = any(p_ids) order by id loop
    if p.deleted_at is null then
      if app.cloud_role(p) is not null then
        v_out := v_out || jsonb_build_array(jsonb_build_object('id', p.id, 'version', p.version, 'updated_at', p.updated_at,
          'updated_by_name', case when p.updated_by is null then null else app.member_label(p.updated_by) end, 'deleted', false));
      end if;
    else
      q := p; q.deleted_at := null;
      if app.cloud_role(q) is not null then
        v_out := v_out || jsonb_build_array(jsonb_build_object('id', p.id, 'version', p.version, 'updated_at', p.updated_at,
          'deleted', true, 'deleted_at', p.deleted_at,
          'deleted_by_name', case when p.deleted_by is null then null else app.member_label(p.deleted_by) end));
      end if;
    end if;
  end loop;
  return v_out;
end $$;

-- ---------- Lagring ----------

-- Nytt prosjekt (p_id null) eller endring av versjonen brukeren har sett (p_expected_version). → { id, version, updated_at,
-- parts_bytes, auto_version }
--   p_doc: skjelettet (≤ 1 MB). p_doc.parts: alle deler skjelettet bruker (sha256 heks).
--   p_parts: [{ "h": "<sha256 heks>", "d": "<tekst>" }], bare delene serveren ikke har. Hver del: sha256(d) = h, ellers
--     22023; ≤ 1 MB (CH051). Deler som skjelettet ikke bruker, lagres ikke. Mangler en del: CH058 med listen i meldingen.
--   Endring krever owner/editor (leser og andre: 42501). updated_by = den som lagrer.
--   p_church: menigheten prosjektet hører til (du må være aktivt medlem). Ved endring betyr null «uendret»; bare eieren kan
--     flytte prosjektet (deling slås da av og tilgangslisten tømmes, loggført).
--   p_auto_version: lag automatisk versjon av FORRIGE tilstand før endringen (høyst én per 10 min, 20 nyeste; hoppes over
--     når den ikke får plass i kvoten).
--   ch:-referanser i nye deler og skjelettet må være menighetens felles filer (app.cloud_check_refs).
--   Logisk størrelse (doc_bytes + parts_bytes) > 16 MB → CH051. Kvote: økningen (skjelett + nye deler − frigjorte deler).
create or replace function public.cloud_project_save(p_id uuid, p_tool text, p_name text, p_folder text, p_doc jsonb, p_parts jsonb,
  p_expected_version int, p_church uuid, p_auto_version boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := app.current_user_id(); p public.cloud_projects; v_role text; v_id uuid; v_ver int; v_at timestamptz;
  v_name text := btrim(coalesce(p_name, '')); v_folder text := nullif(btrim(coalesce(p_folder, '')), ''); v_bytes int;
  v_refs jsonb; v_in jsonb := coalesce(p_parts, '[]'::jsonb); v_missing jsonb; v_new_text text; l jsonb := app.cloud_limits();
  v_church uuid; v_moving boolean := false; v_shared boolean; v_version boolean := false; v_keep jsonb;
  v_parts bigint; v_add bigint; v_last public.cloud_project_versions;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if p_tool is null or p_tool not in ('photo-design', 'thumbnail-studio', 'campaign-studio') then raise exception 'Ugyldig verktøy' using errcode = '22023'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 120 then raise exception 'Ugyldig navn' using errcode = '22023'; end if;
  if v_folder is not null and char_length(v_folder) > 120 then raise exception 'Ugyldig mappe' using errcode = '22023'; end if;
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception 'Ugyldig innhold' using errcode = '22023'; end if;
  v_bytes := octet_length(p_doc::text);
  if v_bytes > 1048576 then raise exception 'Prosjektets skjelett er for stort (over 1 MB)' using errcode = 'CH051'; end if;
  v_refs := coalesce(p_doc -> 'parts', '[]'::jsonb);
  if jsonb_typeof(v_refs) <> 'array' or exists (select 1 from jsonb_array_elements(v_refs) e
      where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[0-9a-f]{64}$') then
    raise exception 'Ugyldig delliste i skjelettet' using errcode = '22023'; end if;
  if jsonb_typeof(v_in) <> 'array' or exists (select 1 from jsonb_array_elements(v_in) e
      where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'h') is distinct from 'string' or jsonb_typeof(e -> 'd') is distinct from 'string'
         or (e ->> 'h') !~ '^[0-9a-f]{64}$') then
    raise exception 'Ugyldige deler' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(v_in) e where octet_length(e ->> 'd') > 1048576) then
    raise exception 'En del er for stor (over 1 MB)' using errcode = 'CH051'; end if;
  if exists (select 1 from jsonb_array_elements(v_in) e where encode(sha256(convert_to(e ->> 'd', 'UTF8')), 'hex') <> e ->> 'h') then
    raise exception 'Delens hash stemmer ikke med innholdet' using errcode = '22023'; end if;
  if p_church is not null and not app.is_member(p_church) then raise exception 'Ingen tilgang til menigheten' using errcode = '42501'; end if;

  if p_id is null then
    v_church := p_church;
    v_missing := (select jsonb_agg(distinct r #>> '{}') from jsonb_array_elements(v_refs) r
      where not exists (select 1 from jsonb_array_elements(v_in) e where e ->> 'h' = r #>> '{}'));
    if v_missing is not null then raise exception 'Deler mangler: %', v_missing::text using errcode = 'CH058'; end if;
    select string_agg(e ->> 'd', ' ') into v_new_text from jsonb_array_elements(v_in) e where v_refs ? (e ->> 'h');
    perform app.cloud_check_refs(v_church, p_doc::text || ' ' || coalesce(v_new_text, ''));
    v_parts := app.cloud_parts_after(null, v_refs, v_in);
    if v_bytes + v_parts > (l ->> 'project_bytes')::bigint then
      raise exception 'Prosjektet er for stort (over 16 MB)' using errcode = 'CH051'; end if;
    perform pg_advisory_xact_lock(hashtext('cloudproj:' || v_actor::text));
    delete from public.cloud_projects where owner = v_actor and deleted_at < now() - interval '30 days';
    if (select count(*) from public.cloud_projects where owner = v_actor and deleted_at is null) >= 200 then
      raise exception 'Du har nådd grensen på 200 skyprosjekter' using errcode = 'CH052'; end if;
    perform app.cloud_quota_check(v_actor, v_bytes + v_parts, null, 0, v_actor);
    insert into public.cloud_projects (church_id, owner, tool, name, folder, doc, doc_bytes, parts_bytes, updated_by)
    values (v_church, v_actor, p_tool, v_name, v_folder, p_doc, v_bytes, v_parts, v_actor)
    returning id, version, updated_at into v_id, v_ver, v_at;
    insert into public.cloud_project_parts (project_id, hash, data, bytes)
    select distinct on (e ->> 'h') v_id, e ->> 'h', e ->> 'd', octet_length(e ->> 'd')
    from jsonb_array_elements(v_in) e where v_refs ? (e ->> 'h')
    on conflict do nothing;
    insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
    values (v_actor, 'cloud.create', 'cloud_projects', v_id::text, v_church, jsonb_build_object('tool', p_tool));
    return jsonb_build_object('id', v_id, 'version', v_ver, 'updated_at', v_at, 'parts_bytes', v_parts, 'auto_version', false);
  end if;

  select * into p from public.cloud_projects where id = p_id for update;
  v_role := app.cloud_role(p);
  if v_role is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if v_role not in ('owner', 'editor') then raise exception 'Du kan bare se dette prosjektet' using errcode = '42501'; end if;
  if p.tool <> p_tool then raise exception 'Feil verktøy' using errcode = '22023'; end if;
  v_moving := p_church is not null and p_church is distinct from p.church_id;
  if v_moving and p.owner <> v_actor then raise exception 'Bare eieren kan flytte prosjektet' using errcode = '42501'; end if;
  if p.version <> coalesce(p_expected_version, -1) then raise exception 'Prosjektet er endret et annet sted' using errcode = 'CH050'; end if;
  v_church := coalesce(p_church, p.church_id);
  v_missing := (select jsonb_agg(distinct r #>> '{}') from jsonb_array_elements(v_refs) r
    where not exists (select 1 from jsonb_array_elements(v_in) e where e ->> 'h' = r #>> '{}')
      and not exists (select 1 from public.cloud_project_parts x where x.project_id = p.id and x.hash = r #>> '{}'));
  if v_missing is not null then raise exception 'Deler mangler: %', v_missing::text using errcode = 'CH058'; end if;
  select string_agg(e ->> 'd', ' ') into v_new_text from jsonb_array_elements(v_in) e
  where v_refs ? (e ->> 'h') and not exists (select 1 from public.cloud_project_parts x where x.project_id = p.id and x.hash = e ->> 'h');
  perform app.cloud_check_refs(v_church, p_doc::text || ' ' || coalesce(v_new_text, ''));

  -- automatisk versjon av forrige tilstand: ikke når den allerede er en versjon, og høyst én per 10 minutter
  if coalesce(p_auto_version, false) then
    select * into v_last from public.cloud_project_versions where project_id = p.id order by created_at desc, version desc limit 1;
    v_version := not (v_last.id is not null and v_last.version = p.version)
      and not exists (select 1 from public.cloud_project_versions where project_id = p.id and kind = 'auto' and not keep
                        and created_at > now() - interval '10 minutes');
  end if;
  v_shared := not v_moving and app.cloud_shared(p);
  if v_version then
    v_keep := v_refs || coalesce(p.doc -> 'parts', '[]'::jsonb);
    v_parts := app.cloud_parts_after(p.id, v_keep, v_in);
    v_add := (v_bytes - p.doc_bytes) + (v_parts - p.parts_bytes) + p.doc_bytes;
    begin
      if v_bytes + v_parts > (l ->> 'project_bytes')::bigint then
        raise exception 'for stort med versjonen' using errcode = 'CH054'; end if;
      perform app.cloud_quota_check(p.owner, v_add, case when v_shared then p.church_id end, v_add, v_actor);
    exception when sqlstate 'CH054' or sqlstate 'CH055' or sqlstate 'CH056' or sqlstate 'CH057' then
      v_version := false;
    end;
  end if;
  if not v_version then
    v_parts := app.cloud_parts_after(p.id, v_refs, v_in);
    if v_bytes + v_parts > (l ->> 'project_bytes')::bigint then
      raise exception 'Prosjektet er for stort (over 16 MB)' using errcode = 'CH051'; end if;
    v_add := (v_bytes - p.doc_bytes) + (v_parts - p.parts_bytes);
    perform app.cloud_quota_check(p.owner, v_add, case when v_shared then p.church_id end, v_add, v_actor);
  end if;

  if v_version then
    insert into public.cloud_project_versions (project_id, version, kind, doc, doc_bytes, created_by)
    values (p.id, p.version, 'auto', p.doc, p.doc_bytes, v_actor);
    delete from public.cloud_project_versions where id in (
      select id from public.cloud_project_versions where project_id = p.id and kind = 'auto' and not keep
      order by created_at desc, version desc offset 20);
  end if;
  insert into public.cloud_project_parts (project_id, hash, data, bytes)
  select distinct on (e ->> 'h') p.id, e ->> 'h', e ->> 'd', octet_length(e ->> 'd')
  from jsonb_array_elements(v_in) e where v_refs ? (e ->> 'h')
  on conflict do nothing;
  update public.cloud_projects set name = v_name, folder = v_folder, doc = p_doc, doc_bytes = v_bytes, version = p.version + 1,
    updated_at = now(), updated_by = v_actor, church_id = v_church, shared = case when v_moving then false else p.shared end
    where id = p.id returning id, version, updated_at into v_id, v_ver, v_at;
  if v_moving then
    with gone as (delete from public.cloud_project_members where project_id = p.id returning user_id, principal, role)
    insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
    select v_actor, 'cloud.member.remove', 'cloud_projects', p.id::text, p.church_id,
      jsonb_build_object('user_id', g.user_id, 'principal', g.principal, 'role', g.role, 'auto', 'project_moved') from gone g;
    insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
    values (v_actor, 'cloud.move', 'cloud_projects', p.id::text, v_church, jsonb_build_object('tool', p.tool, 'from', p.church_id));
  end if;
  v_parts := app.cloud_parts_gc(p.id);
  return jsonb_build_object('id', v_id, 'version', v_ver, 'updated_at', v_at, 'parts_bytes', v_parts, 'auto_version', v_version);
end $$;

-- ---------- Deling ----------

-- Del med / trekk tilbake fra hele menigheten prosjektet hører til. Bare eieren, og bare i en menighet der eieren er aktivt
-- medlem. Admin i menigheten kan trekke tilbake (p_shared = false). B-16: hele menigheten får bare «Kan se» (viewer).
create or replace function public.cloud_project_share(p_id uuid, p_shared boolean, p_role text default 'viewer') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects; v_on boolean := coalesce(p_shared, false);
  v_role text := coalesce(p_role, 'viewer'); v_admin boolean;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if p.id is null or p.deleted_at is not null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  v_admin := p.owner <> v_actor and p.church_id is not null and app.is_church_admin(p.church_id) and app.cloud_shared(p);
  if p.owner <> v_actor and not (v_admin and not v_on) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if v_role not in ('viewer', 'editor') then raise exception 'Ugyldig rolle' using errcode = '22023'; end if;
  if v_on and v_role <> 'viewer' then
    raise exception 'Hele menigheten kan bare få «Kan se». Gi redigering til navngitte personer.' using errcode = '22023'; end if;
  if v_on and (p.church_id is null or not app.is_member(p.church_id)) then
    raise exception 'Prosjektet hører ikke til en menighet du er medlem i' using errcode = '22023'; end if;
  -- deling flytter hele prosjektet (deler og versjoner) inn i menighetens kvote; eierens forbruk er uendret
  if v_on and not app.cloud_shared(p) then
    perform app.cloud_quota_check(p.owner, 0, p.church_id, app.cloud_project_bytes(p.id), v_actor);
  end if;
  update public.cloud_projects set shared = v_on, share_role = case when v_on then v_role else p.share_role end, updated_at = now()
    where id = p_id returning * into p;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, case when p.shared then 'cloud.share' else 'cloud.unshare' end, 'cloud_projects', p_id::text, p.church_id,
    jsonb_build_object('tool', p.tool, 'role', p.share_role, 'by_admin', v_admin));
  return app.cloud_meta(p);
end $$;

-- Tilgangslisten. Alle med en rolle kan se den. → [{ user_id, principal, name, role, added_at }]
create or replace function public.cloud_project_members(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.cloud_projects;
begin
  select * into p from public.cloud_projects where id = p_id;
  if app.cloud_role(p) is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return app.cloud_members_json(p.id);
end $$;

-- Gi (p_role 'viewer'/'editor') eller fjerne (p_role null) tilgang for én person (p_user) eller en rollegruppe (p_principal
-- 'role:church_admin' = alle Admin, 'perm:brand_profile_edit' = alle Designere; krever migrering C). Bare eieren; Admin i
-- menigheten kan fjerne. Personen må være aktivt medlem i prosjektets menighet (som send_item_share) og ikke eieren.
-- Mottakeren varsles (app.notify). Loggføres (cloud.member.add / .role / .remove). → tilgangslisten
create or replace function public.cloud_project_member_set(p_id uuid, p_user uuid, p_principal text, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects; v_old text; v_admin boolean; n int;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if p.id is null or p.deleted_at is not null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  v_admin := p.owner <> v_actor and p.church_id is not null and app.is_church_admin(p.church_id) and app.cloud_shared(p);
  if p.owner <> v_actor and not (v_admin and p_role is null) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if (p_user is null) = (p_principal is null) then raise exception 'Velg én person eller én gruppe' using errcode = '22023'; end if;
  if p_principal is not null and p_principal not in ('role:church_admin', 'perm:brand_profile_edit') then
    raise exception 'Ukjent gruppe' using errcode = '22023'; end if;
  if p_role is not null and p_role not in ('viewer', 'editor') then raise exception 'Ugyldig rolle' using errcode = '22023'; end if;
  if p.church_id is null then raise exception 'Personlige prosjekter kan ikke deles' using errcode = '22023'; end if;

  select m.role into v_old from public.cloud_project_members m
  where m.project_id = p.id and coalesce(m.user_id::text, m.principal) = coalesce(p_user::text, p_principal);

  if p_role is null then
    delete from public.cloud_project_members m
    where m.project_id = p.id and coalesce(m.user_id::text, m.principal) = coalesce(p_user::text, p_principal);
    get diagnostics n = row_count;
    if n > 0 then
      insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
      values (v_actor, 'cloud.member.remove', 'cloud_projects', p.id::text, p.church_id,
        jsonb_build_object('user_id', p_user, 'principal', p_principal, 'role', v_old, 'by_admin', v_admin));
    end if;
    return app.cloud_members_json(p.id);
  end if;

  if not app.is_member(p.church_id) then
    raise exception 'Prosjektet hører ikke til en menighet du er medlem i' using errcode = '22023'; end if;
  if p_principal = 'perm:brand_profile_edit' and to_regprocedure('app.has_church_permission(uuid,text)') is null then
    raise exception 'Rollegruppen «Designere» krever migrering C (20261203120000)' using errcode = '22023'; end if;
  if p_user is not null then
    if p_user = p.owner then raise exception 'Eieren har allerede tilgang' using errcode = '22023'; end if;
    if not exists (select 1 from public.memberships m join public.app_users u on u.id = m.user_id
                   where m.user_id = p_user and m.church_id = p.church_id and m.status = 'active' and u.status = 'active')
       or app.temp_membership_ended(p_user, p.church_id) then
      raise exception 'Mottakeren er ikke medlem i menigheten' using errcode = '42501'; end if;
  end if;
  if v_old is not distinct from p_role then return app.cloud_members_json(p.id); end if;
  -- første deling flytter hele prosjektet inn i menighetens kvote
  if not app.cloud_shared(p) then
    perform app.cloud_quota_check(p.owner, 0, p.church_id, app.cloud_project_bytes(p.id), v_actor);
  end if;
  if v_old is null then
    insert into public.cloud_project_members (project_id, user_id, principal, role, added_by) values (p.id, p_user, p_principal, p_role, v_actor);
  else
    update public.cloud_project_members m set role = p_role
    where m.project_id = p.id and coalesce(m.user_id::text, m.principal) = coalesce(p_user::text, p_principal);
  end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, case when v_old is null then 'cloud.member.add' else 'cloud.member.role' end, 'cloud_projects', p.id::text, p.church_id,
    jsonb_build_object('user_id', p_user, 'principal', p_principal, 'role', p_role, 'from', v_old));
  if p_user is not null then
    perform app.notify(p_user, 'message', 'Et prosjekt er delt med deg',
      app.member_label(v_actor) || ' har gitt deg tilgang til «' || p.name || '» ('
        || case when p_role = 'editor' then 'Kan redigere' else 'Kan se' end || ').',
      '/app/' || p.tool || '?cloud=' || p.id::text, p.church_id);
  end if;
  return app.cloud_members_json(p.id);
end $$;

-- Fjerne seg selv fra tilgangslisten (personlig rad). Tilgang via hele menigheten eller rollegruppe påvirkes ikke.
create or replace function public.cloud_project_leave(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects; v_old text;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if p.id is null or p.deleted_at is not null or p.owner = v_actor then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  delete from public.cloud_project_members where project_id = p.id and user_id = v_actor returning role into v_old;
  if v_old is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.member.remove', 'cloud_projects', p.id::text, p.church_id, jsonb_build_object('user_id', v_actor, 'role', v_old, 'auto', 'left'));
end $$;

-- Eierskifte: eieren gir prosjektet til et aktivt medlem i prosjektets menighet. Kvoten (hele prosjektet) og grensen på
-- 200 prosjekter kontrolleres hos mottakeren (CH057/CH052). Forrige eier beholder «Kan redigere» så lenge hen er medlem.
create or replace function public.cloud_project_transfer(p_id uuid, p_to uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if p.id is null or p.deleted_at is not null or p.owner <> v_actor then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p.church_id is null then raise exception 'Personlige prosjekter kan ikke gis bort' using errcode = '22023'; end if;
  if p_to is null or p_to = v_actor then raise exception 'Ugyldig mottaker' using errcode = '22023'; end if;
  if not exists (select 1 from public.memberships m join public.app_users u on u.id = m.user_id
                 where m.user_id = p_to and m.church_id = p.church_id and m.status = 'active' and u.status = 'active')
     or app.temp_membership_ended(p_to, p.church_id) then
    raise exception 'Mottakeren er ikke medlem i menigheten' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('cloudproj:' || p_to::text));
  if (select count(*) from public.cloud_projects where owner = p_to and deleted_at is null) >= 200 then
    raise exception 'Mottakeren har nådd grensen på 200 skyprosjekter' using errcode = 'CH052'; end if;
  perform app.cloud_quota_check(p_to, app.cloud_project_bytes(p.id), null, 0, v_actor);
  delete from public.cloud_project_members where project_id = p.id and user_id = p_to;
  update public.cloud_projects set owner = p_to, updated_at = now() where id = p.id returning * into p;
  if app.is_member(p.church_id) then
    insert into public.cloud_project_members (project_id, user_id, role, added_by) values (p.id, v_actor, 'editor', v_actor)
    on conflict do nothing;
  end if;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.transfer', 'cloud_projects', p.id::text, p.church_id, jsonb_build_object('from', v_actor, 'to', p_to, 'tool', p.tool));
  perform app.notify(p_to, 'message', 'Du har fått et prosjekt',
    app.member_label(v_actor) || ' har gitt deg «' || p.name || '». Det teller nå i din skykvote.',
    '/app/' || p.tool || '?cloud=' || p.id::text, p.church_id);
  return app.cloud_meta(p);
end $$;

-- Utmelding: når et medlemskap fjernes (status 'removed' eller raden slettes), fjernes personens roller i menighetens
-- skyprosjekter (loggført, meta.auto = 'membership_removed'). Midlertidig deaktivering beholder dem (virker ikke imens).
create or replace function app.cloud_members_on_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'UPDATE' and (new.status is not distinct from old.status or new.status <> 'removed') then return null; end if;
  for r in delete from public.cloud_project_members m using public.cloud_projects p
           where m.project_id = p.id and p.church_id = old.church_id and m.user_id = old.user_id
           returning m.project_id, m.role loop
    insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
    values (app.current_user_id(), 'cloud.member.remove', 'cloud_projects', r.project_id::text, old.church_id,
      jsonb_build_object('user_id', old.user_id, 'role', r.role, 'auto', 'membership_removed'));
  end loop;
  return null;
end $$;
revoke all on function app.cloud_members_on_membership() from public, anon, authenticated;
drop trigger if exists memberships_cloud_members on public.memberships;
create trigger memberships_cloud_members after update of status or delete on public.memberships
  for each row execute function app.cloud_members_on_membership();

-- ---------- Sletting og papirkurv ----------

-- Myk sletting (papirkurv): eieren, eller Admin i menigheten når prosjektet er delt. Eieren varsles når en annen sletter.
create or replace function public.cloud_project_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if app.cloud_role(p) is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p.owner <> v_actor and not (app.is_church_admin(p.church_id) and app.cloud_shared(p)) then
    raise exception 'Bare eieren eller Admin kan slette' using errcode = '42501'; end if;
  update public.cloud_projects set deleted_at = now(), deleted_by = v_actor where id = p_id;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.delete', 'cloud_projects', p_id::text, p.church_id, jsonb_build_object('tool', p.tool, 'owner', p.owner = v_actor));
  if p.owner <> v_actor then
    perform app.notify(p.owner, 'message', 'Et prosjekt er lagt i papirkurven',
      app.member_label(v_actor) || ' (Admin) har slettet «' || p.name || '». Du kan gjenopprette det i 30 dager.',
      '/app/' || p.tool, p.church_id);
  end if;
end $$;

-- Gjenopprette fra papirkurven: eieren, innen 30 dager. Grensen på 200 prosjekter og menighetens kvote kontrolleres
-- (eierens kvote er uendret: papirkurven teller allerede).
create or replace function public.cloud_project_undelete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if p.id is null or p.owner <> v_actor or p.deleted_at is null or p.deleted_at < now() - interval '30 days' then
    raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('cloudproj:' || v_actor::text));
  if (select count(*) from public.cloud_projects where owner = v_actor and deleted_at is null) >= 200 then
    raise exception 'Du har nådd grensen på 200 skyprosjekter' using errcode = 'CH052'; end if;
  if p.church_id is not null and app.cloud_shared(p) then
    perform app.cloud_quota_check(p.owner, 0, p.church_id, app.cloud_project_bytes(p.id), v_actor);
  end if;
  update public.cloud_projects set deleted_at = null, deleted_by = null where id = p_id returning * into p;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.undelete', 'cloud_projects', p_id::text, p.church_id, jsonb_build_object('tool', p.tool));
  return app.cloud_meta(p);
end $$;

-- Slette for godt fra papirkurven (eieren). Deler, versjoner og tilgangsliste følger med.
create or replace function public.cloud_project_purge(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if p.id is null or p.owner <> v_actor or p.deleted_at is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  delete from public.cloud_projects where id = p_id;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.purge', 'cloud_projects', p_id::text, p.church_id, jsonb_build_object('tool', p.tool));
end $$;

-- ---------- Versjoner ----------

-- Versjonene til et prosjekt (uten innholdet), nyeste først.
create or replace function public.cloud_project_versions(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.cloud_projects; v_actor uuid := app.current_user_id();
begin
  select * into p from public.cloud_projects where id = p_id;
  if app.cloud_role(p) is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'kind', v.kind, 'keep', v.keep, 'name', v.name, 'doc_bytes', v.doc_bytes,
      'created_by_name', case when v.created_by is null then null else app.member_label(v.created_by) end,
      'mine', v.created_by = v_actor, 'created_at', v.created_at)
      order by v.created_at desc, v.version desc)
    from public.cloud_project_versions v where v.project_id = p_id), '[]'::jsonb);
end $$;

-- Øyeblikksbilde av prosjektets nåværende skjelett (delene deles med prosjektet, så bare skjelettet koster plass).
-- 'auto': høyst én per 10 minutter og ingen når innholdet er uendret siden forrige versjon ({ created: false }); de 20
-- nyeste automatiske beholdes. 'manual': navngitt, ≤ 50 per prosjekt (CH053). p_keep: beskyttet, ≤ 30 per prosjekt (CH059),
-- teller ikke i de andre grensene og skyves aldri ut. Krever owner/editor. → { id, version, kind, keep, created }
create or replace function public.cloud_project_version_save(p_id uuid, p_kind text, p_name text, p_keep boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := app.current_user_id(); p public.cloud_projects; v_id uuid; v_last public.cloud_project_versions;
  v_name text := nullif(btrim(coalesce(p_name, '')), ''); v_keep boolean := coalesce(p_keep, false); l jsonb := app.cloud_limits();
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('auto', 'manual') then raise exception 'Ugyldig type' using errcode = '22023'; end if;
  if v_name is not null and char_length(v_name) > 120 then raise exception 'Ugyldig navn' using errcode = '22023'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if app.cloud_role(p) is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if not app.cloud_can_write(p) then raise exception 'Du kan bare se dette prosjektet' using errcode = '42501'; end if;
  if v_keep then
    if (select count(*) from public.cloud_project_versions where project_id = p_id and keep) >= (l ->> 'keep_versions')::int then
      raise exception 'Prosjektet har allerede 30 beskyttede versjoner' using errcode = 'CH059'; end if;
  elsif p_kind = 'auto' then
    select * into v_last from public.cloud_project_versions where project_id = p_id order by created_at desc, version desc limit 1;
    if v_last.id is not null and (v_last.version = p.version
        or exists (select 1 from public.cloud_project_versions where project_id = p_id and kind = 'auto' and not keep
                     and created_at > now() - interval '10 minutes')) then
      return jsonb_build_object('id', v_last.id, 'version', v_last.version, 'kind', v_last.kind, 'keep', v_last.keep, 'created', false);
    end if;
  elsif (select count(*) from public.cloud_project_versions where project_id = p_id and kind = 'manual' and not keep) >= 50 then
    raise exception 'Prosjektet har allerede 50 navngitte versjoner' using errcode = 'CH053';
  end if;
  -- kvoten: en automatisk versjon over grensen hoppes over; en navngitt eller beskyttet versjon gir feilen
  begin
    perform app.cloud_quota_check(p.owner, p.doc_bytes, case when app.cloud_shared(p) then p.church_id end, p.doc_bytes, v_actor);
  exception when sqlstate 'CH054' or sqlstate 'CH055' or sqlstate 'CH056' or sqlstate 'CH057' then
    if p_kind = 'auto' and not v_keep then
      return jsonb_build_object('id', v_last.id, 'version', v_last.version, 'kind', v_last.kind, 'keep', v_last.keep, 'created', false, 'quota', true);
    end if;
    raise;
  end;
  insert into public.cloud_project_versions (project_id, version, kind, keep, name, doc, doc_bytes, created_by)
  values (p_id, p.version, p_kind, v_keep,
    case when p_kind = 'manual' then coalesce(v_name, case when v_keep then 'Beskyttet versjon ' else 'Versjon ' end || p.version) else v_name end,
    p.doc, p.doc_bytes, v_actor)
  returning id into v_id;
  if p_kind = 'auto' then
    delete from public.cloud_project_versions where id in (
      select id from public.cloud_project_versions where project_id = p_id and kind = 'auto' and not keep
      order by created_at desc, version desc offset 20);
    perform app.cloud_parts_gc(p_id);
  end if;
  return jsonb_build_object('id', v_id, 'version', p.version, 'kind', p_kind, 'keep', v_keep, 'created', true);
end $$;

-- Slette en versjon: eieren alle; redigerer egne navngitte (manual); Admin i menigheten for delte prosjekter. Deler som
-- ikke lenger brukes, ryddes. Loggføres (cloud.version.delete).
create or replace function public.cloud_project_version_delete(p_vid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); v public.cloud_project_versions; p public.cloud_projects; v_role text;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into v from public.cloud_project_versions where id = p_vid;
  select * into p from public.cloud_projects where id = v.project_id for update;
  v_role := app.cloud_role(p);
  if v.id is null or v_role is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if not (v_role = 'owner'
          or (v_role = 'editor' and v.created_by = v_actor and v.kind = 'manual')
          or (app.is_church_admin(p.church_id) and app.cloud_shared(p))) then
    raise exception 'Du kan ikke slette denne versjonen' using errcode = '42501'; end if;
  delete from public.cloud_project_versions where id = p_vid;
  perform app.cloud_parts_gc(p.id);
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.version.delete', 'cloud_projects', p.id::text, p.church_id,
    jsonb_build_object('version_id', p_vid, 'kind', v.kind, 'keep', v.keep, 'version', v.version));
end $$;

-- Én versjon med skjelettet (delene hentes med cloud_project_parts_get).
create or replace function public.cloud_project_version_get(p_vid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v public.cloud_project_versions; p public.cloud_projects;
begin
  select * into v from public.cloud_project_versions where id = p_vid;
  select * into p from public.cloud_projects where id = v.project_id;
  if v.id is null or app.cloud_role(p) is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return jsonb_build_object('id', v.id, 'project_id', v.project_id, 'version', v.version, 'kind', v.kind, 'keep', v.keep, 'name', v.name,
    'doc_bytes', v.doc_bytes, 'created_at', v.created_at, 'doc', v.doc, 'parts', coalesce(v.doc -> 'parts', '[]'::jsonb));
end $$;

-- Gjenoppretting i én transaksjon: CH050-kontroll; nåværende tilstand tas vare på som beskyttet versjon «Før
-- gjenoppretting» når den ikke allerede er en versjon (CH059 ved 30 beskyttede); doc := versjonens skjelett; version + 1.
-- Ingen versjon slettes. Krever owner/editor. → { id, version, updated_at, kept_version_id }
create or replace function public.cloud_project_restore(p_id uuid, p_vid uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects; v public.cloud_project_versions; v_kept uuid; v_add bigint;
  v_ver int; v_at timestamptz; l jsonb := app.cloud_limits(); v_need boolean;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  select * into v from public.cloud_project_versions where id = p_vid and project_id = p.id;
  if app.cloud_role(p) is null or v.id is null then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if not app.cloud_can_write(p) then raise exception 'Du kan bare se dette prosjektet' using errcode = '42501'; end if;
  if p.version <> coalesce(p_expected_version, -1) then raise exception 'Prosjektet er endret et annet sted' using errcode = 'CH050'; end if;
  v_need := not exists (select 1 from public.cloud_project_versions where project_id = p.id and version = p.version);
  if v_need and (select count(*) from public.cloud_project_versions where project_id = p.id and keep) >= (l ->> 'keep_versions')::int then
    raise exception 'Prosjektet har allerede 30 beskyttede versjoner' using errcode = 'CH059'; end if;
  v_add := (case when v_need then p.doc_bytes else 0 end) + (v.doc_bytes - p.doc_bytes);
  perform app.cloud_quota_check(p.owner, v_add, case when app.cloud_shared(p) then p.church_id end, v_add, v_actor);
  if v_need then
    insert into public.cloud_project_versions (project_id, version, kind, keep, name, doc, doc_bytes, created_by)
    values (p.id, p.version, 'manual', true, 'Før gjenoppretting', p.doc, p.doc_bytes, v_actor) returning id into v_kept;
  end if;
  update public.cloud_projects set doc = v.doc, doc_bytes = v.doc_bytes, version = p.version + 1, updated_at = now(), updated_by = v_actor
    where id = p.id returning version, updated_at into v_ver, v_at;
  perform app.cloud_parts_gc(p.id);
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.restore', 'cloud_projects', p.id::text, p.church_id, jsonb_build_object('version_id', v.id, 'from_version', v.version));
  return jsonb_build_object('id', p.id, 'version', v_ver, 'updated_at', v_at, 'kept_version_id', v_kept);
end $$;

-- ---------- Forbruk ----------

-- Forbruk og grenser for innlogget bruker; med p_church (der brukeren er aktivt medlem) også menighetens delte prosjekter.
-- → { user_bytes, user_limit, church_bytes, church_limit, db_ok, trash_bytes } (church_* er null uten menighet)
create or replace function public.cloud_project_usage(p_church uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); l jsonb := app.cloud_limits();
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if p_church is not null and not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return jsonb_build_object('user_bytes', app.cloud_bytes_user(v_actor), 'user_limit', (l ->> 'user_bytes')::bigint,
    'church_bytes', case when p_church is null then null else app.cloud_bytes_church(p_church) end,
    'church_limit', case when p_church is null then null else (l ->> 'church_bytes')::bigint end,
    'db_ok', app.cloud_db_bytes() < (l ->> 'db_soft_bytes')::bigint,
    'trash_bytes', coalesce((select sum(app.cloud_project_bytes(p.id)) from public.cloud_projects p
                              where p.owner = v_actor and p.deleted_at is not null), 0));
end $$;

-- Menighetens delte skyprosjekter per eier (bare tall og navn, aldri private prosjekter). Bare Admin i menigheten.
-- → [{ owner_name, bytes, projects }], størst først
create or replace function public.cloud_project_church_usage(p_church uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if app.current_user_id() is null or p_church is null or not app.is_church_admin(p_church) then
    raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('owner_name', app.member_label(t.owner), 'bytes', t.bytes, 'projects', t.projects) order by t.bytes desc, t.owner)
    from (select p.owner, sum(app.cloud_project_bytes(p.id))::bigint as bytes, count(*)::int as projects
          from public.cloud_projects p where p.church_id = p_church and p.deleted_at is null and app.cloud_shared(p)
          group by p.owner) t), '[]'::jsonb);
end $$;

-- ---------- Rettigheter ----------
revoke all on function public.cloud_project_list(text, boolean), public.cloud_project_get(uuid), public.cloud_project_parts_get(uuid, text[]),
  public.cloud_project_head(uuid[]), public.cloud_project_save(uuid, text, text, text, jsonb, jsonb, int, uuid, boolean),
  public.cloud_project_share(uuid, boolean, text), public.cloud_project_members(uuid), public.cloud_project_member_set(uuid, uuid, text, text),
  public.cloud_project_leave(uuid), public.cloud_project_transfer(uuid, uuid), public.cloud_project_delete(uuid),
  public.cloud_project_undelete(uuid), public.cloud_project_purge(uuid), public.cloud_project_versions(uuid),
  public.cloud_project_version_save(uuid, text, text, boolean), public.cloud_project_version_delete(uuid),
  public.cloud_project_version_get(uuid), public.cloud_project_restore(uuid, uuid, int), public.cloud_project_usage(uuid),
  public.cloud_project_church_usage(uuid) from public, anon;
grant execute on function public.cloud_project_list(text, boolean), public.cloud_project_get(uuid), public.cloud_project_parts_get(uuid, text[]),
  public.cloud_project_head(uuid[]), public.cloud_project_save(uuid, text, text, text, jsonb, jsonb, int, uuid, boolean),
  public.cloud_project_share(uuid, boolean, text), public.cloud_project_members(uuid), public.cloud_project_member_set(uuid, uuid, text, text),
  public.cloud_project_leave(uuid), public.cloud_project_transfer(uuid, uuid), public.cloud_project_delete(uuid),
  public.cloud_project_undelete(uuid), public.cloud_project_purge(uuid), public.cloud_project_versions(uuid),
  public.cloud_project_version_save(uuid, text, text, boolean), public.cloud_project_version_delete(uuid),
  public.cloud_project_version_get(uuid), public.cloud_project_restore(uuid, uuid, int), public.cloud_project_usage(uuid),
  public.cloud_project_church_usage(uuid) to authenticated;
