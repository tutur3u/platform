set lock_timeout = '5s';
set statement_timeout = '30s';

-- Functions for Office items in a meeting: save a Sheet, Slide deck or Doc, and
-- change who a Sheet or Slide deck is shared with. Each checks access and writes
-- in one transaction. A refused write changes nothing. Only new functions: no
-- table, existing function or stored row changes.
--
-- Lock order, shared by all of them: item advisory lock (saves), workspace
-- membership, item or document, item role. A removal takes membership, then
-- roles. A restriction also locks an admin's membership after the item; a
-- removal only needs a key share on the item, which that item lock allows. One
-- statement that removes several members can still deadlock with it: PostgreSQL
-- then ends one side, and that side saves nothing.

-- The rule of a meeting: an active MEMBER, and in a personal workspace only
-- its owner. The membership stays locked, so a removal that comes second
-- waits and then ends any role written here.
create function private.office_lock_member(p_ws_id uuid, p_actor uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform 1
  from public.workspace_members membership
  where membership.ws_id = p_ws_id
    and membership.user_id = p_actor
    and membership.type = 'MEMBER'
  for share;
  if not found then
    return false;
  end if;
  return exists (
    select 1 from public.workspaces workspace
    where workspace.id = p_ws_id
      and (workspace.personal is not true or workspace.creator_id = p_actor)
  );
end;
$$;

-- What a member may change on one live item: 'manage', 'edit' or null. The
-- same rule as Web Office: an item role, or `manage_documents` on an item that
-- is not restricted. The item and role rows stay locked.
create function private.office_lock_member_item(
  p_ws_id uuid,
  p_kind text,
  p_item_id uuid,
  p_actor uuid
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_visibility text;
  v_role text;
begin
  if not private.office_lock_member(p_ws_id, p_actor) then
    return null;
  end if;

  -- Not FOR UPDATE: adding a role elsewhere needs a key share on the item.
  select item.visibility into v_visibility
  from private.office_items item
  where item.id = p_item_id
    and item.ws_id = p_ws_id
    and item.kind = p_kind
    and item.archived_at is null
  for no key update;
  if not found then
    return null;
  end if;

  select member.role into v_role
  from private.office_item_members member
  where member.item_id = p_item_id
    and member.user_id = p_actor
  for share;

  -- Read after the locks above. The permission itself is not locked.
  if v_role = 'admin' or (
    v_visibility <> 'restricted'
    and coalesce(public.has_workspace_permission(p_ws_id, p_actor, 'manage_documents'), false)
  ) then
    return 'manage';
  end if;
  return case when v_role = 'editor' then 'edit' end;
end;
$$;

-- Saves content, and a new title when one is given. Status: saved, conflict
-- (with the current revision) or refused.
create function private.office_save_item_as_member(
  p_ws_id uuid,
  p_kind text,
  p_item_id uuid,
  p_actor uuid,
  p_base_revision integer,
  p_content jsonb,
  p_content_schema_version integer,
  p_title text
)
returns table (status text, revision integer)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_revision integer;
begin
  -- office_save_item takes this lock before the item row; so must this.
  perform pg_advisory_xact_lock(hashtextextended('office-item:' || p_item_id::text, 0));
  if private.office_lock_member_item(p_ws_id, p_kind, p_item_id, p_actor) is null then
    return query select 'refused'::text, null::integer;
    return;
  end if;

  select saved.status, saved.revision into v_status, v_revision
  from private.office_save_item(
    p_ws_id, p_item_id, p_base_revision, p_actor,
    p_content, p_content_schema_version, null, false
  ) saved;

  if v_status = 'saved' and p_title is not null then
    update private.office_items item
    set title = p_title, updated_at = clock_timestamp(), updated_by = p_actor
    where item.id = p_item_id and item.ws_id = p_ws_id;
  end if;
  return query select v_status, v_revision;
end;
$$;

-- One sharing change by an item manager: visibility, grant or revoke. Never
-- wider than the workspace, never in a personal workspace, never for the
-- manager, the creator or an item admin. When a manager restricts an item that
-- no current member is admin of, they become its admin in the same step.
-- Status: changed or refused.
create function private.office_share_item_as_member(
  p_ws_id uuid,
  p_kind text,
  p_item_id uuid,
  p_actor uuid,
  p_action text,
  p_visibility text,
  p_user_id uuid,
  p_role text
)
returns table (status text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_admin uuid;
  v_has_admin boolean := false;
begin
  if p_action is null or p_action not in ('visibility', 'grant', 'revoke')
    or (p_action = 'visibility' and coalesce(p_visibility, '') not in ('restricted', 'workspace'))
    or (p_action <> 'visibility' and p_user_id is null)
    or (p_action = 'grant' and coalesce(p_role, '') not in ('viewer', 'editor'))
  then
    raise exception 'Invalid Office sharing change' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.workspaces workspace
    where workspace.id = p_ws_id and workspace.personal
  ) then
    return query select 'refused'::text;
    return;
  end if;
  -- Memberships are locked before the item: the person's, then the manager's.
  if p_action = 'grant' and not private.office_lock_member(p_ws_id, p_user_id) then
    return query select 'refused'::text;
    return;
  end if;
  if private.office_lock_member_item(p_ws_id, p_kind, p_item_id, p_actor)
    is distinct from 'manage'
  then
    return query select 'refused'::text;
    return;
  end if;

  if p_action = 'visibility' then
    if p_visibility = 'restricted' then
      -- Each admin is locked, membership first, so one who is leaving or being
      -- changed is waited for and does not count. The manager comes first:
      -- their rows are already locked.
      for v_admin in
        select member.user_id
        from private.office_item_members member
        where member.item_id = p_item_id and member.role = 'admin'
        order by member.user_id <> p_actor, member.user_id
      loop
        if private.office_lock_member(p_ws_id, v_admin) then
          perform 1
          from private.office_item_members member
          where member.item_id = p_item_id
            and member.user_id = v_admin
            and member.role = 'admin'
          for share;
          v_has_admin := found;
        end if;
        exit when v_has_admin;
      end loop;
      -- That may have waited, so the manager's own right is read again.
      if private.office_lock_member_item(p_ws_id, p_kind, p_item_id, p_actor)
        is distinct from 'manage'
      then
        return query select 'refused'::text;
        return;
      end if;
      if not v_has_admin then
        insert into private.office_item_members (item_id, user_id, role)
        values (p_item_id, p_actor, 'admin')
        on conflict (item_id, user_id) do update set role = excluded.role;
      end if;
    end if;
    update private.office_items item
    set visibility = p_visibility,
      share_token = null,
      updated_at = clock_timestamp(),
      updated_by = p_actor
    where item.id = p_item_id and item.ws_id = p_ws_id;
    return query select 'changed'::text;
    return;
  end if;

  if p_user_id = p_actor or exists (
    select 1 from private.office_items item
    where item.id = p_item_id and item.created_by = p_user_id
  ) then
    return query select 'refused'::text;
    return;
  end if;

  if p_action = 'grant' then
    insert into private.office_item_members as member (item_id, user_id, role)
    values (p_item_id, p_user_id, p_role)
    on conflict (item_id, user_id) do update set role = excluded.role
      where member.role <> 'admin';
    get diagnostics v_count = row_count;
    return query select case when v_count = 0 then 'refused' else 'changed' end;
    return;
  end if;

  delete from private.office_item_members member
  where member.item_id = p_item_id
    and member.user_id = p_user_id
    and member.role <> 'admin';
  return query select case when exists (
    select 1 from private.office_item_members member
    where member.item_id = p_item_id
      and member.user_id = p_user_id
      and member.role = 'admin'
  ) then 'refused' else 'changed' end;
end;
$$;

-- Saves a workspace document's name, content or both, for a member who manages
-- documents. Null leaves a value as it is. Status: saved, conflict (with the
-- current time) or refused. A live room still answers TD001.
create function private.office_save_document_as_member(
  p_ws_id uuid,
  p_document_id uuid,
  p_actor uuid,
  p_name text,
  p_content jsonb,
  p_base_updated_at timestamptz
)
returns table (status text, updated_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_updated_at timestamptz;
begin
  if not private.office_lock_member(p_ws_id, p_actor) then
    return query select 'refused'::text, null::timestamptz;
    return;
  end if;

  select document.updated_at into v_updated_at
  from public.workspace_documents document
  where document.id = p_document_id and document.ws_id = p_ws_id
  for no key update;
  if not found
    or not coalesce(public.has_workspace_permission(p_ws_id, p_actor, 'manage_documents'), false)
  then
    return query select 'refused'::text, null::timestamptz;
    return;
  end if;
  if p_base_updated_at is not null and v_updated_at is distinct from p_base_updated_at then
    return query select 'conflict'::text, v_updated_at;
    return;
  end if;

  -- A rename leaves `content` out: naming the column would wake the live room
  -- guard, which only protects content.
  if p_content is null then
    update public.workspace_documents document
    set name = coalesce(p_name, document.name)
    where document.id = p_document_id and document.ws_id = p_ws_id
    returning document.updated_at into v_updated_at;
  else
    update public.workspace_documents document
    set name = coalesce(p_name, document.name), content = p_content
    where document.id = p_document_id and document.ws_id = p_ws_id
    returning document.updated_at into v_updated_at;
  end if;
  return query select 'saved'::text, v_updated_at;
end;
$$;

revoke all on function private.office_lock_member(uuid, uuid)
  from public, anon, authenticated, authenticator, service_role;
revoke all on function private.office_lock_member_item(uuid, text, uuid, uuid)
  from public, anon, authenticated, authenticator, service_role;
revoke all on function private.office_save_item_as_member(uuid, text, uuid, uuid, integer, jsonb, integer, text)
  from public, anon, authenticated, authenticator, service_role;
revoke all on function private.office_share_item_as_member(uuid, text, uuid, uuid, text, text, uuid, text)
  from public, anon, authenticated, authenticator, service_role;
revoke all on function private.office_save_document_as_member(uuid, uuid, uuid, text, jsonb, timestamptz)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.office_lock_member(uuid, uuid) to service_role;
grant execute on function private.office_lock_member_item(uuid, text, uuid, uuid) to service_role;
grant execute on function private.office_save_item_as_member(uuid, text, uuid, uuid, integer, jsonb, integer, text)
  to service_role;
grant execute on function private.office_share_item_as_member(uuid, text, uuid, uuid, text, text, uuid, text)
  to service_role;
grant execute on function private.office_save_document_as_member(uuid, uuid, uuid, text, jsonb, timestamptz)
  to service_role;

notify pgrst, 'reload schema';

reset statement_timeout;
reset lock_timeout;
