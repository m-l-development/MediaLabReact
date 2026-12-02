-- MediaLab · Skyprosjekter og versjonshistorikk (fase 2, L7; docs/plan-videreutvikling-2026-12.md avsnitt 6).
-- Prosjektdata (JSON, ikke originalfiler) som kan åpnes fra alle enheter. Eier, eller aktive medlemmer i menigheten når
-- prosjektet er delt med menigheten (shared). Menighetsbrukeren (felleskonto) er et vanlig aktivt medlem her.
--
-- Bare tillegg: to nye tabeller og nye funksjoner. Ingen eksisterende tabell, kolonne, rad, regel eller funksjon endres.
-- Leverandørnøytral (kjøres også i PGlite). Tilbakeføring: supabase/checks/rollback_20261203100000.sql.
--
-- Grenser: doc ≤ 2 MB (CH051), 200 prosjekter per bruker (CH052), automatiske versjoner høyst én per 10 minutter og de
-- 20 nyeste beholdes, manuelle versjoner ≤ 50 per prosjekt (CH053). Lagring mot en eldre versjon avvises (CH050), så en
-- eldre kopi aldri overskriver en nyere. Slettede prosjekter (deleted_at) ryddes bort etter 30 dager ved eierens neste lagring.
--
-- Kvoter (databasen er 500 MB på gratisplanen; app.cloud_limits()): summen av doc_bytes i prosjekter OG versjoner.
--   - per bruker 25 MB (alle egne prosjekter med versjoner, også slettede til de er ryddet) → CH054
--   - per menighet 100 MB for prosjekter som er delt med menigheten (med versjoner) → CH055
--   - totalt 200 MB for alle skyprosjekter (sikkerhetsgrense for hele databasen) → CH056
-- Kontrolleres i cloud_project_save (bare økningen teller), cloud_project_version_save og cloud_project_share (deling).
-- Er brukerens grense nådd, slettes først brukerens egne myk-slettede prosjekter for godt (de kan ikke gjenopprettes).
-- Automatiske versjoner over grensen hoppes over ({ created: false, quota: true }) i stedet for å gi feil.
-- cloud_usage() viser forbruk og grenser for innlogget bruker (og menigheten).

create table if not exists public.cloud_projects (
  id uuid primary key default gen_random_uuid(),
  church_id uuid references public.churches (id) on delete cascade,
  owner uuid not null references public.app_users (id) on delete cascade,
  tool text not null check (tool in ('photo-design', 'thumbnail-studio', 'campaign-studio')),
  name text not null check (char_length(name) between 1 and 120),
  folder text check (folder is null or char_length(folder) between 1 and 120),
  shared boolean not null default false,
  doc jsonb not null check (jsonb_typeof(doc) = 'object' and octet_length(doc::text) <= 2097152),
  doc_bytes int not null default 0,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (not shared or church_id is not null)
);
create index if not exists cloud_projects_owner_idx on public.cloud_projects (owner, tool, updated_at desc) where deleted_at is null;
create index if not exists cloud_projects_church_idx on public.cloud_projects (church_id, tool, updated_at desc) where shared and deleted_at is null;

create table if not exists public.cloud_project_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.cloud_projects (id) on delete cascade,
  version int not null,
  kind text not null check (kind in ('auto', 'manual')),
  name text check (name is null or char_length(name) between 1 and 120),
  doc jsonb not null check (jsonb_typeof(doc) = 'object' and octet_length(doc::text) <= 2097152),
  doc_bytes int not null default 0,
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cloud_project_versions_idx on public.cloud_project_versions (project_id, kind, created_at desc);

-- Ingen direkte tilgang (RLS uten policyer): alt går gjennom funksjonene under.
alter table public.cloud_projects enable row level security;
alter table public.cloud_project_versions enable row level security;
revoke all on public.cloud_projects, public.cloud_project_versions from public, anon, authenticated;

-- Kan innlogget bruker lese / endre prosjektet? (eier, eller aktivt medlem når det er delt med menigheten)
create or replace function app.cloud_can_read(p public.cloud_projects) returns boolean
language sql stable security definer set search_path = '' as $$
  select p.id is not null and p.deleted_at is null and app.current_user_id() is not null
    and (p.owner = app.current_user_id() or (p.shared and p.church_id is not null and app.is_member(p.church_id)))
$$;
revoke all on function app.cloud_can_read(public.cloud_projects) from public, anon, authenticated;

-- Prosjektet uten innholdet (lister).
create or replace function app.cloud_meta(p public.cloud_projects) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'church_id', p.church_id, 'owner', p.owner, 'owner_name', app.member_label(p.owner),
    'mine', p.owner = app.current_user_id(), 'tool', p.tool, 'name', p.name, 'folder', p.folder, 'shared', p.shared,
    'doc_bytes', p.doc_bytes, 'version', p.version, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;
revoke all on function app.cloud_meta(public.cloud_projects) from public, anon, authenticated;

-- Kvotene i byte. Endres bare med en ny migrering (create or replace).
create or replace function app.cloud_limits() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('user_bytes', 26214400, 'church_bytes', 104857600, 'total_bytes', 209715200)
$$;
revoke all on function app.cloud_limits() from public, anon, authenticated;

-- Forbruk: brukerens prosjekter (også myk-slettede) med versjoner / menighetens delte prosjekter med versjoner / alt.
create or replace function app.cloud_bytes_user(p_owner uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(p.doc_bytes) from public.cloud_projects p where p.owner = p_owner), 0)
       + coalesce((select sum(v.doc_bytes) from public.cloud_project_versions v join public.cloud_projects p on p.id = v.project_id where p.owner = p_owner), 0)
$$;
create or replace function app.cloud_bytes_church(p_church uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(p.doc_bytes) from public.cloud_projects p where p.church_id = p_church and p.shared and p.deleted_at is null), 0)
       + coalesce((select sum(v.doc_bytes) from public.cloud_project_versions v join public.cloud_projects p on p.id = v.project_id
                    where p.church_id = p_church and p.shared and p.deleted_at is null), 0)
$$;
create or replace function app.cloud_bytes_total() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(doc_bytes) from public.cloud_projects), 0) + coalesce((select sum(doc_bytes) from public.cloud_project_versions), 0)
$$;
revoke all on function app.cloud_bytes_user(uuid), app.cloud_bytes_church(uuid), app.cloud_bytes_total() from public, anon, authenticated;

-- Avviser en økning som går over en av kvotene. p_user_add: ny plass for eieren (og totalt); p_church/p_church_add: ny
-- plass i menighetens delte prosjekter. Lås per eier og per menighet, så samtidige lagringer ikke passerer grensen sammen.
create or replace function app.cloud_quota_check(p_owner uuid, p_user_add bigint, p_church uuid, p_church_add bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare l jsonb := app.cloud_limits();
begin
  if coalesce(p_user_add, 0) > 0 then
    perform pg_advisory_xact_lock(hashtext('cloudquota:' || p_owner::text));
    if app.cloud_bytes_user(p_owner) + p_user_add > (l ->> 'user_bytes')::bigint then
      delete from public.cloud_projects where owner = p_owner and deleted_at is not null;
      if app.cloud_bytes_user(p_owner) + p_user_add > (l ->> 'user_bytes')::bigint then
        raise exception 'Skyprosjektene dine har nådd grensen på 25 MB' using errcode = 'CH054'; end if;
    end if;
    perform pg_advisory_xact_lock(hashtext('cloudquota:total'));
    if app.cloud_bytes_total() + p_user_add > (l ->> 'total_bytes')::bigint then
      raise exception 'Skylagringen for prosjekter er full' using errcode = 'CH056'; end if;
  end if;
  if p_church is not null and coalesce(p_church_add, 0) > 0 then
    perform pg_advisory_xact_lock(hashtext('cloudquota:church:' || p_church::text));
    if app.cloud_bytes_church(p_church) + p_church_add > (l ->> 'church_bytes')::bigint then
      raise exception 'Menighetens delte skyprosjekter har nådd grensen på 100 MB' using errcode = 'CH055'; end if;
  end if;
end $$;
revoke all on function app.cloud_quota_check(uuid, bigint, uuid, bigint) from public, anon, authenticated;

-- Egne prosjekter og prosjekter delt i menigheter der du er aktivt medlem (uten innholdet), nyeste først.
-- p_tool null gir alle verktøy.
create or replace function public.cloud_project_list(p_tool text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id();
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(app.cloud_meta(p) order by p.updated_at desc)
    from public.cloud_projects p
    where p.deleted_at is null and (p_tool is null or p.tool = p_tool)
      and (p.owner = v_actor or (p.shared and app.is_member(p.church_id)))), '[]'::jsonb);
end $$;

-- Ett prosjekt med innholdet. Finnes ikke / ingen tilgang gir samme feil (42501), så ingenting røpes.
create or replace function public.cloud_project_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.cloud_projects;
begin
  select * into p from public.cloud_projects where id = p_id;
  if not coalesce(app.cloud_can_read(p), false) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return app.cloud_meta(p) || jsonb_build_object('doc', p.doc);
end $$;

-- Nytt prosjekt (p_id null) eller endring av versjonen brukeren har sett (p_expected_version). → { id, version, updated_at }
-- Endre: eier, eller aktivt medlem når prosjektet er delt. p_church: menigheten prosjektet hører til (du må være aktivt
-- medlem). Ved endring betyr null «uendret»; bare eieren kan flytte prosjektet til en annen menighet (deling slås da av).
create or replace function public.cloud_project_save(p_id uuid, p_tool text, p_name text, p_folder text, p_doc jsonb, p_expected_version int, p_church uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := app.current_user_id(); p public.cloud_projects; v_id uuid; v_ver int; v_at timestamptz;
  v_name text := btrim(coalesce(p_name, '')); v_folder text := nullif(btrim(coalesce(p_folder, '')), ''); v_bytes int;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if p_tool is null or p_tool not in ('photo-design', 'thumbnail-studio', 'campaign-studio') then raise exception 'Ugyldig verktøy' using errcode = '22023'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 120 then raise exception 'Ugyldig navn' using errcode = '22023'; end if;
  if v_folder is not null and char_length(v_folder) > 120 then raise exception 'Ugyldig mappe' using errcode = '22023'; end if;
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception 'Ugyldig innhold' using errcode = '22023'; end if;
  v_bytes := octet_length(p_doc::text);
  if v_bytes > 2097152 then raise exception 'Prosjektet er for stort (over 2 MB)' using errcode = 'CH051'; end if;
  if p_church is not null and not app.is_member(p_church) then raise exception 'Ingen tilgang til menigheten' using errcode = '42501'; end if;

  if p_id is null then
    perform pg_advisory_xact_lock(hashtext('cloudproj:' || v_actor::text));
    delete from public.cloud_projects where owner = v_actor and deleted_at < now() - interval '30 days';
    if (select count(*) from public.cloud_projects where owner = v_actor and deleted_at is null) >= 200 then
      raise exception 'Du har nådd grensen på 200 skyprosjekter' using errcode = 'CH052'; end if;
    perform app.cloud_quota_check(v_actor, v_bytes, null, 0);
    insert into public.cloud_projects (church_id, owner, tool, name, folder, doc, doc_bytes)
    values (p_church, v_actor, p_tool, v_name, v_folder, p_doc, v_bytes)
    returning id, version, updated_at into v_id, v_ver, v_at;
    insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
    values (v_actor, 'cloud.create', 'cloud_projects', v_id::text, p_church, jsonb_build_object('tool', p_tool));
  else
    select * into p from public.cloud_projects where id = p_id for update;
    if not coalesce(app.cloud_can_read(p), false) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
    if p.tool <> p_tool then raise exception 'Feil verktøy' using errcode = '22023'; end if;
    if p.owner <> v_actor and p_church is not null and p_church is distinct from p.church_id then
      raise exception 'Bare eieren kan flytte prosjektet' using errcode = '42501'; end if;
    if p.version <> coalesce(p_expected_version, -1) then raise exception 'Prosjektet er endret et annet sted' using errcode = 'CH050'; end if;
    -- bare økningen teller; eieren bærer plassen, og et delt prosjekt teller også i menigheten (flytting slår av delingen)
    perform app.cloud_quota_check(p.owner, v_bytes - p.doc_bytes,
      case when p.shared and (p_church is null or p_church = p.church_id) then p.church_id end, v_bytes - p.doc_bytes);
    update public.cloud_projects set name = v_name, folder = v_folder, doc = p_doc, doc_bytes = v_bytes, version = p.version + 1, updated_at = now(),
      church_id = coalesce(p_church, p.church_id),
      shared = case when p_church is not null and p_church is distinct from p.church_id then false else p.shared end
      where id = p_id returning id, version, updated_at into v_id, v_ver, v_at;
  end if;
  return jsonb_build_object('id', v_id, 'version', v_ver, 'updated_at', v_at);
end $$;

-- Del med / trekk tilbake fra menigheten prosjektet hører til. Bare eieren, og bare i en menighet der eieren er aktivt medlem.
create or replace function public.cloud_project_share(p_id uuid, p_shared boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if p.id is null or p.deleted_at is not null or p.owner <> v_actor then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if coalesce(p_shared, false) and (p.church_id is null or not app.is_member(p.church_id)) then
    raise exception 'Prosjektet hører ikke til en menighet du er medlem i' using errcode = '22023'; end if;
  -- deling flytter prosjektet (med versjoner) inn i menighetens kvote; eierens forbruk er uendret
  if coalesce(p_shared, false) and not p.shared then
    perform app.cloud_quota_check(p.owner, 0, p.church_id, p.doc_bytes
      + coalesce((select sum(v.doc_bytes) from public.cloud_project_versions v where v.project_id = p.id), 0));
  end if;
  update public.cloud_projects set shared = coalesce(p_shared, false), updated_at = now() where id = p_id returning * into p;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, case when p.shared then 'cloud.share' else 'cloud.unshare' end, 'cloud_projects', p_id::text, p.church_id, jsonb_build_object('tool', p.tool));
  return app.cloud_meta(p);
end $$;

-- Slette (myk sletting): eieren, eller Admin i menigheten når prosjektet er delt.
create or replace function public.cloud_project_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); p public.cloud_projects;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if not coalesce(app.cloud_can_read(p), false) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p.owner <> v_actor and not (p.shared and app.is_church_admin(p.church_id)) then
    raise exception 'Bare eieren eller Admin kan slette' using errcode = '42501'; end if;
  update public.cloud_projects set deleted_at = now() where id = p_id;
  insert into public.audit_logs (actor_user_id, action, target_type, target_id, church_id, meta)
  values (v_actor, 'cloud.delete', 'cloud_projects', p_id::text, p.church_id, jsonb_build_object('tool', p.tool, 'owner', p.owner = v_actor));
end $$;

-- Versjonene til et prosjekt (uten innholdet), nyeste først.
create or replace function public.cloud_project_versions(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.cloud_projects;
begin
  select * into p from public.cloud_projects where id = p_id;
  if not coalesce(app.cloud_can_read(p), false) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'kind', v.kind, 'name', v.name, 'doc_bytes', v.doc_bytes,
      'created_by_name', case when v.created_by is null then null else app.member_label(v.created_by) end, 'created_at', v.created_at)
      order by v.created_at desc, v.version desc)
    from public.cloud_project_versions v where v.project_id = p_id), '[]'::jsonb);
end $$;

-- Øyeblikksbilde av prosjektets nåværende innhold. 'auto': høyst én per 10 minutter og ingen når innholdet er uendret
-- siden forrige versjon (gir da { created: false }); de 20 nyeste automatiske beholdes. 'manual': navngitt, ≤ 50 per prosjekt.
-- Samme rettighet som å endre prosjektet. → { id, version, kind, created }
create or replace function public.cloud_project_version_save(p_id uuid, p_kind text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := app.current_user_id(); p public.cloud_projects; v_id uuid; v_last public.cloud_project_versions;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('auto', 'manual') then raise exception 'Ugyldig type' using errcode = '22023'; end if;
  if v_name is not null and char_length(v_name) > 120 then raise exception 'Ugyldig navn' using errcode = '22023'; end if;
  select * into p from public.cloud_projects where id = p_id for update;
  if not coalesce(app.cloud_can_read(p), false) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  if p_kind = 'auto' then
    select * into v_last from public.cloud_project_versions where project_id = p_id order by created_at desc, version desc limit 1;
    if v_last.id is not null and (v_last.version = p.version
        or exists (select 1 from public.cloud_project_versions where project_id = p_id and kind = 'auto' and created_at > now() - interval '10 minutes')) then
      return jsonb_build_object('id', v_last.id, 'version', v_last.version, 'kind', v_last.kind, 'created', false);
    end if;
  elsif (select count(*) from public.cloud_project_versions where project_id = p_id and kind = 'manual') >= 50 then
    raise exception 'Prosjektet har allerede 50 navngitte versjoner' using errcode = 'CH053';
  end if;
  -- kvoten: en automatisk versjon over grensen hoppes over; en navngitt versjon gir feilen (CH054/CH055/CH056)
  begin
    perform app.cloud_quota_check(p.owner, p.doc_bytes, case when p.shared then p.church_id end, p.doc_bytes);
  exception when sqlstate 'CH054' or sqlstate 'CH055' or sqlstate 'CH056' then
    if p_kind = 'auto' then
      return jsonb_build_object('id', v_last.id, 'version', v_last.version, 'kind', v_last.kind, 'created', false, 'quota', true);
    end if;
    raise;
  end;
  insert into public.cloud_project_versions (project_id, version, kind, name, doc, doc_bytes, created_by)
  values (p_id, p.version, p_kind, case when p_kind = 'manual' then coalesce(v_name, 'Versjon ' || p.version) else v_name end, p.doc, p.doc_bytes, v_actor)
  returning id into v_id;
  if p_kind = 'auto' then
    delete from public.cloud_project_versions where id in (
      select id from public.cloud_project_versions where project_id = p_id and kind = 'auto' order by created_at desc, version desc offset 20);
  end if;
  return jsonb_build_object('id', v_id, 'version', p.version, 'kind', p_kind, 'created', true);
end $$;

-- Én versjon med innholdet (for gjenoppretting: appen lagrer innholdet som ny versjon av prosjektet; ingenting slettes).
create or replace function public.cloud_project_version_get(p_vid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v public.cloud_project_versions; p public.cloud_projects;
begin
  select * into v from public.cloud_project_versions where id = p_vid;
  select * into p from public.cloud_projects where id = v.project_id;
  if v.id is null or not coalesce(app.cloud_can_read(p), false) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return jsonb_build_object('id', v.id, 'project_id', v.project_id, 'version', v.version, 'kind', v.kind, 'name', v.name,
    'doc_bytes', v.doc_bytes, 'created_at', v.created_at, 'doc', v.doc);
end $$;

-- Forbruk og grenser for innlogget bruker; med p_church (der brukeren er aktivt medlem) også menighetens delte prosjekter.
-- → { user_bytes, user_limit, church_bytes, church_limit } (church_* er null uten menighet)
create or replace function public.cloud_project_usage(p_church uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); l jsonb := app.cloud_limits();
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  if p_church is not null and not app.is_member(p_church) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  return jsonb_build_object('user_bytes', app.cloud_bytes_user(v_actor), 'user_limit', (l ->> 'user_bytes')::bigint,
    'church_bytes', case when p_church is null then null else app.cloud_bytes_church(p_church) end,
    'church_limit', case when p_church is null then null else (l ->> 'church_bytes')::bigint end);
end $$;

revoke all on function public.cloud_project_list(text), public.cloud_project_get(uuid),
  public.cloud_project_save(uuid, text, text, text, jsonb, int, uuid), public.cloud_project_share(uuid, boolean),
  public.cloud_project_delete(uuid), public.cloud_project_versions(uuid), public.cloud_project_version_save(uuid, text, text),
  public.cloud_project_version_get(uuid), public.cloud_project_usage(uuid) from public, anon;
grant execute on function public.cloud_project_list(text), public.cloud_project_get(uuid),
  public.cloud_project_save(uuid, text, text, text, jsonb, int, uuid), public.cloud_project_share(uuid, boolean),
  public.cloud_project_delete(uuid), public.cloud_project_versions(uuid), public.cloud_project_version_save(uuid, text, text),
  public.cloud_project_version_get(uuid), public.cloud_project_usage(uuid) to authenticated;
