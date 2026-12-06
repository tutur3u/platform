-- Workspace resource grants: one workspace (the owner of a resource) shares a
-- single resource with another workspace at a role. Research projects
-- (`research_project`) are the first resource type; other apps register their
-- type here by migration.
--
-- Identity of a resource is (resource_type, owner_ws_id, resource_id). Every
-- check takes the owner workspace the consumer resolved from its own
-- authoritative store, so a grant row that claims a resource of another
-- workspace never authorizes anything.
--
-- Write path: apps/web routes authorize the actor, then write with the service
-- role. The triggers below re-check the named actor on every insert and update
-- (owner-workspace `manage_workspace_members`), so a route that forgets a check
-- still cannot create or change a grant. Rows are never deleted by clients;
-- revocation is terminal. Every change, including workspace-deletion cascades,
-- lands in an append-only audit table that only these triggers can write.
--
-- The tables live in `private` (no client schema usage). The authenticated
-- policies mirror the same matrix so the tables stay fenced if a client grant
-- is ever added; pgTAP exercises them under a transaction-local grant.
--
-- Trigger inventory addendum (has_workspace_permission caller added here; it
-- evaluates auth.uid() for end-user requests and the route-verified actor for
-- trusted server writes):
--   private.workspace_resource_grants_guard()

-- Role order used by every check: owner > editor > reviewer > viewer.
create function private.resource_grant_role_rank(p_role text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'owner' then 4
    when 'editor' then 3
    when 'reviewer' then 2
    when 'viewer' then 1
  end;
$$;

create table private.workspace_resource_grants (
  id uuid primary key default gen_random_uuid(),
  resource_type text not null,
  resource_id text not null,
  owner_ws_id uuid not null references public.workspaces(id) on delete cascade,
  grantee_ws_id uuid not null references public.workspaces(id) on delete cascade,
  role text not null,
  expires_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz,
  revoked_by uuid,
  revoked_at timestamptz,
  -- Actor columns carry no foreign key: a user cascade would rewrite a
  -- revoked (terminal) row, and the audit keeps the actor id regardless.
  constraint workspace_resource_grants_resource_type_check
    check (resource_type in ('research_project')),
  constraint workspace_resource_grants_resource_id_check
    check (resource_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  constraint workspace_resource_grants_role_check
    check (role in ('owner', 'editor', 'reviewer', 'viewer')),
  constraint workspace_resource_grants_no_self_grant
    check (grantee_ws_id <> owner_ws_id),
  -- Partner grants (any grantee other than the internal root workspace)
  -- always end.
  constraint workspace_resource_grants_partner_expiry
    check (
      grantee_ws_id = '00000000-0000-0000-0000-000000000000'::uuid
      or expires_at is not null
    ),
  constraint workspace_resource_grants_expiry_after_creation
    check (expires_at is null or expires_at > created_at),
  constraint workspace_resource_grants_revoked_by_needs_revoked_at
    check (revoked_at is not null or revoked_by is null)
);

comment on table private.workspace_resource_grants is
  'Cross-workspace resource sharing grants (role + expiry), written by apps/web resource-grant routes and audited in workspace_resource_grant_events.';

-- One live grant per resource and grantee; an expired row is extended, not
-- duplicated.
create unique index workspace_resource_grants_active_key
  on private.workspace_resource_grants
    (resource_type, owner_ws_id, resource_id, grantee_ws_id)
  where revoked_at is null;

create index workspace_resource_grants_grantee_idx
  on private.workspace_resource_grants (grantee_ws_id, resource_type)
  where revoked_at is null;

create index workspace_resource_grants_owner_idx
  on private.workspace_resource_grants (owner_ws_id, resource_type, resource_id);

create table private.workspace_resource_grant_events (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null,
  event_type text not null,
  resource_type text not null,
  resource_id text not null,
  owner_ws_id uuid not null,
  grantee_ws_id uuid not null,
  actor_id uuid,
  old_role text,
  new_role text,
  old_expires_at timestamptz,
  new_expires_at timestamptz,
  occurred_at timestamptz not null default clock_timestamp(),
  constraint workspace_resource_grant_events_type_check
    check (event_type in ('created', 'updated', 'revoked', 'deleted'))
);

comment on table private.workspace_resource_grant_events is
  'Append-only audit of workspace_resource_grants changes. Written only by the grant triggers; no role may update, delete or truncate it.';

-- No foreign keys: the audit outlives the grant and both workspaces.
create index workspace_resource_grant_events_owner_idx
  on private.workspace_resource_grant_events (owner_ws_id, occurred_at desc);

create index workspace_resource_grant_events_grant_idx
  on private.workspace_resource_grant_events (grant_id, occurred_at);

-- An UPDATE that leaves updated_by out of its SET list would keep the
-- previous updater in the row. This trigger fires only when the statement
-- names updated_by and marks the row for the guard with a -infinity
-- updated_at, which the guard always replaces with now().
-- tuturuuu: no-grant (trigger)
create function private.workspace_resource_grants_actor_named()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := '-infinity'::timestamptz;
  return new;
end;
$$;

-- Fires before the guard: row triggers of one event run in name order.
create trigger workspace_resource_grants_actor_named
  before update of updated_by on private.workspace_resource_grants
  for each row
  execute function private.workspace_resource_grants_actor_named();

-- Validate and stamp a grant write. The named actor is created_by on insert
-- and updated_by on update. End-user requests act as auth.uid() and may only
-- name themselves; an end-user update that does not name updated_by is
-- stamped with auth.uid(). Trusted server writes act as the actor the route
-- verified and must name it on every update. The acting user must hold
-- manage_workspace_members in the owning workspace at write time.
-- tuturuuu: no-grant (trigger)
create function private.workspace_resource_grants_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_named uuid;
  v_actor uuid;
  -- JWT role of the current request; null outside PostgREST.
  v_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb
      ->> 'role'
  );
begin
  if tg_op = 'INSERT' then
    v_named := new.created_by;
    new.created_at := now();
    new.updated_by := null;
    new.updated_at := null;
    if new.revoked_at is not null or new.revoked_by is not null then
      raise exception 'A grant cannot be created revoked'
        using errcode = '22023';
    end if;
  else
    if new.updated_at is distinct from '-infinity'::timestamptz then
      -- The statement did not name updated_by, so the stored value is the
      -- previous updater. An end user acts as auth.uid(); any other caller
      -- has no actor and is refused below.
      new.updated_by := case
        when v_role in ('anon', 'authenticated') then auth.uid()
        else null
      end;
    end if;
    v_named := new.updated_by;
    if old.revoked_at is not null then
      raise exception 'A revoked grant cannot change'
        using errcode = '42501';
    end if;
    if new.id is distinct from old.id
      or new.resource_type is distinct from old.resource_type
      or new.resource_id is distinct from old.resource_id
      or new.owner_ws_id is distinct from old.owner_ws_id
      or new.grantee_ws_id is distinct from old.grantee_ws_id
      or new.created_by is distinct from old.created_by
      or new.created_at is distinct from old.created_at
    then
      raise exception 'Only role, expiry and revocation of a grant can change'
        using errcode = '42501';
    end if;
    new.updated_at := now();
    if new.revoked_at is not null then
      new.revoked_at := now();
      new.revoked_by := v_named;
    else
      new.revoked_by := null;
    end if;
  end if;

  if v_named is null then
    raise exception 'A grant change needs an actor' using errcode = '42501';
  end if;
  v_actor := case
    when v_role in ('anon', 'authenticated') then auth.uid()
    else v_named
  end;
  if v_actor is distinct from v_named then
    raise exception 'A client may only act as itself' using errcode = '42501';
  end if;
  if public.has_workspace_permission(
    new.owner_ws_id, v_actor, 'manage_workspace_members'
  ) is not true then
    raise exception 'The actor cannot manage grants of this workspace'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' and exists (
    select 1 from public.workspaces w
    where w.id = new.grantee_ws_id and w.personal is true
  ) then
    raise exception 'Grants go to team workspaces, not personal ones'
      using errcode = '22023';
  end if;

  -- Expiry is checked against the clock only when it is set or changed, so a
  -- revocation of an already expired grant still succeeds.
  if new.revoked_at is null
    and new.expires_at is not null
    and (tg_op = 'INSERT' or new.expires_at is distinct from old.expires_at)
  then
    if new.expires_at <= now() then
      raise exception 'A grant must expire in the future'
        using errcode = '22023';
    end if;
    if new.expires_at > now() + interval '366 days' then
      raise exception 'A grant may last at most 366 days'
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

create trigger workspace_resource_grants_guard
  before insert or update on private.workspace_resource_grants
  for each row execute function private.workspace_resource_grants_guard();

-- tuturuuu: no-grant (trigger)
create function private.workspace_resource_grants_audit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into private.workspace_resource_grant_events (
      grant_id, event_type, resource_type, resource_id, owner_ws_id,
      grantee_ws_id, actor_id, new_role, new_expires_at
    ) values (
      new.id, 'created', new.resource_type, new.resource_id, new.owner_ws_id,
      new.grantee_ws_id, new.created_by, new.role, new.expires_at
    );
    return new;
  elsif tg_op = 'UPDATE' then
    insert into private.workspace_resource_grant_events (
      grant_id, event_type, resource_type, resource_id, owner_ws_id,
      grantee_ws_id, actor_id, old_role, new_role, old_expires_at,
      new_expires_at
    ) values (
      new.id,
      case when new.revoked_at is not null then 'revoked' else 'updated' end,
      new.resource_type, new.resource_id, new.owner_ws_id, new.grantee_ws_id,
      new.updated_by, old.role, new.role, old.expires_at, new.expires_at
    );
    return new;
  end if;

  -- Rows only disappear through a workspace deletion cascade.
  insert into private.workspace_resource_grant_events (
    grant_id, event_type, resource_type, resource_id, owner_ws_id,
    grantee_ws_id, actor_id, old_role, old_expires_at
  ) values (
    old.id, 'deleted', old.resource_type, old.resource_id, old.owner_ws_id,
    old.grantee_ws_id, null, old.role, old.expires_at
  );
  return old;
end;
$$;

create trigger workspace_resource_grants_audit
  after insert or update or delete on private.workspace_resource_grants
  for each row execute function private.workspace_resource_grants_audit();

-- Events are written only from inside the grant audit trigger (trigger depth
-- 2: grant audit trigger -> this trigger); direct inserts fail for every role.
-- tuturuuu: no-grant (trigger)
create function private.workspace_resource_grant_events_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and pg_catalog.pg_trigger_depth() >= 2 then
    return new;
  end if;
  raise exception 'Resource grant audit events are append-only'
    using errcode = '42501';
end;
$$;

create trigger workspace_resource_grant_events_guard
  before insert or update or delete on private.workspace_resource_grant_events
  for each row execute function private.workspace_resource_grant_events_guard();

create trigger workspace_resource_grant_events_no_truncate
  before truncate on private.workspace_resource_grant_events
  for each statement
  execute function private.workspace_resource_grant_events_guard();

-- Checks. Plain invoker functions: callers already hold read access to the
-- grants (the service role on the server path).

-- True when the grantee workspace holds a live (not revoked, not expired)
-- grant of at least p_min_role on the resource owned by p_owner_ws_id.
create function private.has_resource_grant(
  p_resource_type text,
  p_owner_ws_id uuid,
  p_resource_id text,
  p_grantee_ws_id uuid,
  p_min_role text
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select private.resource_grant_role_rank(p_min_role) is not null
    and exists (
      select 1
      from private.workspace_resource_grants g
      where g.resource_type = p_resource_type
        and g.owner_ws_id = p_owner_ws_id
        and g.resource_id = p_resource_id
        and g.grantee_ws_id = p_grantee_ws_id
        and g.revoked_at is null
        and (g.expires_at is null or g.expires_at > now())
        and private.resource_grant_role_rank(g.role)
          >= private.resource_grant_role_rank(p_min_role)
    );
$$;

-- The highest live role a user reaches on a resource through any team
-- workspace they are a member of, or null.
create function private.user_resource_grant_role(
  p_resource_type text,
  p_owner_ws_id uuid,
  p_resource_id text,
  p_user_id uuid
)
returns text
language sql
stable
set search_path = ''
as $$
  select g.role
  from private.workspace_resource_grants g
  join public.workspace_members m
    on m.ws_id = g.grantee_ws_id
   and m.user_id = p_user_id
   and m.type = 'MEMBER'::public.workspace_member_type
  where g.resource_type = p_resource_type
    and g.owner_ws_id = p_owner_ws_id
    and g.resource_id = p_resource_id
    and g.revoked_at is null
    and (g.expires_at is null or g.expires_at > now())
  order by private.resource_grant_role_rank(g.role) desc
  limit 1;
$$;

-- Privileges. Clients get nothing; the service role reads both tables, writes
-- grants (triggers authorize the actor) and never deletes or edits events.
revoke all on table private.workspace_resource_grants
  from public, anon, authenticated, service_role;
revoke all on table private.workspace_resource_grant_events
  from public, anon, authenticated, service_role;
grant select, insert on table private.workspace_resource_grants to service_role;
grant update (role, expires_at, updated_by, revoked_at)
  on table private.workspace_resource_grants to service_role;
grant select, insert on table private.workspace_resource_grant_events
  to service_role;

revoke all on function private.resource_grant_role_rank(text)
  from public, anon, authenticated;
revoke all on function private.workspace_resource_grants_actor_named()
  from public, anon, authenticated, service_role;
revoke all on function private.workspace_resource_grants_guard()
  from public, anon, authenticated, service_role;
revoke all on function private.workspace_resource_grants_audit()
  from public, anon, authenticated, service_role;
revoke all on function private.workspace_resource_grant_events_guard()
  from public, anon, authenticated, service_role;
revoke all on function private.has_resource_grant(text, uuid, text, uuid, text)
  from public, anon, authenticated;
revoke all on function private.user_resource_grant_role(text, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function private.resource_grant_role_rank(text)
  to service_role;
grant execute on function private.has_resource_grant(text, uuid, text, uuid, text)
  to service_role;
grant execute on function private.user_resource_grant_role(text, uuid, text, uuid)
  to service_role;

alter table private.workspace_resource_grants enable row level security;
alter table private.workspace_resource_grant_events enable row level security;

create policy "Service role reads and writes resource grants"
  on private.workspace_resource_grants
  for all
  to service_role
  using (true)
  with check (true);

create policy "Service role reads and appends resource grant events"
  on private.workspace_resource_grant_events
  for all
  to service_role
  using (true)
  with check (true);

create policy account_required_mfa
  on private.workspace_resource_grants
  as restrictive for all to authenticated
  using ((select public.account_required_mfa_satisfied()))
  with check ((select public.account_required_mfa_satisfied()));

create policy account_required_mfa
  on private.workspace_resource_grant_events
  as restrictive for all to authenticated
  using ((select public.account_required_mfa_satisfied()))
  with check ((select public.account_required_mfa_satisfied()));

-- Owner-workspace managers see every grant of their resources; members of a
-- grantee workspace see only the grants made to that workspace.
create policy "Owner managers and grantee members read resource grants"
  on private.workspace_resource_grants
  for select
  to authenticated
  using (
    public.has_workspace_permission(
      owner_ws_id, (select auth.uid()), 'manage_workspace_members'
    ) is true
    or public.is_org_member((select auth.uid()), grantee_ws_id) is true
  );

create policy "Owner managers create resource grants"
  on private.workspace_resource_grants
  for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.has_workspace_permission(
      owner_ws_id, (select auth.uid()), 'manage_workspace_members'
    ) is true
  );

create policy "Owner managers change resource grants"
  on private.workspace_resource_grants
  for update
  to authenticated
  using (
    public.has_workspace_permission(
      owner_ws_id, (select auth.uid()), 'manage_workspace_members'
    ) is true
  )
  with check (
    updated_by = (select auth.uid())
    and public.has_workspace_permission(
      owner_ws_id, (select auth.uid()), 'manage_workspace_members'
    ) is true
  );

create policy "Owner managers read resource grant events"
  on private.workspace_resource_grant_events
  for select
  to authenticated
  using (
    public.has_workspace_permission(
      owner_ws_id, (select auth.uid()), 'manage_workspace_members'
    ) is true
  );

-- The grant audit trigger runs as the writing role; this policy only admits
-- rows the trigger writes (the events guard rejects every direct insert).
create policy "Grant audit trigger appends events"
  on private.workspace_resource_grant_events
  for insert
  to authenticated
  with check (actor_id is not distinct from (select auth.uid()));

notify pgrst, 'reload schema';
