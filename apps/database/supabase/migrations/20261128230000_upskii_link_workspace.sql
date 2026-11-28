-- An Upskii link can name the Tuturuuu workspace its live-class rooms open in.
-- Without a choice, rooms stay in the teacher's personal workspace.
--
-- Eligible: the teacher's personal workspace, or a workspace the teacher
-- created, or one where the teacher is a MEMBER holding
-- manage_workspace_integrations through a role or the MEMBER default
-- permissions. Guests never qualify. The room initializers re-check the
-- choice inside their transaction, so a lost permission stops new starts.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.upskii_link_workspaces (
  link_id uuid primary key references private.external_account_links (id) on delete cascade,
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  chosen_at timestamptz not null default now()
);
create index upskii_link_workspaces_ws_idx on private.upskii_link_workspaces (ws_id);
alter table private.upskii_link_workspaces enable row level security;
revoke all on private.upskii_link_workspaces from public, anon, authenticated, service_role;
grant select on private.upskii_link_workspaces to service_role;

-- Null when eligible; otherwise not_found, not_member or missing_permission.
-- A MEMBER role or default `admin` implies the permission, as it does in
-- public.has_workspace_permission and the app's permission check.
-- tuturuuu: no-grant (internal)
create function private.upskii_workspace_ineligibility(p_user_id uuid, p_ws_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  ws public.workspaces%rowtype;
begin
  select * into ws from public.workspaces
  where id = p_ws_id and deleted is not true;
  if not found then return 'not_found'; end if;

  if ws.creator_id = p_user_id then return null; end if;
  if ws.personal is true then return 'not_member'; end if;

  perform 1 from public.workspace_members as member
  where member.ws_id = p_ws_id and member.user_id = p_user_id
    and member.type = 'MEMBER';
  if not found then return 'not_member'; end if;

  if not exists (
    select 1
    from public.workspace_role_members as role_member
    join public.workspace_role_permissions as granted
      on granted.role_id = role_member.role_id and granted.ws_id = p_ws_id
    where role_member.user_id = p_user_id
      and granted.permission in ('manage_workspace_integrations', 'admin')
      and granted.enabled is true
  ) and not exists (
    select 1 from public.workspace_default_permissions as fallback
    where fallback.ws_id = p_ws_id and fallback.member_type = 'MEMBER'
      and fallback.permission in ('manage_workspace_integrations', 'admin')
      and fallback.enabled is true
  ) then
    return 'missing_permission';
  end if;

  return null;
end;
$$;
revoke all on function private.upskii_workspace_ineligibility(uuid, uuid)
from public, anon, authenticated, service_role;

-- The same answer for a write, decided only from rows this function share-locks
-- in the statement that reads them, so every row that makes the workspace
-- eligible stays unchanged until the caller's transaction ends. Locks are taken
-- workspace, membership, role members, then role permissions: the order a
-- workspace or role deletion cascades in.
-- tuturuuu: no-grant (internal)
create function private.upskii_workspace_ineligibility_locked(p_user_id uuid, p_ws_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  ws public.workspaces%rowtype;
  membership text;
begin
  select * into ws from public.workspaces where id = p_ws_id for share;
  if not found or ws.deleted is true then return 'not_found'; end if;
  if ws.creator_id = p_user_id then return null; end if;
  if ws.personal is true then return 'not_member'; end if;

  select member.type::text into membership
  from public.workspace_members as member
  where member.ws_id = p_ws_id and member.user_id = p_user_id
  for share;
  if membership is distinct from 'MEMBER' then return 'not_member'; end if;

  perform 1
  from public.workspace_role_members as role_member
  join public.workspace_roles as role
    on role.id = role_member.role_id and role.ws_id = p_ws_id
  where role_member.user_id = p_user_id
  for share of role_member;
  perform 1
  from public.workspace_role_members as role_member
  join public.workspace_role_permissions as granted
    on granted.role_id = role_member.role_id and granted.ws_id = p_ws_id
  where role_member.user_id = p_user_id
    and granted.permission in ('manage_workspace_integrations', 'admin')
    and granted.enabled is true
  for share of role_member, granted;
  if found then return null; end if;

  perform 1 from public.workspace_default_permissions as fallback
  where fallback.ws_id = p_ws_id and fallback.member_type = 'MEMBER'
    and fallback.permission in ('manage_workspace_integrations', 'admin')
    and fallback.enabled is true
  for share;
  if found then return null; end if;

  return 'missing_permission';
end;
$$;
revoke all on function private.upskii_workspace_ineligibility_locked(uuid, uuid)
from public, anon, authenticated, service_role;

-- The teacher's workspaces for the picker, each with its tier and, when it
-- cannot be chosen, the reason. Only workspaces the teacher belongs to;
-- p_ws_id narrows the answer to that one workspace.
create function private.upskii_workspace_options(p_user_id uuid, p_ws_id uuid default null)
returns table (
  ws_id uuid,
  name text,
  avatar_url text,
  personal boolean,
  tier text,
  ineligible_reason text
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select ws.id, ws.name, coalesce(ws.avatar_url, ws.logo_url), ws.personal is true,
    public._resolve_workspace_tier(ws.id)::text,
    private.upskii_workspace_ineligibility(p_user_id, ws.id)
  from public.workspaces as ws
  where ws.deleted is not true
    and (p_ws_id is null or ws.id = p_ws_id)
    and (
      ws.creator_id = p_user_id
      or exists (
        select 1 from public.workspace_members as member
        where member.ws_id = ws.id and member.user_id = p_user_id
      )
    )
  order by ws.personal is true desc, ws.name nulls last, ws.id
  limit 200;
$$;
revoke all on function private.upskii_workspace_options(uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function private.upskii_workspace_options(uuid, uuid) to service_role;

-- Records the choice for the caller's own active link. Returns 'ok', or
-- 'not_linked' or an ineligibility reason without writing.
create function private.set_upskii_link_workspace(
  p_link_id uuid,
  p_user_id uuid,
  p_ws_id uuid
) returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  reason text;
begin
  perform 1 from private.external_account_links as link
  where link.id = p_link_id and link.user_id = p_user_id
    and link.provider = 'upskii' and link.revoked_at is null
  for update;
  if not found then return 'not_linked'; end if;

  reason := private.upskii_workspace_ineligibility_locked(p_user_id, p_ws_id);
  if reason is not null then return reason; end if;

  insert into private.upskii_link_workspaces (link_id, ws_id)
  values (p_link_id, p_ws_id)
  on conflict (link_id) do update
  set ws_id = excluded.ws_id, chosen_at = now();
  return 'ok';
end;
$$;
revoke all on function private.set_upskii_link_workspace(uuid, uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function private.set_upskii_link_workspace(uuid, uuid, uuid) to service_role;

-- Whether rooms for this link may open in p_ws_id: the chosen workspace while
-- it stays eligible; the personal workspace when nothing was chosen. It holds
-- share locks on everything it read until the caller's transaction ends.
create function private.upskii_room_workspace_allowed(
  p_link_id uuid,
  p_owner_id uuid,
  p_ws_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  chosen uuid;
begin
  -- The workspace first, the order a workspace deletion cascades in.
  perform 1 from public.workspaces where id = p_ws_id for share;
  select choice.ws_id into chosen
  from private.upskii_link_workspaces as choice
  where choice.link_id = p_link_id
  for share;
  if found then
    return chosen = p_ws_id
      and private.upskii_workspace_ineligibility_locked(p_owner_id, p_ws_id) is null;
  end if;

  perform 1 from public.workspaces as ws
  join public.workspace_members as member on member.ws_id = ws.id
  where ws.id = p_ws_id and ws.creator_id = p_owner_id
    and ws.personal is true and ws.deleted is not true
    and member.user_id = p_owner_id and member.type = 'MEMBER'
  for share of ws, member;
  return found;
end;
$$;
revoke all on function private.upskii_room_workspace_allowed(uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- The initializers run with the caller's (service role's) rights.
grant execute on function private.upskii_room_workspace_allowed(uuid, uuid, uuid) to service_role;

create or replace function public.open_upskii_live_class_room(
  p_class_id text,
  p_link_id uuid,
  p_subject text,
  p_owner_id uuid,
  p_ws_id uuid,
  p_name text
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  saved private.upskii_live_class_rooms%rowtype;
  room_id uuid;
begin
  -- Hold both revocation fences through the creation transaction.
  perform 1 from private.external_account_links as link
  join private.upskii_live_class_grants as consent on consent.link_id = link.id
  where link.id = p_link_id and link.provider = 'upskii'
    and link.external_subject = p_subject and link.user_id = p_owner_id
    and link.revoked_at is null
  for share of link, consent;
  if not found then
    return jsonb_build_object('kind', 'denied');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('upskii-live-class:' || p_class_id, 0));
  if not private.upskii_room_workspace_allowed(p_link_id, p_owner_id, p_ws_id) then
    return jsonb_build_object('kind', 'denied');
  end if;
  select * into saved from private.upskii_live_class_rooms where class_id = p_class_id;
  if found and (saved.owner_id <> p_owner_id or saved.owner_subject <> p_subject) then
    return jsonb_build_object('kind', 'conflict');
  end if;

  room_id := saved.meeting_id;
  -- A room in another workspace belongs to an earlier choice; open a new one.
  if room_id is not null and exists (
    select 1 from public.workspace_meetings
    where id = room_id and ws_id <> p_ws_id and creator_id = p_owner_id
  ) then
    room_id := null;
  end if;
  if room_id is null then
    insert into public.workspace_meetings (ws_id, creator_id, name, time)
    values (p_ws_id, p_owner_id, p_name, now()) returning id into room_id;
  elsif not exists (
    select 1 from public.workspace_meetings
    where id = room_id and ws_id = p_ws_id and creator_id = p_owner_id
  ) then
    return jsonb_build_object('kind', 'denied');
  end if;

  insert into private.upskii_live_class_rooms (class_id, meeting_id, owner_id, owner_subject, link_id)
  values (p_class_id, room_id, p_owner_id, p_subject, p_link_id)
  on conflict (class_id) do update set meeting_id = excluded.meeting_id, link_id = excluded.link_id;

  return jsonb_build_object('kind', 'room', 'meetingId', room_id);
end;
$$;
revoke all on function public.open_upskii_live_class_room(text, uuid, text, uuid, uuid, text)
from public, anon, authenticated;
grant execute on function public.open_upskii_live_class_room(text, uuid, text, uuid, uuid, text)
to service_role;

create or replace function public.open_upskii_live_class_room_with_qa_grant(
  p_class_id text,
  p_link_id uuid,
  p_subject text,
  p_owner_id uuid,
  p_ws_id uuid,
  p_name text
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  saved private.upskii_live_class_rooms%rowtype;
  room_id uuid;
begin
  if not private.upskii_live_class_authorized(
    p_class_id, p_link_id, p_subject, p_owner_id
  ) then
    return jsonb_build_object('kind', 'denied');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('upskii-live-class:' || p_class_id, 0));
  if not private.upskii_room_workspace_allowed(p_link_id, p_owner_id, p_ws_id) then
    return jsonb_build_object('kind', 'denied');
  end if;
  select * into saved from private.upskii_live_class_rooms where class_id = p_class_id;
  if found and (saved.owner_id <> p_owner_id or saved.owner_subject <> p_subject) then
    return jsonb_build_object('kind', 'conflict');
  end if;

  room_id := saved.meeting_id;
  -- A room in another workspace belongs to an earlier choice; open a new one.
  if room_id is not null and exists (
    select 1 from public.workspace_meetings
    where id = room_id and ws_id <> p_ws_id and creator_id = p_owner_id
  ) then
    room_id := null;
  end if;
  if room_id is null then
    insert into public.workspace_meetings (ws_id, creator_id, name, time)
    values (p_ws_id, p_owner_id, p_name, now()) returning id into room_id;
  elsif not exists (
    select 1 from public.workspace_meetings
    where id = room_id and ws_id = p_ws_id and creator_id = p_owner_id
  ) then
    return jsonb_build_object('kind', 'denied');
  end if;

  insert into private.upskii_live_class_rooms (class_id, meeting_id, owner_id, owner_subject, link_id)
  values (p_class_id, room_id, p_owner_id, p_subject, p_link_id)
  on conflict (class_id) do update set meeting_id = excluded.meeting_id, link_id = excluded.link_id;

  perform private.bind_upskii_qa_live_class_meeting(
    room_id, p_class_id, p_link_id, p_owner_id, p_subject
  );

  return jsonb_build_object('kind', 'room', 'meetingId', room_id);
end;
$$;
revoke all on function public.open_upskii_live_class_room_with_qa_grant(text, uuid, text, uuid, uuid, text)
from public, anon, authenticated;
grant execute on function public.open_upskii_live_class_room_with_qa_grant(text, uuid, text, uuid, uuid, text)
to service_role;

commit;
