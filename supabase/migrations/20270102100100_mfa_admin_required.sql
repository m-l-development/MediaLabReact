-- Totrinn for Admin, del 2 (kjøres ETTER at koden er publisert, ellers får ikke Admin satt opp appen): Admin-rollen virker
-- bare i en økt med totrinn, som for Developer og Moderator. Uten totrinn er en Admin vanlig medlem i menigheten.
-- Ingen rader endres. Tilbakeføring: supabase/checks/rollback_20270102100000.sql.

-- Har brukeren Admin-rollen i menigheten (uavhengig av økten)? Bare for kontroll av serverens egne kall, etter at
-- brukerens eget token er kontrollert med app.is_church_admin.
create or replace function app.church_admin_row(p_user uuid, p_church uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1 from public.user_roles r
    join public.memberships m on m.user_id = r.user_id and m.church_id = r.church_id and m.status = 'active'
    join public.churches c on c.id = r.church_id and c.status = 'active'
    where r.user_id = p_user and r.role = 'church_admin' and r.church_id = p_church
      and r.revoked_at is null and (r.expires_at is null or r.expires_at > now()));
end $$;
revoke all on function app.church_admin_row(uuid, uuid) from public, anon, authenticated;

create or replace function app.is_church_admin(p_church uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return app.mfa_ok() and app.church_admin_row(app.current_user_id(), p_church) and app.role_session_ok();
end $$;

-- Invitasjoner: den som inviterer nå, må ha en økt der rollene virker. Ved godkjenning av invitasjonen er det en annen
-- som er innlogget, og da kontrolleres bare at den som inviterte, fortsatt har rollen (som før).
create or replace function app.may_invite(p_actor uuid, p_role text, p_church uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users u where u.id = p_actor and u.status = 'active')
    and (p_actor is distinct from app.current_user_id() or app.role_session_ok()) and case
    when p_role in ('developer', 'moderator') then p_church is null and exists (
      select 1 from public.user_roles r where r.user_id = p_actor and r.role = 'developer' and r.church_id is null and r.revoked_at is null)
    when p_role = 'church_admin' then p_church is not null and exists (
      select 1 from public.user_roles r where r.user_id = p_actor and r.role in ('developer', 'moderator') and r.church_id is null and r.revoked_at is null)
    when p_role = 'user' then p_church is not null and (
      exists (select 1 from public.user_roles r where r.user_id = p_actor and r.role in ('developer', 'moderator') and r.church_id is null and r.revoked_at is null)
      or exists (select 1 from public.user_roles r join public.memberships m on m.user_id = r.user_id and m.church_id = r.church_id and m.status = 'active'
                 where r.user_id = p_actor and r.role = 'church_admin' and r.church_id = p_church and r.revoked_at is null))
    else false end
$$;

-- Opplasting til mappene bare Admin fyller: kontrolleres her med brukerens token. register_file (bare serveren) kontrollerer rollen på nytt.
create or replace function public.can_upload(p_church uuid, p_folder text, p_private boolean, p_size bigint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.upload_check(app.current_user_id(), p_church, p_folder, p_private, p_size);
  if p_folder <> 'bilder' and not app.is_church_admin(p_church) then raise exception 'Bare admin kan legge filer i denne mappen' using errcode = '42501'; end if;
  return true;
end $$;

-- Kopiering til Samarbeidsfiler: samme deling (can_transfer med brukerens token, register_link_copy bare serveren).
create or replace function app.transfer_check(p_actor uuid, p_file uuid, p_link uuid) returns public.files
language plpgsql stable security definer set search_path = '' as $$
declare f public.files; l public.church_links; used bigint; quota bigint;
begin
  if p_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into f from public.files where id = p_file;
  if f.id is null then raise exception 'Fant ikke filen' using errcode = '22023'; end if;
  if f.visibility <> 'church' or f.folder = 'samarbeid' then raise exception 'Bare fellesfiler fra Delt mappe eller Faste kan overføres' using errcode = '42501'; end if;
  select * into l from public.church_links where id = p_link;
  if l.id is null or l.status <> 'active' then raise exception 'Fant ingen aktiv samarbeidsgruppe' using errcode = '22023'; end if;
  if not exists (select 1 from public.church_link_members m where m.link_id = p_link and m.church_id = f.church_id and m.status = 'active') then
    raise exception 'Menigheten er ikke med i samarbeidsgruppen' using errcode = '42501'; end if;
  if not app.church_service_ok(f.church_id) then raise exception 'Samarbeid er ikke tilgjengelig nå' using errcode = '42501'; end if;
  if f.folder = 'bilder' then
    if not app.is_member(f.church_id) then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  elsif not app.church_admin_row(p_actor, f.church_id) then raise exception 'Bare admin kan overføre fra Faste' using errcode = '42501';
  end if;
  if exists (select 1 from public.files where link_id = p_link and source_file_id = p_file) then
    raise exception 'Bildet ligger allerede i Samarbeidsfiler' using errcode = '23505'; end if;
  select coalesce(sum(file_size), 0) into used from public.files where church_id = f.church_id;
  select storage_quota_mb::bigint * 1048576 into quota from public.churches where id = f.church_id;
  if used + f.file_size > quota then raise exception 'Menighetens lagringskvote er brukt opp' using errcode = '54000'; end if;
  perform app.total_check(f.file_size);
  return f;
end $$;
create or replace function public.can_transfer(p_file uuid, p_link uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare f public.files;
begin
  f := app.transfer_check(app.current_user_id(), p_file, p_link);
  if f.folder <> 'bilder' and not app.is_church_admin(f.church_id) then raise exception 'Bare admin kan overføre fra Faste' using errcode = '42501'; end if;
  return jsonb_build_object('storage_key', f.storage_key, 'church_id', f.church_id, 'mime_type', f.mime_type, 'file_size', f.file_size, 'sha256', f.sha256);
end $$;

-- Som før, men egne invitasjoner trekkes også tilbake bare med rolle og totrinn i økten.
create or replace function public.revoke_invitation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.current_user_id(); i public.invitations; ok boolean;
begin
  if v_actor is null then raise exception 'Ikke innlogget' using errcode = '42501'; end if;
  select * into i from public.invitations where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Fant ikke ventende invitasjon' using errcode = '22023'; end if;
  ok := coalesce(app.is_staff(), false)
     or coalesce(i.created_by is not null and i.created_by = v_actor and app.role_rank(v_actor) >= 1 and app.role_session_ok(), false)
     or coalesce(i.role = 'user' and i.church_id is not null and app.is_church_admin(i.church_id), false);
  if not ok then raise exception 'Ingen tilgang' using errcode = '42501'; end if;
  update public.invitations set status = 'revoked' where id = p_id;
end $$;
